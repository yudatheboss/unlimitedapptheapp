/* scope-ok: an invoice is fetched by id and belongs to whatever it hangs off. */
import { db } from "./db";

/**
 * Invoices are documents attached to expenses, not a second kind of expense.
 *
 * That is the whole design decision. The Finance page already subtracts
 * `expenses` by date, so filing an invoice against an expense means the
 * deduction works the day this ships, with no second set of money to reconcile
 * and no chance of the two disagreeing. A separate `invoices` table holding its
 * own amounts would have created exactly that problem.
 */

export interface InvoiceRow {
  id: number;
  expenseId: number;
  description: string;
  category: string;
  amount: number;
  date: string;
  vendorNote: string | null;
  filename: string;
  storagePath: string;
  contentType: string | null;
  sizeBytes: number | null;
  uploadedAt: string;
  uploadedByName: string | null;
  /** 1 for the first sheet of an invoice; the amount is shown only on that one. */
  pageNo: number;
  pageCount: number;
}

/**
 * Every filed invoice, newest first.
 *
 * Archived rows are left out but never deleted, so a removal can be undone by
 * clearing `archived_at` and the document itself is never touched.
 */
export async function listInvoices(limit = 300): Promise<InvoiceRow[]> {
  const conn = await db();
  return conn.all<InvoiceRow>(
    `SELECT f.id AS id,
            e.id AS "expenseId",
            e.description AS description,
            e.category AS category,
            e.amount AS amount,
            e.date AS date,
            NULL AS "vendorNote",
            f.filename AS filename,
            f.storage_path AS "storagePath",
            f.content_type AS "contentType",
            f.size_bytes AS "sizeBytes",
            f.uploaded_at AS "uploadedAt",
            emp.name AS "uploadedByName",
            /* Which page of its invoice this file is.
               The amount belongs to the **expense**, not to each scanned sheet —
               listing it per file made a two-page invoice read as twice the
               money, and the page total doubled with it. A $5,135 truck showed
               $10,270 because its invoice happened to have a packing slip
               behind it. */
            ROW_NUMBER() OVER (PARTITION BY e.id ORDER BY f.uploaded_at, f.id) AS "pageNo",
            COUNT(*) OVER (PARTITION BY e.id) AS "pageCount"
       FROM invoice_files f
       JOIN expenses e ON e.id = f.expense_id
       LEFT JOIN employees emp ON emp.id = f.uploaded_by
      WHERE f.archived_at IS NULL
      ORDER BY e.date DESC, f.uploaded_at DESC
      LIMIT ${Number(limit)}`
  );
}

/**
 * One invoice, for the download handler to authorise before signing a link.
 *
 * `listInvoices` only ever sees purchase invoices — it joins `expenses`, which
 * is exactly right for the Finance page. A client sale's invoice hangs off a
 * `bulk_moves` row instead, so it would be a 404 there and unreachable. The
 * fallback below finds it from the file itself, which is all the download
 * handler needs: a path to sign and a filename to send.
 */
export async function getInvoice(id: number): Promise<InvoiceRow | undefined> {
  const rows = await listInvoices(1000);
  const hit = rows.find((r) => r.id === id);
  if (hit) return hit;

  const conn = await db();
  const sale = await conn.get<{
    id: number; filename: string; storagePath: string; contentType: string | null;
    sizeBytes: number | null; uploadedAt: string; uploadedByName: string | null;
    amount: number; date: string; clientName: string | null;
  }>(
    `SELECT f.id, f.filename, f.storage_path AS "storagePath", f.content_type AS "contentType",
            f.size_bytes AS "sizeBytes", f.uploaded_at AS "uploadedAt",
            emp.name AS "uploadedByName",
            (m.quantity * m.sale_price) AS amount,
            m.performed_at AS date,
            b.name AS "clientName"
       FROM invoice_files f
       JOIN bulk_moves m ON m.id = f.bulk_move_id
       LEFT JOIN buyers b ON b.id = m.buyer_id
       LEFT JOIN employees emp ON emp.id = f.uploaded_by
      WHERE f.id = ? AND f.archived_at IS NULL`,
    [id]
  );
  if (!sale) return undefined;
  return {
    id: sale.id,
    expenseId: 0,
    description: `Sale to ${sale.clientName ?? "a client"}`,
    category: "Client sale",
    amount: Number(sale.amount ?? 0),
    date: (sale.date ?? "").slice(0, 10),
    vendorNote: null,
    filename: sale.filename,
    storagePath: sale.storagePath,
    contentType: sale.contentType,
    sizeBytes: sale.sizeBytes,
    uploadedAt: sale.uploadedAt,
    uploadedByName: sale.uploadedByName,
    pageNo: 1,
    pageCount: 1,
  };
}

export interface MonthGroup {
  month: string;
  label: string;
  total: number;
  rows: InvoiceRow[];
}

/**
 * Grouped by the month the expense falls in, newest first.
 *
 * Monthly because that is how invoices are actually reconciled — against a
 * statement, a card bill, a filing period. Grouping by upload date would sort
 * them by when somebody got round to scanning, which is not a fact about the
 * business.
 */
export function groupByMonth(rows: InvoiceRow[]): MonthGroup[] {
  const out = new Map<string, MonthGroup>();
  for (const r of rows) {
    const month = (r.date ?? "").slice(0, 7);
    if (!out.has(month)) {
      out.set(month, {
        month,
        label: month
          ? new Date(`${month}-15T12:00:00`).toLocaleDateString(undefined, {
              month: "long",
              year: "numeric",
            })
          : "Undated",
        total: 0,
        rows: [],
      });
    }
    const g = out.get(month)!;
    g.rows.push(r);
    g.total += Number(r.amount ?? 0);
  }
  return [...out.values()].sort((a, b) => b.month.localeCompare(a.month));
}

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

/** One invoice, for the download handler to authorise before signing a link. */
export async function getInvoice(id: number): Promise<InvoiceRow | undefined> {
  const rows = await listInvoices(1000);
  return rows.find((r) => r.id === id);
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

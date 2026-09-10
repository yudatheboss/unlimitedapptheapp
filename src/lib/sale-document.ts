/* scope-ok: a document is built for one sale, found by id. It reads that
   sale's own lines and its own client, so there is nothing to filter. */
import { db, nowIso } from "./db";
import { companyDetails, type DocInput, type DocLine } from "./document";
import { buildPdf } from "./pdf";
import { uploadFile } from "./storage";
import type { Buyer, DealKind } from "./types";

/**
 * The document for a client sale: generated once, then kept.
 *
 * **Set in stone when generated.** It used to be rendered fresh on every
 * request, which meant a later correction to a client's address silently
 * rewrote paperwork somebody already held, and no two prints of "the same"
 * document were guaranteed to match. An invoice is a statement of what was
 * agreed on a day; it does not get to change its mind.
 *
 * Stored in the same bucket and the same table as an uploaded invoice, because a
 * generated document is the same kind of object as one somebody scanned in.
 *
 * Regenerating **replaces** — the previous row is archived rather than deleted,
 * so the client only ever has one current document while what it replaced is
 * still there to be found.
 */

/** A sale is several `bulk_moves` sharing a moment; any line resolves the whole. */
async function saleLines(anchorId: number) {
  const conn = await db();
  const anchor = await conn.get<{ buyer_id: number; performed_at: string }>(
    "SELECT buyer_id, performed_at FROM bulk_moves WHERE id = ?",
    [anchorId]
  );
  if (!anchor) return null;
  const lines = await conn.all<{
    id: number; model_number: string; item_name: string | null; quantity: number;
    description: string | null;
    sale_price: number; deal_kind: DealKind | null; order_number: string | null;
    document_date: string | null; split_pct: number | null; sale_note: string | null;
    /** The dock the pallet left. Decides whose address prints as the supplier. */
    warehouse_id: number | null;
    /** Freight the client is paying. Summed across the sale, billed on it. */
    client_freight: number | null;
  }>(
    `SELECT m.id, m.model_number, c.item_name, m.description, m.quantity, m.sale_price, m.deal_kind,
            m.order_number, m.document_date, m.split_pct, m.sale_note, m.warehouse_id, m.client_freight
       FROM bulk_moves m LEFT JOIN catalog c ON c.model_number = m.model_number
      WHERE m.buyer_id = ? AND m.performed_at = ? ORDER BY m.id`,
    [anchor.buyer_id, anchor.performed_at]
  );
  if (lines.length === 0) return null;
  const client = await conn.get<Buyer>("SELECT * FROM buyers WHERE id = ?", [anchor.buyer_id]);
  if (!client) return null;
  return { anchor, lines, client, fileLine: lines[0].id };
}

/** The stored document for this sale, if one has been generated. */
export async function storedDocument(anchorId: number) {
  const sale = await saleLines(anchorId);
  if (!sale) return null;
  const conn = await db();
  return conn.get<{ id: number; storage_path: string; filename: string; uploaded_at: string }>(
    `SELECT f.id, f.storage_path, f.filename, f.uploaded_at
       FROM invoice_files f
       JOIN bulk_moves m ON m.id = f.bulk_move_id
      WHERE m.buyer_id = ? AND m.performed_at = ?
        AND f.generated = 1 AND f.archived_at IS NULL
      ORDER BY f.id DESC LIMIT 1`,
    [sale.anchor.buyer_id, sale.anchor.performed_at]
  );
}

/**
 * Generate and store the document. If one already exists it is archived first,
 * which is what "regenerate replaces" means: one current document, and the one
 * it replaced still on the record.
 */
export async function generateDocument(
  anchorId: number,
  employeeId: number
): Promise<{ id: number } | { error: string }> {
  const sale = await saleLines(anchorId);
  if (!sale) return { error: "No such sale." };
  const first = sale.lines[0];
  const consignment = (first.deal_kind ?? "sale") === "consignment";

  const docLines: DocLine[] = sale.lines.map((l) => ({
    /* A free-text line prints what was typed and no model at all, because
       there is no model: it never entered inventory. */
    item: l.description ?? l.item_name ?? l.model_number,
    model: l.description ? "" : l.model_number,
    qty: l.quantity,
    unitPrice: consignment ? null : Number(l.sale_price),
  }));
  const input: DocInput = {
    kind: consignment ? "consignment" : "sale",
    orderNumber: first.order_number ?? `Order #${anchorId}`,
    date: first.document_date ?? sale.anchor.performed_at.slice(0, 10),
    client: sale.client,
    /* The supplier is the building the goods left, not a company-wide address.
       A blank one falls back to the shared settings, so this is safe on a site
       whose address nobody has filled in yet. */
    company: await companyDetails(first.warehouse_id),
    lines: docLines,
    splitPct: first.split_pct,
    note: first.sale_note,
    /* Summed across the sale's lines, not read off the anchor: freight belongs
       to the sale, and it is only stored on one line today because that is
       where the form writes it. Summing is right either way.

       A consignment prints no money at all — the price is not known yet, which
       is the whole nature of it — so a shipping charge has no column to sit in
       and no total to join. */
    shipping: consignment
      ? null
      : sale.lines.reduce((a, l) => a + Number(l.client_freight ?? 0), 0) || null,
  };

  const pdf = await buildPdf(input);
  const label = (input.orderNumber || `sale-${anchorId}`)
    .replace(/[^A-Za-z0-9#\- ]/g, "").trim() || `sale-${anchorId}`;
  const filename = `${label}.pdf`;
  const up = await uploadFile(
    new File([new Uint8Array(pdf)], filename, { type: "application/pdf" }),
    "documents"
  );
  if ("error" in up) return { error: up.error };

  const conn = await db();
  let newId = 0;
  await conn.tx(async (t) => {
    /* Archive rather than delete. The client sees one current document; what it
       replaced is still there for whoever asks why the numbers moved. */
    await t.run(
      `UPDATE invoice_files SET archived_at = ?
        WHERE generated = 1 AND archived_at IS NULL AND bulk_move_id IN (
          SELECT id FROM bulk_moves WHERE buyer_id = ? AND performed_at = ?)`,
      [nowIso(), sale.anchor.buyer_id, sale.anchor.performed_at]
    );
    await t.run(
      `INSERT INTO invoice_files
         (bulk_move_id, storage_path, filename, content_type, size_bytes,
          uploaded_by, uploaded_at, generated)
       VALUES (?, ?, ?, 'application/pdf', ?, ?, ?, 1)`,
      [sale.fileLine, up.path, filename, pdf.length, employeeId, nowIso()]
    );
    const row = await t.get<{ id: number }>(
      "SELECT id FROM invoice_files ORDER BY id DESC LIMIT 1"
    );
    newId = row?.id ?? 0;
  });
  return { id: newId };
}

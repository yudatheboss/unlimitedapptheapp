import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { canSeeFinance, requireView } from "@/lib/auth";
import { companyDetails, type DocLine } from "@/lib/document";
import { buildPdf } from "@/lib/pdf";
import type { Buyer, DealKind } from "@/lib/types";

/**
 * The document for one client sale, built on demand.
 *
 * Nothing is stored: the deal already holds every fact the paper needs, so
 * generating it fresh means a corrected address or a fixed price is right on the
 * next print rather than frozen into a file nobody can edit.
 *
 * A sale is several `bulk_moves` sharing a moment, so any line of it resolves to
 * the whole document.
 */
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const me = await requireView();
  if (!canSeeFinance(me)) {
    return new NextResponse("Not permitted", { status: 403 });
  }
  const { id } = await params;
  const conn = await db();

  const anchor = await conn.get<{ buyer_id: number; performed_at: string }>(
    "SELECT buyer_id, performed_at FROM bulk_moves WHERE id = ?",
    [Number(id)]
  );
  if (!anchor) return new NextResponse("No such sale", { status: 404 });

  const lines = await conn.all<{
    model_number: string; item_name: string | null; quantity: number; sale_price: number;
    deal_kind: DealKind; order_number: string | null; document_date: string | null;
    split_pct: number | null; sale_note: string | null;
  }>(
    `SELECT m.model_number, c.item_name, m.quantity, m.sale_price, m.deal_kind,
            m.order_number, m.document_date, m.split_pct, m.sale_note
       FROM bulk_moves m LEFT JOIN catalog c ON c.model_number = m.model_number
      WHERE m.buyer_id = ? AND m.performed_at = ? ORDER BY m.id`,
    [anchor.buyer_id, anchor.performed_at]
  );
  if (lines.length === 0) return new NextResponse("No such sale", { status: 404 });

  const client = await conn.get<Buyer>("SELECT * FROM buyers WHERE id = ?", [anchor.buyer_id]);
  if (!client) return new NextResponse("No such client", { status: 404 });

  const first = lines[0];
  const docLines: DocLine[] = lines.map((l) => ({
    item: l.item_name ?? l.model_number,
    model: l.model_number,
    qty: l.quantity,
    unitPrice: first.deal_kind === "consignment" ? null : Number(l.sale_price),
  }));

  const pdf = await buildPdf({
    kind: first.deal_kind ?? "sale",
    orderNumber: first.order_number ?? `Order #${id}`,
    date: first.document_date ?? anchor.performed_at.slice(0, 10),
    client,
    company: await companyDetails(),
    lines: docLines,
    splitPct: first.split_pct,
    note: first.sale_note,
  });

  const label = (first.order_number ?? `sale-${id}`).replace(/[^A-Za-z0-9#—\- ]/g, "").trim();
  return new NextResponse(new Uint8Array(pdf), {
    headers: {
      "Content-Type": "application/pdf",
      /* inline, so a click opens it in the viewer rather than dropping a file in
         Downloads that somebody then has to find. Save is one more click. */
      "Content-Disposition": `inline; filename="${label || "document"}.pdf"`,
      "Cache-Control": "no-store",
    },
  });
}

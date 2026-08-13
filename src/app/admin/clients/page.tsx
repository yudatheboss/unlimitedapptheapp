import Link from "next/link";
import { canSeeFinance, canWrite, requireView } from "@/lib/auth";
import { db } from "@/lib/db";
import { clientTotals } from "@/lib/metrics";
import { fmtDateTime, money2 } from "@/lib/format";
import { STOCK_POOLS } from "@/lib/types";
import { Card, inputCls, tdCls, thCls } from "@/components/ui";
import { createClientAction, regenerateDocumentAction } from "./actions";
import ClientMoveForm from "./ClientMoveForm";
import { SubmitButton } from "@/components/SubmitButton";

export const dynamic = "force-dynamic";

export default async function ClientsPage({
  searchParams,
}: {
  searchParams: Promise<{
    error?: string; moved?: string; requested?: string; pool?: string; models?: string; onauction?: string;
  }>;
}) {
  const me = await requireView();
  const writable = canWrite(me);
  const showMoney = canSeeFinance(me); // managers see units moved to clients, never revenue/price
  const { error, moved, requested, pool, models, onauction } = await searchParams;
  const conn = await db();
  const totals = await clientTotals();
  // Everything a client could be sold, per model, split by which shelf it sits
  // on: working stock, or the salvage pile set aside to be sold whole. One query
  // so the form can switch shelves without another round trip.
  //
  // The technician's "For parts" pile is deliberately absent — those machines
  // are his to strip, not stock. It never reaches the form, so it cannot be sold.
  // Refurbished and new-in-box are counted apart: they are different products at
  // different prices, so they sell as separate lines rather than one blended
  // "available" number that hides what the client is actually getting.
  const sellableByModel = await conn.all<{
    model_number: string; item_name: string | null; avg_price: number; price_new: number;
    refurb: number; new_in_box: number; salvage: number;
  }>(
    `SELECT u.model_number, c.item_name,
            COALESCE(c.avg_price, 0) AS avg_price,
            COALESCE(c.price_new, c.avg_price, 0) AS price_new,
            SUM(CASE WHEN u.state = 'CLEANED' THEN 1 ELSE 0 END) AS refurb,
            SUM(CASE WHEN u.state = 'NEW' THEN 1 ELSE 0 END) AS new_in_box,
            SUM(CASE WHEN u.state = 'TRASH' AND u.disposition = 'salvage' THEN 1 ELSE 0 END) AS salvage
     FROM units u LEFT JOIN catalog c ON c.model_number = u.model_number
     WHERE u.track = 'main'
       AND (u.state IN ('CLEANED','NEW')
            OR (u.state = 'TRASH' AND u.disposition = 'salvage'))
     GROUP BY u.model_number, c.item_name, c.avg_price, c.price_new
     ORDER BY c.item_name, u.model_number`
  );
  /* Notes are written with the deal now, on `bulk_moves.sale_note`, and are
     printed on the document. The after-the-fact note box that used to live under
     each row is gone: a note added later is a note nobody can date to what was
     agreed, and it never reached the paperwork the client actually holds. */
  const moves = await conn.all<{
    id: number; client_name: string; item_name: string | null; model_number: string;
    quantity: number; sale_price: number; pool: string | null; admin_name: string; performed_at: string;
    invoice_id: number | null; our_freight: number | null; client_freight: number | null;
    deal_kind: string | null; order_number: string | null; split_pct: number | null;
    sale_note: string | null;
  }>(
    `SELECT m.id, m.model_number, m.quantity, m.sale_price, m.pool, m.performed_at,
            m.deal_kind, m.order_number, m.split_pct, m.sale_note,
            b.name AS client_name, c.item_name, e.name AS admin_name,
            /* The invoice is filed against the earliest line of a sale, so every
               line of that sale finds it by looking across the same moment. */
            (SELECT f.id FROM invoice_files f
               JOIN bulk_moves m2 ON m2.id = f.bulk_move_id
              WHERE m2.buyer_id = m.buyer_id AND m2.performed_at = m.performed_at
                AND f.archived_at IS NULL
              ORDER BY f.id LIMIT 1) AS invoice_id,
            /* Freight for THIS line. It used to sum across the whole sale —
               every line of a two-line sale then showed the sale's total, so
               $84 and $42 both read "$126" and the column appeared to say $252.
               A cost belongs to the line that incurred it; the sale's total is
               the column added up, which is what a total is for. */
            (SELECT COALESCE(SUM(x.amount), 0) FROM expenses x
              WHERE x.bulk_move_id = m.id) AS our_freight,
            m.client_freight AS client_freight
     FROM bulk_moves m
     JOIN buyers b ON b.id = m.buyer_id
     LEFT JOIN catalog c ON c.model_number = m.model_number
     JOIN employees e ON e.id = m.performed_by
     ORDER BY m.performed_at DESC LIMIT 50`
  );

  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-xl font-bold">Clients</h1>
      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          {error === "name" ? "Client name is required." : "Pick a client, a model and a positive quantity."}
        </div>
      )}
      {moved !== undefined && (
        <div
          className={`rounded-lg border px-3 py-2 text-sm ${
            Number(moved) < Number(requested)
              ? "border-amber-200 bg-amber-50 text-amber-800"
              : "border-emerald-200 bg-emerald-50 text-emerald-800"
          }`}
        >
          Shipped {moved} unit(s)
          {Number(models) > 1 && ` across ${models} models`} to the client
          {pool && pool !== "stock" && ` from ${STOCK_POOLS.find((p) => p.value === pool)?.label ?? pool}`}.{" "}
          {Number(moved) < Number(requested) &&
            `Only ${moved} were available on that shelf (${requested} requested).`}
          {Number(onauction) > 0 &&
            ` ${onauction} ${Number(onauction) === 1 ? "is" : "are"} on an eBay auction right now and cannot be sold twice — end the auction first, or ship what moved.`}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Units sent, running totals">
          <table className="w-full">
            <thead>
              <tr className="border-b border-slate-200">
                <th className={thCls}>Client</th>
                <th className={thCls}>Units</th>
                {showMoney && <th className={thCls}>Revenue</th>}
                {showMoney && <th className={thCls}>Net</th>}
                <th className={thCls}>Last move</th>
              </tr>
            </thead>
            <tbody>
              {totals.length === 0 && (
                <tr><td colSpan={showMoney ? 5 : 3} className={tdCls}>No clients yet.</td></tr>
              )}
              {totals.map((b) => (
                <tr key={b.id} className="border-b border-slate-100">
                  <td className={`${tdCls} font-medium`}>
                    <Link href={`/admin/clients/${b.id}`} className="text-sky-700 hover:underline">
                      {b.name}
                    </Link>
                  </td>
                  <td className={`${tdCls} font-bold`}>{b.units}</td>
                  {showMoney && (
                    <td className={`${tdCls} font-semibold text-slate-600`}>
                      {Number(b.revenue) > 0 ? money2(Number(b.revenue)) : "—"}
                    </td>
                  )}
                  {showMoney && (
                    /* Net carries the emphasis, revenue does not — the number
                       worth reading first is the one you keep. */
                    <td className={`${tdCls} font-bold text-emerald-700`}>
                      {Number(b.revenue) > 0 ? money2(Number(b.net)) : "—"}
                      {Number(b.freight) > 0 && (
                        <span className="ml-1 text-[11px] font-normal text-slate-400">
                          less {money2(Number(b.freight))} ship
                        </span>
                      )}
                    </td>
                  )}
                  <td className={`${tdCls} text-xs`}>{b.last_move ? fmtDateTime(b.last_move) : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {writable && (
          <form action={createClientAction} className="mt-4 flex gap-2 border-t border-slate-100 pt-4">
            <input name="name" placeholder="New client name" required className={inputCls} />
            <input name="notes" placeholder="Notes (e.g. consignment)" className={inputCls} />
            <SubmitButton pendingLabel="Adding…">Add</SubmitButton>
          </form>
          )}
        </Card>

        {writable && (
        <Card title="Sell to a client">
          <ClientMoveForm
            clients={totals.map((b) => ({ id: b.id, name: b.name }))}
            models={sellableByModel.map((m) => ({
              model_number: m.model_number,
              item_name: m.item_name,
              counts: {
                refurb: Number(m.refurb),
                new: Number(m.new_in_box),
                salvage: Number(m.salvage),
              },
              prices: { refurb: Number(m.avg_price), new: Number(m.price_new) },
            }))}
          />
        </Card>
        )}
      </div>

      <Card title="Move history">
        <table className="w-full">
          <thead>
            <tr className="border-b border-slate-200">
              <th className={thCls}>When</th>
              <th className={thCls}>Client</th>
              <th className={thCls}>Item</th>
              <th className={thCls}>Qty</th>
              {showMoney && <th className={thCls}>Price / unit</th>}
              {showMoney && <th className={thCls}>Total</th>}
              {showMoney && <th className={thCls}>Net</th>}
              <th className={thCls}>By</th>
            </tr>
          </thead>
          <tbody>
            {moves.length === 0 && <tr><td colSpan={showMoney ? 8 : 5} className={tdCls}>No bulk moves yet.</td></tr>}
            {moves.flatMap((m) => [
              <tr key={m.id} className="border-b border-slate-100">
                <td className={`${tdCls} text-xs`}>
                  {fmtDateTime(m.performed_at)}
                  {/* Money-blind roles do not see invoices anywhere else either,
                      and the download route enforces the same rule again. */}
                  {showMoney && m.invoice_id && (
                    <a
                      href={`/api/invoices/${m.invoice_id}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mt-0.5 block text-[11px] font-semibold text-sky-700 hover:underline"
                    >
                      Invoice
                    </a>
                  )}
                </td>
                <td className={tdCls}>{m.client_name}</td>
                <td className={tdCls}>
                  {/* Catalog names run to 90 characters. Left to flow they
                      wrapped mid-word and dragged the model number and the pool
                      badge onto lines of their own, so one sale read as three.
                      The name is clamped to two lines and the two labels are
                      kept on one row that cannot break inside itself. */}
                  <div className="max-w-[22rem]">
                    <div className="line-clamp-2 leading-snug" title={m.item_name ?? m.model_number}>
                      {m.item_name ?? m.model_number}
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
                      <span className="whitespace-nowrap font-mono text-[11px] text-slate-400">
                        {m.model_number}
                      </span>
                      {m.pool && m.pool !== "stock" && (
                        <span className="whitespace-nowrap rounded-full bg-violet-100 px-2 py-0.5 text-[10px] font-semibold text-violet-800">
                          {STOCK_POOLS.find((p) => p.value === m.pool)?.label ?? m.pool}
                        </span>
                      )}
                    </div>
                  </div>
                </td>
                <td className={`${tdCls} font-bold`}>
                  {m.quantity}
                  {showMoney && (Number(m.our_freight) > 0 || Number(m.client_freight) > 0) && (
                    <span
                      className="ml-2 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600"
                      title={
                        Number(m.our_freight) > 0
                          ? "Shipping you paid — filed as an expense against this sale"
                          : "Shipping the client paid — recorded, not counted as your cost"
                      }
                    >
                      {Number(m.our_freight) > 0
                        ? `ship ${money2(Number(m.our_freight))}`
                        : `ship ${money2(Number(m.client_freight))} · client`}
                    </span>
                  )}
                </td>
                {showMoney && <td className={tdCls}>{Number(m.sale_price) > 0 ? money2(Number(m.sale_price)) : "—"}</td>}
                {showMoney && (
                  <td className={`${tdCls} font-semibold`}>
                    {Number(m.sale_price) > 0 ? money2(Number(m.sale_price) * m.quantity) : "—"}
                  </td>
                )}
                {showMoney && (
                  /* What the sale is actually worth: the gross less the freight
                     we paid. Money the client paid for shipping is not ours and
                     is not subtracted — it never was our cost. */
                  <td className={`${tdCls} font-bold`}>
                    {Number(m.sale_price) > 0 ? (
                      <>
                        <span className="text-emerald-700">
                          {money2(Number(m.sale_price) * m.quantity - Number(m.our_freight ?? 0))}
                        </span>
                        {Number(m.our_freight) > 0 && (
                          <span className="ml-1 text-[11px] font-normal text-slate-400">
                            less {money2(Number(m.our_freight))} ship
                          </span>
                        )}
                      </>
                    ) : "—"}
                  </td>
                )}
                <td className={tdCls}>{m.admin_name}</td>
              </tr>,
              /* The paperwork for this line's sale, generated on demand. */
              showMoney && (
                <tr key={`${m.id}-doc`} className="border-b border-slate-100">
                  <td colSpan={8} className="px-3 pb-2 pt-0">
                    <div className="flex flex-wrap items-center gap-3">
                      <a
                        href={`/api/sale-document/${m.id}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-[11px] font-semibold text-sky-700 hover:underline"
                      >
                        {m.deal_kind === "consignment" ? "Consignment agreement" : "Invoice"} →
                      </a>
                      {m.order_number && (
                        <span className="text-[11px] text-slate-400">{m.order_number}</span>
                      )}
                      {m.deal_kind === "consignment" && (
                        <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-800">
                          {m.split_pct ?? 50}/{100 - (m.split_pct ?? 50)} SPLIT
                        </span>
                      )}
                      {m.sale_note && (
                        <span className="text-[11px] italic text-slate-500">{m.sale_note}</span>
                      )}
                      {writable && (
                        /* Replaces rather than adds. A typo spotted before
                           sending is a correction, not a second document — the
                           one it replaces is archived, never deleted. */
                        <form action={regenerateDocumentAction} className="inline">
                          <input type="hidden" name="bulk_move_id" value={m.id} />
                          <button className="text-[11px] font-semibold text-slate-400 hover:text-slate-700 hover:underline">
                            Regenerate
                          </button>
                        </form>
                      )}
                    </div>
                  </td>
                </tr>
              ),
            ])}
          </tbody>
        </table>
      </Card>
    </div>
  );
}

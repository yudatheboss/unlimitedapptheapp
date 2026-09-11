import Link from "next/link";
import { OrderManifest } from "./OrderManifest";
import { canSeeFinance, canWrite, requireView } from "@/lib/auth";
import { db } from "@/lib/db";
import { clientTotals } from "@/lib/metrics";
import { currentWarehouse, currentView } from "@/lib/warehouse";
import { fmtDateTime, money2 } from "@/lib/format";
import { STOCK_POOLS } from "@/lib/types";
import { inputCls, tdCls, thCls } from "@/components/ui";
import { createClientAction } from "./actions";
import ClientMoveForm from "./ClientMoveForm";
import { SubmitButton } from "@/components/SubmitButton";

export const dynamic = "force-dynamic";

/* The `pane` utility, not `Card`. Owner, 10 Sep 2026: *"I want all white panes on
   white background to be the colour blue, for contrast."* `Card` still paints
   `bg-white`, which on the new blue ground is the exact thing he was pointing at,
   so the two panes here are drawn directly. */
const paneTitle = "mb-3 text-sm font-semibold uppercase tracking-wide text-slate-500";
/* A table header as a band rather than a rule: the header is read once and the
   rows are read all day, so the header should not be the heaviest line on the
   pane. `bg-app` is the page's own ground, so this adds no new colour. */
const theadRow = "border-b border-pane-edge bg-app/70";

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
  const here = await currentWarehouse(me);
  /* **`scope` is the building this page is READING, and 0 means all of them.**
     `here` stays the real building for anything that has to name one. */
  const whView = await currentView(me);
  const scope = whView.all ? 0 : here.id;
  const totals = await clientTotals(scope);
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
    // scope-ok: filters on u.warehouse_id = ? a few lines down.
    `SELECT u.model_number, c.item_name,
            COALESCE(c.avg_price, 0) AS avg_price,
            COALESCE(c.price_new, c.avg_price, 0) AS price_new,
            SUM(CASE WHEN u.state = 'CLEANED' THEN 1 ELSE 0 END) AS refurb,
            SUM(CASE WHEN u.state = 'NEW' THEN 1 ELSE 0 END) AS new_in_box,
            SUM(CASE WHEN u.state = 'TRASH' AND u.disposition = 'salvage' THEN 1 ELSE 0 END) AS salvage
     FROM units u LEFT JOIN catalog c ON c.model_number = u.model_number
     WHERE u.track = 'main' AND u.warehouse_id = ?
       AND (u.state IN ('CLEANED','NEW')
            OR (u.state = 'TRASH' AND u.disposition = 'salvage'))
     GROUP BY u.model_number, c.item_name, c.avg_price, c.price_new
     ORDER BY c.item_name, u.model_number`,
    [scope]
  );
  /* Notes are written with the deal now, on `bulk_moves.sale_note`, and are
     printed on the document. The after-the-fact note box that used to live under
     each row is gone: a note added later is a note nobody can date to what was
     agreed, and it never reached the paperwork the client actually holds. */
  const moves = await conn.all<{
    id: number; client_name: string; item_name: string | null; model_number: string;
    quantity: number; sale_price: number; pool: string | null; admin_name: string; performed_at: string;
    buyer_id: number; manifest_id: number | null; manifest_name: string | null;
    our_freight: number | null; client_freight: number | null;
    deal_kind: string | null; order_number: string | null; split_pct: number | null;
    sale_note: string | null;
  }>(
    `SELECT m.id, m.model_number, m.quantity, m.sale_price, m.pool, m.performed_at,
            m.deal_kind, m.order_number, m.split_pct, m.sale_note, m.buyer_id,
            b.name AS client_name, c.item_name, e.name AS admin_name,
            /* v72 — the second document on a sale. The invoice says what was
               sold and for how much; the manifest says which pallet each machine
               went on. Filed against the earliest line of the sale, the same rule
               the invoice follows, so every line of that sale finds it by looking
               across the same moment. Scoped by the outer query, which filters
               m.warehouse_id; m2 is the same sale, reached by client and moment.

               doc_type is what tells them apart. Before it existed, a sale could
               hold one uploaded document and a second would have been
               indistinguishable from the first.

               No backticks and no apostrophes in this comment. Backticks end the
               template literal, and scope-audit treats an apostrophe as a string
               delimiter and stops examining every query in the file. Both have
               bitten today. */
            (SELECT f.id FROM invoice_files f
               JOIN bulk_moves m2 ON m2.id = f.bulk_move_id
              WHERE m2.buyer_id = m.buyer_id AND m2.performed_at = m.performed_at
                AND f.archived_at IS NULL AND f.doc_type = 'manifest'
              ORDER BY f.id LIMIT 1) AS manifest_id,
            (SELECT f.filename FROM invoice_files f
               JOIN bulk_moves m2 ON m2.id = f.bulk_move_id
              WHERE m2.buyer_id = m.buyer_id AND m2.performed_at = m.performed_at
                AND f.archived_at IS NULL AND f.doc_type = 'manifest'
              ORDER BY f.id LIMIT 1) AS manifest_name,
            /* Freight for THIS line. It used to sum across the whole sale —
               every line of a two-line sale then showed the sale's total, so
               $84 and $42 both read "$126" and the column appeared to say $252.
               A cost belongs to the line that incurred it; the sale's total is
               the column added up, which is what a total is for. */
            (SELECT COALESCE(SUM(x.amount), 0) FROM expenses x
              WHERE x.bulk_move_id = m.id) AS our_freight,
            m.client_freight AS client_freight
     FROM bulk_moves m
     /* The client is not filtered: the same company buys from both docks. What
        belongs to a building is the SALE, so the history narrows on the move's
        own warehouse_id. New York shows New York's orders against the same
        names instead of showing nothing at all. */
     JOIN buyers b ON b.id = m.buyer_id
     LEFT JOIN catalog c ON c.model_number = m.model_number
     JOIN employees e ON e.id = m.performed_by
     WHERE m.warehouse_id = COALESCE(NULLIF(?,0), m.warehouse_id)
     ORDER BY m.performed_at DESC LIMIT 50`,
    [scope]
  );

  /* A sale is several `bulk_moves` sharing a client and a moment — the composer
     writes one line per model. The page used to render one row per line, so a
     nine-model consignment read as nine separate orders and carried nine copies
     of the same document link. They are grouped back into the one order they
     always were: the lines are the order's contents, not orders of their own. */
  type Move = (typeof moves)[number];
  const orders: { key: string; head: Move; lines: Move[] }[] = [];
  {
    const seen = new Map<string, { key: string; head: Move; lines: Move[] }>();
    for (const m of moves) {
      const key = `${m.client_name}|${m.performed_at}`;
      const hit = seen.get(key);
      if (hit) hit.lines.push(m);
      else { const o = { key, head: m, lines: [m] }; seen.set(key, o); orders.push(o); }
    }
  }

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
        <section className="pane p-4">
          <h2 className={paneTitle}>Units sent, running totals</h2>
          <div className="overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr className={theadRow}>
                <th className={thCls}>Client</th>
                <th className={`${thCls} text-right`}>Units</th>
                {showMoney && <th className={`${thCls} text-right`}>Revenue</th>}
                {showMoney && <th className={`${thCls} text-right`}>Net</th>}
                <th className={thCls}>Last move</th>
              </tr>
            </thead>
            <tbody>
              {totals.length === 0 && (
                <tr>
                  <td colSpan={showMoney ? 5 : 3} className="px-3 py-8 text-center text-sm text-slate-500">
                    No clients yet. Add one below, then sell to them from the pane beside this.
                  </td>
                </tr>
              )}
              {totals.map((b) => (
                <tr key={b.id} className="border-b border-slate-100 hover:bg-sky-50/60">
                  <td className={`${tdCls} font-medium`}>
                    <Link href={`/admin/clients/${b.id}`} className="press text-sky-700 hover:underline">
                      {b.name}
                    </Link>
                  </td>
                  <td className={`${tdCls} text-right font-bold tabular-nums`}>{b.units}</td>
                  {showMoney && (
                    <td className={`${tdCls} text-right font-semibold tabular-nums text-slate-600`}>
                      {Number(b.revenue) > 0 ? money2(Number(b.revenue)) : "—"}
                      {Number(b.consigned_units) > 0 && (
                        <span className="ml-1 block text-[11px] font-medium text-amber-700">
                          + {Number(b.consigned_units)} on consignment
                        </span>
                      )}
                    </td>
                  )}
                  {showMoney && (
                    /* Net carries the emphasis, revenue does not — the number
                       worth reading first is the one you keep. */
                    <td className={`${tdCls} text-right font-bold tabular-nums text-emerald-700`}>
                      {Number(b.revenue) > 0 ? money2(Number(b.net)) : "—"}
                      {Number(b.freight) > 0 && (
                        <span className="ml-1 text-[11px] font-normal text-slate-400">
                          less {money2(Number(b.freight))} ship
                        </span>
                      )}
                    </td>
                  )}
                  <td className={`${tdCls} text-xs tabular-nums`}>{b.last_move ? fmtDateTime(b.last_move) : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
          {writable && (
          <form action={createClientAction} className="mt-4 flex flex-wrap gap-2 border-t border-pane-edge pt-4">
            <input name="name" placeholder="New client name" required className={`${inputCls} min-w-0 flex-1`} />
            <input name="notes" placeholder="Notes (e.g. consignment)" className={`${inputCls} min-w-0 flex-1`} />
            <SubmitButton pendingLabel="Adding…">Add</SubmitButton>
          </form>
          )}
        </section>

        {writable && (
        <section className="pane p-4">
          <h2 className={paneTitle}>Sell to a client</h2>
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
        </section>
        )}
      </div>

      <section className="pane p-4">
        <h2 className={paneTitle}>Move history</h2>
        <div className="overflow-x-auto">
        <table className="w-full">
          <thead>
            <tr className={theadRow}>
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
            {orders.length === 0 && (
              <tr>
                <td colSpan={showMoney ? 8 : 5} className="px-3 py-8 text-center text-sm text-slate-500">
                  No client sales yet. Use Sell to a client above and the order will land here.
                </td>
              </tr>
            )}
            {orders.flatMap((o) => {
              const consignment = o.head.deal_kind === "consignment";
              const gross = o.lines.reduce((a, l) => a + Number(l.sale_price) * l.quantity, 0);
              const freight = o.lines.reduce((a, l) => a + Number(l.our_freight ?? 0), 0);
              const clientFreight = o.lines.reduce((a, l) => a + Number(l.client_freight ?? 0), 0);
              const units = o.lines.reduce((a, l) => a + l.quantity, 0);
              return [
                /* One header per order: who, when, which paperwork, what it came to. */
                <tr key={`${o.key}-head`} className="border-t border-pane-edge bg-app/50 hover:bg-sky-50/60">
                  <td className={`${tdCls} text-xs align-top`}>{fmtDateTime(o.head.performed_at)}</td>
                  <td className={`${tdCls} font-semibold align-top`}>{o.head.client_name}</td>
                  <td className={tdCls} colSpan={showMoney ? 4 : 1}>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${consignment ? "bg-amber-100 text-amber-800" : "bg-emerald-100 text-emerald-800"}`}>
                        {consignment ? `CONSIGNMENT ${o.head.split_pct ?? 50}/${100 - (o.head.split_pct ?? 50)}` : "SALE"}
                      </span>
                      {o.head.order_number && <span className="text-xs font-medium text-slate-600">{o.head.order_number}</span>}
                      <span className="text-[11px] text-slate-400">{o.lines.length} model{o.lines.length === 1 ? "" : "s"} · {units} machines</span>
                      {showMoney && (
                        <a href={`/api/sale-document/${o.head.id}`} target="_blank" rel="noopener noreferrer"
                           className="press text-[11px] font-semibold text-sky-700 hover:underline">
                          {consignment ? "Consignment agreement" : "Invoice"} →
                        </a>
                      )}
                      {/* The second PDF. Beside the invoice because they are two
                          answers about one order, not two places to look. */}
                      {showMoney && (
                        <OrderManifest
                          buyerId={o.head.buyer_id}
                          performedAt={o.head.performed_at}
                          manifestId={o.head.manifest_id}
                          manifestName={o.head.manifest_name}
                        />
                      )}
                      {showMoney && (freight > 0 || clientFreight > 0) && (
                        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600"
                              title={freight > 0 ? "Shipping you paid — filed as an expense against this sale" : "Shipping the client paid — recorded, not counted as your cost"}>
                          {freight > 0 ? `ship ${money2(freight)}` : `ship ${money2(clientFreight)} · client`}
                        </span>
                      )}
                      {o.head.sale_note && <span className="text-[11px] italic text-slate-500">{o.head.sale_note}</span>}
                    </div>
                  </td>
                  {showMoney && (
                    /* A consignment has not earned anything yet. The client sells
                       it first, and the split is settled after that — so a total
                       here would be a number we have not been paid and may never
                       be. It is filled in when the settlement is known. */
                    <td className={`${tdCls} text-right font-bold align-top`}>
                      {consignment
                        ? <span className="text-[11px] font-medium text-amber-700">settles when sold</span>
                        : <span className="text-emerald-700">{money2(gross - freight)}</span>}
                    </td>
                  )}
                  <td className={`${tdCls} text-xs align-top`}>{o.head.admin_name}</td>
                </tr>,
                /* The model lines used to be listed under each order. They are already
                   summed in the header — "9 models · 535 machines" — and spelled out in
                   full on the invoice or the consignment agreement, which is one click
                   away. Repeating them here filled the page with rows nobody reads and
                   made two orders look like eleven. */
              ];
            })}
          </tbody>
        </table>
        </div>
      </section>
    </div>
  );
}

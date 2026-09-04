import Link from "next/link";
import { notFound } from "next/navigation";
import { canWrite, requireFinanceView } from "@/lib/auth";
import { currentWarehouse, currentView } from "@/lib/warehouse";
import { Card, backCls, inputCls } from "@/components/ui";
import { SubmitButton } from "@/components/SubmitButton";
import { money } from "@/lib/format";
import { db } from "@/lib/db";
import { consignmentSeller, listProviders } from "@/lib/consignment";
import { dealBook, ownersFor } from "@/lib/consignment-owners";
import { OwnersEditor } from "../../placements/[id]/OwnersEditor";
import { assignInvoiceAction, setFreightAction, updateDealAction } from "../../actions";

export const dynamic = "force-dynamic";

const count = (n: number) => n.toLocaleString("en-US");
const COLOURS = ["#0f6b5c", "#4a5b74", "#8a6a1f", "#7d4a63", "#3d6b8a", "#6b6b3d", "#8a4a3a"];

/**
 * One deal: the agreement, not the shipment.
 *
 * **Everything about a deal is edited here, and that is the point.** Owner,
 * 3 Sep 2026: *"How do I edit the deal ownership percentage? How do I edit the
 * total deal size? There's a lot of things that you just left me to figure
 * out."* Fair — the split was buried on an invoice page and the size could not
 * be edited at all, because it was only ever derived from line costs that most
 * consignment invoices do not carry.
 *
 * Four things, top to bottom, in the order somebody sets a deal up:
 *
 * 1. **What it is called and what it is worth.** The name is how you find it
 *    again; the size is the total the percentages divide, and it is only typed
 *    when the invoices cannot answer it.
 * 2. **Who owns it**, by money or by percentage.
 * 3. **Which invoices are in it** — *"apply the first 11 invoices to one VIP
 *    deal"* — added and removed here, not on each invoice one at a time.
 * 4. **What it has done**: sent, sold, gross, what is left to divide, and each
 *    party's share of it — the seller included, because the seller is a party.
 */
export default async function DealPage({ params }: { params: Promise<{ id: string }> }) {
  const me = await requireFinanceView();
  const writable = canWrite(me);
  const { id: rawId } = await params;
  const id = Number(rawId);
  if (!id) notFound();

  const here = await currentWarehouse(me);
  const whView = await currentView(me);
  const scope = whView.all ? 0 : here.id;

  const conn = await db();
  const deal = await conn.get<{ id: number; name: string; note: string | null; size: number | null }>(
    `SELECT id, name, note, size FROM consignment_deals
      WHERE id = ? AND warehouse_id = COALESCE(NULLIF(?,0), warehouse_id)`,
    [id, scope]
  );
  if (!deal) notFound();

  const seller = await consignmentSeller();
  const row = seller ? (await dealBook(scope, seller.id)).find((d) => d.placementId === id) ?? null : null;
  const owners = await ownersFor(id);
  /* Every party can hold a stake, the seller included: they hold one on every
     deal. This is the one list where the seller belongs. */
  const providers = await listProviders();

  /* Invoices that could join this deal: anything in the book not already in
     another one. An invoice belongs to exactly one agreement. */
  const free = await conn.all<{ id: number; label: string; placedOn: string }>(
    `SELECT p.id, COALESCE(p.order_number, 'Invoice ' || p.id) AS label,
            p.placed_on AS "placedOn"
       FROM consignment_placements p
      WHERE p.warehouse_id = COALESCE(NULLIF(?,0), p.warehouse_id)
        AND (p.deal_id IS NULL OR p.deal_id <> ?)
      ORDER BY p.placed_on DESC, p.id DESC`,
    [scope, id]
  );

  const slices = (row?.slices ?? []).filter((s) => s.pct > 0);
  const sliceTotal = slices.reduce((a, s) => a + s.pct, 0) || 100;

  return (
    <div className="flex flex-col gap-5">
      <div>
        <Link href="/admin/consignment/deals" className={backCls}>← Deals</Link>
        <h1 className="text-xl font-bold">{deal.name}</h1>
        <p className="mt-1 text-sm text-slate-500">
          {count(row?.invoices.length ?? 0)} invoice{(row?.invoices.length ?? 0) === 1 ? "" : "s"}
          {deal.size != null ? ` · ${money(deal.size)}` : " · no cost recorded"}
        </p>
      </div>

      {/* ---- what it has done ---- */}
      {row && (
        <section className="rounded-xl border border-slate-200 bg-white shadow-sm">
          <div className="flex flex-wrap items-baseline gap-x-10 gap-y-4 px-4 py-4 tabular-nums">
            {[
              { label: "Sent", value: `${count(row.placedUnits)}${row.placedPods > 0 ? ` + ${count(row.placedPods)} pods` : ""}` },
              { label: "Sold", value: `${count(row.soldUnits)}${row.soldPods > 0 ? ` + ${count(row.soldPods)} pods` : ""}` },
              /* No "seller kept" line any more: the seller is one of the
                 parties listed underneath, so it would be the same figure
                 twice under two different names. */
              { label: "Gross", value: money(row.gross) },
            ].map((f) => (
              <div key={f.label}>
                <div className="text-[11px] uppercase tracking-wide text-slate-400">{f.label}</div>
                <div className="text-xl font-semibold text-slate-900">{f.value}</div>
              </div>
            ))}
            <div className="ml-auto">
              {/* **The headline is what was handed out, not the pool.** The
                  base price comes back on top of the pool, so a headline of
                  just the pool was smaller than the party rows beneath it —
                  $80,090 over rows totalling $113,712, which reads as a
                  mistake. */}
              <div className="text-[11px] uppercase tracking-wide text-slate-400">Shared out</div>
              <div className="text-[2rem] font-bold leading-none text-slate-900">
                {money(row.pool + row.recoveredCost)}
              </div>
              {row.recoveredCost > 0 && (
                <div className="mt-1 text-[11px] text-slate-400">
                  {money(row.recoveredCost)} of it is base price coming back
                </div>
              )}
            </div>
          </div>
          {/* ---- where the money went, every step named ----
              Owner, 4 Sep 2026: *"It says $403 on the shoes. I don't know where
              that is coming from. I don't know what the fuck is going on."*
              $7,000 of freight was taking an $8,038 sale down to $413 and no
              screen mentioned it. **A figure nobody can trace back is worth less
              than no figure**, so every deduction is a row now, and each one
              says where it came from. */}
          <dl className="border-t border-slate-100 px-4 py-3">
            {[
              { label: "What sold", sub: "gross on the settlements", value: row.gross, sign: 1 },
              row.refunds > 0.005 && {
                label: "Refunds",
                sub: "this deal's share of the settlement's refunds",
                value: -row.refunds, sign: -1,
              },
              row.platformFee > 0.005 && {
                label: "Platform fee",
                sub: "on the invoices that carry one",
                value: -row.platformFee, sign: -1,
              },
              row.freight > 0.005 && {
                label: "Freight",
                sub: "set on the invoice, taken out before anybody's share",
                value: -row.freight, sign: -1,
              },
              row.recoveredCost > 0.005 && {
                label: "Base price back",
                sub: "returned to whoever bought the goods, before the split",
                value: row.recoveredCost, sign: 1,
              },
            ]
              .filter((r): r is Exclude<typeof r, false> => Boolean(r))
              .map((r) => (
                <div
                  key={r.label}
                  className="flex flex-wrap items-baseline justify-between gap-x-4 border-b border-slate-100 py-1.5 last:border-0"
                >
                  <dt className="text-sm text-slate-700">
                    <span className="font-medium">{r.label}</span>
                    <span className="ml-2 text-[11px] text-slate-400">{r.sub}</span>
                  </dt>
                  <dd
                    className={`tabular-nums text-sm font-semibold ${
                      r.sign < 0 ? "text-amber-700" : "text-slate-900"
                    }`}
                  >
                    {r.sign < 0 ? `−${money(Math.abs(r.value))}` : money(r.value)}
                  </dd>
                </div>
              ))}
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 pt-2">
              <dt className="text-sm font-semibold text-slate-900">Shared out</dt>
              <dd className="tabular-nums text-base font-bold text-slate-900">
                {money(row.pool + row.recoveredCost)}
              </dd>
            </div>
          </dl>

          {slices.length > 0 && (
            <div className="border-t border-slate-100 px-4 py-3">
              <div className="flex h-6 w-full overflow-hidden rounded-md border border-slate-200">
                {slices.map((s, i) => (
                  <div
                    key={s.providerId}
                    style={{ width: `${(s.pct / sliceTotal) * 100}%`, background: COLOURS[i % COLOURS.length] }}
                    title={`${s.name} — ${s.pct.toFixed(2)}%`}
                    className="flex items-center justify-center"
                  >
                    {s.pct >= 14 && (
                      <span className="truncate px-1 text-[10px] font-semibold text-white">{s.pct.toFixed(0)}%</span>
                    )}
                  </div>
                ))}
              </div>
              <ul className="mt-2 flex flex-col divide-y divide-slate-100">
                {slices.map((s, i) => (
                  <li key={s.providerId} className="flex flex-wrap items-baseline gap-x-3 py-1.5 text-sm">
                    <span aria-hidden className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: COLOURS[i % COLOURS.length] }} />
                    <Link href={`/admin/consignment/providers/${s.providerId}`} className="font-medium text-slate-800 hover:underline">
                      {s.name}
                    </Link>
                    <span className="text-xs tabular-nums text-slate-500">{s.pct.toFixed(2)}%</span>
                    {s.invested != null && s.invested > 0 && (
                      <span className="text-xs tabular-nums text-slate-400">{money(s.invested)} in</span>
                    )}
                    <span className="ml-auto font-semibold tabular-nums text-slate-900">
                      {money(row.earned.find((e) => e.providerId === s.providerId)?.amount ?? 0)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      )}

      {/* ---- 1. name and size ---- */}
      {writable && (
        <Card title="The deal itself">
          <form action={updateDealAction} className="flex flex-wrap items-end gap-2">
            <input type="hidden" name="deal_id" value={deal.id} />
            <label className="flex min-w-0 flex-1 flex-col gap-1">
              <span className="text-xs font-medium text-slate-500">Name</span>
              <input name="name" defaultValue={deal.name} required className={inputCls} />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-slate-500">Total worth</span>
              <input
                name="size" type="number" min="0" step="0.01" inputMode="decimal"
                defaultValue={deal.size ?? ""}
                placeholder="none"
                className={`${inputCls} w-36 tabular-nums`}
              />
            </label>
            <label className="flex min-w-0 flex-1 flex-col gap-1">
              <span className="text-xs font-medium text-slate-500">Note</span>
              <input name="note" defaultValue={deal.note ?? ""} className={inputCls} />
            </label>
            <SubmitButton pendingLabel="Saving…">Save</SubmitButton>
          </form>
          {/* **Nothing is inferred here any more.** It used to add up the cost
              on the invoice lines, which produced $44,033 for a deal that has
              no cost at all — a partial sum of 46 of 90 lines dressed up as the
              price of the goods. A consignment line's cost is a figure on
              paperwork, not what a deal was bought for. */}
          <p className="mt-2 text-xs text-slate-500">
            Leave the cost empty when there is not one. Most deals of our own product have none, and a
            figure that was added up from somewhere is worse than a blank.
          </p>
        </Card>
      )}

      {/* ---- 2. who owns it ---- */}
      <Card title="Who owns it">
        <OwnersEditor
          placementId={deal.id}
          providers={providers.map((p) => ({ id: p.id, name: p.name, is_us: p.is_us }))}
          initial={owners.map((o) => ({
            providerId: o.provider_id,
            pct: Number(o.pct),
            invested: o.invested === null ? null : Number(o.invested),
            note: o.note,
          }))}
          dealCost={row?.cost ?? null}
          canEdit={writable}
        />
      </Card>

      {/* ---- 3. which invoices are in it ---- */}
      <Card title="Invoices in this deal">
        {(row?.invoices.length ?? 0) === 0 ? (
          <p className="text-sm text-slate-500">No invoices yet.</p>
        ) : (
          <ul className="flex flex-col divide-y divide-slate-100">
            {row!.invoices.map((i) => (
              <li key={i.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-2 py-2 text-sm">
                <Link href={`/admin/consignment/placements/${i.id}`} className="font-medium text-sky-700 hover:underline">
                  {i.label}
                </Link>
                <span className="text-xs tabular-nums text-slate-400">{i.placedOn}</span>
                {/* **Freight, where its effect is felt.** It comes out before
                    anybody's share, so an invoice carrying a large one can take
                    a whole sale — and it was previously set once on the upload
                    form and then neither shown nor changeable. */}
                {writable && (
                  <form action={setFreightAction} className="flex flex-wrap items-center gap-1.5">
                    <input type="hidden" name="placement_id" value={i.id} />
                    <span className="text-[11px] text-slate-400">freight</span>
                    <input
                      name="freight" type="number" min="0" step="0.01" inputMode="decimal"
                      defaultValue={i.freight ?? ""}
                      placeholder="none"
                      className={`${inputCls} w-24 py-1 text-xs tabular-nums`}
                    />
                    <label className="flex items-center gap-1 text-[11px] text-slate-500">
                      <input
                        type="checkbox" name="freight_from_pool"
                        defaultChecked={i.freightFromPool}
                        className="h-3 w-3"
                      />
                      everybody shares it
                    </label>
                    <SubmitButton pendingLabel="…">Save</SubmitButton>
                  </form>
                )}
                {writable && (
                  <form action={assignInvoiceAction} className="ml-auto">
                    <input type="hidden" name="placement_id" value={i.id} />
                    <input type="hidden" name="deal_id" value="" />
                    <button
                      type="submit"
                      className="rounded-lg border border-slate-300 px-2 py-1 text-xs font-semibold text-slate-500 hover:border-rose-300 hover:bg-rose-50 hover:text-rose-600"
                    >
                      Take out
                    </button>
                  </form>
                )}
              </li>
            ))}
          </ul>
        )}

        {writable && free.length > 0 && (
          <form action={assignInvoiceAction} className="mt-3 flex flex-wrap items-end gap-2">
            <input type="hidden" name="deal_id" value={deal.id} />
            <label className="flex min-w-0 flex-1 flex-col gap-1">
              <span className="text-xs font-medium text-slate-500">Add an invoice</span>
              <select name="placement_id" className={inputCls}>
                {free.map((f) => (
                  <option key={f.id} value={f.id}>{f.label} · {f.placedOn}</option>
                ))}
              </select>
            </label>
            <SubmitButton pendingLabel="Adding…">Add</SubmitButton>
          </form>
        )}
      </Card>
    </div>
  );
}

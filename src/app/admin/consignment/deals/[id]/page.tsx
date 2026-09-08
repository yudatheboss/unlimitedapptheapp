import Link from "next/link";
import { notFound } from "next/navigation";
import { canWrite, requireFinanceView } from "@/lib/auth";
import { currentWarehouse, currentView } from "@/lib/warehouse";
import { backCls, inputCls } from "@/components/ui";
import { SubmitButton } from "@/components/SubmitButton";
import { Donut, type Slice } from "@/components/Donut";
import { DocumentViewer, type ViewerFile } from "@/components/DocumentViewer";
import { money } from "@/lib/format";
import { db } from "@/lib/db";
import { consignmentSeller, dealSales, DOC_LABEL, filesFor, listProviders } from "@/lib/consignment";
import { dealBook, ownersFor } from "@/lib/consignment-owners";
import { OwnersEditor } from "../../placements/[id]/OwnersEditor";
import { assignInvoiceAction, setFreightAction, updateDealAction } from "../../actions";

export const dynamic = "force-dynamic";

const count = (n: number) => n.toLocaleString("en-US");

/**
 * One deal, whole, on one page.
 *
 * **Everything is here because a deal is one thing.** Owner, 4 Sep 2026: *"It's
 * extremely complex for no reason. Why are there so many moving parts? A deal is
 * a deal — you open the deal page and everything should be there. So many pages
 * within pages, so many text boxes, so much floating text."*
 *
 * So the paperwork sits on the right where it can be read, the money is one
 * column of rows from what sold down to what each party got, and the shares are
 * edited in place. The invoices are listed here with their freight rather than
 * behind a link to another screen.
 *
 * **Nothing explains itself in a paragraph.** A row that needs a sentence under
 * it is a row that is named wrongly, and the previous version of this page had
 * five such sentences.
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
  /* **No line items on the deal page.** Owner, 6 Sep 2026: *"There's a massive
     box at the bottom of the page that says invoices and it has a bunch of line
     items... it's displayed in the PDF. That entire box that displays the line
     items and lets the user fuck up everything is just dumb. Take it out."*

     He is right and it is the same mistake as the people page: a deal is read to
     see how the money divides, and a hundred editable rows underneath is both
     noise and a way to break the figures above them. The lines belong on the
     document they came from. */

  const owners = await ownersFor(id);
  const providers = await listProviders();

  /* Every document of every invoice in this deal, in one viewer. The paperwork
     is why somebody opens a deal as often as the money is. */
  const docs: ViewerFile[] = [];
  for (const i of row?.invoices ?? []) {
    for (const f of await filesFor("placement", i.id)) {
      docs.push({
        id: f.id,
        label: `${i.label} · ${DOC_LABEL[f.doc_type as keyof typeof DOC_LABEL] ?? f.doc_type}`,
        href: `/api/consignment-files/${f.id}`,
      });
    }
  }

  /* **Only invoices that belong to no deal.** It used to offer every invoice in
     the book, so the PSUDO deal proposed adding VIP ORDER #11 — which is part of
     the coffee deal and has no business here. Owner, 4 Sep 2026: *"What's the
     point of that? We already have the PSUDO invoice selected."* An invoice
     already in a deal is moved from that deal, not poached from this one. */
  const free = await conn.all<{ id: number; label: string; placedOn: string }>(
    `SELECT p.id, COALESCE(p.order_number, 'Invoice ' || p.id) AS label,
            p.placed_on AS "placedOn"
       FROM consignment_placements p
      WHERE p.warehouse_id = COALESCE(NULLIF(?,0), p.warehouse_id)
        AND p.deal_id IS NULL
      ORDER BY p.placed_on DESC, p.id DESC`,
    [scope]
  );

  /* This deal's own share of every settlement it appears on. */
  const sales = await dealSales(deal.id, scope);

  const slices = (row?.slices ?? []).filter((s) => s.pct > 0);
  const pie: Slice[] = slices.map((s) => ({
    key: `party-${s.providerId}`,
    label: s.name,
    value: s.pct,
    href: "/admin/consignment/people",
  }));
  const sharedOut = (row?.pool ?? 0) + (row?.recoveredCost ?? 0);

  /* Each step from what sold down to what was shared out, and only the steps
     that actually happened. A zero row is a question nobody asked. */
  const steps = [
    { label: "Sold", value: row?.gross ?? 0, sign: 1 },
    (row?.refunds ?? 0) > 0.005 && { label: "Refunds", value: -(row?.refunds ?? 0), sign: -1 },
    (row?.platformFee ?? 0) > 0.005 && { label: "Platform fee", value: -(row?.platformFee ?? 0), sign: -1 },
    (row?.freight ?? 0) > 0.005 && { label: "Freight", value: -(row?.freight ?? 0), sign: -1 },
    (row?.sellerCut ?? 0) > 0.005 && {
      label: `${seller?.name ?? "The seller"} kept`,
      value: -(row?.sellerCut ?? 0),
      sign: -1,
    },
    (row?.recoveredCost ?? 0) > 0.005 && {
      label: "Cost back", value: row?.recoveredCost ?? 0, sign: 1,
    },
  ].filter((x): x is { label: string; value: number; sign: number } => Boolean(x));

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <Link href="/admin/consignment/deals" className={backCls}>← Deals</Link>
          <h1 className="text-xl font-bold">{deal.name}</h1>
        </div>
        {/* **The name and cost boxes are gone from the top.** Owner, 4 Sep
            2026: *"What are those boxes doing for me? We already inputted that
            data."* Right — a form that restates what the heading already says is
            furniture. Renaming is behind one control, and the cost sits with
            the base price where it means something. */}
        {writable && (
          <details className="shrink-0">
            <summary className="cursor-pointer list-none rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-semibold text-slate-500 hover:bg-slate-50">
              Rename
            </summary>
            <form action={updateDealAction} className="mt-2 flex flex-wrap items-end gap-2">
              <input type="hidden" name="deal_id" value={deal.id} />
              <input type="hidden" name="note" value={deal.note ?? ""} />
              <input name="name" defaultValue={deal.name} required className={`${inputCls} w-48`} />
              <input
                name="size" type="number" min="0" step="0.01" inputMode="decimal"
                defaultValue={deal.size ?? ""} placeholder="cost override"
                className={`${inputCls} w-32 tabular-nums`}
              />
              <SubmitButton pendingLabel="…">Save</SubmitButton>
            </form>
          </details>
        )}
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        {/* ---- the money, top to bottom ---- */}
        <div className="flex flex-col gap-4">
          <section className="rounded-xl border border-slate-200 bg-white shadow-sm">
            <div className="flex flex-wrap items-end justify-between gap-4 px-4 pt-4">
              <div>
                <div className="text-[2rem] font-bold leading-none tabular-nums text-slate-900">
                  {money(sharedOut)}
                </div>
                {/* *"I don't know what the shared out number means."* Because
                    "shared out" is jargon for a thing with an ordinary name:
                    it is what the deal paid its parties. */}
                <div className="mt-1 text-[11px] uppercase tracking-wide text-slate-400">
                  to the parties
                </div>
              </div>
              <div className="text-right text-xs tabular-nums text-slate-500">
                <div>
                  {count(row?.placedUnits ?? 0)} sent
                  {(row?.placedPods ?? 0) > 0 && ` · ${count(row!.placedPods)} pods`}
                </div>
                <div>
                  {count(row?.soldUnits ?? 0)} sold
                  {(row?.soldPods ?? 0) > 0 && ` · ${count(row!.soldPods)} pods`}
                </div>
                {row?.cost != null && row.cost > 0 && <div>{money(row.cost)} base price</div>}
              </div>
            </div>

            <dl className="mt-3 divide-y divide-slate-100 border-t border-slate-100">
              {steps.map((st) => (
                <div key={st.label} className="flex items-baseline justify-between gap-4 px-4 py-1.5">
                  <dt className="text-sm text-slate-600">{st.label}</dt>
                  <dd
                    className={`text-sm font-semibold tabular-nums ${
                      st.sign < 0 ? "text-amber-700" : "text-slate-900"
                    }`}
                  >
                    {st.sign < 0 ? `−${money(Math.abs(st.value))}` : money(st.value)}
                  </dd>
                </div>
              ))}
            </dl>
          </section>

          <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <Donut slices={pie} size={112} thickness={20} empty="No parties yet" />
            {(row?.earned.length ?? 0) > 0 && (
              <ul className="mt-3 divide-y divide-slate-100 border-t border-slate-100">
                {row!.earned.map((e) => (
                  <li key={e.providerId} className="flex items-baseline gap-3 py-1.5 text-sm">
                    <Link
                      href="/admin/consignment/people"
                      className="font-medium text-slate-800 hover:underline"
                    >
                      {e.name}
                    </Link>
                    <span className="text-xs tabular-nums text-slate-400">
                      {(slices.find((s) => s.providerId === e.providerId)?.pct ?? 0).toFixed(0)}%
                    </span>
                    <span className="ml-auto font-semibold tabular-nums text-slate-900">
                      {money(e.amount)}
                    </span>
                    {/* Their own statement — what sold, what came off it, and
                        their share — as a sheet that can be printed and sent.
                        Knowing somebody is owed money is not the same as being
                        able to show them why. */}
                    <Link
                      href={`/admin/consignment/deals/${deal.id}/breakdown/${e.providerId}`}
                      className="text-[11px] font-semibold text-sky-700 hover:underline"
                    >
                      Statement →
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <h2 className="mb-3 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              Shares
            </h2>
            {/* The pie above is the shares; this is only how they are changed. */}
            <OwnersEditor
              placementId={deal.id}
              providers={providers.map((p) => ({
                id: p.id, name: p.name, is_us: p.is_us, is_seller: p.is_seller,
              }))}
              initial={owners.map((o) => ({
                providerId: o.provider_id,
                pct: Number(o.pct),
                invested: o.invested === null ? null : Number(o.invested),
                note: o.note,
              }))}
              dealCost={row?.cost ?? null}
              canEdit={writable}
            />
          </section>
        </div>

        {/* ---- the paperwork, and what is in the deal ---- */}
        <div className="flex flex-col gap-4">
          <section className="rounded-xl border border-slate-200 bg-white shadow-sm">
            <DocumentViewer
              files={docs}
              empty="No manifest or shipping invoice on this deal's invoices."
            />
          </section>

          {/* **This deal's own lines out of every settlement.** Owner, 8 Sep
              2026: *"If we have three deals for different suppliers and VIP
              sends a settlement of all three products, I want each deal to pull
              its own product — so we can send separate breakdowns and wires to
              the individual suppliers."*

              A settlement is one document; a deal is one supplier's share of it.
              Every settlement line already carries the deal it came off, so the
              split is a filter rather than a new record — read from the
              settlements each time, never copied, because a second copy of a
              sale is a second answer to what somebody is owed. */}
          <section className="rounded-xl border border-slate-200 bg-white shadow-sm">
            <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-slate-100 px-4 py-3">
              <h2 className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                Sales on this deal
              </h2>
              <p className="text-xs text-slate-500 tabular-nums">
                {sales.qty} units across {sales.documents}{" "}
                {sales.documents === 1 ? "settlement" : "settlements"} ·{" "}
                <b className="text-slate-800">{money(sales.gross)}</b>
              </p>
            </div>
            {sales.days.length === 0 ? (
              <p className="px-4 py-3 text-sm text-slate-500">
                Nothing on this deal has sold yet.
              </p>
            ) : (
              <div className="max-h-[30rem] overflow-y-auto">
                {sales.days.map((d) => (
                  <div key={`${d.day}-${d.reportId}`} className="border-b border-slate-100 last:border-b-0">
                    <div className="flex flex-wrap items-baseline justify-between gap-2 bg-slate-50 px-4 py-1.5">
                      <Link
                        href={`/admin/consignment/reports/${d.reportId}`}
                        className="text-xs font-semibold text-sky-700 hover:underline"
                      >
                        {d.day}
                      </Link>
                      <span className="text-xs tabular-nums text-slate-600">
                        {d.qty} units · {money(d.gross)}
                      </span>
                    </div>
                    <ul>
                      {d.lines.map((l, i) => (
                        <li
                          key={i}
                          className="flex flex-wrap items-baseline gap-x-3 px-4 py-1.5 text-[13px]"
                        >
                          <span className="min-w-0 flex-1 truncate text-slate-800">
                            {l.sku ? (
                              <>
                                <span className="font-mono text-[11px] text-slate-500">{l.sku}</span>{" "}
                                {l.product}
                              </>
                            ) : (
                              <span className="text-amber-700">{l.name} — not linked to a model</span>
                            )}
                          </span>
                          <span className="tabular-nums text-slate-500">{l.qty}</span>
                          <span className="w-20 text-right tabular-nums text-slate-500">
                            {money(l.price)}
                          </span>
                          <span className="w-24 text-right font-semibold tabular-nums text-slate-900">
                            {money(l.gross)}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <h2 className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              Invoices
            </h2>
            {(row?.invoices.length ?? 0) === 0 ? (
              <p className="text-sm text-slate-500">None yet.</p>
            ) : (
              <ul className="divide-y divide-slate-100">
                {row!.invoices.map((i) => (
                  <li key={i.id} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 py-3 text-sm">
                    <Link
                      href={`/admin/consignment/placements/${i.id}`}
                      className="font-medium text-sky-700 hover:underline"
                    >
                      {i.label}
                    </Link>
                    <span className="text-[11px] tabular-nums text-slate-400">{i.placedOn}</span>
                    {writable && (
                      <form action={setFreightAction} className="ml-auto flex items-center gap-1.5">
                        <input type="hidden" name="placement_id" value={i.id} />
                        <span className="text-[11px] text-slate-400">freight</span>
                        <input
                          name="freight" type="number" min="0" step="0.01" inputMode="decimal"
                          defaultValue={i.freight ?? ""} placeholder="none"
                          className={`${inputCls} w-24 py-1 text-xs tabular-nums`}
                        />
                        <label className="flex items-center gap-1 text-[11px] text-slate-500">
                          <input
                            type="checkbox" name="freight_from_pool"
                            defaultChecked={i.freightFromPool} className="h-3 w-3"
                          />
                          shared
                        </label>
                        <SubmitButton pendingLabel="…">Save</SubmitButton>
                      </form>
                    )}
                    {writable && (
                      <form action={assignInvoiceAction}>
                        <input type="hidden" name="placement_id" value={i.id} />
                        <input type="hidden" name="deal_id" value="" />
                        <button
                          type="submit"
                          className="rounded-lg border border-slate-300 px-2 py-1 text-[11px] font-semibold text-slate-500 hover:border-rose-300 hover:bg-rose-50 hover:text-rose-600"
                        >
                          Remove
                        </button>
                      </form>
                    )}
                  </li>
                ))}
              </ul>
            )}

            {writable && free.length > 0 && (
              <form
                action={assignInvoiceAction}
                className="mt-3 flex flex-wrap items-end gap-2 border-t border-slate-100 pt-3"
              >
                <input type="hidden" name="deal_id" value={deal.id} />
                <select name="placement_id" className={`${inputCls} min-w-0 flex-1`}>
                  {free.map((f) => (
                    <option key={f.id} value={f.id}>{f.label} · {f.placedOn}</option>
                  ))}
                </select>
                <SubmitButton pendingLabel="…">Add invoice</SubmitButton>
              </form>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}

import Link from "next/link";
import { requireFinanceView } from "@/lib/auth";
import { currentWarehouse, currentView } from "@/lib/warehouse";
import { backCls, inputCls, tdCls, thCls } from "@/components/ui";
import { SubmitButton } from "@/components/SubmitButton";
import { createDealAction } from "../actions";
import { money } from "@/lib/format";
import { consignmentSeller } from "@/lib/consignment";
import { dealBook } from "@/lib/consignment-owners";

export const dynamic = "force-dynamic";

const count = (n: number) => n.toLocaleString("en-US");

/**
 * Every deal, on one line each.
 *
 * **A table, because the only thing anybody does here is compare.** Owner,
 * 8 Sep 2026: *"The deals and people is a significant part of this and the
 * layout is just overall shitty."* It was a card per deal in a grid — a big
 * money figure, a run-on sentence of deductions, and a donut. Cards cannot be
 * compared: to weigh two deals you read two paragraphs, and there is no total
 * because three cards do not add up to anything.
 *
 * **The donut is gone.** It spent ninety-six pixels saying "50/50", and it could
 * not show PSUDO's three-way split legibly at that size. `You 50 · VIP 50` is
 * one line, fits a column, and reads the same at three parties as at two.
 *
 * **"Still out" is a column now.** It is the most useful fact about a deal —
 * 7,480 PSUDO shoes are sitting unsold — and it was not on the page at all;
 * you had to subtract two figures in your head.
 */
export default async function DealsPage() {
  const me = await requireFinanceView();
  const here = await currentWarehouse(me);
  const whView = await currentView(me);
  const scope = whView.all ? 0 : here.id;

  const seller = await consignmentSeller();
  const deals = seller ? await dealBook(scope, seller.id) : [];

  /* **What was handed out, not what was left to divide.** The pool is the part
     shared by stake; the base price comes back on top of it. Showing the pool as
     the headline made the card's own party rows add to more than its headline —
     $80,090 over rows totalling $113,712 — which reads as an error and prompted
     exactly that question. */
  const totalPool = deals.reduce((a, d) => a + d.pool + d.recoveredCost, 0);
  const totalBase = deals.reduce((a, d) => a + (d.cost ?? 0), 0);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <Link href="/admin/consignment" className={backCls}>← Consignment</Link>
          <h1 className="text-xl font-bold">Deals</h1>
          <p className="mt-1 text-sm text-slate-500">
            {count(deals.length)} deal{deals.length === 1 ? "" : "s"}
            {totalBase > 0 && ` · ${money(totalBase)} of goods`}
            {totalPool > 0 && ` · ${money(totalPool)} to the parties`}
          </p>
        </div>
        <form action={createDealAction} className="flex shrink-0 items-end gap-2">
          <input name="name" placeholder="New deal, e.g. VIP 50/50 with Avi" required className={inputCls} />
          <SubmitButton pendingLabel="Making…">Make a deal</SubmitButton>
        </form>
      </div>

      {deals.length === 0 ? (
        <p className="rounded-xl border border-slate-200 bg-white px-4 py-6 text-sm text-slate-500 shadow-sm">
          No deals yet.
        </p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
          <table className="w-full">
            <thead>
              <tr className="border-b border-slate-200 text-left">
                <th className={thCls}>Deal</th>
                <th className={`${thCls} text-right`}>Sent</th>
                <th className={`${thCls} text-right`}>Sold</th>
                <th className={`${thCls} text-right`}>Still out</th>
                <th className={`${thCls} text-right`}>Gross</th>
                <th className={`${thCls} text-right`}>To parties</th>
                <th className={thCls}>Split</th>
              </tr>
            </thead>
            <tbody>
              {deals.map((d) => {
                const out = d.placedUnits - d.soldUnits;
                const outPods = d.placedPods - d.soldPods;
                const handedOut = d.pool + d.recoveredCost;
                return (
                  <tr key={d.placementId} className="border-b border-slate-100 hover:bg-slate-50">
                    <td className={tdCls}>
                      <Link
                        href={`/admin/consignment/deals/${d.placementId}`}
                        className="font-semibold text-sky-700 hover:underline"
                      >
                        {d.label}
                      </Link>
                      <span className="ml-2 text-[11px] text-slate-400">
                        {d.invoices.length} invoice{d.invoices.length === 1 ? "" : "s"}
                      </span>
                      {/* Every deduction named, in the order it is taken —
                          once, under the deal it belongs to, rather than
                          restated on every card. */}
                      {(d.refunds > 0.005 || d.platformFee > 0.005 || d.freight > 0.005) && (
                        <div className="mt-0.5 text-[11px] text-slate-400">
                          less
                          {d.refunds > 0.005 && ` ${money(d.refunds)} refunds`}
                          {d.platformFee > 0.005 && ` · ${money(d.platformFee)} fee`}
                          {d.freight > 0.005 && ` · ${money(d.freight)} freight`}
                        </div>
                      )}
                    </td>
                    <td className={`${tdCls} text-right tabular-nums`}>
                      {count(d.placedUnits)}
                      {d.placedPods > 0 && (
                        <div className="text-[11px] text-slate-400">{count(d.placedPods)} pods</div>
                      )}
                    </td>
                    <td className={`${tdCls} text-right tabular-nums`}>
                      {count(d.soldUnits)}
                      {d.soldPods > 0 && (
                        <div className="text-[11px] text-slate-400">{count(d.soldPods)} pods</div>
                      )}
                    </td>
                    {/* Negative means more sold than any invoice placed, which
                        is a real state and says so rather than clamping. */}
                    <td className={`${tdCls} text-right font-semibold tabular-nums ${out < 0 ? "text-rose-700" : "text-slate-900"}`}>
                      {count(out)}
                      {outPods !== 0 && (
                        <div className={`text-[11px] font-normal ${outPods < 0 ? "text-rose-600" : "text-slate-400"}`}>
                          {count(outPods)} pods
                        </div>
                      )}
                    </td>
                    <td className={`${tdCls} text-right tabular-nums`}>
                      {d.gross > 0.005 ? money(d.gross) : <span className="text-slate-300">—</span>}
                    </td>
                    <td className={`${tdCls} text-right font-semibold tabular-nums text-slate-900`}>
                      {handedOut > 0.005 ? money(handedOut) : <span className="text-slate-300">—</span>}
                    </td>
                    <td className={`${tdCls} whitespace-nowrap text-[12px] text-slate-500`}>
                      {d.slices.filter((s) => s.pct > 0).length === 0
                        ? <span className="text-amber-700">no parties yet</span>
                        : d.slices
                            .filter((s) => s.pct > 0)
                            .map((s) => `${s.name} ${s.pct % 1 === 0 ? s.pct : s.pct.toFixed(1)}`)
                            .join(" · ")}
                    </td>
                  </tr>
                );
              })}
              {/* Three cards add up to nothing. A table has a footing, and this
                  one is the whole consignment book on a line. */}
              <tr className="bg-slate-50 font-semibold text-slate-900">
                <td className={tdCls}>{count(deals.length)} deal{deals.length === 1 ? "" : "s"}</td>
                <td className={`${tdCls} text-right tabular-nums`}>
                  {count(deals.reduce((a, d) => a + d.placedUnits, 0))}
                </td>
                <td className={`${tdCls} text-right tabular-nums`}>
                  {count(deals.reduce((a, d) => a + d.soldUnits, 0))}
                </td>
                <td className={`${tdCls} text-right tabular-nums`}>
                  {count(deals.reduce((a, d) => a + d.placedUnits - d.soldUnits, 0))}
                </td>
                <td className={`${tdCls} text-right tabular-nums`}>
                  {money(deals.reduce((a, d) => a + d.gross, 0))}
                </td>
                <td className={`${tdCls} text-right tabular-nums`}>{money(totalPool)}</td>
                <td className={tdCls} />
              </tr>
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

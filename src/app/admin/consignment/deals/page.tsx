import Link from "next/link";
import { requireFinanceView } from "@/lib/auth";
import { currentWarehouse, currentView } from "@/lib/warehouse";
import { backCls, inputCls } from "@/components/ui";
import { SubmitButton } from "@/components/SubmitButton";
import { createDealAction } from "../actions";
import { money } from "@/lib/format";
import { consignmentSeller } from "@/lib/consignment";
import { dealBook } from "@/lib/consignment-owners";

export const dynamic = "force-dynamic";

const count = (n: number) => n.toLocaleString("en-US");

const COLOURS = ["#0f6b5c", "#4a5b74", "#8a6a1f", "#7d4a63", "#3d6b8a", "#6b6b3d", "#8a4a3a"];

/**
 * Every deal, and who owns how much of each one.
 *
 * **This is the page that was missing.** Owner, 3 Sep 2026: *"Where are the
 * deals breakdown? Where are the bar charts for who owns how much of the
 * deals?"* The bar and the ownership editor existed — but only on one deal's
 * own page, reachable by drilling in, which is the same as not existing. He
 * asked for *"a deals page which shows all the deals"* and got per-record pages
 * instead.
 *
 * One row per deal, each with its own ownership bar. Nothing here is a figure
 * you have to open something to see: what it cost, what went out, what came
 * back, what is left to divide, and whose it is.
 */
export default async function DealsPage() {
  const me = await requireFinanceView();
  const here = await currentWarehouse(me);
  const whView = await currentView(me);
  const scope = whView.all ? 0 : here.id;

  const seller = await consignmentSeller();
  const deals = seller ? await dealBook(scope, seller.id) : [];

  /* Only deals somebody has actually priced. A deal with no cost is the normal
     case — it is our own product — and adding nothing up is the honest total. */
  const totalCost = deals.reduce((a, d) => a + (d.cost ?? 0), 0);
  const totalPool = deals.reduce((a, d) => a + d.pool, 0);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <Link href="/admin/consignment" className={backCls}>← Consignment</Link>
          <h1 className="text-xl font-bold">Deals</h1>
          <p className="mt-1 text-sm text-slate-500">
            {count(deals.length)} deal{deals.length === 1 ? "" : "s"}
            {totalCost > 0 && ` · ${money(totalCost)} of stock`}
            {totalPool > 0 && ` · ${money(totalPool)} to divide`}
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
        <div className="flex flex-col gap-3">
          {deals.map((d) => {
            /* The bar is the deal's ownership, always — not what it earned.
               A deal that has not sold yet still has owners, and drawing it by
               earnings would leave it blank, which reads as "nobody owns this"
               rather than "nothing has sold". */
            const slices = d.slices.filter((s) => s.pct > 0);
            const total = slices.reduce((a, s) => a + s.pct, 0) || 100;
            return (
              <section key={d.placementId} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                  <Link
                    href={`/admin/consignment/deals/${d.placementId}`}
                    className="text-sm font-semibold text-sky-700 hover:underline"
                  >
                    {d.label}
                  </Link>
                  <span className="text-xs tabular-nums text-slate-400">
                    {d.invoices.length} invoice{d.invoices.length === 1 ? "" : "s"}
                    {d.placedOn ? ` · from ${d.placedOn}` : ""}
                  </span>
                </div>

                <div className="mt-2 flex flex-wrap gap-x-6 gap-y-1 text-xs tabular-nums text-slate-500">
                  <span>
                    <b className="text-slate-800">{count(d.placedUnits)}</b> sent
                    {d.placedPods > 0 && ` · ${count(d.placedPods)} pods`}
                  </span>
                  <span>
                    <b className="text-slate-800">{count(d.soldUnits)}</b> sold
                    {d.soldPods > 0 && ` · ${count(d.soldPods)} pods`}
                  </span>
                  {d.cost != null && d.cost > 0 && (
                    <span><b className="text-slate-800">{money(d.cost)}</b> cost</span>
                  )}
                  <span><b className="text-slate-800">{money(d.gross)}</b> gross</span>
                  <span className="ml-auto font-semibold text-slate-900">
                    {money(d.pool)} to divide
                  </span>
                </div>

                {/* Who owns it. The whole reason this page exists. */}
                <div className="mt-3 flex h-6 w-full overflow-hidden rounded-md border border-slate-200">
                  {slices.map((s, i) => (
                    <div
                      key={s.providerId}
                      style={{ width: `${(s.pct / total) * 100}%`, background: COLOURS[i % COLOURS.length] }}
                      title={`${s.name} — ${s.pct.toFixed(2)}%`}
                      className="flex items-center justify-center"
                    >
                      {s.pct >= 14 && (
                        <span className="truncate px-1 text-[10px] font-semibold text-white">
                          {s.pct.toFixed(0)}%
                        </span>
                      )}
                    </div>
                  ))}
                </div>
                <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1">
                  {slices.map((s, i) => {
                    const got = d.earned.find((e) => e.providerId === s.providerId)?.amount ?? 0;
                    return (
                      <span key={s.providerId} className="flex items-baseline gap-1.5 text-xs">
                        <span aria-hidden className="mt-1 h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: COLOURS[i % COLOURS.length] }} />
                        <Link
                          href={`/admin/consignment/providers/${s.providerId}`}
                          className="font-medium text-slate-800 hover:underline"
                        >
                          {s.name}
                        </Link>
                        <span className="tabular-nums text-slate-500">{s.pct.toFixed(2)}%</span>
                        {s.invested != null && s.invested > 0 && (
                          <span className="tabular-nums text-slate-400">{money(s.invested)} in</span>
                        )}
                        {got > 0 && <span className="font-semibold tabular-nums text-slate-700">{money(got)}</span>}
                      </span>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}

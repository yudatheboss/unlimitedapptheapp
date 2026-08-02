import Link from "next/link";
import { requireFinanceView } from "@/lib/auth";
import { money2, resolveRange } from "@/lib/format";
import { moneySummary, soldMachines } from "@/lib/amazon-money";
import { dataHealth } from "@/lib/data-health";
import { Card, tdCls, thCls } from "@/components/ui";
import { DataHealthBanner } from "@/components/DataHealthBanner";
import { DateRangePicker } from "@/components/DateRangePicker";

export const dynamic = "force-dynamic";

/**
 * What Amazon actually paid, machine by machine.
 *
 * The Finance page beside this one is built on figures somebody typed — a price
 * for a day that inherits forward, a fee percentage, an average shipping cost.
 * Every number here instead comes from Amazon's own ledger.
 *
 * Both run side by side on purpose: the old page is the only independent check
 * on whether this one is right. It stays until eBay is connected and the last
 * estimate can be retired against something real.
 */
export default async function AmazonFinancePage({
  searchParams,
}: {
  searchParams: Promise<{ p?: string; from?: string; to?: string }>;
}) {
  await requireFinanceView();
  const sp = await searchParams;
  // Every other page opens on today, which is right for the floor — "how are we
  // doing right now". It is wrong here. Amazon posts its figures at settlement,
  // a median of 11.7 days after the sale, so "today" on this page is empty
  // whether or not anything sold, and reads as a broken page rather than as a
  // date range. Opening on the last 30 days shows money that has actually
  // settled. An explicit range in the URL still wins.
  const range = resolveRange(sp.p || sp.from || sp.to ? sp : { p: "30d" });

  const rows = await soldMachines(range.start, range.end);
  const total = await moneySummary(range.start, range.end);
  // Everything on this page rests on data Airbyte pushes in. If that stops, no
  // page breaks — the numbers just quietly stop being true. Say so here.
  const health = await dataHealth();

  const awaitingLedger = total.linked - total.withMoney;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Link href="/admin/finance" className="text-xs text-sky-700 hover:underline">
            ← Finance (our own estimates)
          </Link>
          <h1 className="text-xl font-bold">What Amazon paid — {range.label}</h1>
          <p className="mt-1 text-sm text-slate-500">
            Every figure below is Amazon&apos;s own. Nothing here is a percentage, an average, or a
            number anybody typed in.
          </p>
        </div>
        <DateRangePicker range={range} basePath="/admin/finance/amazon" />
      </div>

      <DataHealthBanner health={health} />

      {/* Four tiles reading $0.00 look like a broken page, not an empty date
          range. Say which it is. */}
      {total.shipped === 0 && (
        <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-700">
          <span className="font-semibold">Nothing shipped in this period.</span> The figures below
          are zero because no machines went out between these dates — not because anything is
          wrong. Widen the range to see settled sales.
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            Sold for
          </div>
          <div className="mt-1 text-2xl font-bold tabular-nums text-slate-900">
            {money2(total.principal)}
          </div>
          <div className="mt-0.5 text-xs text-slate-400">{total.withMoney} machines settled</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            Amazon&apos;s cut
          </div>
          <div className="mt-1 text-2xl font-bold tabular-nums text-red-600">
            {money2(total.fees)}
          </div>
          <div className="mt-0.5 text-xs text-slate-400">real commission, not a %</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            You kept
          </div>
          <div className="mt-1 text-2xl font-bold tabular-nums text-emerald-700">
            {money2(total.net)}
          </div>
          <div className="mt-0.5 text-xs text-slate-400">after fees, before shipping</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            Machines shipped
          </div>
          <div className="mt-1 text-2xl font-bold tabular-nums text-slate-900">{total.shipped}</div>
          <div className="mt-0.5 text-xs text-slate-400">
            {total.linked} matched to an order
          </div>
        </div>
      </div>

      {(awaitingLedger > 0 || total.shipped > total.linked) && (
        <div className="rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-sm text-sky-900">
          {awaitingLedger > 0 && (
            <div>
              <span className="font-semibold">{awaitingLedger} waiting on Amazon.</span> Amazon posts
              its figures at settlement, days after the sale — these fill in on their own.
            </div>
          )}
          {total.shipped > total.linked && (
            <div className={awaitingLedger > 0 ? "mt-1" : ""}>
              <span className="font-semibold">
                {total.shipped - total.linked} with no Amazon order.
              </span>{" "}
              Sold on eBay, or shipped from New York. They stay blank rather than being given an
              Amazon price that was never theirs.
            </div>
          )}
        </div>
      )}

      <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
        <span className="font-semibold">Shipping is not in these figures.</span> You buy labels on
        FedEx yourself, so Amazon does not know what it cost you to ship. Until that is connected,
        &ldquo;you kept&rdquo; is money after Amazon&apos;s cut — not final profit.
      </div>

      <Card title="Every machine, and what it earned">
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr className="border-b border-slate-200">
                <th className={thCls}>Machine</th>
                <th className={thCls}>Grade</th>
                <th className={thCls}>Order</th>
                <th className={`${thCls} text-right`}>Sold for</th>
                <th className={`${thCls} text-right`}>Amazon fee</th>
                <th className={`${thCls} text-right`}>You kept</th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 && (
                <tr>
                  <td colSpan={6} className={tdCls}>
                    Nothing shipped in this period.
                  </td>
                </tr>
              )}
              {rows.map((r) => (
                <tr key={r.serial} className="border-b border-slate-100 hover:bg-slate-50">
                  <td className={tdCls}>
                    <div className="font-medium">{r.itemName ?? r.model}</div>
                    <div className="font-mono text-[11px] text-slate-400">{r.serial}</div>
                  </td>
                  <td className={`${tdCls} text-xs text-slate-500`}>
                    {r.condition === "NEW" ? "New" : "Refurbished"}
                  </td>
                  <td className={tdCls}>
                    {r.orderId ? (
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono text-[11px] text-slate-600">{r.orderId}</span>
                        {r.confidence === "confirmed" ? (
                          <span
                            title="A return named this order — certain"
                            className="rounded-full bg-emerald-100 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800"
                          >
                            confirmed
                          </span>
                        ) : (
                          <span
                            title="Matched on model and grade — one of several identical orders"
                            className="rounded-full bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-500"
                          >
                            matched
                          </span>
                        )}
                      </div>
                    ) : (
                      <span className="text-xs text-slate-300">no Amazon order — eBay</span>
                    )}
                  </td>
                  <td className={`${tdCls} text-right tabular-nums`}>
                    {r.principal === null ? (
                      <span className="text-slate-300">—</span>
                    ) : (
                      money2(Number(r.principal))
                    )}
                  </td>
                  <td className={`${tdCls} text-right tabular-nums text-red-600`}>
                    {r.fees === null ? (
                      <span className="text-slate-300">—</span>
                    ) : (
                      money2(Number(r.fees))
                    )}
                  </td>
                  <td className={`${tdCls} text-right font-bold tabular-nums`}>
                    {r.net === null ? (
                      <span className="text-xs font-normal text-slate-300">
                        {r.orderId ? "awaiting Amazon" : "—"}
                      </span>
                    ) : (
                      money2(Number(r.net))
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-3 text-xs text-slate-400">
          <span className="font-semibold">Matched</span> means the machine was paired with an
          Amazon order of the same model and grade sold in the days before it shipped. Where several
          identical machines sold against several identical orders, which claimed which is
          arbitrary — they are worth within a few percent of each other.{" "}
          <span className="font-semibold">Confirmed</span> means a return named the real order, so
          it is certain. Sales tax is excluded throughout: Amazon collects it and remits it, so it
          was never yours.
        </p>
      </Card>
    </div>
  );
}

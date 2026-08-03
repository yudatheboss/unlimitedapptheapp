import Link from "next/link";
import { requireFinanceView } from "@/lib/auth";
import { money2, resolveRange } from "@/lib/format";
import { moneyByModel, moneySummary } from "@/lib/amazon-money";
import { BUSINESS_START } from "@/lib/business";
import { dataHealth } from "@/lib/data-health";
import { Card, tdCls, thCls } from "@/components/ui";
import { DataHealthBanner } from "@/components/DataHealthBanner";
import { DateRangePicker } from "@/components/DateRangePicker";

export const dynamic = "force-dynamic";

/**
 * What the business earned on Amazon, from Amazon's own ledger.
 *
 * Measures **everything sold**, not everything scanned. The first version of
 * this page counted only machines that had been through our scanner — 176 of
 * them, against 6,697 Amazon has shipped since the company was bought — and
 * called that revenue. Scanning tracks a machine; the ledger tracks the money,
 * and the money exists whether anybody scanned anything or not.
 *
 * Refunds are a line of their own because they are the second largest number on
 * the page. At ~14% of gross they cost more than Amazon's entire commission, and
 * omitting them overstated profit by six figures.
 */
export default async function AmazonFinancePage({
  searchParams,
}: {
  searchParams: Promise<{ p?: string; from?: string; to?: string }>;
}) {
  await requireFinanceView();
  const sp = await searchParams;
  // Amazon posts money at settlement, a median of 12 days after the sale, so
  // "today" on this page is always empty. 30 days shows money that has settled.
  const range = resolveRange(sp.p || sp.from || sp.to ? sp : { p: "30d" });

  const total = await moneySummary(range.start, range.end);
  const models = await moneyByModel(range.start, range.end);
  const health = await dataHealth();

  const clipped = range.from < BUSINESS_START;
  const losers = models.filter((m) => Number(m.net) < 0);
  const unmapped = models.find((m) => m.model === "unmapped");

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Link href="/admin/finance" className="text-xs text-sky-700 hover:underline">
            ← Finance (our own estimates)
          </Link>
          <h1 className="text-xl font-bold">What Amazon paid — {range.label}</h1>
          <p className="mt-1 text-sm text-slate-500">
            Everything sold, not just what was scanned. Every figure is Amazon&apos;s own — no
            percentages, no averages, nothing typed by hand.
          </p>
        </div>
        <DateRangePicker range={range} basePath="/admin/finance/amazon" />
      </div>

      <DataHealthBanner health={health} />

      {clipped && (
        <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-700">
          Starts <span className="font-semibold">1 May 2026</span>, when the business was bought.
          Anything earlier belonged to the previous owner and is not counted.
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Tile label="Sold" value={money2(total.gross)} sub={`${total.units.toLocaleString()} units`} tone="text-slate-900" />
        <Tile label="Amazon's cut" value={money2(total.fees)} sub="real commission" tone="text-red-600" />
        <Tile
          label="Refunded"
          value={money2(total.refunds)}
          sub={`${total.refundCount} returns · ${(total.refundRate * 100).toFixed(1)}% of sales`}
          tone="text-red-600"
        />
        <Tile label="Fees credited back" value={money2(total.feesReturned)} sub="Amazon refunds its cut too" tone="text-emerald-700" />
        <Tile label="You kept" value={money2(total.net)} sub="before shipping and cost of goods" tone="text-emerald-700" />
      </div>

      <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
        <span className="font-semibold">Not yet in these figures:</span> what you paid for the
        machines, and what it cost to ship them. You buy FedEx labels yourself, so Amazon cannot
        know that. &ldquo;You kept&rdquo; is money after Amazon&apos;s cut and refunds — not final
        profit.
      </div>

      <Card title="Every model — what it earned, and what came back">
        <p className="-mt-1 mb-3 text-xs text-slate-500">
          Sorted by what was actually kept. A model can sell well and still lose once returns are
          taken off it, which is the whole reason this column exists.
        </p>
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr className="border-b border-slate-200">
                <th className={thCls}>Model</th>
                <th className={`${thCls} text-right`}>Sold</th>
                <th className={`${thCls} text-right`}>Gross</th>
                <th className={`${thCls} text-right`}>Fees</th>
                <th className={`${thCls} text-right`}>Returned</th>
                <th className={`${thCls} text-right`}>Refunds</th>
                <th className={`${thCls} text-right`}>Kept</th>
              </tr>
            </thead>
            <tbody>
              {models.length === 0 && (
                <tr><td colSpan={7} className={tdCls}>Nothing sold in this period.</td></tr>
              )}
              {models.map((m) => {
                const units = Number(m.units);
                const ret = Number(m.refundedUnits);
                const rate = units > 0 ? ret / units : 0;
                return (
                  <tr key={m.model} className="border-b border-slate-100 hover:bg-slate-50">
                    <td className={tdCls}>
                      <div className="font-medium">{m.itemName ?? m.model}</div>
                      <div className="font-mono text-[11px] text-slate-400">{m.model}</div>
                    </td>
                    <td className={`${tdCls} text-right tabular-nums`}>{units.toLocaleString()}</td>
                    <td className={`${tdCls} text-right tabular-nums`}>{money2(Number(m.gross))}</td>
                    <td className={`${tdCls} text-right tabular-nums text-red-600`}>{money2(Number(m.fees))}</td>
                    <td className={`${tdCls} text-right tabular-nums`}>
                      {ret > 0 ? (
                        <span className={rate >= 0.25 ? "font-semibold text-red-700" : "text-slate-600"}>
                          {ret} · {(rate * 100).toFixed(0)}%
                        </span>
                      ) : (
                        <span className="text-slate-300">—</span>
                      )}
                    </td>
                    <td className={`${tdCls} text-right tabular-nums text-red-600`}>
                      {Number(m.refunds) === 0 ? <span className="text-slate-300">—</span> : money2(Number(m.refunds))}
                    </td>
                    <td className={`${tdCls} text-right font-bold tabular-nums ${Number(m.net) < 0 ? "text-red-700" : ""}`}>
                      {money2(Number(m.net))}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div className="mt-3 flex flex-col gap-1 text-xs text-slate-400">
          {losers.length > 0 && (
            <p>
              <span className="font-semibold text-red-700">{losers.length} models lost money</span>{" "}
              once refunds were taken off — they are at the bottom of the table.
            </p>
          )}
          {unmapped && (
            <p>
              <span className="font-semibold">&ldquo;unmapped&rdquo;</span> is{" "}
              {Number(unmapped.units).toLocaleString()} units sold under a SKU that no longer
              appears in the listings report — usually a deleted or inactive listing. The money is
              counted; only the model name is missing.
            </p>
          )}
        </div>
      </Card>
    </div>
  );
}

function Tile({ label, value, sub, tone }: { label: string; value: string; sub: string; tone: string }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">{label}</div>
      <div className={`mt-1 text-xl font-bold tabular-nums ${tone}`}>{value}</div>
      <div className="mt-0.5 text-xs text-slate-400">{sub}</div>
    </div>
  );
}

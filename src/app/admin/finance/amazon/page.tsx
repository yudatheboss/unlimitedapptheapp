import Link from "next/link";
import { requireFinanceView } from "@/lib/auth";
import { money2, fmtDate, resolveRange } from "@/lib/format";
import {
  dailyMoney, feeBreakdown, ledgerFor, moneyByModel, moneySummary, payouts,
  type LineKey,
} from "@/lib/amazon-money";
import { BUSINESS_START } from "@/lib/business";
import { dataHealth } from "@/lib/data-health";
import { Card, tdCls, thCls } from "@/components/ui";
import { DataHealthBanner } from "@/components/DataHealthBanner";
import { DateRangePicker } from "@/components/DateRangePicker";
import MoneyChart from "./MoneyChart";

export const dynamic = "force-dynamic";

/**
 * What Amazon paid, and what each number is made of.
 *
 * Every figure is Amazon's own ledger, and every one opens: pick a line and you
 * get the plain-English meaning, the shape of it over time, and the actual
 * entries underneath. A number you cannot take apart is a number you have to
 * take on faith.
 *
 * The dates are **when Amazon posted the money**, not when the sale happened.
 * Those are about twelve days apart and the difference matters enormously — see
 * the note at the top of the page, which exists because that distinction is
 * invisible otherwise and quietly makes every figure mean something else.
 */

const LINE_INFO: Record<
  LineKey,
  { label: string; colour: string; text: string; bg: string; negative: boolean; blurb: string; detail: string }
> = {
  sold: {
    label: "Sold", colour: "#2a78d6", text: "text-sky-700", bg: "hover:border-sky-400",
    negative: false,
    blurb: "What customers paid, before anything comes off.",
    detail:
      "The principal on every order Amazon settled in this period. Sales tax is not in it — Amazon collects that from the buyer and remits it to the state, so it was never money of ours.",
  },
  fees: {
    label: "Amazon's cut", colour: "#e34948", text: "text-red-600", bg: "hover:border-red-400",
    negative: true,
    blurb: "Commission and selling fees Amazon kept.",
    detail:
      "Almost entirely referral commission. This is Amazon's own figure per order line, not a percentage we applied — the rate below is calculated from what was actually charged.",
  },
  refunds: {
    label: "Refunded", colour: "#c2410c", text: "text-orange-700", bg: "hover:border-orange-400",
    negative: true,
    blurb: "Money handed back to customers.",
    detail:
      "The principal returned on every refund Amazon processed. This is the second largest number on the page and costs more than Amazon's entire commission — the returns desk exists to win some of it back by getting the machine resold.",
  },
  credits: {
    label: "Fees credited back", colour: "#1baf7a", text: "text-emerald-700", bg: "hover:border-emerald-400",
    negative: false,
    blurb: "Commission Amazon returns when it refunds.",
    detail:
      "When a sale is refunded Amazon gives back most of what it took, so a refund does not cost the full commission twice. It offsets roughly an eighth of the refund.",
  },
  net: {
    label: "You kept", colour: "#15803d", text: "text-emerald-800", bg: "hover:border-emerald-500",
    negative: false,
    blurb: "Sold, less fees, less refunds, plus credits.",
    detail:
      "What actually reached the account. Still before what you paid for the machines and what it cost to ship them — you buy FedEx labels yourself, so Amazon cannot know that.",
  },
};

const ORDER: LineKey[] = ["sold", "fees", "refunds", "credits", "net"];

export default async function AmazonFinancePage({
  searchParams,
}: {
  searchParams: Promise<{ p?: string; from?: string; to?: string; line?: string }>;
}) {
  await requireFinanceView();
  const sp = await searchParams;
  const range = resolveRange(sp.p || sp.from || sp.to ? sp : { p: "30d" });
  const open = (ORDER.includes(sp.line as LineKey) ? sp.line : null) as LineKey | null;

  const total = await moneySummary(range.start, range.end);
  const models = await moneyByModel(range.start, range.end);
  const health = await dataHealth();
  const paid = await payouts(range.start, range.end);
  const days = open ? await dailyMoney(range.start, range.end) : [];
  const fees = open === "fees" ? await feeBreakdown(range.start, range.end, total.gross) : [];
  const ledger = open ? await ledgerFor(open, range.start, range.end) : [];

  const value: Record<LineKey, number> = {
    sold: total.gross, fees: total.fees, refunds: total.refunds,
    credits: total.feesReturned, net: total.net,
  };
  const sub: Record<LineKey, string> = {
    sold: `${total.units.toLocaleString()} units`,
    fees: `${total.gross > 0 ? ((Math.abs(total.fees) / total.gross) * 100).toFixed(1) : "0"}% of sales`,
    refunds: `${total.refundCount} returns · ${(total.refundRate * 100).toFixed(1)}% of sales`,
    credits: `${total.refunds !== 0 ? ((total.feesReturned / Math.abs(total.refunds)) * 100).toFixed(0) : "0"}% of refunds back`,
    net: `${total.gross > 0 ? ((total.net / total.gross) * 100).toFixed(0) : "0"}% of sales`,
  };

  const clipped = range.from < BUSINESS_START;
  const info = open ? LINE_INFO[open] : null;
  const series = days.map((d) => ({ day: d.day, value: Number(d[open ?? "net"]) }));

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Link href="/admin/finance" className="text-xs text-sky-700 hover:underline">
            ← Finance (our own estimates)
          </Link>
          <h1 className="text-xl font-bold">What Amazon paid — {range.label}</h1>
          <p className="mt-1 text-sm text-slate-500">
            Everything sold, not just what was scanned. Click any figure to see what it is made of.
          </p>
        </div>
        <DateRangePicker range={range} basePath="/admin/finance/amazon" extra={open ? { line: open } : {}} />
      </div>

      <DataHealthBanner health={health} />

      {/* The single most misreadable thing on the page, said plainly. */}
      <div className="rounded-lg border border-sky-200 bg-sky-50 px-4 py-3 text-sm text-sky-900">
        <span className="font-semibold">These dates are when Amazon paid you, not when you sold.</span>{" "}
        Amazon settles about <span className="font-semibold">12 days</span> after a sale, so money
        landing today came from sales made around{" "}
        {fmtDate(new Date(Date.now() - 12 * 86_400_000).toISOString())}. A day&apos;s figure here is
        final the moment it appears — it does not fill in later. Today&apos;s sales will show up on
        a day roughly a fortnight from now.
      </div>

      {clipped && (
        <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-700">
          Starts <span className="font-semibold">1 May 2026</span>, when the business was bought.
          Earlier money belonged to the previous owner.
        </div>
      )}

      {/* The five lines. Each opens. */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        {ORDER.map((k) => {
          const i = LINE_INFO[k];
          const active = open === k;
          return (
            <Link
              key={k}
              href={`/admin/finance/amazon?from=${range.from}&to=${range.to}${active ? "" : `&line=${k}`}`}
              scroll={false}
              className={`rounded-xl border-2 bg-white p-4 shadow-sm transition ${
                active ? "border-slate-900" : `border-slate-200 ${i.bg}`
              }`}
            >
              <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                <span className="h-2 w-2 rounded-full" style={{ background: i.colour }} />
                {i.label}
              </div>
              <div className={`mt-1 text-xl font-bold tabular-nums ${i.text}`}>{money2(value[k])}</div>
              <div className="mt-0.5 text-xs text-slate-400">{sub[k]}</div>
              <div className="mt-2 text-[11px] font-semibold text-slate-400">
                {active ? "Close ▲" : "What is this? ▾"}
              </div>
            </Link>
          );
        })}
      </div>

      {open && info && (
        <Card title={`${info.label} — ${money2(value[open])}`}>
          <p className="-mt-1 text-sm font-medium text-slate-700">{info.blurb}</p>
          <p className="mt-1 text-sm text-slate-500">{info.detail}</p>

          {open === "fees" && fees.length > 0 && (
            <div className="mt-4 overflow-x-auto rounded-lg border border-slate-200">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50">
                    <th className={thCls}>Fee</th>
                    <th className={`${thCls} text-right`}>Charged</th>
                    <th className={`${thCls} text-right`}>Total</th>
                    <th className={`${thCls} text-right`}>Of sales</th>
                  </tr>
                </thead>
                <tbody>
                  {fees.map((f) => (
                    <tr key={f.fee} className="border-b border-slate-100 last:border-0">
                      <td className={tdCls}>{f.fee}</td>
                      <td className={`${tdCls} text-right tabular-nums text-slate-500`}>
                        {f.count.toLocaleString()}×
                      </td>
                      <td className={`${tdCls} text-right font-semibold tabular-nums text-red-600`}>
                        {money2(f.total)}
                      </td>
                      <td className={`${tdCls} text-right tabular-nums`}>
                        {(f.pctOfSales * 100).toFixed(2)}%
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <div className="mt-4">
            <div className="mb-1 text-xs font-semibold uppercase tracking-wider text-slate-500">
              Day by day
            </div>
            <MoneyChart data={series} color={info.colour} negative={info.negative} />
          </div>

          <div className="mt-5">
            <div className="mb-1 text-xs font-semibold uppercase tracking-wider text-slate-500">
              The ledger behind it
            </div>
            <p className="mb-2 text-xs text-slate-400">
              The {ledger.length} most recent entries. Every one is a real order line from Amazon.
            </p>
            <div className="max-h-96 overflow-auto rounded-lg border border-slate-200">
              <table className="w-full text-sm">
                <thead className="sticky top-0 bg-slate-50">
                  <tr className="border-b border-slate-200">
                    <th className={thCls}>Posted</th>
                    <th className={thCls}>Order</th>
                    <th className={thCls}>Machine</th>
                    <th className={`${thCls} text-right`}>Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {ledger.length === 0 && (
                    <tr><td colSpan={4} className={tdCls}>Nothing in this period.</td></tr>
                  )}
                  {ledger.map((r, i) => (
                    <tr key={`${r.order_id}-${i}`} className="border-b border-slate-100 last:border-0">
                      <td className={`${tdCls} whitespace-nowrap text-xs text-slate-500`}>
                        {fmtDate(r.posted)}
                      </td>
                      <td className={`${tdCls} font-mono text-[11px]`}>{r.order_id}</td>
                      <td className={tdCls}>
                        <div className="text-xs">{r.model ?? "—"}</div>
                        <div className="font-mono text-[10px] text-slate-400">{r.sku}</div>
                      </td>
                      <td
                        className={`${tdCls} text-right font-semibold tabular-nums ${
                          Number(r.amount) < 0 ? "text-red-600" : ""
                        }`}
                      >
                        {money2(Number(r.amount))}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </Card>
      )}

      {/* Cash, as opposed to everything above it. The only number here that has
          actually left Amazon and arrived in a bank. */}
      <Card title="Paid into the bank">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="-mt-1 text-sm text-slate-500">
              Money Amazon actually transferred. Everything above is what Amazon has booked;
              this is what left. The two differ by whatever is still in reserve or in flight —
              that gap is real, not an error.
            </p>
            <div className="mt-3 flex flex-wrap gap-6">
              <div>
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  Transferred
                </div>
                <div className="mt-1 text-2xl font-bold tabular-nums text-emerald-700">
                  {money2(paid.total)}
                </div>
                <div className="text-xs text-slate-400">
                  {paid.count} transfer{paid.count === 1 ? "" : "s"}
                </div>
              </div>
              {paid.latest && (
                <div>
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    Last one
                  </div>
                  <div className="mt-1 text-2xl font-bold tabular-nums text-slate-900">
                    {money2(Number(paid.latest.amount))}
                  </div>
                  <div className="text-xs text-slate-400">
                    {fmtDate(paid.latest.paidOn)} · {paid.latest.status.toLowerCase()}
                  </div>
                </div>
              )}
              <div>
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  Booked but not yet paid
                </div>
                <div className="mt-1 text-2xl font-bold tabular-nums text-slate-500">
                  {money2(total.net - paid.total)}
                </div>
                <div className="text-xs text-slate-400">earned, still with Amazon</div>
              </div>
            </div>
          </div>
        </div>

        <div className="mt-4 max-h-72 overflow-auto rounded-lg border border-slate-200">
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-slate-50">
              <tr className="border-b border-slate-200">
                <th className={thCls}>Paid on</th>
                <th className={thCls}>Status</th>
                <th className={`${thCls} text-right`}>Amount</th>
              </tr>
            </thead>
            <tbody>
              {paid.rows.length === 0 && (
                <tr><td colSpan={3} className={tdCls}>No transfers in this period.</td></tr>
              )}
              {paid.rows.map((r) => (
                <tr key={r.paidOn} className="border-b border-slate-100 last:border-0">
                  <td className={`${tdCls} whitespace-nowrap`}>{fmtDate(r.paidOn)}</td>
                  <td className={`${tdCls} text-xs text-slate-500`}>{r.status}</td>
                  <td className={`${tdCls} text-right font-semibold tabular-nums text-emerald-700`}>
                    {money2(Number(r.amount))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <Card title="Every model — what it earned, and what came back">
        <p className="-mt-1 mb-3 text-xs text-slate-500">
          Sorted by what was actually kept. A model can sell well and still lose once returns are
          taken off it.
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
      </Card>
    </div>
  );
}

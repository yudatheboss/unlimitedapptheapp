import Link from "next/link";
import { canWrite, requireFinanceView } from "@/lib/auth";
import { db } from "@/lib/db";
import { EXPENSE_CATEGORIES, type Expense } from "@/lib/types";
import { money2, fmtDate, resolveRange, todayKey } from "@/lib/format";
import {
  clientRevenueInRange, expensesByCategory, payrollInRange,
} from "@/lib/metrics";
import {
  dailyMoney, feeBreakdown, ledgerFor, moneyByModel, moneySummary, payouts,
  type LineKey,
} from "@/lib/amazon-money";
import { BUSINESS_START } from "@/lib/business";
import { dataHealth } from "@/lib/data-health";
import { Card, inputCls, btnCls, tdCls, thCls } from "@/components/ui";
import { DataHealthBanner } from "@/components/DataHealthBanner";
import { DateRangePicker } from "@/components/DateRangePicker";
import MoneyChart from "./amazon/MoneyChart";
import { addExpenseAction, deleteExpenseAction } from "./actions";

export const dynamic = "force-dynamic";

/**
 * Finance. One page, one set of numbers.
 *
 * There used to be two: this one, built on figures somebody typed — a price per
 * day that inherited forward, a platform-fee percentage, an average shipping
 * cost — and a second page showing what Amazon actually paid. Two pages meant
 * two answers to the same question, and the estimated one was wrong in ways
 * nobody could see.
 *
 * The estimates are gone. What remains is arithmetic anybody can check:
 *
 *     Amazon's own ledger      what came in, what it kept, what went back
 *   − our own costs            payroll and expenses, which Amazon cannot know
 *   = profit
 *
 * Every top line opens to show its meaning, its shape over time, and the ledger
 * entries beneath it.
 */

const LINE_INFO: Record<
  LineKey,
  { label: string; colour: string; text: string; bg: string; negative: boolean; blurb: string; detail: string }
> = {
  sold: {
    label: "Sold", colour: "#2a78d6", text: "text-sky-700", bg: "hover:border-sky-400", negative: false,
    blurb: "What customers paid, before anything comes off.",
    detail:
      "The principal on every order Amazon settled in this period. Sales tax is not in it — Amazon collects that from the buyer and remits it, so it was never ours.",
  },
  fees: {
    label: "Amazon's cut", colour: "#e34948", text: "text-red-600", bg: "hover:border-red-400", negative: true,
    blurb: "Commission and selling fees Amazon kept.",
    detail:
      "Almost entirely referral commission, taken per order line. This is Amazon's own charge, not a percentage we applied — the rate below is worked out from what was actually taken.",
  },
  refunds: {
    label: "Refunded", colour: "#c2410c", text: "text-orange-700", bg: "hover:border-orange-400", negative: true,
    blurb: "Money handed back to customers.",
    detail:
      "Costs more than Amazon's entire commission. The returns desk exists to win some of it back by getting the machine graded and resold.",
  },
  credits: {
    label: "Fees credited back", colour: "#1baf7a", text: "text-emerald-700", bg: "hover:border-emerald-400", negative: false,
    blurb: "Commission Amazon returns when it refunds.",
    detail: "A refund does not cost the full commission twice — Amazon gives most of its cut back.",
  },
  net: {
    label: "Amazon net", colour: "#15803d", text: "text-emerald-800", bg: "hover:border-emerald-500", negative: false,
    blurb: "Sold, less fees, less refunds, plus credits.",
    detail: "What Amazon booked as ours. Payroll and expenses come off below.",
  },
};

const ORDER: LineKey[] = ["sold", "fees", "refunds", "credits", "net"];

export default async function FinancePage({
  searchParams,
}: {
  searchParams: Promise<{ p?: string; from?: string; to?: string; line?: string; error?: string; cat?: string }>;
}) {
  const me = await requireFinanceView();
  const writable = canWrite(me);
  const sp = await searchParams;
  // Amazon settles a median of 12 days after a sale, so "today" is always empty.
  const range = resolveRange(sp.p || sp.from || sp.to ? sp : { p: "30d" });
  const open = (ORDER.includes(sp.line as LineKey) ? sp.line : null) as LineKey | null;

  const total = await moneySummary(range.start, range.end);
  const paid = await payouts(range.start, range.end);
  const models = await moneyByModel(range.start, range.end);
  const health = await dataHealth();
  const days = open ? await dailyMoney(range.start, range.end) : [];
  const feeKinds = open === "fees" ? await feeBreakdown(range.start, range.end, total.gross) : [];
  const ledger = open ? await ledgerFor(open, range.start, range.end) : [];

  const payroll = await payrollInRange(range.start, range.end);
  const totalPayroll = payroll.reduce((n, p) => n + p.total, 0);
  const categories = await expensesByCategory(range.from, range.to);
  const totalExpenses = categories.reduce((n, c) => n + Number(c.total), 0);
  const clients = await clientRevenueInRange(range.start, range.end);

  // Amazon's net, less the costs Amazon has no way of knowing about.
  const profit = total.net + Number(clients.revenue ?? 0) - totalPayroll - totalExpenses;

  const value: Record<LineKey, number> = {
    sold: total.gross, fees: total.fees, refunds: total.refunds,
    credits: total.feesReturned, net: total.net,
  };
  const sub: Record<LineKey, string> = {
    sold: `${total.units.toLocaleString()} units`,
    fees: `${total.gross > 0 ? ((Math.abs(total.fees) / total.gross) * 100).toFixed(1) : "0"}% of sales`,
    refunds: `${total.refundCount} returns · ${(total.refundRate * 100).toFixed(1)}%`,
    credits: `${total.refunds !== 0 ? ((total.feesReturned / Math.abs(total.refunds)) * 100).toFixed(0) : "0"}% back`,
    net: `${total.gross > 0 ? ((total.net / total.gross) * 100).toFixed(0) : "0"}% of sales`,
  };

  const info = open ? LINE_INFO[open] : null;
  const series = days.map((d) => ({ day: d.day, value: Number(d[open ?? "net"]) }));

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold">Finance — {range.label}</h1>
          <p className="mt-1 text-sm text-slate-500">
            Amazon&apos;s own ledger, less the costs Amazon cannot see. Click any figure to open it.
          </p>
        </div>
        <DateRangePicker range={range} basePath="/admin/finance" extra={open ? { line: open } : {}} />
      </div>

      <DataHealthBanner health={health} />

      <div className="rounded-lg border border-sky-200 bg-sky-50 px-4 py-3 text-sm text-sky-900">
        <span className="font-semibold">These dates are when Amazon paid you, not when you sold.</span>{" "}
        Amazon settles about <span className="font-semibold">12 days</span> after a sale, so a
        day&apos;s figure is final the moment it appears — it does not fill in later. Today&apos;s
        sales surface on a day about a fortnight from now.
      </div>

      {range.from < BUSINESS_START && (
        <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-700">
          Starts <span className="font-semibold">1 May 2026</span>, when the business was bought.
        </div>
      )}

      {/* The Amazon lines. Each opens. */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        {ORDER.map((k) => {
          const i = LINE_INFO[k];
          const active = open === k;
          return (
            <Link
              key={k}
              href={`/admin/finance?from=${range.from}&to=${range.to}${active ? "" : `&line=${k}`}`}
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

          {open === "fees" && feeKinds.length > 0 && (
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
                  {feeKinds.map((f) => (
                    <tr key={f.fee} className="border-b border-slate-100 last:border-0">
                      <td className={tdCls}>{f.fee}</td>
                      <td className={`${tdCls} text-right tabular-nums text-slate-500`}>{f.count.toLocaleString()}×</td>
                      <td className={`${tdCls} text-right font-semibold tabular-nums text-red-600`}>{money2(f.total)}</td>
                      <td className={`${tdCls} text-right tabular-nums`}>{(f.pctOfSales * 100).toFixed(2)}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <div className="mt-4">
            <div className="mb-1 text-xs font-semibold uppercase tracking-wider text-slate-500">Day by day</div>
            <MoneyChart data={series} color={info.colour} negative={info.negative} />
          </div>

          <div className="mt-5">
            <div className="mb-1 text-xs font-semibold uppercase tracking-wider text-slate-500">The ledger behind it</div>
            <p className="mb-2 text-xs text-slate-400">
              The {ledger.length} most recent entries — every one a real order line from Amazon.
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
                  {ledger.length === 0 && <tr><td colSpan={4} className={tdCls}>Nothing in this period.</td></tr>}
                  {ledger.map((r, i) => (
                    <tr key={`${r.order_id}-${i}`} className="border-b border-slate-100 last:border-0">
                      <td className={`${tdCls} whitespace-nowrap text-xs text-slate-500`}>{fmtDate(r.posted)}</td>
                      <td className={`${tdCls} font-mono text-[11px]`}>{r.order_id}</td>
                      <td className={tdCls}>
                        <div className="text-xs">{r.model ?? "—"}</div>
                        <div className="font-mono text-[10px] text-slate-400">{r.sku}</div>
                      </td>
                      <td className={`${tdCls} text-right font-semibold tabular-nums ${Number(r.amount) < 0 ? "text-red-600" : ""}`}>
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

      {/* The whole sum, in one place. */}
      <Card title="Profit">
        <div className="flex flex-col gap-1 text-sm">
          <Row label="Amazon net" value={money2(total.net)} tone="up" />
          {Number(clients.revenue) > 0 && (
            <Row label={`Client sales · ${clients.units} units`} value={money2(Number(clients.revenue))} tone="up" />
          )}
          <Row label="Payroll" value={`−${money2(totalPayroll)}`} tone="down" />
          <Row label="Expenses" value={`−${money2(totalExpenses)}`} tone="down" />
          <div className="mt-2 flex items-baseline justify-between border-t-2 border-slate-900 pt-2">
            <span className="font-bold">Profit</span>
            <span className={`text-2xl font-bold tabular-nums ${profit < 0 ? "text-red-700" : "text-emerald-700"}`}>
              {money2(profit)}
            </span>
          </div>
        </div>
        <p className="mt-3 text-xs text-slate-400">
          Still missing what the machines cost to buy, and what they cost to ship — you buy FedEx
          labels directly, so Amazon has no record of it. Both are real costs and this figure is
          better than it should be until they are in.
        </p>
      </Card>

      <Card title="Paid into the bank">
        <p className="-mt-1 text-sm text-slate-500">
          What Amazon actually transferred. Everything above is what Amazon booked; this is what
          left. The gap is money still in reserve or in flight.
        </p>
        <div className="mt-3 flex flex-wrap gap-6">
          <Figure label="Transferred" value={money2(paid.total)} sub={`${paid.count} transfers`} tone="text-emerald-700" />
          {paid.latest && (
            <Figure
              label="Last one"
              value={money2(Number(paid.latest.amount))}
              sub={`${fmtDate(paid.latest.paidOn)} · ${paid.latest.status.toLowerCase()}`}
              tone="text-slate-900"
            />
          )}
          <Figure label="Booked, not yet paid" value={money2(total.net - paid.total)} sub="still with Amazon" tone="text-slate-500" />
        </div>
        <div className="mt-4 max-h-64 overflow-auto rounded-lg border border-slate-200">
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-slate-50">
              <tr className="border-b border-slate-200">
                <th className={thCls}>Paid on</th>
                <th className={thCls}>Status</th>
                <th className={`${thCls} text-right`}>Amount</th>
              </tr>
            </thead>
            <tbody>
              {paid.rows.length === 0 && <tr><td colSpan={3} className={tdCls}>No transfers in this period.</td></tr>}
              {paid.rows.map((r) => (
                <tr key={r.paidOn} className="border-b border-slate-100 last:border-0">
                  <td className={`${tdCls} whitespace-nowrap`}>{fmtDate(r.paidOn)}</td>
                  <td className={`${tdCls} text-xs text-slate-500`}>{r.status}</td>
                  <td className={`${tdCls} text-right font-semibold tabular-nums text-emerald-700`}>{money2(Number(r.amount))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card title={`Payroll — ${money2(totalPayroll)}`}>
          <table className="w-full">
            <thead>
              <tr className="border-b border-slate-200">
                <th className={thCls}>Person</th>
                <th className={`${thCls} text-right`}>Hours</th>
                <th className={`${thCls} text-right`}>Machines</th>
                <th className={`${thCls} text-right`}>Pay</th>
              </tr>
            </thead>
            <tbody>
              {payroll.length === 0 && <tr><td colSpan={4} className={tdCls}>Nobody worked in this period.</td></tr>}
              {payroll.map((p) => (
                <tr key={p.employeeId} className="border-b border-slate-100">
                  <td className={tdCls}>
                    <Link href={`/admin/employees/${p.employeeId}`} className="text-sky-700 hover:underline">{p.name}</Link>
                  </td>
                  <td className={`${tdCls} text-right tabular-nums`}>{p.hours.toFixed(1)}</td>
                  <td className={`${tdCls} text-right tabular-nums`}>{p.machines}</td>
                  <td className={`${tdCls} text-right font-bold tabular-nums`}>{money2(p.total)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-3 text-xs text-slate-400">
            Hours come from scans, not a timesheet — the day&apos;s first and last scan bound a
            shift, so pay is a byproduct of work already being recorded.
          </p>
        </Card>

        <Card title={`Where the money goes — ${money2(totalExpenses)}`}>
          <table className="w-full">
            <thead>
              <tr className="border-b border-slate-200">
                <th className={thCls}>Category</th>
                <th className={`${thCls} text-right`}>Items</th>
                <th className={`${thCls} text-right`}>Total</th>
              </tr>
            </thead>
            <tbody>
              {categories.length === 0 && <tr><td colSpan={3} className={tdCls}>No expenses recorded yet.</td></tr>}
              {categories.map((c) => (
                <tr key={c.category} className="border-b border-slate-100">
                  <td className={tdCls}>{c.category}</td>
                  <td className={`${tdCls} text-right tabular-nums text-slate-500`}>{c.count}</td>
                  <td className={`${tdCls} text-right font-bold tabular-nums`}>{money2(Number(c.total))}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-3 text-xs text-slate-400">
            Filed with their invoices — see{" "}
            <Link href="/admin/finance/invoices" className="text-sky-700 hover:underline">Invoices</Link>.
          </p>
        </Card>
      </div>

      <ExpensesCard writable={writable} error={sp.error} />

      <Card title="Every model — what it earned, and what came back">
        <p className="-mt-1 mb-3 text-xs text-slate-500">
          Sorted by what was kept. A model can sell well and still lose once returns come off it.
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
              {models.length === 0 && <tr><td colSpan={7} className={tdCls}>Nothing sold in this period.</td></tr>}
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
                      ) : <span className="text-slate-300">—</span>}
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

function Row({ label, value, tone }: { label: string; value: string; tone: "up" | "down" }) {
  return (
    <div className="flex items-baseline justify-between border-b border-slate-100 py-1.5">
      <span className="text-slate-600">{label}</span>
      <span className={`font-semibold tabular-nums ${tone === "down" ? "text-red-600" : "text-slate-900"}`}>
        {value}
      </span>
    </div>
  );
}

function Figure({ label, value, sub, tone }: { label: string; value: string; sub: string; tone: string }) {
  return (
    <div>
      <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">{label}</div>
      <div className={`mt-1 text-2xl font-bold tabular-nums ${tone}`}>{value}</div>
      <div className="text-xs text-slate-400">{sub}</div>
    </div>
  );
}

async function ExpensesCard({ writable, error }: { writable: boolean; error?: string }) {
  const conn = await db();
  const rows = await conn.all<Expense & { entered_by_name: string | null }>(
    `SELECT e.*, emp.name AS entered_by_name FROM expenses e
     LEFT JOIN employees emp ON emp.id = e.entered_by
     ORDER BY e.date DESC, e.id DESC LIMIT 100`
  );
  return (
    <Card title="Expenses">
      {error && (
        <div className="mb-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          {error === "big"
            ? "That file is larger than 25MB. The expense was not saved."
            : error === "type"
              ? "An invoice must be a PDF or a photo. The expense was not saved."
              : error === "upload"
                ? "The file could not be uploaded, so the expense was not saved. Nothing was recorded."
                : "Description, a category, a positive amount and a date are required."}
        </div>
      )}

      {writable && (
        <form action={addExpenseAction} className="mb-4 grid grid-cols-1 items-end gap-3 sm:grid-cols-2 lg:grid-cols-[2fr_1fr_1fr_1fr_auto]">
          <label className="flex flex-col gap-1">
            <span className="text-xs font-medium text-slate-500">Description</span>
            <input name="description" placeholder="What was it for?" required className={inputCls} />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-xs font-medium text-slate-500">Category</span>
            <select name="category" className={inputCls} defaultValue="Other">
              {EXPENSE_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-xs font-medium text-slate-500">Amount</span>
            <input name="amount" type="number" step="0.01" min="0.01" placeholder="$" required className={inputCls} />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-xs font-medium text-slate-500">Date</span>
            <input name="date" type="date" defaultValue={todayKey()} required className={inputCls} />
          </label>
          <button className={btnCls}>Add expense</button>
          <label className="flex flex-col gap-1 sm:col-span-2 lg:col-span-5">
            <span className="text-xs font-medium text-slate-500">
              Invoice or receipt <span className="font-normal text-slate-400">— optional</span>
            </span>
            <input
              name="file"
              type="file"
              accept="application/pdf,image/jpeg,image/png,image/heic"
              className="text-sm file:mr-3 file:rounded-lg file:border-0 file:bg-slate-100 file:px-3 file:py-1.5 file:text-sm file:font-semibold file:text-slate-700 hover:file:bg-slate-200"
            />
            <span className="text-[11px] text-slate-400">
              PDF or photo, up to 25MB. Attach one and it is filed under{" "}
              <Link href="/admin/finance/invoices" className="text-sky-700 hover:underline">Invoices</Link>,
              against this expense and its date.
            </span>
          </label>
        </form>
      )}

      <div className="overflow-x-auto">
        <table className="w-full">
          <thead>
            <tr className="border-b border-slate-200">
              <th className={thCls}>What</th>
              <th className={thCls}>Category</th>
              <th className={thCls}>Date</th>
              <th className={`${thCls} text-right`}>Amount</th>
              {writable && <th className={thCls}></th>}
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && <tr><td colSpan={5} className={tdCls}>Nothing recorded yet.</td></tr>}
            {rows.map((e) => (
              <tr key={e.id} className="border-b border-slate-100">
                <td className={tdCls}>
                  <div className="font-medium">{e.description}</div>
                  <div className="text-[11px] text-slate-400">by {e.entered_by_name ?? "—"}</div>
                </td>
                <td className={`${tdCls} text-xs text-slate-500`}>{e.category}</td>
                <td className={`${tdCls} text-xs text-slate-500`}>{fmtDate(`${e.date}T12:00:00Z`)}</td>
                <td className={`${tdCls} text-right font-bold tabular-nums`}>{money2(Number(e.amount))}</td>
                {writable && (
                  <td className={`${tdCls} text-right`}>
                    <form action={deleteExpenseAction}>
                      <input type="hidden" name="id" value={e.id} />
                      <button className="text-xs text-slate-400 hover:text-red-600 hover:underline">Remove</button>
                    </form>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

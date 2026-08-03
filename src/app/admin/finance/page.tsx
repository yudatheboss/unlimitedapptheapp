import Link from "next/link";
import { canWrite, requireFinanceView } from "@/lib/auth";
import { db } from "@/lib/db";
import { EXPENSE_CATEGORIES, type Expense } from "@/lib/types";
import { money2, fmtDate, resolveRange, todayKey } from "@/lib/format";
import { clientRevenueInRange, expensesByCategory, payrollInRange } from "@/lib/metrics";
import {
  amazonBalance, dailyMoney, feeBreakdown, ledgerFor, moneyByModel, moneySummary, payouts,
  refundsByReason, returnLabelCosts, settledShare, type LineKey,
} from "@/lib/amazon-money";
import { reasonInfo, FAULT_LABEL } from "@/lib/return-reasons";
import { BUSINESS_START } from "@/lib/business";
import { dataHealth } from "@/lib/data-health";
import { Card, inputCls, btnCls, tdCls, thCls } from "@/components/ui";
import { DataHealthBanner } from "@/components/DataHealthBanner";
import { DateRangePicker } from "@/components/DateRangePicker";
import MoneyChart from "./amazon/MoneyChart";
import { Waterfall, type Step } from "./Waterfall";
import { addExpenseAction, deleteExpenseAction } from "./actions";

export const dynamic = "force-dynamic";

/**
 * Finance. One question at a time.
 *
 * The previous version put five equal tiles, a basis toggle, a per-model table
 * of everything, payroll, expenses and payouts on one screen and left the reader
 * to assemble a story from it. It was unreadable — and the toggle was worse than
 * unreadable: it changed the meaning of every number on the page, and its
 * accrual half silently reported **$0 of refunds**, overstating profit by
 * $117,176.
 *
 * The toggle is gone. **One basis: the day the customer ordered.** That is the
 * only basis that reconciles with Amazon's own Business Reports, which is the
 * test that matters — the owner compared the two and they disagreed by 44%.
 *
 * The page had been dating by settlement, and showed **$274,443** for a month in
 * which $190,848 was sold, because Amazon settles a median of twelve days late
 * so the window was mostly being paid for the previous month. Every figure was
 * individually correct and the page was still wrong: the date on it did not mean
 * what any reader would assume.
 *
 * Sales are complete immediately; the costs against them are not, so the header
 * says what share Amazon has settled rather than letting an unfinished period
 * look like a good one.
 *
 * What is left reads top to bottom as four questions:
 *
 *   1. Am I making money?      one number
 *   2. Where did it go?        the waterfall, read left to right
 *   3. What should I fix?      only what is actionable, only when true
 *   4. What is in the bank?    cash, as opposed to everything above it
 *
 * Detail lives behind a click. Payroll and expenses are folded away because they
 * are reference, not news.
 */

const LINE: Record<
  LineKey,
  { label: string; colour: string; negative: boolean; blurb: string; detail: string }
> = {
  sold: {
    label: "Sold", colour: "#2a78d6", negative: false,
    blurb: "What customers paid, before anything comes off.",
    detail:
      "Principal only. Sales tax is not in it — Amazon collects that from the buyer and remits it, so it was never ours.",
  },
  fees: {
    label: "Amazon's cut", colour: "#e34948", negative: true,
    blurb: "Commission and selling fees Amazon kept.",
    detail:
      "Almost entirely referral commission, charged per order line. Amazon's own figure, not a percentage we applied — the rate below is worked out from what was actually taken.",
  },
  refunds: {
    label: "Refunds", colour: "#c2410c", negative: true,
    blurb: "Money handed back to customers, less the commission Amazon returns with it.",
    detail:
      "This costs more than Amazon's entire commission. The breakdown below is the useful part: a faulty machine is a testing problem, a change of mind is a fee we are not charging, a wrong item is a picking problem.",
  },
  credits: {
    label: "Fees back", colour: "#1baf7a", negative: false,
    blurb: "Commission Amazon returns when it refunds.",
    detail: "A refund does not cost the full commission twice — most of Amazon's cut comes back.",
  },
  net: {
    label: "Amazon net", colour: "#15803d", negative: false,
    blurb: "What Amazon booked as ours.",
    detail: "Payroll and expenses still come off this.",
  },
};

export default async function FinancePage({
  searchParams,
}: {
  searchParams: Promise<{ p?: string; from?: string; to?: string; line?: string; error?: string }>;
}) {
  const me = await requireFinanceView();
  const writable = canWrite(me);
  const sp = await searchParams;
  const range = resolveRange(sp.p || sp.from || sp.to ? sp : { p: "30d" });
  const KEYS: LineKey[] = ["sold", "fees", "refunds", "credits", "net"];
  const open = (KEYS.includes(sp.line as LineKey) ? sp.line : null) as LineKey | null;

  const total = await moneySummary(range.start, range.end);
  const paid = await payouts(range.start, range.end);
  /* Not date-ranged, and must not be: a balance is a fact about now. */
  const bank = await amazonBalance();
  const health = await dataHealth();
  const settled = await settledShare(range.start, range.end);
  const payroll = await payrollInRange(range.start, range.end);
  const totalPayroll = payroll.reduce((n, p) => n + p.total, 0);
  const categories = await expensesByCategory(range.from, range.to);
  const totalExpenses = categories.reduce((n, c) => n + Number(c.total), 0);
  const clients = await clientRevenueInRange(range.start, range.end);
  const clientRevenue = Number(clients.revenue ?? 0);

  // Only fetched when a line is open, so the page is cheap at rest.
  const days = open ? await dailyMoney(range.start, range.end) : [];
  const feeKinds = open === "fees" ? await feeBreakdown(range.start, range.end, total.gross) : [];
  const reasons = open === "refunds" ? await refundsByReason(range.start, range.end) : [];
  const labels = open === "refunds" ? await returnLabelCosts(range.start, range.end) : [];
  const models = open === "sold" || open === "net" ? await moneyByModel(range.start, range.end) : [];
  const ledger = open ? await ledgerFor(open, range.start, range.end) : [];

  const profit = total.net + clientRevenue - totalPayroll - totalExpenses;

  const href = (k: string | null) =>
    `/admin/finance?from=${range.from}&to=${range.to}${k ? `&line=${k}` : ""}`;

  // Refunds and the commission credited back are ONE step: they are the same
  // event seen from two sides, and splitting them made the reader do arithmetic.
  const steps: Step[] = [
    { key: "sold", label: "Sold", value: total.gross, colour: LINE.sold.colour, href: href(open === "sold" ? null : "sold"), active: open === "sold" },
    { key: "fees", label: "Amazon's cut", value: total.fees, colour: LINE.fees.colour, href: href(open === "fees" ? null : "fees"), active: open === "fees" },
    { key: "refunds", label: "Refunds", value: total.refunds + total.feesReturned, colour: LINE.refunds.colour, href: href(open === "refunds" ? null : "refunds"), active: open === "refunds" },
    { key: "payroll", label: "Payroll", value: -totalPayroll, colour: "#7c3aed", href: null, active: false },
    { key: "expenses", label: "Expenses", value: -totalExpenses, colour: "#a16207", href: null, active: false },
  ];

  const ourFault = reasons.length
    ? reasons.filter((r) => reasonInfo(r.reason).fault === "us").reduce((n, r) => n + r.refunded, 0)
    : 0;
  const feeable = reasons.filter((r) => reasonInfo(r.reason).restock);
  const sellerLabels = labels.find((l) => l.paidBy === "Seller");

  const info = open ? LINE[open] : null;
  const series = days.map((d) => ({ day: d.day, value: Number(d[open ?? "net"]) }));
  const ranked = !open
    ? []
    : open === "sold"
      ? [...models].sort((a, b) => Number(b.gross) - Number(a.gross)).slice(0, 10)
      : open === "net"
        ? [...models].sort((a, b) => Number(b.net) - Number(a.net)).filter((_, i, a) => i < 6 || i >= a.length - 4)
        : [];

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h1 className="text-xl font-bold">Finance</h1>
        <DateRangePicker range={range} basePath="/admin/finance" extra={open ? { line: open } : {}} />
      </div>

      <DataHealthBanner health={health} />

      {/* 1 — Am I making money? */}
      <div className="rounded-2xl bg-slate-900 p-6 text-white shadow-lg">
        <div className="text-xs font-semibold uppercase tracking-wider text-slate-400">
          Profit · {range.label.toLowerCase()}
        </div>
        <div className={`mt-1 text-5xl font-bold tabular-nums ${profit < 0 ? "text-red-400" : ""}`}>
          {money2(profit)}
        </div>
        <div className="mt-2 max-w-2xl text-sm text-slate-400">
          {total.units.toLocaleString()} machines sold, after Amazon&apos;s cut, refunds, payroll
          and expenses. Dated by <span className="font-semibold text-slate-300">when the customer
          ordered</span>, which is how Amazon&apos;s own reports count — so these figures reconcile
          with Seller Central.{" "}
          {settled < 0.97 && (
            <>
              Amazon has settled{" "}
              <span className="font-semibold text-slate-300">{(settled * 100).toFixed(0)}%</span> of
              this period; fees and refunds on the rest are still arriving, so profit reads better
              than it will finish.{" "}
            </>
          )}
          Not yet counted: what the machines cost to buy, and what they cost to ship.
        </div>
      </div>

      {/* 2 — Where did it go? */}
      <Waterfall steps={steps} into={total.gross} />

      {open && info && (
        <Card title={`${info.label} — ${money2(steps.find((s) => s.key === open)?.value ?? value(total, open))}`}>
          <p className="-mt-1 text-sm font-medium text-slate-700">{info.blurb}</p>
          <p className="mt-1 text-sm text-slate-500">{info.detail}</p>

          {open === "fees" && feeKinds.length > 0 && (
            <Mini title="What the cut is made of">
              <tbody>
                {feeKinds.map((f) => (
                  <tr key={f.fee} className="border-b border-slate-100 last:border-0">
                    <td className={tdCls}>{f.fee}</td>
                    <td className={`${tdCls} text-right tabular-nums text-slate-500`}>{f.count.toLocaleString()}×</td>
                    <td className={`${tdCls} text-right font-semibold tabular-nums text-red-600`}>{money2(f.total)}</td>
                    <td className={`${tdCls} text-right tabular-nums text-slate-500`}>{(f.pctOfSales * 100).toFixed(2)}% of sales</td>
                  </tr>
                ))}
              </tbody>
            </Mini>
          )}

          {open === "refunds" && reasons.length > 0 && (
            <>
              <Mini title="Why the money went back">
                <tbody>
                  {reasons.filter((r) => r.refunded > 0).map((r) => {
                    const i = reasonInfo(r.reason);
                    return (
                      <tr key={r.reason} className="border-b border-slate-100 last:border-0">
                        <td className={tdCls}>
                          <div className="font-medium">{i.label}</div>
                          <div className={`text-[11px] ${i.fault === "us" ? "font-semibold text-red-700" : "text-slate-500"}`}>
                            {FAULT_LABEL[i.fault]}
                          </div>
                        </td>
                        <td className={`${tdCls} text-right tabular-nums text-slate-500`}>{r.units}</td>
                        <td className={`${tdCls} text-right font-bold tabular-nums text-red-600`}>{money2(-r.refunded)}</td>
                        <td className={`${tdCls} text-right text-xs`}>
                          {i.restock ? (
                            <span className="rounded bg-sky-100 px-1.5 py-0.5 font-semibold text-sky-900">charge a fee</span>
                          ) : i.claimable ? (
                            <span className="rounded bg-amber-100 px-1.5 py-0.5 font-semibold text-amber-900">claim it back</span>
                          ) : (
                            <span className="text-slate-400">{(r.share * 100).toFixed(0)}%</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </Mini>

              {/* 3 — What should I fix? Sits with the refunds, because that is
                  where everything actionable turned out to be. */}
              {(ourFault > 0 || feeable.length > 0 || (sellerLabels?.cost ?? 0) > 0) && (
                <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-4">
                  <div className="text-xs font-semibold uppercase tracking-wider text-amber-900">
                    Worth doing something about
                  </div>
                  <ul className="mt-2 flex flex-col gap-1.5 text-sm text-amber-950">
                    {ourFault > 0 && (
                      <li>
                        <span className="font-bold">{money2(ourFault)}</span> of it was our own
                        fault — faulty machines, wrong listings, wrong items picked.
                      </li>
                    )}
                    {feeable.length > 0 && (
                      <li>
                        <span className="font-bold">{feeable.reduce((n, r) => n + r.units, 0)} returns</span>{" "}
                        were the buyer changing their mind and could carry a restocking fee, charged
                        in Seller Central.
                      </li>
                    )}
                    {(sellerLabels?.cost ?? 0) > 0 && (
                      <li>
                        <span className="font-bold">{money2(sellerLabels!.cost)}</span> of return
                        postage we paid for, across {sellerLabels!.count} labels. Who pays is set
                        per listing.
                      </li>
                    )}
                  </ul>
                </div>
              )}
            </>
          )}

          {ranked.length > 0 && (
            <Mini title={open === "sold" ? "Biggest sellers" : "Best and worst earners"}>
              <tbody>
                {ranked.map((m) => (
                  <tr key={m.model} className="border-b border-slate-100 last:border-0">
                    <td className={tdCls}>
                      <div className="font-medium">{m.itemName ?? m.model}</div>
                      <div className="font-mono text-[11px] text-slate-400">{m.model}</div>
                    </td>
                    <td className={`${tdCls} text-right tabular-nums text-slate-500`}>{Number(m.units).toLocaleString()}</td>
                    <td className={`${tdCls} text-right font-bold tabular-nums ${Number(m.net) < 0 ? "text-red-700" : ""}`}>
                      {money2(Number(open === "sold" ? m.gross : m.net))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </Mini>
          )}

          <div className="mt-5">
            <div className="mb-1 text-xs font-semibold uppercase tracking-wider text-slate-500">Day by day</div>
            <MoneyChart data={series} color={info.colour} negative={info.negative} />
          </div>

          <details className="mt-4">
            <summary className="cursor-pointer text-xs font-semibold text-sky-700">
              Show the {ledger.length} most recent ledger entries
            </summary>
            <div className="mt-2 max-h-80 overflow-auto rounded-lg border border-slate-200">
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
                  {ledger.map((r, i) => (
                    <tr key={`${r.order_id}-${i}`} className="border-b border-slate-100 last:border-0">
                      <td className={`${tdCls} whitespace-nowrap text-xs text-slate-500`}>{fmtDate(r.posted)}</td>
                      <td className={`${tdCls} font-mono text-[11px]`}>{r.order_id}</td>
                      <td className={`${tdCls} text-xs`}>{r.model ?? r.sku}</td>
                      <td className={`${tdCls} text-right font-semibold tabular-nums ${Number(r.amount) < 0 ? "text-red-600" : ""}`}>
                        {money2(Number(r.amount))}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        </Card>
      )}

      {/* 4 — What is in the bank? */}
      <Card title="In the bank">
        <div className="flex flex-wrap gap-10">
          <Figure
            label="Paid out"
            value={money2(paid.total)}
            sub={`${paid.count} payouts in this period`}
            tone="text-emerald-700"
          />
          <Figure
            label="Amazon is holding"
            value={money2(bank.balance)}
            sub={
              bank.since
                ? `since ${new Date(bank.since).toLocaleDateString("en-US", { month: "short", day: "numeric" })}`
                : "current balance"
            }
            tone="text-slate-700"
          />
          {bank.lastPaidOn && (
            <Figure
              label="Last payout"
              value={money2(bank.lastPaidAmount)}
              sub={new Date(bank.lastPaidOn).toLocaleDateString("en-US", { month: "short", day: "numeric" })}
              tone="text-slate-500"
            />
          )}
        </div>
        <p className="mt-3 text-xs text-slate-400">
          {/* Read from Amazon's own settlement periods, so it should match Seller
              Central's Payments page to the cent. It is not date-ranged — changing
              the period above will not change it. */}
          Amazon pays out daily. <strong>Paid out</strong> is what actually left in the
          selected period; <strong>Amazon is holding</strong> is today&rsquo;s balance,
          straight off Amazon&rsquo;s open settlement period — the same figure as the
          Payments page in Seller Central.
        </p>
      </Card>

      <details className="rounded-xl border border-slate-200 bg-white shadow-sm">
        <summary className="cursor-pointer px-4 py-3 text-sm font-semibold text-slate-700">
          Payroll · {money2(totalPayroll)} — {payroll.length} {payroll.length === 1 ? "person" : "people"}
        </summary>
        <div className="border-t border-slate-100 p-4">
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
            Hours come from scans, not a timesheet — the day&apos;s first and last scan bound a shift.
          </p>
        </div>
      </details>

      <ExpensesCard writable={writable} error={sp.error} total={totalExpenses} />

      {range.from < BUSINESS_START && (
        <p className="text-xs text-slate-400">
          Starts 1 May 2026, when the business was bought. Earlier money belonged to the previous
          owner.
        </p>
      )}
    </div>
  );
}

/** The value of a line that is not itself a waterfall step. */
function value(t: Awaited<ReturnType<typeof moneySummary>>, k: LineKey): number {
  return k === "credits" ? t.feesReturned : k === "net" ? t.net : 0;
}

function Figure({ label, value, sub, tone }: { label: string; value: string; sub: string; tone: string }) {
  return (
    <div>
      <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">{label}</div>
      <div className={`mt-1 text-3xl font-bold tabular-nums ${tone}`}>{value}</div>
      <div className="text-xs text-slate-400">{sub}</div>
    </div>
  );
}

/** A small table inside an opened line. No headers — the labels carry it. */
function Mini({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="mt-4">
      <div className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-500">{title}</div>
      <div className="overflow-x-auto rounded-lg border border-slate-200">
        <table className="w-full text-sm">{children}</table>
      </div>
    </div>
  );
}

async function ExpensesCard({
  writable, error, total,
}: { writable: boolean; error?: string; total: number }) {
  const conn = await db();
  const rows = await conn.all<Expense & { entered_by_name: string | null }>(
    `SELECT e.*, emp.name AS entered_by_name FROM expenses e
     LEFT JOIN employees emp ON emp.id = e.entered_by
     ORDER BY e.date DESC, e.id DESC LIMIT 100`
  );
  return (
    <details className="rounded-xl border border-slate-200 bg-white shadow-sm">
      <summary className="cursor-pointer px-4 py-3 text-sm font-semibold text-slate-700">
        Expenses · {money2(total)} — {rows.length} recorded
      </summary>
      <div className="border-t border-slate-100 p-4">
        {error && (
          <div className="mb-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
            {error === "big" ? "That file is larger than 25MB. The expense was not saved."
              : error === "type" ? "An invoice must be a PDF or a photo. The expense was not saved."
              : error === "upload" ? "The file could not be uploaded, so the expense was not saved."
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
            <button className={btnCls}>Add</button>
            <label className="flex flex-col gap-1 sm:col-span-2 lg:col-span-5">
              <span className="text-xs font-medium text-slate-500">
                Invoice or receipt <span className="font-normal text-slate-400">— optional</span>
              </span>
              <input
                name="file" type="file" accept="application/pdf,image/jpeg,image/png,image/heic"
                className="text-sm file:mr-3 file:rounded-lg file:border-0 file:bg-slate-100 file:px-3 file:py-1.5 file:text-sm file:font-semibold file:text-slate-700 hover:file:bg-slate-200"
              />
              <span className="text-[11px] text-slate-400">
                PDF or photo, up to 25MB. Filed under{" "}
                <Link href="/admin/finance/invoices" className="text-sky-700 hover:underline">Invoices</Link>.
              </span>
            </label>
          </form>
        )}

        <table className="w-full">
          <tbody>
            {rows.length === 0 && <tr><td className={tdCls}>Nothing recorded yet.</td></tr>}
            {rows.map((e) => (
              <tr key={e.id} className="border-b border-slate-100 last:border-0">
                <td className={tdCls}>
                  <div className="font-medium">{e.description}</div>
                  <div className="text-[11px] text-slate-400">{e.category} · {fmtDate(`${e.date}T12:00:00Z`)}</div>
                </td>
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
    </details>
  );
}

import Link from "next/link";
import { canWrite, requireFinanceView } from "@/lib/auth";
import { db } from "@/lib/db";
import { EXPENSE_CATEGORIES, type Expense } from "@/lib/types";
import { duration, money, money2, resolveRange, todayKey, type ResolvedRange } from "@/lib/format";
import {
  clientRevenueInRange, expensesByCategory, financeDailySeries,
  returnsInRange, returnRateByPerson, payrollInRange,
  platformCostsInRange, getPlatformFees,
} from "@/lib/metrics";
import { Card, inputCls, btnCls, tdCls, thCls } from "@/components/ui";
import { DateRangePicker } from "@/components/DateRangePicker";
import FinanceChart from "./FinanceChart";
import { addExpenseAction, deleteExpenseAction, setPlatformFeesAction } from "./actions";

export const dynamic = "force-dynamic";

/**
 * One page, one story: money in at the top, every cost subtracted in order,
 * profit at the bottom. Every deduction line is backed by a plain table lower
 * on the page, so every number can be traced to how it was made. All figures
 * come from a single set of definitions — nothing is computed two ways.
 */
export default async function FinancePage({
  searchParams,
}: {
  searchParams: Promise<{ p?: string; from?: string; to?: string; view?: string; error?: string; cat?: string }>;
}) {
  const me = await requireFinanceView();
  const writable = canWrite(me);
  const sp = await searchParams;
  const { error, cat } = sp;
  const range = resolveRange(sp);

  // ---- the numbers: one definition each ----
  // Shipped revenue, platform fees and shipping all come from the same query,
  // so they can never disagree with each other.
  const costs = await platformCostsInRange(range.start, range.end);
  const fees = await getPlatformFees();
  const clientSales = await clientRevenueInRange(range.start, range.end);
  const returned = await returnsInRange(range.start, range.end);
  const revenue = costs.gross + clientSales.revenue - returned.refund;

  // Expenses obey the chosen dates, not "since the range started until today".
  const categories = await expensesByCategory(range.from, range.to);
  const totalExpenses = categories.reduce((a, c) => a + c.total, 0);

  const payroll = await payrollInRange(range.start, range.end);
  const totalPayroll = payroll.reduce((a, r) => a + r.total, 0);

  const profit = revenue - costs.fees - costs.shipping - totalPayroll - totalExpenses;

  const blame = returned.units > 0 ? await returnRateByPerson(range.start, range.end) : [];

  // Cost composition for the horizontal breakdown bar (inventory-style).
  const costParts = [
    { label: "Platform fees", value: costs.fees, color: "#e87ba4" },
    { label: "Shipping", value: costs.shipping, color: "#eda100" },
    { label: "Payroll", value: totalPayroll, color: "#2a78d6" },
    { label: "Expenses", value: totalExpenses, color: "#4a3aa7" },
  ].filter((p) => p.value > 0);
  const costTotal = costParts.reduce((a, p) => a + p.value, 0);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-bold">Finance</h1>
        {/* Carry the category filter through, or changing the dates silently
            widened the expense list back to every category. */}
        <DateRangePicker range={range} basePath="/admin/finance" extra={cat ? { cat } : {}} />
      </div>

      {/* Every figure on this page is ours: a price somebody typed, a fee
          percentage, an average shipping cost. Amazon's real numbers now exist
          alongside them, and this page stays only as the check on those. Said
          plainly rather than left for someone to discover. */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-sky-200 bg-sky-50 px-4 py-3">
        <div className="text-sm text-sky-900">
          <span className="font-semibold">These are our own estimates.</span> Prices set by hand, a
          fee percentage, an average shipping cost. Amazon&apos;s real figures now live on their own
          page.
        </div>
        <div className="flex shrink-0 flex-wrap gap-2">
          <Link
            href="/admin/finance/invoices"
            className="rounded-lg border border-sky-300 bg-white px-3 py-1.5 text-sm font-semibold text-sky-800 hover:bg-sky-100"
          >
            Invoices
          </Link>
          <Link
            href={`/admin/finance/amazon?from=${range.from}&to=${range.to}`}
            className="rounded-lg bg-sky-700 px-3 py-1.5 text-sm font-semibold text-white hover:bg-sky-800"
          >
            What Amazon actually paid →
          </Link>
        </div>
      </div>

      {/* ===================== HERO: chart + ledger side by side ========= */}
      <div className="grid gap-6 lg:grid-cols-3">
        <Card title={`Profit — ${range.label.toLowerCase()}`} className="lg:col-span-2">
          <FinanceChart data={await financeDailySeries(range)} />
        </Card>

        {/* The ledger, as a clean right-hand summary. */}
        <div className="flex flex-col rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">
            The ledger — {range.label.toLowerCase()}
          </div>

          <div className="mt-3 space-y-2 text-sm">
            <Row label="Revenue" value={money2(revenue)} strong tone="up" />
            {returned.refund > 0 && (
              <Row label="after returns" value={`−${money2(returned.refund)}`} tone="muted" indent />
            )}
            <Row label="Platform fees" value={`−${money2(costs.fees)}`} tone="down" />
            <Row label="Shipping" value={`−${money2(costs.shipping)}`} tone="down" />
            <Row label="Payroll" value={`−${money2(totalPayroll)}`} tone="down" />
            <Row label="Expenses" value={`−${money2(totalExpenses)}`} tone="down" />
          </div>

          <div className="mt-3 border-t-2 border-slate-200 pt-3">
            <div className="text-xs font-medium uppercase tracking-wide text-slate-500">Profit</div>
            <div className={`text-3xl font-bold tabular-nums ${profit >= 0 ? "text-emerald-700" : "text-red-700"}`}>
              {money2(profit)}
            </div>
          </div>

          {writable && (
            <form action={setPlatformFeesAction} className="mt-auto flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3 text-sm">
              <input type="hidden" name="from" value={range.from} />
              <input type="hidden" name="to" value={range.to} />
              <span className="w-full text-[11px] font-semibold uppercase tracking-wide text-slate-500">Platform fees</span>
              <label className="flex items-center gap-1 text-slate-500">
                Amazon
                <span className="relative">
                  <input name="amazon_pct" type="number" step="0.1" min="0" max="100" defaultValue={fees.amazonPct || ""}
                    className="w-16 rounded-lg border border-slate-300 py-1 pl-2 pr-5 text-sm tabular-nums focus:border-sky-500 focus:outline-none" />
                  <span className="pointer-events-none absolute right-1.5 top-1/2 -translate-y-1/2 text-xs text-slate-400">%</span>
                </span>
              </label>
              <label className="flex items-center gap-1 text-slate-500">
                eBay
                <span className="relative">
                  <input name="ebay_pct" type="number" step="0.1" min="0" max="100" defaultValue={fees.ebayPct || ""}
                    className="w-16 rounded-lg border border-slate-300 py-1 pl-2 pr-5 text-sm tabular-nums focus:border-sky-500 focus:outline-none" />
                  <span className="pointer-events-none absolute right-1.5 top-1/2 -translate-y-1/2 text-xs text-slate-400">%</span>
                </span>
              </label>
              <button className="rounded-lg bg-slate-900 px-3 py-1 text-xs font-semibold text-white">Save</button>
            </form>
          )}
        </div>
      </div>

      {/* ===================== COST BREAKDOWN (one bar) ================== */}
      <Card title={`Where the money goes — ${range.label.toLowerCase()}`}>
        {costTotal === 0 ? (
          <p className="text-sm text-slate-500">No costs recorded in this period.</p>
        ) : (
          <>
            <div className="flex h-6 w-full overflow-hidden rounded-lg">
              {costParts.map((p) => (
                <div key={p.label} style={{ width: `${(p.value / costTotal) * 100}%`, background: p.color }} title={`${p.label} ${money2(p.value)}`} />
              ))}
            </div>
            <div className="mt-3 flex flex-wrap gap-x-6 gap-y-2 text-sm">
              {costParts.map((p) => (
                <span key={p.label} className="inline-flex items-center gap-2">
                  <span className="h-2.5 w-2.5 rounded-full" style={{ background: p.color }} />
                  <span className="text-slate-600">{p.label}</span>
                  <span className="font-semibold tabular-nums text-slate-800">{money2(p.value)}</span>
                  <span className="text-xs text-slate-400">{Math.round((p.value / costTotal) * 100)}%</span>
                </span>
              ))}
              <span className="ml-auto inline-flex items-center gap-2 border-l border-slate-200 pl-6">
                <span className="text-slate-600">Total costs</span>
                <span className="font-bold tabular-nums text-slate-900">{money2(costTotal)}</span>
              </span>
            </div>
          </>
        )}
      </Card>

      {/* ============================ PAYROLL ============================ */}
      <Card title={`Payroll — ${range.label.toLowerCase()}`}>
        <p className="mb-3 text-sm text-slate-500">
          Pay uses each person&apos;s <span className="font-medium text-slate-700">current</span> wage and
          per-machine bonus, so setting pay today also values work already done.
        </p>
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr className="border-b border-slate-200">
                <th className={thCls}>Person</th>
                <th className={`${thCls} text-right`}>Hours</th>
                <th className={`${thCls} text-right`}>× Wage</th>
                <th className={`${thCls} text-right`}>Hourly pay</th>
                <th className={`${thCls} text-right`}>Machines</th>
                <th className={`${thCls} text-right`}>× Bonus</th>
                <th className={`${thCls} text-right`}>Machine pay</th>
                <th className={`${thCls} text-right`}>Total</th>
              </tr>
            </thead>
            <tbody>
              {payroll.length === 0 && (
                <tr><td colSpan={8} className={tdCls}>Nobody has worked in this period.</td></tr>
              )}
              {payroll.map((r) => (
                <tr key={r.employeeId} className="border-b border-slate-100">
                  <td className={tdCls}>
                    <Link href={`/admin/employees/${r.employeeId}`} className="font-medium text-sky-700 hover:underline">
                      {r.name}
                    </Link>
                  </td>
                  <td className={`${tdCls} text-right tabular-nums`}>{isNaN(r.hours) ? "—" : duration(r.hours * 3_600_000)}</td>
                  <td className={`${tdCls} text-right tabular-nums text-slate-500`}>{r.hourlyWage > 0 ? money2(r.hourlyWage) : "—"}</td>
                  <td className={`${tdCls} text-right tabular-nums`}>{r.hourlyPay > 0 ? money2(r.hourlyPay) : "—"}</td>
                  <td className={`${tdCls} text-right tabular-nums`}>{r.machines}</td>
                  <td className={`${tdCls} text-right tabular-nums text-slate-500`}>{r.perMachine > 0 ? money2(r.perMachine) : "—"}</td>
                  <td className={`${tdCls} text-right tabular-nums`}>{r.piecePay > 0 ? money2(r.piecePay) : "—"}</td>
                  <td className={`${tdCls} text-right font-bold tabular-nums`}>{money2(r.total)}</td>
                </tr>
              ))}
              {payroll.length > 0 && (
                <tr className="border-t-2 border-slate-300">
                  <td className={`${tdCls} font-semibold`}>Total</td>
                  <td colSpan={6} className={tdCls}></td>
                  <td className={`${tdCls} text-right font-bold tabular-nums`}>{money2(totalPayroll)}</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </Card>

      {/* ============================ EXPENSES =========================== */}
      <ExpensesSection range={range} cat={cat} error={error} writable={writable} categories={categories} />

      {/* ============================ RETURNS ============================ */}
      {returned.units > 0 && (
        <Card title={`Returns — ${range.label.toLowerCase()}`}>
          <p className="mb-3 text-sm text-slate-500">
            {returned.units} machine{returned.units === 1 ? "" : "s"} came back, taking{" "}
            <span className="font-semibold text-red-700">{money(returned.refund)}</span> off revenue.
            The rate matters more than the count — the busiest person always has the most.
          </p>
          <table className="w-full">
            <thead>
              <tr className="border-b border-slate-200">
                <th className={thCls}>Person</th>
                <th className={thCls}>Step</th>
                <th className={`${thCls} text-right`}>Returns</th>
                <th className={`${thCls} text-right`}>Handled</th>
                <th className={`${thCls} text-right`}>Came back</th>
                <th className={`${thCls} text-right`}>Money off</th>
              </tr>
            </thead>
            <tbody>
              {blame.map((b) => (
                <tr key={`${b.employee_id}-${b.station}`} className="border-b border-slate-100">
                  <td className={tdCls}>
                    <Link href={`/admin/employees/${b.employee_id}`} className="text-sky-700 hover:underline">{b.name}</Link>
                  </td>
                  <td className={`${tdCls} text-slate-500`}>
                    {b.station === "cleaner" ? "cleaned it" : b.station === "tester" ? "tested it" : "shipped it"}
                  </td>
                  <td className={`${tdCls} text-right font-semibold`}>{b.returns}</td>
                  <td className={`${tdCls} text-right text-slate-500`}>{b.handled || "—"}</td>
                  <td className={`${tdCls} text-right font-semibold ${b.rate >= 0.1 ? "text-red-700" : "text-slate-700"}`}>
                    {b.handled ? (b.rate * 100).toFixed(1) + "%" : "—"}
                  </td>
                  <td className={`${tdCls} text-right`}>{money2(b.refund)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

    </div>
  );
}

/* ------------------------------------------------------------- Expenses --- */

async function ExpensesSection({
  range, cat, error, writable, categories,
}: {
  range: ResolvedRange; cat?: string; error?: string; writable: boolean;
  categories: { category: string; total: number; count: number }[];
}) {
  const conn = await db();
  const filtered = cat && (EXPENSE_CATEGORIES as readonly string[]).includes(cat) ? cat : null;
  // The list has to obey the same dates as every other number on the page.
  // It used to show the last 100 expenses whatever range was chosen, so the
  // category totals above it and the rows below it described different periods.
  const expenses = await conn.all<Expense & { entered_name: string }>(
    `SELECT e.*, emp.name AS entered_name FROM expenses e
     JOIN employees emp ON emp.id = e.entered_by
     WHERE e.date >= ? AND e.date <= ?${filtered ? " AND e.category = ?" : ""}
     ORDER BY e.date DESC LIMIT 100`,
    filtered ? [range.from, range.to, filtered] : [range.from, range.to]
  );
  const maxCat = categories[0]?.total ?? 0;

  return (
    <Card title="Expenses">
      {error && (
        <div className="mb-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          {/* Say which thing went wrong. "Something failed" on a form with an
              upload on it leaves the reader guessing whether to fix the file,
              the amount, or try again. */}
          {error === "big"
            ? "That file is larger than 25MB. The expense was not saved — attach a smaller file, or none."
            : error === "type"
              ? "An invoice must be a PDF or a photo (JPEG, PNG, HEIC). The expense was not saved."
              : error === "upload"
                ? "The file could not be uploaded, so the expense was not saved. Nothing was recorded — try again."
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
          {/* Optional on purpose. Plenty of what goes out has no paperwork —
              petty cash, a reimbursement — and those still have to be loggable
              without inventing a document for them. */}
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
              <Link href="/admin/finance/invoices" className="text-sky-700 hover:underline">
                Invoices
              </Link>
              , against this expense and its date.
            </span>
          </label>
        </form>
      )}

      {categories.length > 0 && (
        <div className="mb-4 flex flex-col gap-2">
          {categories.map((c) => {
            const isOn = filtered === c.category;
            return (
              <Link
                key={c.category}
                href={isOn ? `/admin/finance?from=${range.from}&to=${range.to}` : `/admin/finance?from=${range.from}&to=${range.to}&cat=${encodeURIComponent(c.category)}`}
                className={`block rounded-lg p-2 transition hover:bg-slate-50 ${isOn ? "bg-sky-50" : ""}`}
              >
                <div className="flex items-baseline justify-between text-sm">
                  <span className={isOn ? "font-semibold text-sky-800" : "font-medium text-slate-700"}>{c.category}</span>
                  <span className="text-slate-500">{money2(c.total)}</span>
                </div>
                <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-slate-100">
                  <div className="h-1.5 rounded-full bg-violet-600" style={{ width: `${maxCat ? Math.round((c.total / maxCat) * 100) : 0}%` }} />
                </div>
              </Link>
            );
          })}
        </div>
      )}

      {filtered && (
        <div className="mb-3 text-sm">
          <Link href={`/admin/finance?from=${range.from}&to=${range.to}`} className="text-sky-700 hover:underline">← Show all categories</Link>
        </div>
      )}
      <table className="w-full">
        <thead>
          <tr className="border-b border-slate-200">
            <th className={thCls}>Date</th>
            <th className={thCls}>Category</th>
            <th className={thCls}>Description</th>
            <th className={thCls}>Amount</th>
            <th className={thCls}>Entered by</th>
            {writable && <th className={thCls}></th>}
          </tr>
        </thead>
        <tbody>
          {expenses.length === 0 && (
            <tr><td colSpan={writable ? 6 : 5} className={tdCls}>No expenses recorded{filtered ? ` in ${filtered}` : ""}.</td></tr>
          )}
          {expenses.map((e) => (
            <tr key={e.id} className="border-b border-slate-100">
              <td className={`${tdCls} whitespace-nowrap`}>{e.date}</td>
              <td className={tdCls}>
                <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">{e.category}</span>
              </td>
              <td className={tdCls}>{e.description}</td>
              <td className={`${tdCls} font-semibold`}>{money2(e.amount)}</td>
              <td className={tdCls}>{e.entered_name}</td>
              {writable && (
                <td className={tdCls}>
                  <form action={deleteExpenseAction}>
                    <input type="hidden" name="id" value={e.id} />
                    <button className="text-xs text-red-600 underline">Delete</button>
                  </form>
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}

/** One line in the right-rail ledger summary. */
function Row({
  label, value, tone = "plain", strong = false, indent = false,
}: {
  label: string; value: string;
  tone?: "up" | "down" | "muted" | "plain"; strong?: boolean; indent?: boolean;
}) {
  const color =
    tone === "up" ? "text-emerald-700" : tone === "down" ? "text-red-700" : tone === "muted" ? "text-slate-400" : "text-slate-700";
  return (
    <div className="flex items-baseline justify-between">
      <span className={`${indent ? "pl-3 text-xs" : ""} ${tone === "muted" ? "text-slate-400" : "text-slate-600"} ${strong ? "font-semibold text-slate-800" : ""}`}>
        {label}
      </span>
      <span className={`tabular-nums ${strong ? "font-bold" : "font-medium"} ${color}`}>{value}</span>
    </div>
  );
}

import Link from "next/link";
import { canWrite, requireView } from "@/lib/auth";
import { db } from "@/lib/db";
import { EXPENSE_CATEGORIES, type Expense } from "@/lib/types";
import { dayKey, money, money2, periodRange, todayKey, duration, type Period } from "@/lib/format";
import {
  clientRevenueInRange, expensesByCategory, moneySeries, moneyMade, scansInRange,
  returnsInRange, returnRateByPerson, payrollInRange,
} from "@/lib/metrics";
import { Card, PeriodToggle, Stat, inputCls, btnCls, tdCls, thCls } from "@/components/ui";
import FinanceChart from "./FinanceChart";
import { FinanceTabs, type FinanceView } from "./FinanceTabs";
import { addExpenseAction, deleteExpenseAction } from "./actions";

export const dynamic = "force-dynamic";

export default async function FinancePage({
  searchParams,
}: {
  searchParams: Promise<{ p?: string; view?: string; error?: string; cat?: string }>;
}) {
  const me = await requireView();
  const writable = canWrite(me);
  const { p, view: rawView, error, cat } = await searchParams;
  const period: Period = p === "week" ? "week" : p === "month" ? "month" : "day";
  const view: FinanceView =
    rawView === "payroll" ? "payroll" : rawView === "pnl" ? "pnl" : "sales";
  const range = periodRange(period);
  const days = period === "day" ? 14 : period === "week" ? 7 : 30;

  // ---- the numbers, computed once ----
  const shipped = moneyMade(await scansInRange(range.start, range.end));
  const clientSales = await clientRevenueInRange(range.start, range.end);
  const returned = await returnsInRange(range.start, range.end);
  const gross = shipped.total + clientSales.revenue;
  const revenue = gross - returned.refund;

  const startDay = dayKey(range.start);
  const endDay = todayKey();
  const categories = await expensesByCategory(startDay, endDay);
  const totalExpenses = categories.reduce((a, c) => a + c.total, 0);

  const payroll = await payrollInRange(range.start, range.end);
  const totalPayroll = payroll.reduce((a, r) => a + r.total, 0);

  // Bottom line: what is left after everything you pay out.
  const profit = revenue - totalExpenses - totalPayroll;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-xl font-bold">Finance</h1>
          <FinanceTabs active={view} period={period} />
        </div>
        <PeriodToggle current={period} basePath={`/admin/finance?view=${view}&`} />
      </div>

      {/* ============================ SALES ============================ */}
      {view === "sales" && (
        <SalesView
          range={range}
          revenue={revenue}
          gross={gross}
          shipped={shipped}
          clientSales={clientSales}
          returned={returned}
          series={await moneySeries(days)}
          blame={returned.units > 0 ? await returnRateByPerson(range.start, range.end) : []}
        />
      )}

      {/* ============================ PAYROLL ========================== */}
      {view === "payroll" && (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
            <Stat label={`Payroll — ${range.label.toLowerCase()}`} value={money(totalPayroll)} sub={`${payroll.length} people`} />
            <Stat label="Hourly pay" value={money(payroll.reduce((a, r) => a + r.hourlyPay, 0))} sub="wage × hours" />
            <Stat label="Per-machine pay" value={money(payroll.reduce((a, r) => a + r.piecePay, 0))} sub="bonus × machines" />
          </div>

          <Card title={`Who gets paid what — ${range.label.toLowerCase()}`}>
            <p className="mb-3 text-sm text-slate-500">
              Pay uses each person&apos;s <span className="font-medium text-slate-700">current</span> wage
              and bonus. Set someone&apos;s pay today and it values everything they have already done — so
              adding a wage after the fact costs their past work in immediately.
            </p>
            <div className="overflow-x-auto">
              <table className="w-full">
                <thead>
                  <tr className="border-b border-slate-200">
                    <th className={thCls}>Person</th>
                    <th className={`${thCls} text-right`}>Hours</th>
                    <th className={`${thCls} text-right`}>Machines</th>
                    <th className={`${thCls} text-right`}>Hourly pay</th>
                    <th className={`${thCls} text-right`}>Per-machine</th>
                    <th className={`${thCls} text-right`}>Total pay</th>
                  </tr>
                </thead>
                <tbody>
                  {payroll.length === 0 && (
                    <tr><td colSpan={6} className={tdCls}>Nobody has worked in this period.</td></tr>
                  )}
                  {payroll.map((r) => (
                    <tr key={r.employeeId} className="border-b border-slate-100">
                      <td className={tdCls}>
                        <Link href={`/admin/employees/${r.employeeId}`} className="font-medium text-sky-700 hover:underline">
                          {r.name}
                        </Link>
                        <div className="text-[11px] text-slate-400">
                          {money2(r.hourlyWage)}/hr
                          {r.perMachine > 0 && ` · ${money2(r.perMachine)}/machine`}
                        </div>
                      </td>
                      <td className={`${tdCls} text-right tabular-nums`}>
                        {isNaN(r.hours) ? "—" : duration(r.hours * 3_600_000)}
                      </td>
                      <td className={`${tdCls} text-right tabular-nums`}>{r.machines}</td>
                      <td className={`${tdCls} text-right tabular-nums text-slate-600`}>{r.hourlyPay > 0 ? money2(r.hourlyPay) : "—"}</td>
                      <td className={`${tdCls} text-right tabular-nums text-slate-600`}>{r.piecePay > 0 ? money2(r.piecePay) : "—"}</td>
                      <td className={`${tdCls} text-right font-bold tabular-nums`}>{money2(r.total)}</td>
                    </tr>
                  ))}
                  {payroll.length > 0 && (
                    <tr className="border-t-2 border-slate-300">
                      <td className={`${tdCls} font-semibold`}>Total</td>
                      <td className={tdCls}></td>
                      <td className={`${tdCls} text-right font-semibold`}>{payroll.reduce((a, r) => a + r.machines, 0)}</td>
                      <td className={tdCls}></td>
                      <td className={tdCls}></td>
                      <td className={`${tdCls} text-right font-bold`}>{money(totalPayroll)}</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </Card>
        </>
      )}

      {/* ============================ P&L ============================== */}
      {view === "pnl" && (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat label={`Revenue — ${range.label.toLowerCase()}`} value={money(revenue)} sub={`${shipped.units + clientSales.units} machines`} />
            <Stat label="Payroll" value={money(totalPayroll)} sub={`${payroll.length} people`} />
            <Stat label="Expenses" value={money(totalExpenses)} sub={`${categories.reduce((a, c) => a + c.count, 0)} entries`} />
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="text-xs font-medium uppercase tracking-wide text-slate-500">Profit</div>
              <div className={`mt-1 text-2xl font-bold ${profit >= 0 ? "text-emerald-700" : "text-red-700"}`}>
                {money(profit)}
              </div>
              <div className="mt-0.5 text-xs text-slate-500">revenue − payroll − expenses</div>
            </div>
          </div>

          <Card title={`The bottom line — ${range.label.toLowerCase()}`}>
            <table className="w-full max-w-md">
              <tbody>
                <tr className="border-b border-slate-100">
                  <td className={tdCls}>Revenue</td>
                  <td className={`${tdCls} text-right font-semibold text-emerald-700`}>{money(revenue)}</td>
                </tr>
                {returned.refund > 0 && (
                  <tr className="border-b border-slate-100 text-slate-400">
                    <td className={`${tdCls} pl-6 text-xs`}>after {money(returned.refund)} of returns</td>
                    <td className={tdCls}></td>
                  </tr>
                )}
                <tr className="border-b border-slate-100">
                  <td className={tdCls}>− Payroll</td>
                  <td className={`${tdCls} text-right font-semibold text-red-700`}>−{money(totalPayroll)}</td>
                </tr>
                <tr className="border-b border-slate-100">
                  <td className={tdCls}>− Expenses</td>
                  <td className={`${tdCls} text-right font-semibold text-red-700`}>−{money(totalExpenses)}</td>
                </tr>
                <tr className="border-t-2 border-slate-300">
                  <td className={`${tdCls} font-bold`}>Profit</td>
                  <td className={`${tdCls} text-right font-bold ${profit >= 0 ? "text-emerald-700" : "text-red-700"}`}>{money(profit)}</td>
                </tr>
              </tbody>
            </table>
          </Card>

          <ExpensesView
            period={period}
            cat={cat}
            error={error}
            writable={writable}
            categories={categories}
            maxCat={categories[0]?.total ?? 0}
          />
        </>
      )}
    </div>
  );
}

/* ---------------------------------------------------------------- Sales --- */

function SalesView({
  range, revenue, gross, shipped, clientSales, returned, series, blame,
}: {
  range: { label: string };
  revenue: number; gross: number;
  shipped: { total: number; units: number };
  clientSales: { revenue: number; units: number };
  returned: { refund: number; units: number };
  series: Parameters<typeof FinanceChart>[0]["data"];
  blame: { employee_id: number; name: string; station: string; returns: number; handled: number; rate: number; refund: number }[];
}) {
  return (
    <>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat
          label={`Revenue — ${range.label.toLowerCase()}`}
          value={money(revenue)}
          sub={returned.refund > 0 ? `${money(gross)} sold − ${money(returned.refund)} returned` : `${shipped.units + clientSales.units} machines`}
        />
        <Stat label="Shipped to customers" value={money(shipped.total)} sub={`${shipped.units} machines`} />
        <Stat label="Sold to clients" value={money(clientSales.revenue)} sub={`${clientSales.units} machines`} />
        <Stat label="Returned" value={money(returned.refund)} sub={`${returned.units} machines`} />
      </div>

      <Card title="Revenue vs expenses">
        <FinanceChart data={series} />
      </Card>

      {returned.units > 0 && (
        <Card title={`Returns — ${range.label.toLowerCase()}`}>
          <p className="mb-3 text-sm text-slate-500">
            {returned.units} machine{returned.units === 1 ? "" : "s"} came back, taking{" "}
            <span className="font-semibold text-red-700">{money(returned.refund)}</span> off sales.
            The rate matters more than the count — the busiest person will always have the most.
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
    </>
  );
}

/* ------------------------------------------------------------- Expenses --- */

async function ExpensesView({
  period, cat, error, writable, categories, maxCat,
}: {
  period: Period; cat?: string; error?: string; writable: boolean;
  categories: { category: string; total: number; count: number }[]; maxCat: number;
}) {
  const conn = await db();
  const filtered = cat && (EXPENSE_CATEGORIES as readonly string[]).includes(cat) ? cat : null;
  const expenses = await conn.all<Expense & { entered_name: string }>(
    `SELECT e.*, emp.name AS entered_name FROM expenses e
     JOIN employees emp ON emp.id = e.entered_by
     ${filtered ? "WHERE e.category = ?" : ""}
     ORDER BY e.date DESC LIMIT 100`,
    filtered ? [filtered] : []
  );

  return (
    <>
      <Card title="Where the money goes">
        {categories.length === 0 ? (
          <p className="text-sm text-slate-500">No expenses in this period{writable ? " — add your first one below." : "."}</p>
        ) : (
          <div className="flex flex-col gap-3">
            {categories.map((c) => {
              const isOn = filtered === c.category;
              return (
                <Link
                  key={c.category}
                  href={isOn ? "/admin/finance?view=pnl" : `/admin/finance?view=pnl&p=${period}&cat=${encodeURIComponent(c.category)}`}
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
      </Card>

      {writable && (
        <Card title="Enter an expense">
          {error && (
            <div className="mb-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
              Description, a category, a positive amount and a date are required.
            </div>
          )}
          <form action={addExpenseAction} className="grid grid-cols-1 items-end gap-3 sm:grid-cols-2 lg:grid-cols-[2fr_1fr_1fr_1fr_auto]">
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
          </form>
        </Card>
      )}

      <Card title={filtered ? `Expenses — ${filtered}` : "Expenses"}>
        {filtered && (
          <div className="mb-3 text-sm">
            <Link href="/admin/finance?view=pnl" className="text-sky-700 hover:underline">← Show all categories</Link>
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
    </>
  );
}

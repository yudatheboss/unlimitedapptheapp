import { canWrite, requireView } from "@/lib/auth";
import { db } from "@/lib/db";
import type { Expense } from "@/lib/types";
import { dayKey, money, money2, periodRange, todayKey, yesterdayRange, type Period } from "@/lib/format";
import { moneyMade, scansInRange } from "@/lib/metrics";
import { Card, PeriodToggle, Stat, inputCls, btnCls, tdCls, thCls } from "@/components/ui";
import { addExpenseAction, deleteExpenseAction } from "./actions";

export const dynamic = "force-dynamic";

export default async function FinancePage({
  searchParams,
}: {
  searchParams: Promise<{ p?: string; error?: string }>;
}) {
  const me = await requireView();
  const writable = canWrite(me);
  const { p, error } = await searchParams;
  const period: Period = p === "week" ? "week" : p === "month" ? "month" : "day";
  const range = periodRange(period);

  const sales = moneyMade(await scansInRange(range.start, range.end));
  const yRange = yesterdayRange();
  const salesYesterday = moneyMade(await scansInRange(yRange.start, yRange.end));

  const conn = await db();
  const startDay = dayKey(range.start);
  const endDay = todayKey();
  const expensesInPeriod = await conn.all<Expense>(
    "SELECT * FROM expenses WHERE date >= ? AND date <= ? ORDER BY date DESC",
    [startDay, endDay]
  );
  const totalExpenses = expensesInPeriod.reduce((a, e) => a + e.amount, 0);
  const allExpenses = await conn.all<Expense & { entered_name: string }>(
    `SELECT e.*, emp.name AS entered_name FROM expenses e
     JOIN employees emp ON emp.id = e.entered_by ORDER BY date DESC LIMIT 100`
  );

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-bold">Finance</h1>
        <PeriodToggle current={period} basePath="/admin/finance" />
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat
          label={`Sales — ${range.label.toLowerCase()}`}
          value={money(sales.total)}
          sub={`${sales.units} units × avg sale price`}
        />
        <Stat label="Sales — yesterday" value={money(salesYesterday.total)} sub={`${salesYesterday.units} units`} />
        <Stat label="Expenses in period" value={money(totalExpenses)} sub={`${expensesInPeriod.length} entries`} />
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="text-xs font-medium uppercase tracking-wide text-slate-500">Net</div>
          <div className={`mt-1 text-2xl font-bold ${sales.total - totalExpenses >= 0 ? "text-emerald-700" : "text-red-700"}`}>
            {money(sales.total - totalExpenses)}
          </div>
          <div className="mt-0.5 text-xs text-slate-500">sales − expenses</div>
        </div>
      </div>

      {writable && (
      <Card title="Enter an expense">
        {error && (
          <div className="mb-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
            Description, a positive amount and a date are required.
          </div>
        )}
        <form action={addExpenseAction} className="flex flex-wrap items-center gap-3">
          <input name="description" placeholder="Rent, utilities, supplies…" required className={`${inputCls} max-w-xs`} />
          <input name="amount" type="number" step="0.01" min="0.01" placeholder="Amount $" required className={`${inputCls} w-32`} />
          <input name="date" type="date" defaultValue={todayKey()} required className={`${inputCls} w-44`} />
          <button className={btnCls}>Add expense</button>
        </form>
      </Card>
      )}

      <Card title="Expenses (latest 100)">
        <table className="w-full">
          <thead>
            <tr className="border-b border-slate-200">
              <th className={thCls}>Date</th>
              <th className={thCls}>Description</th>
              <th className={thCls}>Amount</th>
              <th className={thCls}>Entered by</th>
              <th className={thCls}></th>
            </tr>
          </thead>
          <tbody>
            {allExpenses.length === 0 && <tr><td colSpan={5} className={tdCls}>No expenses entered.</td></tr>}
            {allExpenses.map((e) => (
              <tr key={e.id} className="border-b border-slate-100">
                <td className={tdCls}>{e.date}</td>
                <td className={tdCls}>{e.description}</td>
                <td className={`${tdCls} font-semibold`}>{money2(e.amount)}</td>
                <td className={tdCls}>{e.entered_name}</td>
                <td className={tdCls}>
                  <form action={deleteExpenseAction}>
                    <input type="hidden" name="id" value={e.id} />
                    <button className="text-xs text-red-600 underline">Delete</button>
                  </form>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </div>
  );
}

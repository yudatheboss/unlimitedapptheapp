import Link from "next/link";
import { canWrite, requireView } from "@/lib/auth";
import { db } from "@/lib/db";
import { EXPENSE_CATEGORIES, type Expense } from "@/lib/types";
import { dayKey, money, money2, periodRange, todayKey, type Period } from "@/lib/format";
import {
  clientRevenueInRange, expensesByCategory, moneySeries, moneyMade, scansInRange,
  returnsInRange, returnRateByPerson,
} from "@/lib/metrics";
import { Card, PeriodToggle, Stat, inputCls, btnCls, tdCls, thCls } from "@/components/ui";
import FinanceChart from "./FinanceChart";
import { addExpenseAction, deleteExpenseAction } from "./actions";

export const dynamic = "force-dynamic";

export default async function FinancePage({
  searchParams,
}: {
  searchParams: Promise<{ p?: string; error?: string; cat?: string }>;
}) {
  const me = await requireView();
  const writable = canWrite(me);
  const { p, error, cat } = await searchParams;
  const period: Period = p === "week" ? "week" : p === "month" ? "month" : "day";
  const range = periodRange(period);
  const days = period === "day" ? 14 : period === "week" ? 7 : 30;

  // Revenue = machines shipped to customers + machines moved to clients.
  const shipped = moneyMade(await scansInRange(range.start, range.end));
  const clientSales = await clientRevenueInRange(range.start, range.end);
  // Machines that came back take their sale price off again.
  const returned = await returnsInRange(range.start, range.end);
  const gross = shipped.total + clientSales.revenue;
  const revenue = gross - returned.refund;

  const startDay = dayKey(range.start);
  const endDay = todayKey();
  const categories = await expensesByCategory(startDay, endDay);
  const totalExpenses = categories.reduce((a, c) => a + c.total, 0);
  const net = revenue - totalExpenses;
  const series = await moneySeries(days);

  const conn = await db();
  const filtered = cat && (EXPENSE_CATEGORIES as readonly string[]).includes(cat) ? cat : null;
  const expenses = await conn.all<Expense & { entered_name: string }>(
    `SELECT e.*, emp.name AS entered_name FROM expenses e
     JOIN employees emp ON emp.id = e.entered_by
     ${filtered ? "WHERE e.category = ?" : ""}
     ORDER BY e.date DESC LIMIT 100`,
    filtered ? [filtered] : []
  );
  const maxCat = categories[0]?.total ?? 0;
  const blame = returned.units > 0 ? await returnRateByPerson(range.start, range.end) : [];

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold">Finance</h1>
          <p className="text-sm text-slate-500">
            Every machine shipped or sold to a client, minus what you spend.
          </p>
        </div>
        <PeriodToggle current={period} basePath="/admin/finance" />
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat
          label={`Revenue — ${range.label.toLowerCase()}`}
          value={money(revenue)}
          sub={
            returned.refund > 0
              ? `${money(gross)} sold − ${money(returned.refund)} returned`
              : `${shipped.units + clientSales.units} machines`
          }
        />
        <Stat label="Shipped to customers" value={money(shipped.total)} sub={`${shipped.units} machines`} />
        <Stat label="Sold to clients" value={money(clientSales.revenue)} sub={`${clientSales.units} machines`} />
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="text-xs font-medium uppercase tracking-wide text-slate-500">Net</div>
          <div className={`mt-1 text-2xl font-bold ${net >= 0 ? "text-emerald-700" : "text-red-700"}`}>
            {money(net)}
          </div>
          <div className="mt-0.5 text-xs text-slate-500">revenue − {money(totalExpenses)} expenses</div>
        </div>
      </div>

      {returned.units > 0 && (
        <Card title={`Returns — ${range.label.toLowerCase()}`}>
          <p className="mb-3 text-sm text-slate-500">
            {returned.units} machine{returned.units === 1 ? "" : "s"} came back, taking{" "}
            <span className="font-semibold text-red-700">{money(returned.refund)}</span> back off
            sales. A machine coming back is the clearest signal there is about whoever passed it —
            the rate matters more than the count, since the busiest person will always have the most.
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
              {blame.length === 0 && (
                <tr><td colSpan={6} className={tdCls}>Nobody on record for these machines.</td></tr>
              )}
              {blame.map((b) => (
                <tr key={`${b.employee_id}-${b.station}`} className="border-b border-slate-100">
                  <td className={tdCls}>
                    <Link href={`/admin/employees/${b.employee_id}`} className="text-sky-700 hover:underline">
                      {b.name}
                    </Link>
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

      <div className="grid gap-6 lg:grid-cols-3">
        <Card title="Revenue vs expenses" className="lg:col-span-2">
          <FinanceChart data={series} />
        </Card>

        <Card title="Where the money goes">
          {categories.length === 0 ? (
            <p className="text-sm text-slate-500">
              No expenses in this period{writable ? " — add your first one below." : "."}
            </p>
          ) : (
            <div className="flex flex-col gap-3">
              {categories.map((c) => {
                const isOn = filtered === c.category;
                return (
                  <Link
                    key={c.category}
                    href={isOn ? "/admin/finance" : `/admin/finance?p=${period}&cat=${encodeURIComponent(c.category)}`}
                    className={`block rounded-lg p-2 transition hover:bg-slate-50 ${isOn ? "bg-sky-50" : ""}`}
                  >
                    <div className="flex items-baseline justify-between text-sm">
                      <span className={isOn ? "font-semibold text-sky-800" : "font-medium text-slate-700"}>
                        {c.category}
                      </span>
                      <span className="text-slate-500">{money2(c.total)}</span>
                    </div>
                    <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-slate-100">
                      <div
                        className="h-1.5 rounded-full bg-violet-600"
                        style={{ width: `${maxCat ? Math.round((c.total / maxCat) * 100) : 0}%` }}
                      />
                    </div>
                    <div className="mt-0.5 text-[11px] text-slate-400">
                      {c.count} {c.count === 1 ? "entry" : "entries"} · click to filter
                    </div>
                  </Link>
                );
              })}
            </div>
          )}
        </Card>
      </div>

      {writable && (
        <Card title="Enter an expense">
          {error && (
            <div className="mb-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
              Description, a category, a positive amount and a date are required.
            </div>
          )}
          <form
            action={addExpenseAction}
            className="grid grid-cols-1 items-end gap-3 sm:grid-cols-2 lg:grid-cols-[2fr_1fr_1fr_1fr_auto]"
          >
            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-slate-500">Description</span>
              <input name="description" placeholder="What was it for?" required className={inputCls} />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-slate-500">Category</span>
              <select name="category" className={inputCls} defaultValue="Other">
                {EXPENSE_CATEGORIES.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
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
            <Link href="/admin/finance" className="text-sky-700 hover:underline">
              ← Show all categories
            </Link>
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
              <tr>
                <td colSpan={writable ? 6 : 5} className={tdCls}>
                  No expenses recorded{filtered ? ` in ${filtered}` : ""}.
                </td>
              </tr>
            )}
            {expenses.map((e) => (
              <tr key={e.id} className="border-b border-slate-100">
                <td className={`${tdCls} whitespace-nowrap`}>{e.date}</td>
                <td className={tdCls}>
                  <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">
                    {e.category}
                  </span>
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
    </div>
  );
}

import Link from "next/link";
import { canSeeFinance, canWrite, requireView } from "@/lib/auth";
import { db } from "@/lib/db";
import type { Employee } from "@/lib/types";
import { money2, periodRange } from "@/lib/format";
import { employeeProfit, valueProducedByPerson } from "@/lib/metrics";
import { Card, inputCls, btnCls, thCls, tdCls } from "@/components/ui";
import RoleStationFields from "@/components/RoleStationFields";
import TeamValueChart from "./TeamValueChart";
import { createEmployeeAction } from "./actions";

export const dynamic = "force-dynamic";

type Span = "day" | "week" | "month" | "all";
const SPANS: { key: Span; label: string }[] = [
  { key: "day", label: "Today" },
  { key: "week", label: "7 days" },
  { key: "month", label: "30 days" },
  { key: "all", label: "All time" },
];

export default async function EmployeesPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; span?: string }>;
}) {
  const me = await requireView();
  const writable = canWrite(me);
  const showMoney = canSeeFinance(me); // managers never see wages, pay, or produced value
  const { error, span: spanParam } = await searchParams;
  const span: Span = (["day", "week", "month", "all"] as const).includes(spanParam as Span)
    ? (spanParam as Span)
    : "day";
  const conn = await db();
  const employees = await conn.all<Employee>(
    "SELECT * FROM employees ORDER BY active DESC, role, name"
  );
  const today = periodRange("day");

  const rows = await Promise.all(
    employees.map(async (e) => ({
      ...e,
      todayProfit: e.role === "worker" ? await employeeProfit(e, today.start, today.end) : null,
    }))
  );

  // Same window the toggle names, so the bars tie out to each person's page.
  // Skipped entirely for managers — the whole chart is a money metric.
  const spanRange = span === "all" ? null : periodRange(span);
  const valueProduced = showMoney ? await valueProducedByPerson(spanRange?.start, spanRange?.end) : [];

  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-xl font-bold">Employees</h1>
      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          {error === "duplicate" ? "That username is already taken." : "Name, username and password are required."}
        </div>
      )}

      <Card>
        <table className="w-full">
          <thead>
            <tr className="border-b border-slate-200">
              <th className={thCls}>Name</th>
              <th className={thCls}>Username</th>
              <th className={thCls}>Role / Station</th>
              {showMoney && <th className={thCls}>Wage</th>}
              {showMoney && <th className={thCls}>Today (produced − pay)</th>}
              <th className={thCls}>Status</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((e) => (
              <tr key={e.id} className="border-b border-slate-100 hover:bg-slate-50">
                <td className={tdCls}>
                  <Link href={`/admin/employees/${e.id}`} className="font-medium text-sky-700 hover:underline">
                    {e.name}
                  </Link>
                </td>
                <td className={`${tdCls} font-mono text-xs`}>{e.username}</td>
                <td className={tdCls}>
                  {e.role === "admin" ? (
                    <span className="font-semibold text-slate-900">Admin</span>
                  ) : e.role === "partner" ? (
                    <span className="rounded-full bg-sky-100 px-2 py-0.5 text-xs font-semibold text-sky-800">
                      Partner · view only
                    </span>
                  ) : e.role === "manager" ? (
                    <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-semibold text-emerald-800">
                      Manager
                    </span>
                  ) : (
                    e.station ?? "—"
                  )}
                </td>
                {showMoney && (
                  <td className={tdCls}>
                    {e.role === "worker" ? (
                      <>
                        {money2(e.hourly_wage)}/hr
                        {e.per_machine > 0 && <span className="text-slate-400"> · {money2(e.per_machine)}/machine</span>}
                      </>
                    ) : "—"}
                  </td>
                )}
                {showMoney && (
                  <td className={tdCls}>
                    {e.todayProfit ? (
                      <span className={e.todayProfit.net >= 0 ? "text-emerald-700 font-semibold" : "text-red-700 font-semibold"}>
                        {money2(e.todayProfit.net)}
                      </span>
                    ) : (
                      "—"
                    )}
                  </td>
                )}
                <td className={tdCls}>
                  {e.active ? (
                    <span className="text-emerald-700">active</span>
                  ) : (
                    <span className="text-slate-400">deactivated</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>

      {showMoney && (
      <Card title="Value produced by person">
        <div className="-mt-1 mb-3 flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-slate-500">
            Retail value of the machines each person <strong>fixed or cleaned</strong> ({(spanRange?.label ?? "All time").toLowerCase()}) —
            shipping and new-in-box don&apos;t count. Ties out to &ldquo;value produced&rdquo; on each page; click a name to open it.
          </p>
          <div className="flex items-center gap-1 text-xs">
            {SPANS.map((s) => (
              <Link
                key={s.key}
                href={`/admin/employees?span=${s.key}`}
                className={`rounded-lg px-2.5 py-1 font-medium ${
                  span === s.key ? "bg-slate-900 text-white" : "border border-slate-300 bg-white text-slate-600"
                }`}
              >
                {s.label}
              </Link>
            ))}
          </div>
        </div>
        <TeamValueChart rows={valueProduced} />
      </Card>
      )}

      {writable && (
        <details className="rounded-xl border border-slate-200 bg-white shadow-sm" open={!!error}>
          <summary className="cursor-pointer select-none px-4 py-3 text-sm font-semibold text-sky-700">
            + Add employee
          </summary>
          <form action={createEmployeeAction} className="grid grid-cols-1 gap-3 border-t border-slate-100 p-4 sm:grid-cols-3">
            <input name="name" placeholder="Full name" required className={inputCls} />
            <input name="email" placeholder="Email" type="email" className={inputCls} />
            <input name="phone" placeholder="Phone" className={inputCls} />
            <input name="username" placeholder="Username" required className={inputCls} />
            <input name="password" placeholder="Password" type="text" required className={inputCls} />
            <input name="wage" placeholder="Hourly wage ($)" type="number" step="0.25" min="0" className={inputCls} />
            <input name="per_machine" placeholder="Bonus per machine ($, optional)" type="number" step="0.01" min="0" className={inputCls} />
            <RoleStationFields />
            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-slate-500">Language</span>
              <select name="language" className={inputCls} defaultValue="en">
                <option value="en">English</option>
                <option value="es">Español</option>
              </select>
            </label>
            <div className="sm:col-span-3">
              <button className={btnCls}>Create account</button>
            </div>
          </form>
        </details>
      )}
    </div>
  );
}

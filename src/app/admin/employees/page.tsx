import Link from "next/link";
import { requireAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import type { Employee } from "@/lib/types";
import { money2, periodRange } from "@/lib/format";
import { employeeProfit } from "@/lib/metrics";
import { Card, inputCls, btnCls, thCls, tdCls } from "@/components/ui";
import { createEmployeeAction } from "./actions";

export const dynamic = "force-dynamic";

export default async function EmployeesPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  await requireAdmin();
  const { error } = await searchParams;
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
              <th className={thCls}>Wage</th>
              <th className={thCls}>Today (produced − pay)</th>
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
                    <span className="font-semibold text-slate-900">admin</span>
                  ) : (
                    e.station ?? "—"
                  )}
                </td>
                <td className={tdCls}>{e.role === "worker" ? money2(e.hourly_wage) + "/hr" : "—"}</td>
                <td className={tdCls}>
                  {e.todayProfit ? (
                    <span className={e.todayProfit.net >= 0 ? "text-emerald-700 font-semibold" : "text-red-700 font-semibold"}>
                      {money2(e.todayProfit.net)}
                    </span>
                  ) : (
                    "—"
                  )}
                </td>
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
          <select name="role" className={inputCls} defaultValue="worker">
            <option value="worker">Worker</option>
            <option value="admin">Admin</option>
          </select>
          <select name="station" className={inputCls} defaultValue="tester">
            <option value="tester">Station: Tester / repair</option>
            <option value="cleaner">Station: Cleaner</option>
            <option value="fulfiller">Station: Fulfiller / packer</option>
            <option value="returns">Station: Returns</option>
          </select>
          <select name="language" className={inputCls} defaultValue="en">
            <option value="en">English</option>
            <option value="es">Español</option>
          </select>
          <div className="sm:col-span-3">
            <button className={btnCls}>Create account</button>
          </div>
        </form>
      </details>
    </div>
  );
}

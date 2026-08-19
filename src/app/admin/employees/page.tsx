import Link from "next/link";
import { currentWarehouse, currentView } from "@/lib/warehouse";
import { canSeeFinance, canWrite, requireView, MIN_PASSWORD_LENGTH } from "@/lib/auth";
import { db } from "@/lib/db";
import type { Employee, Role, Station } from "@/lib/types";
import { money2, resolveRange } from "@/lib/format";
import { employeeProfit, valueProducedByPerson } from "@/lib/metrics";
import { Card, inputCls, btnCls, thCls, tdCls } from "@/components/ui";
import { DateRangePicker } from "@/components/DateRangePicker";
import RoleStationFields from "@/components/RoleStationFields";
import TeamValueChart from "./TeamValueChart";
import { createEmployeeAction } from "./actions";

export const dynamic = "force-dynamic";

export default async function EmployeesPage({
  searchParams,
}: {
  searchParams: Promise<{
    error?: string; p?: string; from?: string; to?: string; span?: string;
    name?: string; username?: string; email?: string; phone?: string;
    wage?: string; per_machine?: string; role?: string; stations?: string; language?: string;
  }>;
}) {
  const me = await requireView();
  const writable = canWrite(me);
  const showMoney = canSeeFinance(me); // managers never see wages, pay, or produced value
  const { error, span, ...sp } = await searchParams;
  /* What was typed before the error, handed back so the form is not emptied.
     Losing nine good fields because the tenth was wrong was most of the
     annoyance; the message was only the rest of it. */
  const was = (k: string) => (typeof sp[k as keyof typeof sp] === "string" ? String(sp[k as keyof typeof sp]) : "");
  // The same picker every other page uses. `span` was this page's own parameter
  // before that existed; it is still honoured so old links keep working, and
  // resolveRange already maps day/week/month onto today/7d/30d.
  const range = resolveRange({ ...sp, p: sp.p ?? span });
  const conn = await db();
  /* The team of the building you are looking at. Everyone already carries a
     warehouse — every existing account was Groveland's — so this changes nothing
     for Florida and gives New York a roster of its own. */
  const here = await currentWarehouse(me);
  /* **`scope` is the building this page is READING, and 0 means all of them.**
     `here` stays the real building for anything that has to name one. */
  const whView = await currentView(me);
  const scope = whView.all ? 0 : here.id;
  const employees = await conn.all<Employee>(
    "SELECT * FROM employees WHERE warehouse_id = ? ORDER BY active DESC, role, name",
    [scope]
  );
  // The picker drives this column too — it used to be pinned to today while the
  // chart below moved, so the two halves of the page disagreed.

  const rows = await Promise.all(
    employees.map(async (e) => ({
      ...e,
      rangeProfit: e.role === "worker" ? await employeeProfit(e, range.start, range.end, scope) : null,
    }))
  );

  // Same window the picker names, so the bars tie out to each person's page.
  // Skipped entirely for managers — the whole chart is a money metric.
  const valueProduced = showMoney ? await valueProducedByPerson(scope, range.start, range.end) : [];

  return (
    <div className="flex flex-col gap-6">
      {/* People and stations are both accounts, so they are found in the same
          place. Stations lived on a URL you had to be told about, which is not
          somewhere anyone finds anything. */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="mr-1 text-xl font-bold">Team</h1>
          <div className="inline-flex rounded-lg border border-slate-300 bg-white p-0.5 text-sm">
            <span className="rounded-md bg-slate-900 px-3 py-1.5 font-medium text-white">People</span>
            <Link
              href="/admin/kiosks"
              className="rounded-md px-3 py-1.5 font-medium text-slate-600 hover:bg-slate-100"
            >
              Stations
            </Link>
          </div>
        </div>
        {showMoney && <DateRangePicker range={range} basePath="/admin/employees" />}
      </div>
      {/* **The last branch used to be a fallback that lied.** Anything that was
          not a duplicate or a weak password — including a real database error
          the action had gone to the trouble of passing along — was announced as
          "Name, username and password are required", which sent the reader to
          check three fields that were already filled in. Unknown errors now say
          what actually happened. */}
      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          {error === "duplicate"
            ? "That username is already taken. Pick a different one."
            : error === "weakpw"
              ? `Password must be at least ${MIN_PASSWORD_LENGTH} characters.`
              : error.startsWith("missing:")
                ? `Still needs ${error.slice(8)}.`
                : error.startsWith("real:")
                  ? `Could not create that account: ${error.slice(5)}`
                  : error}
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
              {showMoney && <th className={thCls}>{range.label} (produced − pay)</th>}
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
                    {e.rangeProfit ? (
                      <span className={e.rangeProfit.net >= 0 ? "text-emerald-700 font-semibold" : "text-red-700 font-semibold"}>
                        {money2(e.rangeProfit.net)}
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
        <p className="-mt-1 mb-3 text-xs text-slate-500">
          Retail value of the machines each person <strong>fixed or cleaned</strong> ({range.label.toLowerCase()}) —
          shipping and new-in-box don&apos;t count. Ties out to &ldquo;value produced&rdquo; on each page; click a name to open it.
        </p>
        <TeamValueChart rows={valueProduced} />
      </Card>
      )}

      {writable && (
        <details className="rounded-xl border border-slate-200 bg-white shadow-sm" open={!!error}>
          <summary className="cursor-pointer select-none px-4 py-3 text-sm font-semibold text-sky-700">
            + Add employee
          </summary>
          <form action={createEmployeeAction} className="grid grid-cols-1 gap-3 border-t border-slate-100 p-4 sm:grid-cols-3">
            <input name="name" placeholder="Full name" required defaultValue={was("name")} className={inputCls} />
            <input name="email" placeholder="Email" type="email" defaultValue={was("email")} className={inputCls} />
            <input name="phone" placeholder="Phone" defaultValue={was("phone")} className={inputCls} />
            <input name="username" placeholder="Username" required defaultValue={was("username")} className={inputCls} />
            {/* minLength so the browser says so before a round trip does. */}
            <input name="password" placeholder={`Password (${MIN_PASSWORD_LENGTH}+ characters)`} type="text" required minLength={MIN_PASSWORD_LENGTH} className={inputCls} />
            <input name="wage" placeholder="Hourly wage ($)" type="number" step="0.25" min="0" defaultValue={was("wage")} className={inputCls} />
            <input name="per_machine" placeholder="Bonus per machine ($, optional)" type="number" step="0.01" min="0" defaultValue={was("per_machine")} className={inputCls} />
            {/* Role and stations survive an error too, so nothing has to be
                re-picked because a username was taken. */}
            <RoleStationFields
              defaultRole={(was("role") || "worker") as Role}
              defaultStations={was("stations") ? (was("stations").split(",") as Station[]) : undefined}
            />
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

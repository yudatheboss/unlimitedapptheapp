import { notFound } from "next/navigation";
import Link from "next/link";
import { canSeeFinance, canWrite, requireView } from "@/lib/auth";
import { db } from "@/lib/db";
import type { Employee } from "@/lib/types";
import { dayKey, duration, etDayStart, etMinutesOfDay, fmtDate, fmtTime, money2, periodRange } from "@/lib/format";
import { employeeProfit, hoursWorkedByDay } from "@/lib/metrics";
import { Card, Stat, inputCls, btnCls, tdCls, thCls } from "@/components/ui";
import { updateEmployeeAction } from "../actions";
import RoleStationFields from "@/components/RoleStationFields";
import { stationsOf } from "@/lib/types";
import EmployeeTimeline, { type DayScans } from "./EmployeeTimeline";

export const dynamic = "force-dynamic";

export default async function EmployeePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ view?: string; d?: string; saved?: string; error?: string }>;
}) {
  const me = await requireView();
  const writable = canWrite(me);
  const showMoney = canSeeFinance(me); // managers see output counts, never wage/pay/value
  const { id } = await params;
  const { view = "day", d, saved, error } = await searchParams;
  const conn = await db();
  const emp = await conn.get<Employee>("SELECT * FROM employees WHERE id = ?", [Number(id)]);
  if (!emp) notFound();

  // ----- graph range -----
  const refDay = d ?? dayKey(new Date().toISOString());
  // Anchor at noon UTC — always the same East Coast calendar day — then take
  // ET midnights. Parsing the day in server-local time put the whole window a
  // day off on Vercel (UTC): today's scans missed their bucket and the plot
  // came up empty while the ET-based stats next to it stayed right.
  const anchor = new Date(`${refDay}T12:00:00Z`);
  const dayStart = etDayStart(anchor, 0);
  const rangeStart = etDayStart(anchor, view === "week" ? 6 : 0);
  const rangeEnd = etDayStart(new Date(anchor.getTime() + 86_400_000), 0);

  const scans = await conn.all<{
    scanned_at: string; to_state: string | null; serial: string; item_name: string | null;
  }>(
    `SELECT s.scanned_at, s.to_state, s.serial, c.item_name
     FROM scans s LEFT JOIN catalog c ON c.model_number = s.model_number
     WHERE s.employee_id = ? AND s.accepted = 1 AND s.scanned_at >= ? AND s.scanned_at < ?
     ORDER BY s.scanned_at`,
    [emp!.id, rangeStart.toISOString(), rangeEnd.toISOString()]
  );

  const nDays = view === "week" ? 7 : 1;
  const days: DayScans[] = [];
  for (let i = 0; i < nDays; i++) {
    // Each bucket anchored to its own ET midnight, so its key matches the ET
    // dayKey the scans below are grouped by.
    const dd = etDayStart(anchor, nDays - 1 - i);
    days.push({ day: dayKey(dd.toISOString()), label: fmtDate(dd.toISOString()), points: [] });
  }
  const dayIndex = new Map(days.map((x, i) => [x.day, i]));
  for (const s of scans) {
    const i = dayIndex.get(dayKey(s.scanned_at));
    if (i === undefined) continue;
    days[i].points.push({
      // ET minutes, not the server's clock — a 10:32 AM scan plots at 10:32.
      minutes: etMinutesOfDay(s.scanned_at),
      cum: days[i].points.length + 1,
      time: fmtTime(s.scanned_at),
      text: `${s.item_name ?? s.serial} → ${s.to_state}`,
      state: s.to_state ?? "",
    });
  }

  // ----- metrics panel -----
  const today = periodRange("day");
  const week = periodRange("week");
  const monthR = periodRange("month");
  const pToday = await employeeProfit(emp!, today.start, today.end);
  const pWeek = await employeeProfit(emp!, week.start, week.end);
  const hoursWeek = await hoursWorkedByDay(emp!.id, week.start, week.end);
  const hoursMonth = await hoursWorkedByDay(emp!.id, monthR.start, monthR.end);
  const weekHours = hoursWeek.reduce((a, b) => a + b.hours, 0);
  const daysWorkedMonth = hoursMonth.length;
  const scansMonth = hoursMonth.reduce((a, b) => a + b.scans, 0);
  const avgPerHour = pToday.hours > 0.05 ? pToday.units / pToday.hours : NaN;
  const avgPerDay = daysWorkedMonth ? scansMonth / daysWorkedMonth : NaN;

  const prevDay = new Date(dayStart); prevDay.setDate(prevDay.getDate() - (view === "week" ? 7 : 1));
  const nextDay = new Date(dayStart); nextDay.setDate(nextDay.getDate() + (view === "week" ? 7 : 1));

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold">{emp.name}</h1>
          <div className="text-sm text-slate-500">
            {emp.role === "admin" ? "Admin" : emp.role === "partner" ? "Partner · view only" : emp.role === "manager" ? "Manager" : `Worker — ${emp.station}`}
            {showMoney ? ` · ${money2(emp.hourly_wage)}/hr` : ""} ·{" "}
            {emp.active ? "active" : "deactivated"}
          </div>
        </div>
        <div className="flex items-center gap-2 text-sm">
          <Link href={`?view=${view}&d=${dayKey(prevDay.toISOString())}`} className="rounded-lg border border-slate-300 bg-white px-3 py-1.5">←</Link>
          <span className="font-medium">{view === "week" ? "Week ending " : ""}{fmtDate(dayStart.toISOString())}</span>
          <Link href={`?view=${view}&d=${dayKey(nextDay.toISOString())}`} className="rounded-lg border border-slate-300 bg-white px-3 py-1.5">→</Link>
          <Link
            href={`?view=day&d=${refDay}`}
            className={`rounded-lg px-3 py-1.5 ${view === "day" ? "bg-slate-900 text-white" : "border border-slate-300 bg-white"}`}
          >
            Day
          </Link>
          <Link
            href={`?view=week&d=${refDay}`}
            className={`rounded-lg px-3 py-1.5 ${view === "week" ? "bg-slate-900 text-white" : "border border-slate-300 bg-white"}`}
          >
            Week
          </Link>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <Card title="Scan timeline" className="lg:col-span-2">
          <EmployeeTimeline days={days} />
        </Card>

        <div className="flex flex-col gap-3">
          <div className="grid grid-cols-2 gap-3">
            <Stat label="Machines today" value={String(pToday.units)} />
            <Stat label="Machines this week" value={String(pWeek.units)} />
            <Stat label="Avg / hour (today)" value={isNaN(avgPerHour) ? "—" : avgPerHour.toFixed(1)} />
            <Stat label="Avg / day (30d)" value={isNaN(avgPerDay) ? "—" : avgPerDay.toFixed(1)} />
            <Stat label="Hours today" value={pToday.hours.toFixed(1) + "h"} />
            <Stat label="Hours this week" value={weekHours.toFixed(1) + "h"} />
          </div>
          {showMoney && (
          <Card title="Output vs pay">
            <div className="flex flex-col gap-2 text-sm">
              <div className="flex justify-between"><span className="text-slate-500">Value produced today</span><span className="font-semibold">{money2(pToday.produced)}</span></div>
              {pToday.hourlyPay > 0 && (
                <div className="flex justify-between"><span className="text-slate-500">Hourly pay ({money2(emp.hourly_wage)}/hr × {pToday.hours.toFixed(1)}h)</span><span className="font-semibold">−{money2(pToday.hourlyPay)}</span></div>
              )}
              {emp.per_machine > 0 && (
                <div className="flex justify-between"><span className="text-slate-500">Per-machine ({money2(emp.per_machine)} × {pToday.machines})</span><span className="font-semibold">−{money2(pToday.piecePay)}</span></div>
              )}
              {pToday.hourlyPay === 0 && emp.per_machine === 0 && (
                <div className="flex justify-between"><span className="text-slate-500">Pay today</span><span className="font-semibold">−{money2(pToday.cost)}</span></div>
              )}
              <div className="flex justify-between border-t border-slate-200 pt-2">
                <span className="font-semibold">Net today</span>
                <span className={`font-bold ${pToday.net >= 0 ? "text-emerald-700" : "text-red-700"}`}>{money2(pToday.net)}</span>
              </div>
              <div className="flex justify-between">
                <span className="font-semibold">Net this week</span>
                <span className={`font-bold ${pWeek.net >= 0 ? "text-emerald-700" : "text-red-700"}`}>{money2(pWeek.net)}</span>
              </div>
            </div>
          </Card>
          )}
        </div>
      </div>

      <Card title="Hours worked (last 7 days)">
        <table className="w-full">
          <thead>
            <tr className="border-b border-slate-200">
              <th className={thCls}>Day</th>
              <th className={thCls}>First scan</th>
              <th className={thCls}>Last scan</th>
              <th className={thCls}>Hours</th>
              <th className={thCls}>Scans</th>
            </tr>
          </thead>
          <tbody>
            {hoursWeek.length === 0 && (
              <tr><td className={tdCls} colSpan={5}>No scans this week.</td></tr>
            )}
            {hoursWeek.map((h) => (
              <tr key={h.day} className="border-b border-slate-100">
                <td className={tdCls}>
                  <Link className="text-sky-700 hover:underline" href={`?view=day&d=${h.day}`}>{h.day}</Link>
                </td>
                <td className={tdCls}>{fmtTime(h.first)}</td>
                <td className={tdCls}>{fmtTime(h.last)}</td>
                <td className={tdCls}>{duration(h.hours * 3_600_000)}</td>
                <td className={tdCls}>{h.scans}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>

      {writable && (
      /* Collapsed by default so the edit fields can't be nudged while reading
         the performance graph. Opens on its own after a save/error. Admin-only. */
      <details className="rounded-xl border border-slate-200 bg-white shadow-sm" open={!!saved || error === "lastadmin"}>
        <summary className="cursor-pointer select-none px-4 py-3 text-sm font-semibold text-sky-700">
          Edit account — role, wage, stations, password
        </summary>
        <div className="border-t border-slate-100 p-4">
        {saved && (
          <div className="mb-3 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-700">
            Saved.
          </div>
        )}
        {error === "lastadmin" && (
          <div className="mb-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
            This is the last active admin. Make someone else an admin first, or you&apos;d lock
            everyone out.
          </div>
        )}
        <form action={updateEmployeeAction} className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <input type="hidden" name="id" value={emp.id} />
          <input name="name" defaultValue={emp.name} className={inputCls} />
          <input name="email" defaultValue={emp.email ?? ""} placeholder="Email" className={inputCls} />
          <input name="phone" defaultValue={emp.phone ?? ""} placeholder="Phone" className={inputCls} />
          <RoleStationFields defaultRole={emp.role} defaultStations={stationsOf(emp)} />
          <label className="flex flex-col gap-1">
            <span className="text-xs font-medium text-slate-500">Language</span>
            <select name="language" defaultValue={emp.language} className={inputCls}>
              <option value="en">English</option>
              <option value="es">Español</option>
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-xs font-medium text-slate-500">Hourly wage</span>
            <input name="wage" type="number" step="0.25" min="0" defaultValue={emp.hourly_wage} className={inputCls} />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-xs font-medium text-slate-500">Bonus per machine</span>
            <input name="per_machine" type="number" step="0.01" min="0" defaultValue={emp.per_machine} className={inputCls} />
            <span className="text-xs text-slate-400">Paid for each machine they move forward. Leave 0 for hourly-only.</span>
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-xs font-medium text-slate-500">New password</span>
            <input name="new_password" placeholder="Leave blank to keep" className={inputCls} />
          </label>
          <label className="flex items-center gap-2 pt-5 text-sm">
            <input type="checkbox" name="active" defaultChecked={!!emp.active} className="h-4 w-4" />
            Active
          </label>
          <div className="pt-4">
            <button className={btnCls}>Save</button>
          </div>
        </form>
        </div>
      </details>
      )}
    </div>
  );
}

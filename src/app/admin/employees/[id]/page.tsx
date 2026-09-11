/* scope-ok: one person, found by id, and their own work. */
import { notFound } from "next/navigation";
import Link from "next/link";
import { canSeeFinance, canWrite, requireFinanceView } from "@/lib/auth";
import { db } from "@/lib/db";
import type { Employee } from "@/lib/types";
import {
  dayKey, duration, etDayStartOf, etMinutesOfDay, fmtDate, fmtTime,
  money2, resolveRange, shiftYmd,
} from "@/lib/format";
import { machinesMoved } from "@/lib/metrics";
import { ingestPunches, isPayrollRole, timesheet } from "@/lib/timeclock";
import { inputCls, btnCls, tdCls, thCls } from "@/components/ui";
import { DateRangePicker } from "@/components/DateRangePicker";
import { updateEmployeeAction } from "../actions";
import RoleStationFields from "@/components/RoleStationFields";
import { stationsOf } from "@/lib/types";
import EmployeeTimeline, { type DayScans } from "./EmployeeTimeline";

export const dynamic = "force-dynamic";

/**
 * A pane, and one figure on it.
 *
 * `Card` and `Stat` in `components/ui` still paint `bg-white`, and on the blue
 * ground the owner asked for on 10 Sep 2026 — *"I want all white panes on white
 * background to be the colour blue, for contrast"* — a white tile is the exact
 * thing he was pointing at. Same geometry, same type scale, one colour
 * different. Do not swap these back for `Card`/`Stat` without checking what
 * colour those render.
 */
function Pane({
  title, children, className = "",
}: { title?: string; children: React.ReactNode; className?: string }) {
  return (
    <section className={`pane p-4 ${className}`}>
      {title && (
        <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-slate-500">{title}</h2>
      )}
      {children}
    </section>
  );
}

function Tile({ label, value }: { label: string; value: string }) {
  return (
    <div className="pane p-4">
      <div className="text-xs font-medium uppercase tracking-wide text-slate-500">{label}</div>
      <div className="mt-1 text-2xl font-bold tabular-nums text-slate-900">{value}</div>
    </div>
  );
}

export default async function EmployeePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{
    view?: string; d?: string; p?: string; from?: string; to?: string;
    saved?: string; error?: string;
  }>;
}) {
  /* Same gate as the list it is reached from: one person's wage and hours is
     the same fact as everybody's, one row at a time. */
  const me = await requireFinanceView();
  const writable = canWrite(me);
  const showMoney = canSeeFinance(me); // managers see output counts, never wage/pay/value
  const { id } = await params;
  const { view, d, saved, error, ...sp } = await searchParams;
  const conn = await db();
  const emp = await conn.get<Employee>("SELECT * FROM employees WHERE id = ?", [Number(id)]);
  if (!emp) notFound();

  // ----- graph range -----
  // The same picker every other page uses. This page had its own day/week
  // toggle first; those links still resolve — `d` was the last day shown, and
  // week meant the six days before it — so nothing already bookmarked breaks.
  const legacy =
    d && !sp.p && !sp.from && !sp.to
      ? view === "week"
        ? { from: shiftYmd(d, -6), to: d }
        : { from: d, to: d }
      : null;
  const range = resolveRange(legacy ?? sp);

  // One small chart per day, so a long range would try to draw hundreds of
  // them. Only the timeline is capped, and it says so — the figures beside it
  // still cover the whole selected window.
  const CHART_DAYS = 31;
  const spanDays =
    Math.round(
      (etDayStartOf(range.to).getTime() - etDayStartOf(range.from).getTime()) / 86_400_000
    ) + 1;
  const nDays = Math.min(Math.max(spanDays, 1), CHART_DAYS);
  const chartFrom = shiftYmd(range.to, -(nDays - 1));
  const chartStart = etDayStartOf(chartFrom);
  const chartEnd = etDayStartOf(shiftYmd(range.to, 1));

  const scans = await conn.all<{
    scanned_at: string; from_state: string | null; to_state: string | null;
    serial: string; item_name: string | null; source_id: number | null; source_name: string | null;
  }>(
    `SELECT s.scanned_at, s.from_state, s.to_state, s.serial, c.item_name,
            u.source_id, src.name AS source_name
     FROM scans s
     LEFT JOIN catalog c ON c.model_number = s.model_number
     LEFT JOIN units u ON u.serial = s.serial
     LEFT JOIN sources src ON src.id = u.source_id
     WHERE s.employee_id = ? AND s.accepted = 1 AND s.bookkeeping = 0
       AND s.scanned_at >= ? AND s.scanned_at < ?
     ORDER BY s.scanned_at`,
    [emp!.id, chartStart.toISOString(), chartEnd.toISOString()]
  );

  const days: DayScans[] = [];
  for (let i = 0; i < nDays; i++) {
    // Each bucket anchored to its own ET midnight, so its key matches the ET
    // dayKey the scans below are grouped by.
    const key = shiftYmd(chartFrom, i);
    const dd = etDayStartOf(key);
    days.push({ day: key, label: fmtDate(dd.toISOString()), points: [] });
  }
  const dayIndex = new Map(days.map((x, i) => [x.day, i]));

  /* **QR-coding is one action, not one action per machine.**
     A batch of fifteen writes fifteen origin rows inside the same tenth of a
     second, and plotting them as fifteen dots says the person did fifteen
     things at 8:03 — which is not work anybody did, it is one form being
     submitted. Worse, it drowns the real scans either side of it.

     So origin rows are collapsed to one point per batch, carrying the count.
     Everything else stays one dot per machine, because those genuinely happen
     one machine at a time. */
  const ORIGIN = new Set(["EXISTING", "SHIPMENT", "RETURNS", "DELIVERY"]);
  const batches = new Map<string, {
    at: string; n: number; names: Set<string>; batch: string | null;
  }>();

  for (const s of scans) {
    const i = dayIndex.get(dayKey(s.scanned_at));
    if (i === undefined) continue;

    if (s.from_state && ORIGIN.has(s.from_state)) {
      const key = `${s.source_id ?? "?"}|${dayKey(s.scanned_at)}`;
      const b = batches.get(key);
      if (b) {
        b.n += 1;
        if (s.item_name) b.names.add(s.item_name);
      } else {
        batches.set(key, {
          at: s.scanned_at,
          n: 1,
          names: new Set(s.item_name ? [s.item_name] : []),
          batch: s.source_name,
        });
      }
      continue;
    }

    days[i].points.push({
      // ET minutes, not the server's clock — a 10:32 AM scan plots at 10:32.
      minutes: etMinutesOfDay(s.scanned_at),
      cum: days[i].points.length + 1,
      time: fmtTime(s.scanned_at),
      text: `${s.item_name ?? s.serial} → ${s.to_state}`,
      state: s.to_state ?? "",
    });
  }

  for (const b of batches.values()) {
    const i = dayIndex.get(dayKey(b.at));
    if (i === undefined) continue;
    const names = [...b.names];
    const what =
      names.length === 0 ? "machines"
      : names.length === 1 ? names[0]
      : `${names[0]} +${names.length - 1} more`;
    days[i].points.push({
      minutes: etMinutesOfDay(b.at),
      cum: days[i].points.length + 1,
      time: fmtTime(b.at),
      text: `QR coded ${b.n} × ${what}${b.batch ? ` — ${b.batch}` : ""}`,
      state: "QRCODED",
      n: b.n,
    });
  }
  for (const d of days) d.points.sort((a, b) => a.minutes - b.minutes);

  // ----- metrics panel -----
  // Every number here answers for the window the picker names. It used to be
  // pinned to today/this-week/30-days no matter what was selected, so changing
  // the dates moved the graph while the figures beside it stayed still — which
  // made them look like they disagreed with the chart.
  /* **Hours come from the reader, not from the scan log.** They used to be the
     gap between a person's first and last scan of the day, which counts lunch
     as work and misses the hour before the first machine. There is a
     fingerprint terminal on the wall now and it knows. */
  await ingestPunches();
  const sheet = await timesheet(emp!.warehouse_id ?? 0, range.start, range.end);
  const mine = sheet.rows.find((r) => r.employeeId === emp!.id) ?? null;
  const workDays = mine?.days ?? [];
  const rangeHours = mine?.hours ?? 0;
  const daysWorked = workDays.length;
  const machines = await machinesMoved(emp!.id, range.start, range.end, emp!.warehouse_id ?? 1);
  /* An owner or an admin is not paid for time, so the clock does not belong on
     their page any more than it belongs in the payroll table. */
  const onPayroll = isPayrollRole(emp!.role);
  // Per-hour is only meaningful once there's a real shift behind it; per-day
  // divides by days actually worked, so days off don't drag the average down.
  const avgPerHour = rangeHours > 0.05 ? machines / rangeHours : NaN;
  const avgPerDay = daysWorked ? machines / daysWorked : NaN;
  const spanLabel = range.label.toLowerCase();

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold">{emp.name}</h1>
          <div className="text-sm text-slate-500">
            {emp.role === "admin" ? "Admin" : emp.role === "partner" ? "Partner · sets prices" : emp.role === "manager" ? "Manager" : `Worker — ${emp.station}`}
            {showMoney ? ` · ${money2(emp.hourly_wage)}/hr` : ""} ·{" "}
            {emp.active ? "active" : "deactivated"}
          </div>
        </div>
        <DateRangePicker range={range} basePath={`/admin/employees/${emp.id}`} />
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <Pane title={`Scan timeline — ${range.label.toLowerCase()}`} className="lg:col-span-2">
          {spanDays > nDays && (
            <p className="-mt-1 mb-2 text-xs text-slate-400">
              Showing the most recent {nDays} days of that range.
            </p>
          )}
          <EmployeeTimeline days={days} />
        </Pane>

        <div className="flex flex-col gap-3">
          <div className="grid grid-cols-2 gap-3">
            {onPayroll && <Tile label={`Hours · ${spanLabel}`} value={rangeHours.toFixed(2) + "h"} />}
            {onPayroll && showMoney && (
              <Tile label={`Pay · ${spanLabel}`} value={money2(mine?.pay ?? 0)} />
            )}
            {onPayroll && <Tile label="Days worked" value={String(daysWorked)} />}
            <Tile label={`Machines · ${spanLabel}`} value={String(machines)} />
            <Tile label="Avg / hour" value={isNaN(avgPerHour) ? "—" : avgPerHour.toFixed(1)} />
            <Tile label="Avg / day worked" value={isNaN(avgPerDay) ? "—" : avgPerDay.toFixed(1)} />
          </div>
          {/* **The output-vs-pay card is gone.** It valued a person's week at
              the retail price of everything they cleaned or repaired, minus
              their wages, and called the difference their net. Owner, 4 Sep
              2026: *"Our finance metrics per item are not set in stone, so that
              entire metric is bullshit."* A number built on catalog prices
              nobody has agreed to is worse than no number, because it looks
              like a fact. What is left is what payroll actually needs: hours
              from the reader, and the pay that follows from them. */}
        </div>
      </div>

      {onPayroll && (
      <Pane title={`Hours on the clock — ${spanLabel}`}>
        <div className="overflow-x-auto">
        <table className="w-full">
          <thead>
            <tr className="border-b border-pane-edge bg-app/70">
              <th className={thCls}>Day</th>
              <th className={thCls}>In and out</th>
              <th className={`${thCls} text-right`}>Hours</th>
              {showMoney && <th className={`${thCls} text-right`}>Pay</th>}
            </tr>
          </thead>
          <tbody>
            {workDays.length === 0 && (
              <tr>
                <td className="px-3 py-8 text-center text-sm text-slate-500" colSpan={showMoney ? 4 : 3}>
                  {mine
                    ? "No punches in this period. Widen the dates above."
                    : "No reader PIN on this account yet. Set one under Edit account below."}
                </td>
              </tr>
            )}
            {workDays.slice(0, 60).map((d) => (
              <tr key={d.day} className="border-b border-slate-100 hover:bg-sky-50/60">
                <td className={`${tdCls} tabular-nums`}>
                  {/* Opens that single day — from/to is what the picker speaks. */}
                  <Link className="press text-sky-700 hover:underline" href={`?from=${d.day}&to=${d.day}`}>{d.day}</Link>
                </td>
                <td className={`${tdCls} tabular-nums`}>
                  {d.sessions
                    .map((x) => `${x.in.slice(11, 16)}–${x.out ? x.out.slice(11, 16) : "—"}`)
                    .join(", ")}
                </td>
                <td className={`${tdCls} text-right tabular-nums`}>
                  {d.open ? (
                    <span className="text-amber-700">no clock-out</span>
                  ) : (
                    d.hours.toFixed(2) + "h"
                  )}
                </td>
                {showMoney && (
                  <td className={`${tdCls} text-right tabular-nums`}>
                    {money2(d.hours * Number(emp.hourly_wage ?? 0))}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      </Pane>
      )}

      {writable && (
      /* Collapsed by default so the edit fields can't be nudged while reading
         the performance graph. Opens on its own after a save/error. Admin-only. */
      <details className="pane" open={!!saved || error === "lastadmin"}>
        <summary className="press cursor-pointer select-none rounded-xl px-4 py-3 text-sm font-semibold text-sky-700 hover:bg-sky-50/60">
          Edit account — role, wage, stations, password
        </summary>
        <div className="border-t border-pane-edge p-4">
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
          {/* **Where the reader PIN lives now.** It came off the team page once
              the device started matching people by name — a box asking a
              question that is already answered is clutter — but it still has to
              be changeable somewhere when the match is wrong. */}
          <label className="flex flex-col gap-1">
            <span className="text-xs font-medium text-slate-500">Fingerprint reader PIN</span>
            <input
              name="device_pin"
              defaultValue={emp.device_pin ?? ""}
              placeholder="none"
              className={`${inputCls} tabular-nums`}
            />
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
            <button className={`${btnCls} press`}>Save</button>
          </div>
        </form>
        </div>
      </details>
      )}
    </div>
  );
}

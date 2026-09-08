import Link from "next/link";
import { currentWarehouse, currentView } from "@/lib/warehouse";
import { canSeeFinance, canWrite, requireView, MIN_PASSWORD_LENGTH } from "@/lib/auth";
import { db } from "@/lib/db";
import type { Employee, Role, Station } from "@/lib/types";
import { money2, resolveRange } from "@/lib/format";
import {
  deviceRoster, ingestPunches, isPayrollRole, readerHealth, syncDeviceUsers, timesheet, type WorkDay,
} from "@/lib/timeclock";
import { Card, inputCls, btnCls, thCls, tdCls } from "@/components/ui";
import { DateRangePicker } from "@/components/DateRangePicker";
import RoleStationFields from "@/components/RoleStationFields";
import { askReaderForUsersAction, createEmployeeAction, setDevicePinAction } from "./actions";

export const dynamic = "force-dynamic";

const hrs = (n: number) => `${n.toFixed(2)}h`;
const clock = (iso: string) => iso.slice(11, 16);

/** Mon 1 Sep — short enough for a column, unambiguous enough for a timesheet. */
function dayLabel(day: string): string {
  const d = new Date(`${day}T12:00:00`);
  return d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
}

/**
 * The team, as a payroll sheet.
 *
 * **It used to be a scoreboard and the score was made up.** Every worker carried
 * a "value produced" figure — the retail price of everything they cleaned or
 * repaired — and a profit line of produced minus pay. Owner, 4 Sep 2026: *"Our
 * finance metrics per item are not set in stone, so that entire metric is
 * bullshit. Strip it from everywhere, I don't want to see it."* He is right: a
 * number built on catalog prices that nobody has agreed to is worse than no
 * number, because it looks like a fact and gets read as one.
 *
 * **And the hours were a guess too.** They were the gap between a person's first
 * and last scan of the day, which counts a lunch break as work and misses the
 * hour before the first machine. There is a fingerprint reader on the wall now.
 * It knows.
 *
 * So this page answers the question the accountant actually opens it for: **how
 * many hours did each person work in this window, and what are they owed.** Pick
 * a range, read the total, open a person to see the days.
 */
export default async function EmployeesPage({
  searchParams,
}: {
  searchParams: Promise<{
    error?: string; p?: string; from?: string; to?: string; span?: string;
    name?: string; username?: string; email?: string; phone?: string;
    wage?: string; per_machine?: string; role?: string; stations?: string; language?: string;
    device_pin?: string;
  }>;
}) {
  const me = await requireView();
  const writable = canWrite(me);
  const showMoney = canSeeFinance(me); // managers never see wages or pay
  const { error, span, ...sp } = await searchParams;
  const was = (k: string) => (typeof sp[k as keyof typeof sp] === "string" ? String(sp[k as keyof typeof sp]) : "");
  const range = resolveRange({ ...sp, p: sp.p ?? span });

  const conn = await db();
  const here = await currentWarehouse(me);
  const whView = await currentView(me);
  const scope = whView.all ? 0 : here.id;

  /* **Parsed on the way in, every time.** The reader posts whenever it likes and
     there is no job runner here; ingestion is an upsert keyed on the punch
     itself, so doing it on page load costs one query when there is nothing new
     and cannot double-count when there is. */
  await ingestPunches();
  /* **The reader knows everybody's name, so nobody types a PIN.** Owner, 4 Sep
     2026: *"You can't pull that data for me? Each user has a name and user id
     assigned to them on the physical machine."* He was right and the app was
     asking for something it already had: the `USER PIN=5 Name=Domingo` lines
     arrive inside OPERLOG batches, and only ATTLOG was being read. Matched on
     the name, and only where the name identifies exactly one person. */
  const linkedNow = await syncDeviceUsers();
  const { rows: sheet, unclaimed } = await timesheet(scope, range.start, range.end);
  const roster = await deviceRoster();
  const health = await readerHealth();
  /* Sorted by who has been in longest, which is the order somebody scanning the
     row actually cares about. */
  const onClock = sheet
    .filter((r) => r.openSince)
    .sort((a, b) => b.elapsedNow - a.elapsedNow);
  /* **The COALESCE form, not `warehouse_id = ?`.** On the combined view `scope`
     is 0, and `warehouse_id = 0` matches nobody — so the roster came back empty
     while the summary above it, which already used this form, cheerfully
     reported "1 of 3". A page disagreeing with itself is how that got noticed. */
  const employees = await conn.all<Employee & { device_pin: string | null }>(
    `SELECT * FROM employees
      WHERE warehouse_id = COALESCE(NULLIF(?,0), warehouse_id)
      ORDER BY active DESC, role, name`,
    [scope]
  );
  const byId = new Map(sheet.map((r) => [r.employeeId, r]));

  /* **Two groups, because they are paid two different ways.** Owner, 4 Sep 2026:
     *"Isaac and Yehuda do not have their hours tracked — they are
     partner/administrators. We're not part of the team, we're separate."* They
     were sitting in the payroll table with a $0.00 against their names, which
     reads as an unpaid week rather than as somebody who is not paid by the hour.
     Managers stay: a manager here runs the floor on an hourly wage. */
  const paid = employees.filter((e) => isPayrollRole(e.role));
  const principals = employees.filter((e) => !isPayrollRole(e.role));

  const paidSheet = sheet.filter((r) => isPayrollRole(r.role));
  const totalHours = paidSheet.reduce((a, r) => a + r.hours, 0);
  const totalPay = paidSheet.reduce((a, r) => a + r.pay, 0);
  const worked = paidSheet.filter((r) => r.hours > 0).length;
  const openDays = paidSheet.reduce((a, r) => a + r.openDays, 0);

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        {/* The heading said "Team" and the tab beside it said "People", which
            is one label too many for two things. The tabs name themselves. */}
        <div className="inline-flex rounded-lg border border-slate-300 bg-white p-0.5 text-sm">
          <span className="rounded-md bg-slate-900 px-3 py-1.5 font-medium text-white">People</span>
          <Link
            href="/admin/kiosks"
            className="rounded-md px-3 py-1.5 font-medium text-slate-600 hover:bg-slate-100"
          >
            Stations
          </Link>
        </div>
        {/* The picker drives every figure on the page, so everybody gets it —
            it used to be hidden from managers because it only moved the money. */}
        <DateRangePicker range={range} basePath="/admin/employees" />
      </div>

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          {error === "duplicate"
            ? "That username is already taken."
            : error === "password"
              ? `A password needs at least ${MIN_PASSWORD_LENGTH} characters.`
              : error === "required"
                ? "Name, username and password are required."
                : decodeURIComponent(error)}
        </div>
      )}

      {/* **Who is on the clock right now.** Owner, 8 Sep 2026: *"It still says
          0 hours although they clocked in already... saying 0.00 hours when
          they logged in already makes no sense."*

          An unfinished shift is worth nothing to payroll and that stays true —
          nothing here is added to a total or to anybody's pay. But a page that
          answers only the payroll question is silent all morning about the
          people standing in the building, which is the question actually being
          asked at ten o'clock. Both are answered now, apart, so neither is
          mistaken for the other. */}
      {onClock.length > 0 && (
        <section className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 shadow-sm">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-[11px] font-semibold uppercase tracking-wide text-emerald-800">
              On the clock now · {onClock.length}
            </h2>
            <span className="text-[11px] text-emerald-700">
              Time so far today. Not counted as hours until they clock out.
            </span>
          </div>
          <ul className="mt-2 flex flex-wrap gap-2">
            {onClock.map((r) => (
              <li
                key={r.employeeId}
                className="rounded-lg border border-emerald-300 bg-white px-3 py-1.5 text-sm"
              >
                <span className="font-semibold text-slate-900">{r.name}</span>
                <span className="ml-2 tabular-nums text-slate-500">
                  in at {r.openSince!.slice(11, 16)}
                </span>
                <span className="ml-2 font-semibold tabular-nums text-emerald-700">
                  {hrs(r.elapsedNow)} so far
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* ---- the week, in one line ---- */}
      <section className="rounded-xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-wrap items-end gap-x-10 gap-y-4 px-4 py-4 tabular-nums">
          <div>
            <div className="text-[11px] uppercase tracking-wide text-slate-400">
              Hours · {range.label.toLowerCase()}
            </div>
            <div className="text-[2rem] font-bold leading-none text-slate-900">{hrs(totalHours)}</div>
          </div>
          {showMoney && (
            <div>
              <div className="text-[11px] uppercase tracking-wide text-slate-400">Payroll owed</div>
              <div className="text-[2rem] font-bold leading-none text-slate-900">{money2(totalPay)}</div>
            </div>
          )}
          <div>
            <div className="text-[11px] uppercase tracking-wide text-slate-400">Worked</div>
            <div className="text-xl font-semibold text-slate-900">
              {worked} of {sheet.length}
            </div>
          </div>
        </div>
        {/* Said out loud rather than rounded away: a day with an odd number of
            punches is somebody who never clocked out, and it is worth nothing
            in the total until a person fixes it. */}
        {/* **A quiet reader and a quiet week look the same on a timesheet.**
            Both are no hours. The device polls every few seconds regardless, so
            a live connection is not evidence that anything is being recorded —
            on 6 Sep it had been polling continuously and had not sent a punch
            since the 4th, straight through a working Friday. Silence gets said. */}
        {/* **Off the network and merely not uploading are different faults.**
            The old banner said "it is still connected" whatever the truth was,
            because it only ever looked at when a punch last arrived. On 8 Sep
            2026 the reader had been silent for 37 hours — a clean stop on the
            Sunday evening, no gaps before it — and the page sent somebody to
            check an upload setting on a box that was not talking at all. */}
        {health.offlineHours != null ? (
          <p className="border-t border-slate-100 bg-rose-50 px-4 py-2 text-[11px] font-semibold text-rose-800">
            The reader has not reached this app in {health.offlineHours} hours. Presses since then
            are held on the device itself and arrive once it is back, so nothing is lost. Check its
            power and its network connection.
          </p>
        ) : (
          health.quietHours != null && (
            <p className="border-t border-slate-100 bg-rose-50 px-4 py-2 text-[11px] font-semibold text-rose-800">
              The reader has not sent a punch in {health.quietHours} hours. It is still connected, so
              these hours are missing rather than unworked. Check that attendance upload is still
              switched on at the device.
            </p>
          )
        )}
        {/* **Past days only, and said in as few words as it takes.** It used
            to count today too, so a morning with six people at work announced
            "6 days with a punch in and no punch out" — about the same six the
            strip above was already naming, in a sentence that explained itself
            twice. */}
        {openDays > 0 && (
          <p className="border-t border-slate-100 px-4 py-2 text-[11px] text-amber-700">
            {openDays} day{openDays === 1 ? "" : "s"} never clocked out. Not counted.
          </p>
        )}
      </section>

      {/* ---- not on the payroll ---- */}
      {/* **Its own section, and nothing explaining itself.** Owner, 6 Sep 2026:
          *"Take out owners and admin and take out the bullshit copy. Take that
          whole bullshit out, just make them have their own section."* The
          separation is the statement.

          **A name here goes nowhere.** It briefly linked to the party card on
          the consignment People page, on the reasoning that a partner's money
          lives there rather than on a timesheet. Owner, same day: *"Remove the
          link for now. It shouldn't be applicable."* Both destinations were
          wrong for different reasons — the employee page holds a wage they are
          not paid, and the party page is a different person's list that happens
          to share a first name. Plain text says the true thing. */}
      {principals.length > 0 && (

        <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <ul className="flex flex-wrap gap-2">
            {principals.map((e) => (
              <li key={e.id} className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-sm">
                <span className="font-medium text-slate-900">{e.name}</span>
                <span className="ml-2 text-xs text-slate-500">
                  {e.role === "admin" ? "Admin" : "Partner"}
                </span>
                {!e.active && <span className="ml-2 text-xs text-slate-400">deactivated</span>}
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* ---- who, how long, how much ---- */}
      <Card title="Hours and pay">
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr className="border-b border-slate-200 text-left">
                <th className={thCls}>Name</th>
                <th className={thCls}>Role / Station</th>
                {showMoney && <th className={thCls}>Wage</th>}
                <th className={`${thCls} text-right`}>Hours</th>
                {showMoney && <th className={`${thCls} text-right`}>Pay</th>}
                <th className={thCls}>Reader</th>
              </tr>
            </thead>
            <tbody>
              {paid.map((e) => {
                const t = byId.get(e.id);
                return (
                  <tr key={e.id} className="border-b border-slate-100 align-top hover:bg-slate-50">
                    <td className={tdCls}>
                      <Link href={`/admin/employees/${e.id}`} className="font-medium text-sky-700 hover:underline">
                        {e.name}
                      </Link>
                      {!e.active && <span className="ml-2 text-xs text-slate-400">deactivated</span>}
                      {/* The days sit inside the person's own row, so reading
                          one person's week never means leaving the sheet. */}
                      {t && t.days.length > 0 && (
                        <details className="mt-1">
                          <summary className="cursor-pointer text-[11px] text-slate-500 hover:text-sky-700">
                            {t.days.length} day{t.days.length === 1 ? "" : "s"}
                          </summary>
                          <ul className="mt-1 flex flex-col gap-0.5">
                            {t.days.map((d: WorkDay) => (
                              <li key={d.day} className="flex flex-wrap items-baseline gap-x-2 text-[11px] tabular-nums">
                                <span className="w-24 shrink-0 text-slate-500">{dayLabel(d.day)}</span>
                                <span className="text-slate-600">
                                  {d.sessions
                                    .map((s) => `${clock(s.in)}–${s.out ? clock(s.out) : "—"}`)
                                    .join(", ")}
                                </span>
                                <span className={`ml-auto font-semibold ${d.open ? "text-amber-700" : "text-slate-800"}`}>
                                  {d.open ? "no clock-out" : hrs(d.hours)}
                                </span>
                              </li>
                            ))}
                          </ul>
                        </details>
                      )}
                    </td>
                    <td className={tdCls}>
                      {e.role === "manager" ? (
                        <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-semibold text-emerald-800">
                          Manager
                        </span>
                      ) : (
                        e.station ?? "—"
                      )}
                    </td>
                    {showMoney && (
                      <td className={`${tdCls} tabular-nums`}>
                        {Number(e.hourly_wage) > 0 ? `${money2(e.hourly_wage)}/hr` : "—"}
                      </td>
                    )}
                    <td className={`${tdCls} text-right font-semibold tabular-nums`}>
                      {t && t.hours > 0 ? hrs(t.hours) : <span className="text-slate-300">—</span>}
                    </td>
                    {showMoney && (
                      <td className={`${tdCls} text-right font-semibold tabular-nums`}>
                        {t && t.pay > 0 ? money2(t.pay) : <span className="text-slate-300">—</span>}
                      </td>
                    )}
                    {/* **Only while it is unanswered.** The reader matches
                        people by name on its own, so the box is a question that
                        is usually already settled: *"once it's saved we don't
                        need to display it at all times."* A matched person shows
                        a tick; changing one is done on their own page. */}
                    <td className={tdCls}>
                      {e.device_pin ? (
                        <span className="text-xs text-emerald-700">✓ on the reader</span>
                      ) : writable ? (
                        <form action={setDevicePinAction} className="flex items-center gap-1">
                          <input type="hidden" name="employee_id" value={e.id} />
                          <input
                            name="device_pin"
                            placeholder="PIN"
                            className={`${inputCls} w-16 py-1 text-xs tabular-nums`}
                          />
                          <button className="rounded border border-slate-300 px-1.5 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-100">
                            Save
                          </button>
                        </form>
                      ) : (
                        <span className="text-xs text-slate-400">not on the reader</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>

      {/* ---- who the reader thinks it has ---- */}
      <Card title="On the fingerprint reader">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-slate-500">
            {linkedNow.linked.length > 0
              ? `Just matched ${linkedNow.linked.join(", ")}.`
              : "Matched by the name held on the device. Anything it cannot match on its own is left for you."}{" "}
            {/* The way to the actual presses, from the page whose totals they
                add up to. A figure and its workings should be one click apart. */}
            <Link href="/admin/devices" className="font-medium text-sky-700 hover:underline">
              See every press
            </Link>
          </p>
          {writable && (
            <form action={askReaderForUsersAction}>
              <button className="rounded-lg border border-slate-300 px-2.5 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-50">
                Ask the reader again
              </button>
            </form>
          )}
        </div>
        {roster.length === 0 ? (
          <p className="text-sm text-slate-500">
            The reader has not sent its user list yet. It answers on its next poll.
          </p>
        ) : (
          <ul className="flex flex-wrap gap-2">
            {roster.map((r) => (
              <li
                key={r.pin}
                className={`rounded-lg border px-2.5 py-1 text-sm ${
                  r.employeeId
                    ? "border-slate-200 bg-slate-50"
                    : "border-amber-200 bg-amber-50"
                }`}
              >
                <span className="font-mono text-xs text-slate-500">{r.pin}</span>
                <span className="ml-2 font-medium text-slate-800">{r.name ?? "unnamed"}</span>
                <span className="ml-2 text-xs text-slate-500">
                  {r.employeeName ?? "not matched — set the PIN above"}
                </span>
              </li>
            ))}
          </ul>
        )}
        {/* Punches on a PIN the reader has never named. Rare, and worth saying:
            it means somebody was enrolled and then removed. */}
        {unclaimed.filter((u) => !roster.some((r) => r.pin === u.pin)).length > 0 && (
          <p className="mt-2 text-xs text-amber-700">
            Punches on {unclaimed.filter((u) => !roster.some((r) => r.pin === u.pin)).map((u) => u.pin).join(", ")} —
            a PIN the reader no longer lists.
          </p>
        )}
      </Card>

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
            <input name="password" placeholder={`Password (${MIN_PASSWORD_LENGTH}+ characters)`} type="text" required minLength={MIN_PASSWORD_LENGTH} className={inputCls} />
            <input name="wage" placeholder="Hourly wage ($)" type="number" step="0.25" min="0" defaultValue={was("wage")} className={inputCls} />
            <input name="device_pin" placeholder="Fingerprint PIN (optional)" defaultValue={was("device_pin")} className={inputCls} />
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

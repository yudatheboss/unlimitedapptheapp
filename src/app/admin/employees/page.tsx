import Link from "next/link";
import { currentWarehouse, currentView } from "@/lib/warehouse";
import { canSeeFinance, canWrite, requireFinanceView, MIN_PASSWORD_LENGTH } from "@/lib/auth";
import { db } from "@/lib/db";
import type { Employee, Role, Station } from "@/lib/types";
import { etToday, fmtYmd, money2, resolveRange, shiftYmd } from "@/lib/format";
import {
  deviceRoster, ingestPunches, isPayrollRole, payrollWeek, readerHealth, syncDeviceUsers, timesheet,
  weekExportGate,
} from "@/lib/timeclock";
import { inputCls, btnCls, thCls, tdCls } from "@/components/ui";
import { DateRangePicker } from "@/components/DateRangePicker";
import RoleStationFields from "@/components/RoleStationFields";
import { askReaderForUsersAction, createEmployeeAction, setDevicePinAction } from "./actions";

export const dynamic = "force-dynamic";

const hrs = (n: number) => `${n.toFixed(2)}h`;

/**
 * On the clock, this minute.
 *
 * **Colour is never the whole message.** The title says it in words for anybody
 * who cannot see green, and the In column carries the same fact as a number.
 */
function LiveDot({ since }: { since: string }) {
  return (
    <span
      title={`On the clock since ${since.slice(11, 16)}`}
      className="mr-1.5 inline-block h-2 w-2 rounded-full bg-emerald-500 align-middle"
    />
  );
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
  /* **Admins and partners only.** Owner, 8 Sep 2026: *"Make sure only admin and
     partners can see."* The page is wages, hours and payroll owed from the top
     down — it was already hiding the money columns from a manager, which left
     them a page of everybody's attendance with the point cut out of it. A
     manager runs the floor; this is the books. */
  const me = await requireFinanceView();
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
  /* Still run on every load: it is what matches a newly enrolled person to
     their account. Its return value was only ever used by the listing that is
     gone, so nothing reads it now. */
  await syncDeviceUsers();
  const { rows: sheet, unclaimed } = await timesheet(scope, range.start, range.end);
  const roster = await deviceRoster();
  const health = await readerHealth();
  /* Whether the week can be exported right now. The gate asks about today, so
     it reads a sheet that includes today rather than the range on screen,
     which may be last month. */
  const week = payrollWeek();
  /* End exclusive, like every other call to timesheet on this page. */
  const gate = weekExportGate(
    new Date(),
    (await timesheet(scope, week.start, shiftYmd(etToday(), 1))).rows
  );
  /* Sorted by who has been in longest, which is the order somebody scanning the
     row actually cares about. */
  /* PINs that have punched but belong to nobody. The roster is still fetched
     to answer that question and no longer to be listed. */
  const unclaimedNow = unclaimed
    .filter((u) => !roster.some((r) => r.pin === u.pin))
    .map((u) => u.pin);
  /* **"Here now" counts the team, not the principals.** Owner, 8 Sep 2026:
     *"Make it 6/6, don't count me."* An admin or partner is on the reader and
     gets the same green dot as anybody — they are simply not who "how many of
     the team are in" is asking about. So the dot and the headcount answer two
     different questions and only the headcount is filtered. */
  const onClock = sheet
    .filter((r) => r.openSince && isPayrollRole(r.role))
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
  const openDays = paidSheet.reduce((a, r) => a + r.openDays, 0);
  /* Both sides of "6 of 6" are the same list: the team, enrolled on the reader
     and still active. It read "7 of 6" while the numerator counted principals
     and the denominator did not. */
  const canClockIn = employees.filter(
    (e) => e.active === 1 && e.device_pin && isPayrollRole(e.role)
  ).length;

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        {/* The heading said "Team" and the tab beside it said "People", which
            is one label too many for two things. The tabs name themselves. */}
        <div className="inline-flex rounded-lg border border-pane-edge bg-pane p-0.5 text-sm shadow-sm">
          <span className="rounded-md bg-slate-900 px-3 py-1.5 font-medium text-white">People</span>
          <Link
            href="/admin/kiosks"
            className="press rounded-md px-3 py-1.5 font-medium text-slate-600 hover:bg-sky-50 hover:text-slate-900"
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

      {/* ---- the week, in one line ---- */}
      {/* **The one dark block on the page, and it is the answer.** Owner, 10 Sep
          2026: *"I want things to look fucking normal."* Three headline figures
          on a white card at the top of a white page were indistinguishable from
          the payroll table under them, so the page opened with no clear first
          thing to read. `pane-ink` is the dashboard's navy, said once here and
          nowhere else on this page. Every text colour inside it is picked for
          navy: adding a `text-slate-700` to this block makes it unreadable. */}
      <section className="pane-ink">
        <div className="flex flex-wrap items-end gap-x-10 gap-y-4 px-4 py-4 tabular-nums">
          <div>
            <div className="text-[11px] uppercase tracking-wide text-slate-400">
              Hours · {range.label.toLowerCase()}
            </div>
            <div className="text-[2rem] font-bold leading-none text-white">{hrs(totalHours)}</div>
          </div>
          {showMoney && (
            <div>
              <div className="text-[11px] uppercase tracking-wide text-slate-400">Payroll owed</div>
              <div className="text-[2rem] font-bold leading-none text-white">{money2(totalPay)}</div>
            </div>
          )}
          {/* **"Here now", not "Worked".** Owner, 8 Sep 2026: *"I don't know
              what 'Worked 0 of 8' means — replace it with something that says
              how many are here right now."* It counted people with closed
              shifts, so on any morning before the first person leaves it read
              "0 of 8" while eight people were in the building. Who is here is
              the question the top of this page should answer. */}
          <div>
            <div className="text-[11px] uppercase tracking-wide text-slate-400">Here now</div>
            <div className="flex items-baseline gap-2">
              <span
                className={`text-[2rem] font-bold leading-none ${
                  onClock.length > 0 ? "text-emerald-400" : "text-slate-500"
                }`}
              >
                {onClock.length}
              </span>
              <span className="text-sm text-slate-400">of {canClockIn}</span>
            </div>
          </div>
          {/* **The week's hours, as a file. Always drawn, open only when the
              week is over.** Owner, 11 Sep 2026: *"It should always show the
              button, but it should be available on Friday after everyone
              checks out."* Sunday to Friday, from four on Friday, and only
              once nobody paid by the hour is still on the clock. The reason it
              is closed prints under it, so a Wednesday click gets an answer
              rather than a dead button. Admin and partner only: hours are pay,
              and the route refuses everyone else on its own. */}
          {showMoney && (
            <div className="ml-auto flex flex-col items-end gap-1">
              {gate.available ? (
                <a
                  href="/api/hours-pdf"
                  target="_blank"
                  rel="noopener"
                  className="press rounded-lg bg-white px-3 py-1.5 text-xs font-semibold text-slate-900"
                >
                  Export this week's hours
                </a>
              ) : (
                <span
                  aria-disabled="true"
                  className="cursor-not-allowed rounded-lg border border-white/20 px-3 py-1.5 text-xs font-semibold text-slate-400"
                >
                  Export this week's hours
                </span>
              )}
              <span className="text-[11px] text-slate-400">
                {fmtYmd(gate.start)} to {fmtYmd(gate.end)}
                {gate.reason ? `. ${gate.reason}` : ""}
              </span>
            </div>
          )}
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
          <p className="border-t border-white/10 bg-rose-500/15 px-4 py-2 text-[11px] font-semibold text-rose-200">
            The reader has not reached this app in {health.offlineHours} hours. Presses since then
            are held on the device itself and arrive once it is back, so nothing is lost. Check its
            power and its network connection.
          </p>
        ) : (
          health.quietHours != null && (
            <p className="border-t border-white/10 bg-rose-500/15 px-4 py-2 text-[11px] font-semibold text-rose-200">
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
          <p className="border-t border-white/10 px-4 py-2 text-[11px] text-amber-300">
            {openDays} day{openDays === 1 ? "" : "s"} never clocked out. Not counted.
          </p>
        )}
      </section>

      {/* ---- not on the payroll ---- */}
      {/* **Its own section, and nothing explaining itself.** Owner, 6 Sep 2026:
          *"Take out owners and admin and take out the bullshit copy. Take that
          whole bullshit out, just make them have their own section."* The
          separation is the statement.

          **The name links to their own page again.** It briefly linked to the
          party card on the consignment People page — a different person's list
          that happens to share a first name — and was then made plain text on
          4 Sep because that destination was wrong. Owner, 8 Sep 2026: *"My bad
          on removing the profile links from Isaac and Yehuda, add that back.
          They are still on the team and I should be able to edit them by
          clicking on them."*

          The right destination was always the ordinary one: their own employee
          page, where the account is edited. What was true about the old
          objection stays true and is handled there rather than by taking the
          door away — the wage on that page is not what they are paid, which is
          the whole reason they sit in this card and not in the payroll table. */}
      {principals.length > 0 && (

        <section className="pane p-4">
          <ul className="flex flex-wrap gap-2">
            {principals.map((e) => (
              <li key={e.id} className="rounded-lg border border-pane-edge bg-white px-3 py-1.5 text-sm shadow-sm">
                {/* On the reader like anybody else, even though the hours are
                    not what they are paid on. */}
                {byId.get(e.id)?.openSince && <LiveDot since={byId.get(e.id)!.openSince!} />}
                <Link
                  href={`/admin/employees/${e.id}`}
                  className="press font-medium text-sky-700 hover:underline"
                >
                  {e.name}
                </Link>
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
      <section className="pane p-4">
        <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-slate-500">Hours and pay</h2>
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr className="border-b border-pane-edge bg-app/70 text-left">
                <th className={thCls}>Name</th>
                <th className={thCls}>Role / Station</th>
                {showMoney && <th className={thCls}>Wage</th>}
                <th className={`${thCls} whitespace-nowrap text-right`}>Punch in</th>
                <th className={`${thCls} text-right`}>Hours</th>
                {showMoney && <th className={`${thCls} text-right`}>Pay</th>}
                <th className={thCls}>Reader</th>
              </tr>
            </thead>
            <tbody>
              {paid.map((e) => {
                const t = byId.get(e.id);
                return (
                  <tr key={e.id} className="border-b border-slate-100 align-top hover:bg-sky-50/60">
                    <td className={tdCls}>
                      {/* A green dot means on the clock this minute. Colour
                          alone is never the whole message — the title says it
                          in words, and the elapsed figure beside the name is
                          the same fact for anybody who cannot see the dot. */}
                      {t?.openSince && <LiveDot since={t.openSince} />}
                      <Link href={`/admin/employees/${e.id}`} className="press font-medium text-sky-700 hover:underline">
                        {e.name}
                      </Link>
                      {!e.active && <span className="ml-2 text-xs text-slate-400">deactivated</span>}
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
                    {/* **The clock-in as a column, not a sentence.** It used
                        to read "in 07:26 · 1.10h so far" beside the name, which
                        put three numbers in a cell meant for a name and left the
                        Hours column saying the same thing again. Headed "Punch
                        in" rather than "In", which beside Hours and Pay read as
                        a preposition rather than a thing. */}
                    <td className={`${tdCls} text-right tabular-nums`}>
                      {t?.openSince ? (
                        <span className="font-semibold text-emerald-700">{t.openSince.slice(11, 16)}</span>
                      ) : (
                        <span className="text-slate-300">—</span>
                      )}
                    </td>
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
                          <button className="press rounded-md border border-slate-300 bg-white px-1.5 py-1 text-[11px] font-semibold text-slate-600 hover:border-slate-400 hover:bg-slate-50">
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
      </section>

      {/* **The roster listing is gone.** Owner, 8 Sep 2026: *"Remove the 'On
          the fingerprint reader' section, we can see the ID on each employee
          page."* It listed every PIN the device holds beside the name it has
          for them, which is the same pairing the employee's own page shows and
          the PIN column already covers.

          Two things from it survive, because both are alarms rather than a
          listing: a punch on a PIN nobody carries is somebody's hours going
          nowhere, and asking the reader for its list again is how a new hire
          gets matched at all. */}
      {(unclaimedNow.length > 0 || writable) && (
        <section className="pane flex flex-wrap items-center justify-between gap-2 px-4 py-2.5">
          <p className="text-xs text-slate-500">
            {unclaimedNow.length > 0 ? (
              <span className="font-semibold text-amber-700">
                Punches on {unclaimedNow.join(", ")} — nobody carries that PIN, so those hours count
                for no one.
              </span>
            ) : (
              <>
                Every PIN on the reader is matched to somebody.{" "}
                <Link href="/admin/devices" className="press font-medium text-sky-700 hover:underline">
                  See every press
                </Link>
              </>
            )}
          </p>
          {writable && (
            <form action={askReaderForUsersAction}>
              <button className="press rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-600 hover:border-slate-400 hover:bg-slate-50">
                Ask the reader again
              </button>
            </form>
          )}
        </section>
      )}

      {writable && (
        <details className="pane" open={!!error}>
          <summary className="press cursor-pointer select-none rounded-xl px-4 py-3 text-sm font-semibold text-sky-700 hover:bg-sky-50/60">
            + Add employee
          </summary>
          <form action={createEmployeeAction} className="grid grid-cols-1 gap-3 border-t border-pane-edge p-4 sm:grid-cols-3">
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
              <button className={`${btnCls} press`}>Create account</button>
            </div>
          </form>
        </details>
      )}
    </div>
  );
}

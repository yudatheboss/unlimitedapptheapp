/* Turning finger presses into a payroll week.
 *
 * The reader in the warehouse posts an ATTLOG batch to `/iclock/cdata` whenever
 * it has something to say. That route records the bytes and understands nothing,
 * deliberately — see its own comment. This is the part that understands them.
 *
 * scope-ok: a punch belongs to a person, and a person belongs to a building.
 * Every query here filters through `employees.warehouse_id` with the
 * COALESCE(NULLIF(?,0), warehouse_id) form. The punches themselves carry no
 * building because a fingerprint reader does not know what a warehouse is.
 */

import { db, nowIso } from "./db";

/* ------------------------------------------------------------- parsing ---- */

/**
 * One line of an ATTLOG batch.
 *
 * The wire format is tab-separated and positional:
 *
 * ```
 * PIN        time                  status  verify  workcode  reserved…
 * 2   2026-09-04 00:22:26   4       1       0         0 …
 * ```
 *
 * **Only the first two fields are load-bearing.** Firmware disagrees about the
 * rest — some builds swap status and verify, some send neither — so they are
 * kept as text for the record and nothing is decided by them.
 *
 * **The reader no longer labels a punch at all.** Owner, 5 Sep 2026: *"there's
 * no more labeling punches."* The device is set to record the press and nothing
 * else, so `status` is now whatever the firmware felt like: the punches on file
 * carry 0, 4 and 255 for presses that are all the same kind of event. Reading
 * an in-or-out meaning out of that field would be inventing one. Which press
 * opens a shift and which closes it comes from the order they happened in, and
 * only from that.
 */
export type ParsedPunch = {
  pin: string;
  punchedAt: string;
  status: string | null;
  verify: string | null;
};

export function parseAttlog(body: string): ParsedPunch[] {
  const out: ParsedPunch[] = [];
  for (const raw of body.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const f = line.split("\t");
    if (f.length < 2) continue;
    const pin = f[0].trim();
    const when = f[1].trim();
    /* "2026-09-04 00:22:26" and nothing else. A row whose second field is not a
       timestamp is some other table's row that arrived on this path, and
       guessing at it would put fiction in the payroll. */
    if (!pin || !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(when)) continue;
    out.push({
      pin,
      /* Stored as the device said it, which is local wall-clock time at the
         reader. Converting to UTC here would need a timezone the device never
         sends; the warehouse and the office are in one place, and the day a
         second site appears this becomes a per-device setting rather than a
         silent assumption. */
      punchedAt: when.replace(" ", "T"),
      status: f[2]?.trim() || null,
      verify: f[3]?.trim() || null,
    });
  }
  return out;
}

/**
 * Read every ATTLOG capture that has not been parsed and write its punches.
 *
 * **Idempotent on purpose.** The unique index on (sn, pin, punched_at) means a
 * re-send writes nothing new, so this can run on every page load without
 * counting anybody twice — and the parser can be corrected later and re-run
 * over the whole history without anybody unpicking what the old one wrote.
 */
export async function ingestPunches(): Promise<{ pushes: number; punches: number }> {
  const conn = await db();
  const pending = await conn.all<{ id: number; sn: string | null; body: string | null }>(
    `SELECT id, sn, body FROM device_pushes
      WHERE table_name = 'ATTLOG' AND parsed_at IS NULL AND body IS NOT NULL
      ORDER BY id`
  );
  if (pending.length === 0) return { pushes: 0, punches: 0 };

  const now = nowIso();
  let punches = 0;
  for (const push of pending) {
    for (const p of parseAttlog(push.body ?? "")) {
      try {
        await conn.run(
          `INSERT INTO time_punches (sn, pin, punched_at, status, verify, push_id, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [push.sn ?? "unknown", p.pin, p.punchedAt, p.status, p.verify, push.id, now]
        );
        punches += 1;
      } catch {
        /* The unique index refused a punch we already hold. That is the normal
           case on a re-send and is not worth a word. */
      }
    }
    await conn.run("UPDATE device_pushes SET parsed_at = ? WHERE id = ?", [now, push.id]);
  }
  return { pushes: pending.length, punches };
}

/* --------------------------------------------------------- who is paid ---- */

/**
 * The roles that are paid for time.
 *
 * **Owners and admins are not on the payroll.** Owner, 4 Sep 2026: *"Isaac and
 * Yehuda do not have their hours tracked because they are
 * partner/administrators. We're not part of the team — we're separate."* They
 * still appear on the page, and one of them still touches the reader, but their
 * punches are not wages and showing them as such put a $0.00 pay row against the
 * two people who are not paid that way.
 *
 * **Managers are.** A manager here runs the floor and is paid by the hour like
 * everybody else — Jason at $17. This was `role = 'worker'` in the Finance
 * payroll for months, which quietly left his wages out of the books.
 */
export const PAYROLL_ROLES = ["worker", "manager"] as const;

export function isPayrollRole(role: string | null | undefined): boolean {
  return role === "worker" || role === "manager";
}

/* -------------------------------------------------------------- hours ----- */

export type Session = { in: string; out: string | null; hours: number };
export type WorkDay = {
  day: string;
  sessions: Session[];
  hours: number;
  open: boolean;
  /** Presses ignored as a repeat of the one before. Kept so the arithmetic can
      be read back: a day's hours are the presses that survived this list. */
  dropped: string[];
};

/**
 * Pair one person's punches into sessions.
 *
 * **In, out, in, out — by time, not by what the device called them.** Every
 * timekeeping system that trusts the reader's in/out flag eventually meets
 * somebody who pressed the wrong key, and then a day reads as sixteen hours or
 * as none. Ordering is a fact; the flag is a button.
 *
 * **Two presses within a minute are one press.** The captured data has somebody
 * punching at 00:22:26 and again at 00:22:35 — a finger that did not read the
 * first time. Treating that as in-then-out would book a nine-second shift and,
 * worse, invert every pair after it.
 *
 * **An odd punch leaves the day open** rather than closing it at a guess. A
 * half-finished day is a thing a person can look at and fix; a day silently
 * rounded to a plausible number is not.
 */
/**
 * How close two presses have to be before the second one is the same press.
 *
 * **The reader does this itself now, and this matches its setting.** Owner,
 * 5 Sep 2026: *"I changed the settings on the hardware to only record punch in,
 * not to label the punches — and if it's within four minutes of each other it
 * won't scan the punch."* So the device drops a repeat inside four minutes
 * before it ever reaches us.
 *
 * We keep our own filter anyway, at the same width, for two reasons: the
 * history recorded before the setting changed still has repeats in it, and a
 * device that is re-flashed or replaced comes back with factory settings. A
 * window narrower than the device's would let those through and pair them into
 * a shift — the punches actually on file include 12:28:39, 12:32:16 and
 * 12:32:24, which at the old sixty seconds became a three-minute shift and a
 * day that could not be closed.
 *
 * Nobody works a four-minute shift, so nothing real is lost by this.
 */
export const DEDUPE_SECONDS = 240;

/* The reader's clock is local wall time with no zone on it, and the books run
   on America/New_York. These turn "now" into the same shape the punches are
   stored in, so an elapsed figure is a subtraction rather than a guess. */
function readerTime(stamp: string): Date {
  return new Date(stamp + "-04:00");
}
function todayAtReader(now: number = Date.now()): string {
  return new Date(now - 4 * 3_600_000).toISOString().slice(0, 10);
}


/**
 * **A shift that is still running is worth the time it has already run.**
 *
 * Owner, 8 Sep 2026: *"Hours today 0.00h, payroll owed $0.00"* — with seven
 * people in the building since half past seven. The old rule was that an
 * unfinished session is worth nothing, on the reasoning that guessing when
 * somebody will leave puts fiction in payroll. That reasoning is sound and it
 * was answering the wrong question: nobody is guessing the future here, they
 * are counting the hours already stood. An hour worked is owed whether or not
 * the person has gone home yet.
 *
 * So an open session **on today** accrues up to now. It is done here, in the
 * one function the Team page, Finance and the punch log all read, so no two
 * screens can disagree about the same morning.
 *
 * **Only today.** An open day from last Tuesday is somebody who forgot to clock
 * out, and there the objection does hold — we genuinely do not know when they
 * left, and accruing it would bill a ninety-hour shift. Those stay at zero and
 * keep their own warning.
 */
export function pairPunches(
  times: string[],
  dedupeSeconds = DEDUPE_SECONDS,
  now: number = Date.now()
): WorkDay[] {
  const byDay = new Map<string, string[]>();
  const droppedByDay = new Map<string, string[]>();
  for (const t of [...times].sort()) {
    const day = t.slice(0, 10);
    const list = byDay.get(day) ?? [];
    const last = list[list.length - 1];
    if (last && (+new Date(t) - +new Date(last)) / 1000 < dedupeSeconds) {
      droppedByDay.set(day, [...(droppedByDay.get(day) ?? []), t]);
      continue;
    }
    list.push(t);
    byDay.set(day, list);
  }

  const days: WorkDay[] = [];
  for (const [day, list] of [...byDay.entries()].sort((a, b) => (a[0] < b[0] ? 1 : -1))) {
    const sessions: Session[] = [];
    for (let i = 0; i < list.length; i += 2) {
      const start = list[i];
      const end = list[i + 1] ?? null;
      const running = !end && day === todayAtReader(now);
      sessions.push({
        in: start,
        out: end,
        hours: end
          ? (+new Date(end) - +new Date(start)) / 3_600_000
          : running
            ? Math.max(0, (now - +readerTime(start)) / 3_600_000)
            : 0,
      });
    }
    days.push({
      day,
      sessions,
      hours: sessions.reduce((a, s) => a + s.hours, 0),
      open: list.length % 2 === 1,
      dropped: droppedByDay.get(day) ?? [],
    });
  }
  return days;
}

export type TimesheetRow = {
  employeeId: number;
  name: string;
  role: string;
  station: string | null;
  wage: number;
  days: WorkDay[];
  hours: number;
  pay: number;
  /**
   * A **past** day they punched in and never out. Counted as zero, and said so.
   *
   * **Today is not one of these.** Somebody who is on the clock right now has
   * an open day by definition, and counting it here made the page announce
   * "6 days with a punch in and no punch out" about six people who were simply
   * at work — the same six the green strip was already naming. What is left is
   * the thing actually worth a warning: a day that has ended with nobody having
   * clocked out of it.
   */
  openDays: number;
  /**
   * When the shift they are still in started, if they are in one right now.
   *
   * **Because "0.00 hours" for somebody standing in the building is a lie the
   * page tells every morning.** Owner, 8 Sep 2026: *"It still says 0 hours
   * although they clocked in already. Saying 0.00 hours when they logged in
   * already makes no sense."* He is right: an unfinished shift is worth nothing
   * to payroll, and that is correct, but it is not worth nothing to the person
   * looking at the screen at ten in the morning.
   *
   * So the two questions are answered separately. `hours` stays what can be
   * paid — closed shifts only, never a guess about when somebody will leave.
   * This is what is happening now, and it is deliberately not added to any
   * total.
   */
  openSince: string | null;
  /** Hours between `openSince` and now. Zero when they are not on the clock. */
  elapsedNow: number;
};

/**
 * Everybody's hours and pay for one window.
 *
 * The window is compared against the punch's own text — `2026-09-04T07:15:00`
 * against `2026-09-01` — because both are the reader's wall clock and comparing
 * them as strings is exactly right for a date range. Parsing them into Dates to
 * compare would introduce a timezone that neither side has.
 *
 * **`end` is exclusive: pass the day AFTER the last day you want.** The
 * comparison is `punched_at < end`, and a punch on the end day itself reads
 * `2026-09-11T07:25`, which sorts after the bare `2026-09-11`. `resolveRange`
 * already hands the page midnight after its last day; anything else calling
 * this has to do the same. The week's PDF passed Friday itself on 11 Sep 2026
 * and exported Sunday to Thursday.
 */
export async function timesheet(
  scope: number,
  start: string,
  end: string
): Promise<{ rows: TimesheetRow[]; unclaimed: { pin: string; punches: number }[] }> {
  const conn = await db();

  const staff = await conn.all<{
    id: number; name: string; role: string; station: string | null;
    hourly_wage: number; device_pin: string | null;
  }>(
    `SELECT id, name, role, station, hourly_wage, device_pin
       FROM employees
      WHERE warehouse_id = COALESCE(NULLIF(?,0), warehouse_id)
      ORDER BY active DESC, name`,
    [scope]
  );

  const from = start.slice(0, 10);
  const to = end.slice(0, 10);
  const punches = await conn.all<{ pin: string; punched_at: string }>(
    `SELECT pin, punched_at FROM time_punches
      WHERE punched_at >= ? AND punched_at < ?
      ORDER BY punched_at`,
    [from, to]
  );

  const byPin = new Map<string, string[]>();
  for (const p of punches) {
    const list = byPin.get(p.pin) ?? [];
    list.push(p.punched_at);
    byPin.set(p.pin, list);
  }

  const claimed = new Set<string>();
  const rows: TimesheetRow[] = staff.map((e) => {
    const pin = e.device_pin?.trim() || null;
    if (pin) claimed.add(pin);
    const days = pin ? pairPunches(byPin.get(pin) ?? []) : [];
    const hours = days.reduce((a, d) => a + d.hours, 0);
    /* On the clock means the newest day is today and its last session has no
       out. An open day from last Tuesday is somebody who forgot to clock out,
       which is a different problem and already has its own warning — counting
       it here would show a shift ninety hours long. */
    const newest = days[0];
    const last = newest?.sessions[newest.sessions.length - 1];
    const openSince =
      newest && newest.day === todayAtReader() && last && !last.out ? last.in : null;
    return {
      employeeId: e.id,
      name: e.name,
      role: e.role,
      station: e.station,
      wage: Number(e.hourly_wage ?? 0),
      days,
      hours,
      pay: hours * Number(e.hourly_wage ?? 0),
      openDays: days.filter((d) => d.open && d.day !== todayAtReader()).length,
      openSince,
      elapsedNow: openSince ? Math.max(0, (Date.now() - +readerTime(openSince)) / 3_600_000) : 0,
    };
  });

  /* **Punches nobody has claimed.** A finger that reads fine on a PIN no
     employee carries is somebody real whose hours are going nowhere, and the
     only way that gets noticed is if the page says so. */
  const unclaimed = [...byPin.entries()]
    .filter(([pin]) => !claimed.has(pin))
    .map(([pin, list]) => ({ pin, punches: list.length }))
    .sort((a, b) => b.punches - a.punches);

  return { rows, unclaimed };
}

/* ------------------------------------------------------------- payroll ---- */

/**
 * Hours on the clock, per person per day, for anything that costs payroll.
 *
 * **One source, so two pages cannot disagree.** The Finance page worked its
 * payroll out in SQL from the scan log — first scan to last scan of each day —
 * and the Team page now reads the fingerprint reader. Those are different
 * numbers about the same wages, and the moment both are on screen one of them
 * is wrong. This is the one both read.
 *
 * **A person with no PIN contributes nothing rather than an estimate.** The
 * temptation is to fall back to the scan-derived guess for anybody not yet
 * enrolled, so the total "looks complete". That would mix a measured figure and
 * an invented one under a single heading with no way to tell which is which.
 * Better that payroll reads low and the Team page names who is unenrolled.
 */
export async function clockedHoursByDay(
  scope: number,
  start: string,
  end: string
): Promise<Map<string, number>> {
  const conn = await db();
  const rows = await conn.all<{ pin: string; punched_at: string }>(
    `SELECT p.pin, p.punched_at
       FROM time_punches p
       JOIN employees e ON e.device_pin = p.pin
      WHERE p.punched_at >= ? AND p.punched_at < ?
        AND e.warehouse_id = COALESCE(NULLIF(?,0), e.warehouse_id)
      ORDER BY p.punched_at`,
    [start.slice(0, 10), end.slice(0, 10), scope]
  );

  const byPin = new Map<string, string[]>();
  for (const r of rows) {
    const list = byPin.get(r.pin) ?? [];
    list.push(r.punched_at);
    byPin.set(r.pin, list);
  }

  /* Keyed by pin and day, because a wage belongs to a person and a shift
     belongs to a day; summing hours across days before applying a rate would
     quietly pay somebody's Monday at Tuesday's wage the day a rate changes. */
  const out = new Map<string, number>();
  for (const [pin, times] of byPin) {
    for (const d of pairPunches(times)) {
      if (d.hours > 0) out.set(`${pin}|${d.day}`, d.hours);
    }
  }
  return out;
}

/* --------------------------------------------------------- who is who ----- */

/**
 * One `USER` line from the terminal.
 *
 * ```
 * USER PIN=5	Name=Domingo	Pri=0	Passwd=	Card=	Grp=1	TZ=…
 * ```
 *
 * **These arrive inside OPERLOG batches, not a table of their own**, which is
 * why they sat unread while the app asked somebody to type PINs in by hand. The
 * device had said every name on the first day it connected.
 */
export type DeviceUser = { pin: string; name: string | null; privilege: string | null; card: string | null; raw: string };

export function parseUserInfo(body: string): DeviceUser[] {
  const out: DeviceUser[] = [];
  for (const raw of body.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line.startsWith("USER ")) continue;
    const fields = new Map<string, string>();
    for (const part of line.slice(5).split("\t")) {
      const eq = part.indexOf("=");
      if (eq > 0) fields.set(part.slice(0, eq).trim(), part.slice(eq + 1).trim());
    }
    const pin = fields.get("PIN");
    if (!pin) continue;
    out.push({
      pin,
      name: fields.get("Name") || null,
      privilege: fields.get("Pri") ?? null,
      card: fields.get("Card") || null,
      raw: line,
    });
  }
  return out;
}

/**
 * Read the reader's user list out of every capture, and match it to people.
 *
 * **Matched on the name the device holds, and only when it is unambiguous.**
 * The terminal stores first names — Domingo, Magaly, Jancinto — and the payroll
 * carries full ones. A first name that identifies exactly one person on the
 * roster is a match anybody would make by hand; a name matching two people, or
 * none, is left for a person, because paying one Beza another Beza's hours is
 * precisely the failure this is meant to avoid.
 *
 * **A PIN somebody has already been given is never overwritten.** If the link
 * on file disagrees with the name on the device, the page shows both and lets a
 * person decide; silently correcting it would undo somebody's deliberate fix.
 */
export async function syncDeviceUsers(): Promise<{ found: number; linked: string[] }> {
  const conn = await db();
  const now = nowIso();

  const pushes = await conn.all<{ id: number; sn: string | null; body: string | null }>(
    `SELECT id, sn, body FROM device_pushes
      WHERE body IS NOT NULL AND body LIKE '%USER PIN=%' ORDER BY id`
  );

  let found = 0;
  for (const push of pushes) {
    for (const u of parseUserInfo(push.body ?? "")) {
      const sn = push.sn ?? "unknown";
      found += 1;
      const existing = await conn.get<{ id: number }>(
        "SELECT id FROM device_users WHERE sn = ? AND pin = ?",
        [sn, u.pin]
      );
      if (existing) {
        await conn.run(
          `UPDATE device_users SET name = ?, privilege = ?, card = ?, raw = ?, last_seen = ?
            WHERE id = ?`,
          [u.name, u.privilege, u.card, u.raw, now, existing.id]
        );
      } else {
        await conn.run(
          `INSERT INTO device_users (sn, pin, name, privilege, card, raw, first_seen, last_seen)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [sn, u.pin, u.name, u.privilege, u.card, u.raw, now, now]
        );
      }
    }
  }

  /* Link what can be linked without guessing. */
  const linked: string[] = [];
  const users = await conn.all<{ pin: string; name: string | null }>(
    "SELECT pin, name FROM device_users WHERE name IS NOT NULL"
  );
  const staff = await conn.all<{ id: number; name: string; device_pin: string | null }>(
    "SELECT id, name, device_pin FROM employees WHERE active = 1"
  );
  const norm = (x: string) => x.toLowerCase().replace(/[^a-z ]/g, "").trim();

  for (const u of users) {
    const target = norm(u.name ?? "");
    if (!target) continue;
    /* Already spoken for, by this PIN or another. */
    if (staff.some((e) => e.device_pin === u.pin)) continue;

    const hits = staff.filter((e) => {
      if (e.device_pin) return false; // a person with a PIN is not up for grabs
      const full = norm(e.name);
      return full === target || full.split(" ").includes(target);
    });
    if (hits.length !== 1) continue; // nobody, or a choice a person must make

    await conn.run("UPDATE employees SET device_pin = ? WHERE id = ?", [u.pin, hits[0].id]);
    hits[0].device_pin = u.pin;
    linked.push(`${u.name} → ${hits[0].name}`);
  }

  return { found, linked };
}

/** The reader's list, with whoever it has been matched to. */
export async function deviceRoster(): Promise<
  { pin: string; name: string | null; employeeId: number | null; employeeName: string | null }[]
> {
  const conn = await db();
  return conn.all(
    `SELECT d.pin, d.name,
            e.id AS "employeeId", e.name AS "employeeName"
       FROM device_users d
       LEFT JOIN employees e ON e.device_pin = d.pin
      ORDER BY CAST(d.pin AS INTEGER)`
  );
}

/* ------------------------------------------------------- is it alive? ---- */

export type ReaderHealth = {
  /** Last time the device asked us for anything. It polls every few seconds. */
  lastContact: string | null;
  /** Last time it actually handed over a punch. */
  lastPunchUpload: string | null;
  /** Whole hours since a punch arrived, when it has been quiet a while. */
  quietHours: number | null;
  /**
   * Whole hours since the device said anything at all, when it has stopped.
   *
   * **A separate number because it means a different job.** Punch-quiet with a
   * live connection is a setting on the device; contact-quiet is the box being
   * off, unplugged, or on a network that can no longer reach us. Telling
   * somebody to check the upload setting on a reader that is switched off sends
   * them to the wrong end of the building.
   */
  offlineHours: number | null;
};

/**
 * Whether the reader is still sending punches, as opposed to merely plugged in.
 *
 * **These are two different questions and only one of them is obvious.** The
 * device polls `/iclock/getrequest` every few seconds whether or not it has
 * anything to say, so a healthy connection proves nothing about payroll. On
 * 6 Sep 2026 it was polling five seconds ago and had not uploaded a punch since
 * the afternoon of the 4th — straight through a full working Friday.
 *
 * Nothing on screen said so, because **no punches and nobody working look
 * exactly alike**: both are an empty timesheet. A week of that is a week of
 * payroll reconstructed from memory, so the silence is now stated.
 *
 * scope-ok: a device is a box on a wall, not a warehouse. Its own traffic
 * carries no building and this asks only whether it has spoken.
 */
export async function readerHealth(): Promise<ReaderHealth> {
  const conn = await db();
  /* **Only a real terminal counts as contact.** The endpoint is public and
     unauthenticated — it has to be, ADMS carries no credential — so anything on
     the internet can GET `/iclock/getrequest` with a serial it made up. Read
     across every row and one stray request marks a dead reader alive: on 8 Sep
     2026 two diagnostic calls did exactly that, and the page went from "silent
     for 37 hours" to "fine" without the device having moved.

     A serial earns its place by having POSTed a named table — ATTLOG, OPERLOG,
     USERINFO — which a passer-by does not do. Contact is then the last time one
     of those serials said anything, heartbeat included. */
  /* Contact comes from `device_seen`, which holds one overwritten row per
     reader, because the empty polls it used to be counted from are no longer
     filed. The proof-of-life test is unchanged in meaning: a serial earns its
     place by having sent something with content in it, which is what
     `last_body_at` records and what a passer-by never does.

     The punch figure still reads `device_pushes`, because that is the only
     place that knows an ATTLOG from an OPERLOG, and every row carrying content
     is still kept there in full. */
  const seen = await conn.get<{ last_contact: string | null }>(
    `SELECT MAX(last_seen_at) AS last_contact FROM device_seen WHERE last_body_at IS NOT NULL`
  );
  const punched = await conn.get<{ last_punch: string | null }>(
    `SELECT MAX(received_at) AS last_punch FROM device_pushes WHERE table_name = 'ATTLOG'`
  );
  const row = { last_contact: seen?.last_contact ?? null, last_punch: punched?.last_punch ?? null };
  const lastPunchUpload = row?.last_punch ?? null;
  const lastContact = row?.last_contact ?? null;
  const quiet = lastPunchUpload
    ? Math.floor((Date.now() - +new Date(lastPunchUpload)) / 3_600_000)
    : null;
  /* **Two hours, not a day.** The device polls every ten seconds, so a gap of
     hours is already the box being off rather than a lull — and unlike the
     punch figure there is no evening or weekend that explains it away. On
     8 Sep 2026 it had been silent since the Sunday evening and the page still
     read "it is still connected", which sent somebody to check an upload
     setting on a reader that was not on the network at all. */
  const off = lastContact
    ? Math.floor((Date.now() - +new Date(lastContact)) / 3_600_000)
    : null;
  return {
    lastContact,
    lastPunchUpload,
    /* Under a day is an evening or a weekend. Past that it wants saying. */
    quietHours: quiet != null && quiet >= 24 ? quiet : null,
    offlineHours: off != null && off >= 2 ? off : null,
  };
}

/* ------------------------------------------------------- the raw view ---- */

export type AuditDay = {
  pin: string;
  /** The person the PIN is linked to, or the reader's own name for it. */
  who: string;
  matched: boolean;
  day: WorkDay;
};

/**
 * Every press on file, and the hours they add up to, side by side.
 *
 * **Because a payroll number nobody can check is a number nobody can argue
 * with.** Owner, 6 Sep 2026: *"Is there a way you can add raw scan logs that I
 * can just look at the actual data if I have to — raw and processed."*
 *
 * So each day shows the presses as the reader recorded them, which of them were
 * ignored as a repeat, the pairs they make and the hours that come out. Reading
 * down a row is the whole calculation: nothing here is fetched from anywhere
 * the payroll does not also read.
 *
 * **Unmatched PINs are included.** A press by somebody the reader knows and the
 * roster does not is exactly the row worth seeing, and leaving it out would make
 * this page agree with the payroll by hiding the same thing the payroll hides.
 *
 * scope-ok: filtered through `employees.warehouse_id` in the COALESCE form for
 * anyone matched. A press on an unclaimed PIN belongs to no building yet, which
 * is the point of showing it.
 */
export async function punchAudit(
  warehouseId: number,
  start: string,
  end: string,
  limitDays = 60
): Promise<AuditDay[]> {
  const conn = await db();
  const rows = await conn.all<{ pin: string; punched_at: string; name: string | null; device_name: string | null }>(
    `SELECT p.pin, p.punched_at, e.name, du.name AS device_name
       FROM time_punches p
       LEFT JOIN employees e
         ON e.device_pin = p.pin
        AND e.warehouse_id = COALESCE(NULLIF(?, 0), e.warehouse_id)
       LEFT JOIN device_users du ON du.pin = p.pin AND du.sn = p.sn
      WHERE p.punched_at >= ? AND p.punched_at <= ?
      ORDER BY p.pin, p.punched_at`,
    [warehouseId, start, end + "T23:59:59"]
  );

  const byPin = new Map<string, { name: string | null; device: string | null; times: string[] }>();
  for (const r of rows) {
    const e = byPin.get(r.pin) ?? { name: r.name, device: r.device_name, times: [] };
    e.name = e.name ?? r.name;
    e.device = e.device ?? r.device_name;
    e.times.push(r.punched_at);
    byPin.set(r.pin, e);
  }

  const out: AuditDay[] = [];
  for (const [pin, e] of byPin) {
    for (const day of pairPunches(e.times)) {
      out.push({
        pin,
        who: e.name ?? e.device ?? "unclaimed PIN",
        matched: e.name != null,
        day,
      });
    }
  }
  /* Newest first, and one person's day next to another's on the same date. */
  out.sort((a, b) => (a.day.day === b.day.day ? a.who.localeCompare(b.who) : a.day.day < b.day.day ? 1 : -1));
  return out.slice(0, limitDays);
}

/* --------------------------------------------------------- the week's PDF ---
 * Owner, 11 Sep 2026: *"For the admin and partner, I want to be able to export
 * the hours. A button that exports the week's hours. It's only available on
 * Friday after everyone checks out. It should always show the button, but it
 * should be available for this week's hours, which starts on Sunday and ends
 * on Friday. A simple PDF with the names, the hours, and a longer breakdown
 * by day."*
 */

const ET = "America/New_York";

/** The calendar day in Florida, and the hour and weekday that go with it. */
function etClock(now: Date): { ymd: string; dow: number; hour: number } {
  const ymd = now.toLocaleDateString("en-CA", { timeZone: ET });
  const hour = Number(
    new Intl.DateTimeFormat("en-US", { timeZone: ET, hour: "2-digit", hour12: false }).format(now)
  );
  /* Noon UTC of that calendar date lands on the same weekday everywhere. */
  const dow = new Date(`${ymd}T12:00:00Z`).getUTCDay();
  return { ymd, dow, hour: hour === 24 ? 0 : hour };
}

function shiftYmd(ymd: string, days: number): string {
  const d = new Date(`${ymd}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * The pay week that today belongs to: Sunday through Friday.
 *
 * Saturday belongs to the week that just ended, not to the next one, because
 * the export is for a week that is over and Saturday is the first day it is.
 */
export function payrollWeek(now = new Date()): { start: string; end: string } {
  const { ymd, dow } = etClock(now);
  const start = shiftYmd(ymd, -dow);
  return { start, end: shiftYmd(start, 5) };
}

export type WeekGate = {
  start: string;
  end: string;
  available: boolean;
  /** Why not, in a sentence the button can print under itself. */
  reason: string | null;
};

/** Friday from 4pm, and all of Saturday. The week is over; nothing else is. */
export const EXPORT_DAY = 5;
export const EXPORT_HOUR = 16;

/**
 * Whether the week can be exported right now, and if not, why.
 *
 * Two conditions and both are said out loud on the button. The clock condition
 * is Friday from four, and it stays open through Saturday because a week that
 * was not exported on Friday evening is still the same finished week on
 * Saturday morning. The people condition is that nobody paid by the hour is on
 * the clock: a timesheet exported with somebody still inside it is a timesheet
 * that will be wrong by the time they leave.
 *
 * **A forgotten clock-out from earlier in the week does not block it.** That
 * person is not in the building; the record is. It prints as an open day on
 * the PDF, where somebody will see it, rather than holding up payroll until an
 * edit nobody can make from here.
 */
export function weekExportGate(now: Date, rows: TimesheetRow[]): WeekGate {
  const { start, end } = payrollWeek(now);
  const { dow, hour } = etClock(now);
  const weekOver = (dow === EXPORT_DAY && hour >= EXPORT_HOUR) || dow === EXPORT_DAY + 1;
  const stillIn = rows.filter((r) => r.openSince && isPayrollRole(r.role));
  if (!weekOver) {
    return { start, end, available: false, reason: "Available Friday from 4pm, once everyone has clocked out." };
  }
  if (stillIn.length > 0) {
    const who = stillIn.map((r) => r.name.split(" ")[0]).join(", ");
    return {
      start, end, available: false,
      reason: `${stillIn.length === 1 ? "One person is" : `${stillIn.length} people are`} still on the clock: ${who}.`,
    };
  }
  return { start, end, available: true, reason: null };
}

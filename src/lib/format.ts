/**
 * A count, with the separators that make it readable at a glance.
 *
 * Capsules run to five figures where machines run to three, and `12680` beside
 * `1214` reads as noise. There is no rounding and no "12.7k": a reconciliation
 * screen has to print the number somebody can check against a document.
 */
export function count(n: number): string {
  return Math.round(Number.isFinite(n) ? n : 0).toLocaleString("en-US");
}

const MONTHS = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];

/**
 * A YYYY-MM-DD as a person writes it: "Aug 20, 2026".
 *
 * Split on the string rather than parsed into a `Date`. `new Date("2026-08-20")`
 * is UTC midnight, which reads as the 19th anywhere behind UTC, and these are
 * calendar days off a document with no time in them at all.
 */
export function fmtYmd(ymd: string): string {
  const [y, m, d] = String(ymd ?? "").split("-");
  const mi = Number(m) - 1;
  if (!y || !MONTHS[mi] || !d) return String(ymd ?? "");
  return `${MONTHS[mi]} ${Number(d)}, ${y}`;
}

/**
 * A settlement's period, short enough to sit beside everything else on its row.
 *
 * "2026-08-20 to 2026-08-24" is twenty-four characters of mostly repetition, and
 * on the consignment tab it pushed the link out of its own row. What repeats is
 * dropped: within one month the month is said once, within one year the year is.
 *
 * - `Aug 20, 2026`            one day
 * - `Aug 20–24, 2026`         one month
 * - `Aug 28 – Sep 2, 2026`    one year
 * - `Dec 28, 2025 – Jan 3, 2026`  neither
 */
export function dateRange(start: string, end?: string | null): string {
  if (!end || end === start) return fmtYmd(start);
  const [ys, ms, ds] = String(start).split("-");
  const [ye, me, de] = String(end).split("-");
  if (!ys || !ye) return fmtYmd(start);
  if (ys !== ye) return `${fmtYmd(start)} – ${fmtYmd(end)}`;
  const mis = Number(ms) - 1;
  const mie = Number(me) - 1;
  if (!MONTHS[mis] || !MONTHS[mie]) return `${fmtYmd(start)} – ${fmtYmd(end)}`;
  return ms === me
    ? `${MONTHS[mis]} ${Number(ds)}–${Number(de)}, ${ys}`
    : `${MONTHS[mis]} ${Number(ds)} – ${MONTHS[mie]} ${Number(de)}, ${ys}`;
}

export function money(n: number): string {
  return n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
}

export function money2(n: number): string {
  return n.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/**
 * How much of a deal went out or came back, said without leading on a zero.
 *
 * **Machines and capsules are counted separately and must never be added.** Six
 * thousand capsules and no machines is not six thousand of anything one word
 * covers, so the pair is kept apart everywhere it is counted.
 *
 * What the screens were doing with that pair was printing the machine count
 * first and hanging the pods off it, which on a pods-only deal reads:
 *
 *     0 sent · 6,498 pods
 *
 * Owner, 10 Sep 2026: *"Why does it still say this? Every other deal works
 * perfectly logic-wise. This one is broken?"* The figures were right and
 * derived; the sentence led with the half that was zero, so a deal holding
 * 6,498 capsules announced that nothing had been sent.
 *
 * So the count that exists leads. A deal with only pods reads "6,498 pods
 * sent", one with only machines reads "4,111 sent", one with both reads
 * "4,111 sent · 450 pods", and one with neither still reads "0 sent" because
 * that is then the true answer.
 *
 * Returned in parts because the callers bold the number.
 */
export function goodsCount(
  units: number,
  pods: number,
  verb: string
): { n: number; noun: string; extra: string | null } {
  if (units === 0 && pods > 0) return { n: pods, noun: `pods ${verb}`, extra: null };
  return {
    n: units,
    noun: verb,
    extra: pods > 0 ? `${pods.toLocaleString("en-US")} pods` : null,
  };
}

/** millis -> "2h 14m" / "38m" / "45s" */
export function duration(ms: number): string {
  if (!isFinite(ms) || ms <= 0) return "—";
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h}h ${m % 60}m`;
  const d = Math.floor(h / 24);
  return `${d}d ${h % 24}h`;
}

// The business runs on East Coast time. Timestamps are stored as UTC (correct);
// these render them in ET explicitly, so a scan reads 8:36 AM, not 12:36 UTC —
// regardless of what timezone the server happens to run in.
const TZ = "America/New_York";

export function fmtDateTime(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleString("en-US", {
    month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: TZ,
  });
}

export function fmtTime(iso: string): string {
  return new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: TZ });
}

export function fmtDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: TZ });
}

/**
 * The East Coast calendar day (YYYY-MM-DD) for an ISO timestamp. Uses ET
 * explicitly, so a scan at 11pm ET files under that day, not the next UTC one —
 * and it agrees with the SQL day-bucketing, which also uses America/New_York.
 */
export function dayKey(iso: string): string {
  // en-CA formats as YYYY-MM-DD, which is exactly the key shape we want.
  return new Date(iso).toLocaleDateString("en-CA", { timeZone: TZ });
}

export function todayKey(): string {
  return dayKey(new Date().toISOString());
}

/** Minutes since East Coast midnight for an ISO timestamp (0–1439). */
/** The clock hour a scan happened in, East Coast time — "07", "15". */
export function etHourOfDay(iso: string): string {
  return String(Math.floor(etMinutesOfDay(iso) / 60)).padStart(2, "0");
}

export function etMinutesOfDay(iso: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    hour: "numeric", minute: "numeric", hour12: false, timeZone: TZ,
  }).formatToParts(new Date(iso));
  const h = Number(parts.find((p) => p.type === "hour")?.value ?? 0) % 24;
  const m = Number(parts.find((p) => p.type === "minute")?.value ?? 0);
  return h * 60 + m;
}

export type Period = "day" | "week" | "month";

/**
 * The exact UTC instant of East Coast midnight `daysBack` days before `ref`.
 *
 * "Today" has to begin at midnight in Florida, not midnight in London. This
 * finds ET's offset on the day in question (so it is right across daylight
 * saving) and returns the matching UTC moment. Storage is untouched — this only
 * decides which stored rows fall inside "today", "this week", etc.
 */
export function etDayStart(ref: Date, daysBack: number): Date {
  // Counting days on the ET calendar, not in milliseconds.
  //
  // This used to subtract daysBack * 86_400_000 and then read the date, which
  // breaks on the two DST days that aren't 24 hours long. Measured: at 23:30 on
  // 2026-11-01 (the 25-hour day) "yesterday" resolved to 2026-11-01 — the same
  // day as today, an empty range, and Oct 31 vanished from the charts. At 00:30
  // on 2026-03-09 (the 23-hour day) it returned Mar 7, skipping Mar 8 entirely.
  // Shifting the calendar string instead is exact on every day of the year.
  const ymd = ref.toLocaleDateString("en-CA", { timeZone: "America/New_York" }); // YYYY-MM-DD in ET
  return etDayStartOf(shiftYmd(ymd, -daysBack));
}

/** [startIso, endIso) covering yesterday's East Coast calendar day. */
export function yesterdayRange(): { start: string; end: string } {
  const now = new Date();
  return { start: etDayStart(now, 1).toISOString(), end: etDayStart(now, 0).toISOString() };
}

/** Today's East Coast calendar day as YYYY-MM-DD. */
export function etToday(ref = new Date()): string {
  return ref.toLocaleDateString("en-CA", { timeZone: "America/New_York" });
}

/**
 * The UTC instant of East Coast midnight starting the given calendar day.
 * Same reasoning as etDayStart, but from a date the user picked rather than an
 * offset from today.
 */
export function etDayStartOf(ymd: string): Date {
  const [y, m, d] = ymd.split("-").map(Number);
  const guess = new Date(Date.UTC(y, (m || 1) - 1, d || 1, 0, 0, 0));
  const asTz = new Date(guess.toLocaleString("en-US", { timeZone: "America/New_York" }));
  const asUtc = new Date(guess.toLocaleString("en-US", { timeZone: "UTC" }));
  return new Date(guess.getTime() + (asUtc.getTime() - asTz.getTime()));
}

/** Shift a YYYY-MM-DD by whole days, staying on calendar days. */
export function shiftYmd(ymd: string, days: number): string {
  const [y, m, d] = ymd.split("-").map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, d || 1));
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

export interface ResolvedRange {
  /** Inclusive first ET day, YYYY-MM-DD — what the date inputs show. */
  from: string;
  /** Inclusive last ET day, YYYY-MM-DD. */
  to: string;
  /** [start, end) as UTC instants, for querying. */
  start: string;
  end: string;
  label: string;
  /** Which preset chip is lit, or "custom". */
  preset: string;
}

/** The presets offered above the calendar, in the order they're shown. */
export const RANGE_PRESETS = [
  { key: "today", label: "Today" },
  { key: "yesterday", label: "Yesterday" },
  { key: "thisweek", label: "This week" },
  { key: "lastweek", label: "Last week" },
  { key: "7d", label: "Last 7 days" },
  { key: "30d", label: "Last 30 days" },
  { key: "thismonth", label: "This month" },
  { key: "lastmonth", label: "Last month" },
  { key: "all", label: "All time" },
] as const;

/**
 * The Sunday that starts the calendar week containing this ET day.
 *
 * "This week" on the floor means Sunday onwards, not the last seven days — a
 * Tuesday shouldn't be counting the previous Wednesday's work. Noon UTC always
 * lands on the same calendar date, so the weekday can be read off it safely.
 */
function sundayOf(ymd: string): string {
  return shiftYmd(ymd, -new Date(`${ymd}T12:00:00Z`).getUTCDay());
}

/**
 * Turn URL params into a date range on East Coast days.
 *
 * An explicit from/to always wins — that is the calendar, and clicking a bar in
 * a chart sets both to the same day. Otherwise a named preset applies. Old links
 * using p=day|week|month still resolve, so nothing that already exists breaks.
 */
export function resolveRange(
  params: { p?: string; from?: string; to?: string },
  ref = new Date()
): ResolvedRange {
  const today = etToday(ref);
  const ymd = (s?: string) => (s && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null);

  let from = ymd(params.from);
  let to = ymd(params.to);
  let preset = "custom";
  let label = "";

  if (from || to) {
    // One end alone means that single day, so a click-through needs no maths.
    from = from ?? to!;
    to = to ?? from;
    if (from > to) [from, to] = [to, from];
    label = from === to ? fmtDate(etDayStartOf(from).toISOString()) : `${from} → ${to}`;
  } else {
    // Named preset. The legacy day/week/month values map onto the new ones.
    const p = params.p ?? "today";
    preset = p === "day" ? "today" : p === "week" ? "7d" : p === "month" ? "30d" : p;
    switch (preset) {
      case "yesterday":
        from = to = shiftYmd(today, -1);
        label = "Yesterday";
        break;
      case "thisweek":
        from = sundayOf(today); to = today; label = "This week";
        break;
      case "lastweek": {
        const thisSunday = sundayOf(today);
        from = shiftYmd(thisSunday, -7);
        to = shiftYmd(thisSunday, -1);
        label = "Last week";
        break;
      }
      case "7d":
        from = shiftYmd(today, -6); to = today; label = "Last 7 days";
        break;
      case "30d":
        from = shiftYmd(today, -29); to = today; label = "Last 30 days";
        break;
      case "thismonth":
        from = `${today.slice(0, 7)}-01`; to = today; label = "This month";
        break;
      case "lastmonth": {
        const firstOfThis = `${today.slice(0, 7)}-01`;
        to = shiftYmd(firstOfThis, -1);
        from = `${to.slice(0, 7)}-01`;
        label = "Last month";
        break;
      }
      case "all":
        from = "2000-01-01"; to = today; label = "All time";
        break;
      default:
        preset = "today"; from = to = today; label = "Today";
    }
  }

  return {
    from: from!,
    to: to!,
    start: etDayStartOf(from!).toISOString(),
    // Exclusive end: midnight starting the day AFTER the last one selected.
    end: etDayStartOf(shiftYmd(to!, 1)).toISOString(),
    label,
    preset,
  };
}

/** [startIso, endIso) for the selected period, on East Coast days. */
export function periodRange(p: Period, ref = new Date()): { start: string; end: string; label: string } {
  const daysBack = p === "week" ? 6 : p === "month" ? 29 : 0;
  return {
    start: etDayStart(ref, daysBack).toISOString(),
    end: new Date(ref).toISOString(),
    label: p === "day" ? "Today" : p === "week" ? "Last 7 days" : "Last 30 days",
  };
}

/**
 * The same length of time, immediately before this range.
 *
 * A number on its own says nothing — 62 machines is a good day or a bad one
 * depending on what yesterday was. Every preset gets the honest comparison by
 * the same rule: count the days in the window and step back exactly that far.
 * Today compares with yesterday, last 7 days with the 7 before them, and a
 * hand-picked fortnight with the fortnight before it.
 *
 * **`label` says what it is being compared with**, because "−12" is only useful
 * if you know what it is twelve fewer than.
 */
export function previousRange(
  r: ResolvedRange,
  now: Date = new Date()
): ResolvedRange & { label: string } {
  const days =
    Math.round((etDayStartOf(r.to).getTime() - etDayStartOf(r.from).getTime()) / 86_400_000) + 1;
  const to = shiftYmd(r.from, -1);
  const from = shiftYmd(to, -(days - 1));
  const start = etDayStartOf(from).toISOString();
  const fullEnd = etDayStartOf(shiftYmd(to, 1)).toISOString();

  /* **A window still running is only compared with the same amount of time.**
     At eleven in the morning "today" holds three hours of work and yesterday
     holds a whole day, so a full-day comparison prints a collapse every single
     morning and recovers by evening — the number would say more about the clock
     than about the warehouse. When the range runs up to now, the previous window
     is cut to the same elapsed length. */
  const elapsed = now.getTime() - new Date(r.start).getTime();
  const inProgress = elapsed > 0 && now.getTime() < new Date(r.end).getTime();
  const end = inProgress
    ? new Date(new Date(start).getTime() + elapsed).toISOString()
    : fullEnd;

  /* "yesterday" is only the right word when the window being compared *is*
     today. Ask for Yesterday and the previous window is the day before that —
     calling it "yesterday" would name the range against itself. */
  const isToday = r.to === etToday(now);
  const base =
    days === 1
      ? isToday ? "yesterday" : "the day before"
      : days === 7 ? "the 7 days before"
      : `the ${days} days before`;
  const label = inProgress ? `${base}, same time` : base;

  return { from, to, start, end, label, preset: "previous" };
}

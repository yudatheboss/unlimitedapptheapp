export function money(n: number): string {
  return n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
}

export function money2(n: number): string {
  return n.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 });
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
  const shifted = new Date(ref.getTime() - daysBack * 86_400_000);
  const ymd = shifted.toLocaleDateString("en-CA", { timeZone: "America/New_York" }); // YYYY-MM-DD in ET
  const [y, m, d] = ymd.split("-").map(Number);
  const guess = new Date(Date.UTC(y, m - 1, d, 0, 0, 0));
  // How far ET sits behind UTC at that moment, added back to land on ET midnight.
  const asTz = new Date(guess.toLocaleString("en-US", { timeZone: "America/New_York" }));
  const asUtc = new Date(guess.toLocaleString("en-US", { timeZone: "UTC" }));
  return new Date(guess.getTime() + (asUtc.getTime() - asTz.getTime()));
}

/** [startIso, endIso) covering yesterday's East Coast calendar day. */
export function yesterdayRange(): { start: string; end: string } {
  const now = new Date();
  return { start: etDayStart(now, 1).toISOString(), end: etDayStart(now, 0).toISOString() };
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

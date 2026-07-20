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

export function fmtDateTime(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleString("en-US", {
    month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
  });
}

export function fmtTime(iso: string): string {
  return new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
}

export function fmtDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
}

/** Local calendar day key YYYY-MM-DD for an ISO timestamp. */
export function dayKey(iso: string): string {
  const d = new Date(iso);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function todayKey(): string {
  return dayKey(new Date().toISOString());
}

export type Period = "day" | "week" | "month";

/** [startIso, endIso) covering yesterday's local calendar day. */
export function yesterdayRange(): { start: string; end: string } {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - 1);
  const end = new Date(start);
  end.setDate(end.getDate() + 1);
  return { start: start.toISOString(), end: end.toISOString() };
}

/** [startIso, endIso) for the selected period, in local time. */
export function periodRange(p: Period, ref = new Date()): { start: string; end: string; label: string } {
  const end = new Date(ref);
  const start = new Date(ref);
  start.setHours(0, 0, 0, 0);
  if (p === "week") start.setDate(start.getDate() - 6);
  if (p === "month") start.setDate(start.getDate() - 29);
  return {
    start: start.toISOString(),
    end: end.toISOString(),
    label: p === "day" ? "Today" : p === "week" ? "Last 7 days" : "Last 30 days",
  };
}

/**
 * Small helpers for reading a submitted form. Every action validates on the
 * server; nothing a browser sends is trusted, including hidden fields.
 */

import { redirect } from "next/navigation";

export function str(fd: FormData, key: string, max = 500): string {
  return String(fd.get(key) ?? "").trim().slice(0, max);
}

export function int(fd: FormData, key: string): number | null {
  const s = str(fd, key).replace(/[,\s]/g, "");
  if (!/^\d+$/.test(s)) return null;
  const n = Number(s);
  return Number.isSafeInteger(n) ? n : null;
}

/** A percentage between 0 and 100, up to four decimals. */
export function percent(fd: FormData, key: string): number | null {
  const s = str(fd, key).replace(/[%\s]/g, "");
  if (!/^\d+(\.\d{1,4})?$/.test(s)) return null;
  const n = Number(s);
  return n >= 0 && n <= 100 ? n : null;
}

/** A YYYY-MM-DD date that is a real calendar date. */
export function date(fd: FormData, key: string): string | null {
  const s = str(fd, key);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s ? s : null;
}

/** Send the person back where they came from with a message to show. */
export function back(path: string, error: string): never {
  const sep = path.includes("?") ? "&" : "?";
  redirect(`${path}${sep}error=${encodeURIComponent(error)}`);
}

export function done(path: string, notice: string): never {
  const sep = path.includes("?") ? "&" : "?";
  redirect(`${path}${sep}notice=${encodeURIComponent(notice)}`);
}

export function today(): string {
  return new Date().toISOString().slice(0, 10);
}

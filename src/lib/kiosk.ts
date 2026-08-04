import { cookies } from "next/headers";
import { db, nowIso } from "./db";

/**
 * A kiosk is a station, not a person.
 *
 * The labelling PC is signed in all day and used by whoever walks up to it.
 * Borrowing a staff login was wrong twice over: every batch it created was
 * attributed to somebody who might have been at lunch, and narrowing the station
 * to returns-only would have meant editing that person's account.
 *
 * So it has its own short code and its own capabilities. The code is not a
 * password and does not pretend to be one — it is typed on a shared keyboard in
 * a warehouse. What protects the business is what a kiosk *cannot reach*: no
 * money, no staff records, no scanner, no ability to move a machine. It creates
 * stock and prints labels, and that is all.
 */

const KIOSK_COOKIE = "inv_kiosk";
/** A year: a station should not be logged out because a weekend went by. */
const KIOSK_DAYS = 365;

export type Capability = "returns" | "existing" | "shipment";
export const CAPABILITIES: { value: Capability; label: string; hint: string }[] = [
  { value: "returns", label: "Returns", hint: "Scan a return label, pick the condition, print" },
  { value: "existing", label: "Existing stock", hint: "Type a model and a count, print" },
  { value: "shipment", label: "Truck stock", hint: "Label machines against a shipment" },
];

export interface Kiosk {
  id: number;
  name: string;
  code: string;
  capabilities: string;
  active: number;
  created_at: string;
  last_seen_at: string | null;
}

export function capabilitiesOf(k: { capabilities: string | null }): Capability[] {
  const raw = (k.capabilities ?? "").split(",").map((s) => s.trim());
  return CAPABILITIES.map((c) => c.value).filter((c) => raw.includes(c));
}

export function can(k: { capabilities: string | null } | null, c: Capability): boolean {
  return k ? capabilitiesOf(k).includes(c) : false;
}

/** Codes are compared without case or spaces — it is typed, often in a hurry. */
export function normaliseCode(raw: string): string {
  return raw.replace(/\s+/g, "").toUpperCase();
}

export async function signInKiosk(rawCode: string): Promise<Kiosk | null> {
  const code = normaliseCode(rawCode);
  if (!code) return null;
  const conn = await db();
  const k = await conn.get<Kiosk>(
    "SELECT * FROM kiosks WHERE UPPER(code) = ? AND active = 1",
    [code]
  );
  if (!k) return null;
  const store = await cookies();
  store.set(KIOSK_COOKIE, String(k.id), {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    expires: new Date(Date.now() + KIOSK_DAYS * 86_400_000),
  });
  await conn.run("UPDATE kiosks SET last_seen_at = ? WHERE id = ?", [nowIso(), k.id]);
  return k;
}

export async function signOutKiosk() {
  const store = await cookies();
  store.delete(KIOSK_COOKIE);
}

/**
 * The kiosk this browser is signed in as, if any.
 *
 * Re-read every time rather than trusted from the cookie: an admin who turns a
 * station off, or takes a capability away, means it from that moment — not from
 * whenever the station is next restarted.
 */
export async function currentKiosk(): Promise<Kiosk | null> {
  const store = await cookies();
  const id = Number(store.get(KIOSK_COOKIE)?.value);
  if (!Number.isFinite(id)) return null;
  const conn = await db();
  const k = await conn.get<Kiosk>("SELECT * FROM kiosks WHERE id = ? AND active = 1", [id]);
  return k ?? null;
}

/** For a kiosk action: the kiosk, or null if it may not do this. */
export async function requireKiosk(c: Capability): Promise<Kiosk | null> {
  const k = await currentKiosk();
  return k && can(k, c) ? k : null;
}

/** Short, unambiguous, and readable off a sticky note. No O/0 or I/1. */
export function newKioskCode(): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let out = "";
  for (let i = 0; i < 6; i++) out += alphabet[Math.floor(Math.random() * alphabet.length)];
  return out;
}

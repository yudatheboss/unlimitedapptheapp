/* scope-ok: a station signs in as itself and reads its own row. Its building is
   on that row and travels with it into the scan. */
import { cookies } from "next/headers";
import { db, nowIso } from "./db";
import { hashPassword, verifyPassword } from "./auth";

/**
 * A kiosk is a station, not a person.
 *
 * The labelling PC is signed in all day and used by whoever walks up to it.
 * Borrowing a staff login was wrong twice over: every batch it created was
 * attributed to somebody who might have been at lunch, and narrowing the station
 * to returns-only would have meant editing that person's account.
 *
 * So it has its own login — a username and a real password, exactly like a
 * person's. An earlier version used a six-character code, justified by "it is
 * typed on a shared warehouse keyboard". That reasoning does not survive the
 * fact that it is typed **once a year**: a password is no harder to type once a
 * year than a code is, it is stronger, and it means one way to sign in to this
 * system instead of two.
 *
 * What still protects the business is what a kiosk *cannot reach*: no money, no
 * staff records, no scanner, no ability to move a machine. It creates stock and
 * prints labels, and that is all.
 */

const KIOSK_COOKIE = "inv_kiosk";
/** A year: a station should not be logged out because a weekend went by. */
const KIOSK_DAYS = 365;

export type Capability = "returns" | "existing" | "delivery" | "shipment";
export const CAPABILITIES: { value: Capability; label: string; hint: string }[] = [
  { value: "returns", label: "Returns", hint: "Scan a return label, pick the condition, print" },
  { value: "existing", label: "Existing stock", hint: "Type a model and a count, print" },
  /* Stock bought in to resell, arriving by courier rather than on a truck. It
     was already a batch kind everywhere else — Intake, the Batches drawers, the
     origin scan — and only the kiosk could not log one, so a delivery had to be
     entered on the admin side by somebody who was not the person holding it. */
  { value: "delivery", label: "Deliveries", hint: "Bought-in stock that arrived by courier" },
  { value: "shipment", label: "Truck stock", hint: "Label machines against a shipment" },
];

export interface Kiosk {
  id: number;
  name: string;
  /** The building this bench stands in. A station is a device, not a person. */
  warehouse_id: number | null;
  username: string;
  password_hash: string;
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

/** Usernames are matched without case or stray spaces, as everywhere else. */
export function normaliseUsername(raw: string): string {
  return raw.trim().toLowerCase();
}

export async function signInKiosk(rawUser: string, password: string): Promise<Kiosk | null> {
  const username = normaliseUsername(rawUser);
  if (!username || !password) return null;
  const conn = await db();
  const k = await conn.get<Kiosk>(
    "SELECT * FROM kiosks WHERE LOWER(username) = ? AND active = 1",
    [username]
  );
  if (!k || !verifyPassword(password, k.password_hash)) return null;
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

export function hashKioskPassword(pw: string): string {
  return hashPassword(pw);
}

export interface KioskTrashReason {
  id: number;
  label: string;
}

/**
 * The reasons a kiosk may give for throwing a return out — all of them.
 *
 * Deliberately *not* filtered by `reasonVisibleTo`. That helper narrows a list
 * to one person: a reason naming employees belongs to those employees, because
 * two technicians genuinely differ on what is worth stripping for parts. A
 * station is not one of those people, and running it through that filter left
 * the kiosk with "Extremely dirty" alone — "Broken beyond repair" is pinned to
 * five named cleaners, which is exactly the reason the bench needs most.
 *
 * So the station gets every active reason. Labels are de-duplicated because the
 * list carries two rows both reading "Broken beyond repair", aimed at different
 * people; showing the same words twice at a bench is a coin toss, not a choice.
 * The lowest id wins, which is the one already used on 37 machines.
 */
export async function kioskTrashReasons(): Promise<KioskTrashReason[]> {
  const conn = await db();
  const rows = await conn.all<KioskTrashReason>(
    "SELECT id, label FROM trash_reasons WHERE active = 1 ORDER BY id"
  );
  const seen = new Set<string>();
  return rows.filter((r) => {
    const key = r.label.trim().toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

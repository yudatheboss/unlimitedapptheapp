/* scope-ok: sessions and sign-in look up one account by token or username.
   Which building that account belongs to is read from the row itself. */
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import crypto from "crypto";
import bcrypt from "bcryptjs";
import { db, nowIso } from "./db";
import type { Employee } from "./types";

const SESSION_COOKIE = "inv_session";
const SESSION_DAYS = 30;

export function hashPassword(pw: string): string {
  return bcrypt.hashSync(pw, 10);
}

export function verifyPassword(pw: string, hash: string): boolean {
  return bcrypt.compareSync(pw, hash);
}

/**
 * A real bcrypt hash of a value nobody knows, compared against when a login
 * names a username that doesn't exist. It costs the same ~100ms as a genuine
 * check, so response time no longer reveals which usernames are real.
 */
export const DUMMY_HASH = bcrypt.hashSync("no-such-account-placeholder", 10);

export async function createSession(employeeId: number): Promise<{ token: string; expires: Date }> {
  const token = crypto.randomBytes(32).toString("hex");
  const expires = new Date(Date.now() + SESSION_DAYS * 24 * 3600 * 1000);
  const conn = await db();
  await conn.run(
    "INSERT INTO sessions (token, employee_id, created_at, expires_at) VALUES (?, ?, ?, ?)",
    [token, employeeId, nowIso(), expires.toISOString()]
  );
  return { token, expires };
}

export async function setSessionCookie(token: string, expires: Date) {
  const store = await cookies();
  store.set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    expires,
  });
}

export async function clearSession() {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;
  if (token) {
    const conn = await db();
    await conn.run("DELETE FROM sessions WHERE token = ?", [token]);
  }
  store.delete(SESSION_COOKIE);
}

export async function getCurrentUser(): Promise<Employee | null> {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;
  if (!token) return null;
  const conn = await db();
  const row = await conn.get<Employee>(
    `SELECT e.* FROM sessions s JOIN employees e ON e.id = s.employee_id
     WHERE s.token = ? AND s.expires_at > ?`,
    [token, nowIso()]
  );
  if (!row || !row.active) return null;
  return row;
}

/** Redirects to /login when not authenticated. */
export async function requireUser(): Promise<Employee> {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  return user;
}

/**
 * WRITE access. Admin only — every server action that changes data calls this,
 * so a partner can never mutate anything even if a form were somehow rendered.
 */
export async function requireAdmin(): Promise<Employee> {
  const user = await requireUser();
  if (user.role !== "admin") redirect(user.role === "partner" ? "/admin" : "/scan");
  return user;
}

/** VIEW access for the admin area: admins, view-only partners, and managers. */
export async function requireView(): Promise<Employee> {
  const user = await requireUser();
  if (user.role !== "admin" && user.role !== "partner" && user.role !== "manager") redirect("/scan");
  return user;
}

/**
 * Money visibility. Admins and partners see finances; a MANAGER never does —
 * their job is the floor (inventory, scanning, QR), not the books. Every page
 * that renders a dollar figure gates it on this, and the Finance area redirects
 * managers out entirely (requireFinanceView), so no money leaks to them.
 */
export function canSeeFinance(user: Employee): boolean {
  return user.role === "admin" || user.role === "partner";
}

/** VIEW access to money pages (Finance): admins and partners only. */
export async function requireFinanceView(): Promise<Employee> {
  const user = await requireView();
  if (!canSeeFinance(user)) redirect("/admin");
  return user;
}

/** True when this account is allowed to change data. */
/**
 * Who may look at a truck.
 *
 * A shipment is the clearest statement this system makes about whether the
 * business works — what a load cost against what it earned — so a partner sees
 * it. They still cannot start a truck, price it, close it or label anything
 * against it: every mutating action on those pages calls `requireAdmin`, so the
 * read and the write are separate questions with separate answers.
 */
export async function requireShipmentView(): Promise<Employee> {
  const user = await requireUser();
  if (user.role !== "admin" && user.role !== "partner") {
    redirect(user.role === "manager" ? "/admin/inventory" : "/scan");
  }
  return user;
}

export function canSeeShipments(user: Employee): boolean {
  return user.role === "admin" || user.role === "partner";
}

export function canWrite(user: Employee): boolean {
  return user.role === "admin";
}

/**
 * Operational (non-financial) write access: creating batches, adding units,
 * printing labels. Admins and managers both run the floor; partners are
 * view-only and workers never see the admin area. Financial writes (prices,
 * wages, fees) stay admin-only via canWrite/requireAdmin.
 */
export function canManageInventory(user: Employee): boolean {
  return user.role === "admin" || user.role === "manager";
}

/**
 * **The one thing a partner may change: what a machine is worth.**
 *
 * A partner is view-only everywhere else, and that is what makes the account
 * safe to hand out — see GUARDRAILS.md. This is a deliberate, narrow exception
 * asked for by the owner on 21 Aug 2026: the partner does the buying, so he is
 * the person who knows the number, and having to relay it through an admin to
 * get it on screen is friction with no safety value.
 *
 * **Scope is exactly one field**, `catalog.avg_price`. It is not "partners can
 * write now". A partner still cannot touch stock, wages, listings, employees or
 * anything else, and this must not be widened without the same explicit ask.
 */
export function canSetPrice(user: Employee): boolean {
  return user.role === "admin" || user.role === "partner";
}

/** Guard for the price editor. Enforced in the action, never only in the page. */
export async function requirePriceWrite(): Promise<Employee> {
  const user = await requireView();
  if (!canSetPrice(user)) redirect("/admin");
  return user;
}

/**
 * **The catalog: a manager may add and edit models, and may not delete one.**
 *
 * Asked for by the owner, 31 Aug 2026, as he steps back from running the floor
 * day to day: *"can you give Jason the ability to edit the models... I just need
 * him to be able to add models because I'm starting to remove myself from the
 * business in a managerial sense."*
 *
 * **Scope is what a model IS, not what it is worth.** Model number, item name,
 * UPC and kind. A manager sees no money anywhere in this application, so
 * `avg_price` stays behind `canSetPrice` and the bulk sheet upload stays
 * admin-only: it rewrites hundreds of rows at once, including prices.
 *
 * `scrap_route` also stays admin-only. It is not a description of the model, it
 * decides where the scanner sends a machine when a technician scraps it, and a
 * change there moves stock on the floor.
 *
 * Deleting is not a permission anybody has. Nothing in the application deletes a
 * catalog row — the sheet upload upserts and never removes — so there is no
 * delete to withhold from a manager.
 */
export function canEditCatalog(user: Employee): boolean {
  return user.role === "admin" || user.role === "manager";
}

/** Guard for catalog edits. Enforced in the action, never only in the page. */
export async function requireCatalogWrite(): Promise<Employee> {
  const user = await requireView();
  if (!canEditCatalog(user)) redirect("/admin");
  return user;
}

/** Guard for operational write actions (intake): admins and managers only. */
export async function requireInventoryWrite(): Promise<Employee> {
  const user = await requireView();
  if (!canManageInventory(user)) redirect("/admin");
  return user;
}

// ------------------------------------------------------ password resets ----

const RESET_MINUTES = 60;
/** Most reset links one account may be issued per hour, to stop mail flooding. */
const RESET_MAX_PER_HOUR = 5;

export const MIN_PASSWORD_LENGTH = 8;

function hashToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

/**
 * Issue a reset link for an employee. Returns the raw token — it is never
 * stored, so this is the only moment it exists outside the email.
 * Returns null when the account has already been sent too many links this hour.
 */
export async function createResetToken(employeeId: number): Promise<string | null> {
  const conn = await db();
  const hourAgo = new Date(Date.now() - 3600 * 1000).toISOString();
  const recent = await conn.get<{ n: number }>(
    "SELECT COUNT(*) AS n FROM password_resets WHERE employee_id = ? AND created_at > ?",
    [employeeId, hourAgo]
  );
  if (Number(recent?.n ?? 0) >= RESET_MAX_PER_HOUR) return null;

  // Any earlier link becomes dead the moment a new one is issued.
  await conn.run(
    "UPDATE password_resets SET used_at = ? WHERE employee_id = ? AND used_at IS NULL",
    [nowIso(), employeeId]
  );

  const token = crypto.randomBytes(32).toString("base64url");
  await conn.run(
    "INSERT INTO password_resets (token_hash, employee_id, created_at, expires_at) VALUES (?, ?, ?, ?)",
    [hashToken(token), employeeId, nowIso(), new Date(Date.now() + RESET_MINUTES * 60 * 1000).toISOString()]
  );
  return token;
}

/** The employee a live reset link belongs to, or null if it is bad/expired/used. */
export async function employeeForResetToken(token: string): Promise<Employee | null> {
  if (!token) return null;
  const conn = await db();
  const row = await conn.get<Employee>(
    `SELECT e.* FROM password_resets r JOIN employees e ON e.id = r.employee_id
     WHERE r.token_hash = ? AND r.used_at IS NULL AND r.expires_at > ?`,
    [hashToken(token), nowIso()]
  );
  if (!row || !row.active) return null;
  return row;
}

/**
 * Set a new password from a reset link and burn the link. Every existing
 * session for that employee is dropped, so anyone signed in as them is kicked
 * out — the point of a reset is that the old holder loses access.
 */
export async function consumeResetToken(token: string, newPassword: string): Promise<Employee | null> {
  const employee = await employeeForResetToken(token);
  if (!employee) return null;
  const conn = await db();
  await conn.tx(async (tx) => {
    await tx.run("UPDATE employees SET password_hash = ? WHERE id = ?", [hashPassword(newPassword), employee.id]);
    await tx.run("UPDATE password_resets SET used_at = ? WHERE token_hash = ?", [nowIso(), hashToken(token)]);
    await tx.run("DELETE FROM sessions WHERE employee_id = ?", [employee.id]);
  });
  return employee;
}

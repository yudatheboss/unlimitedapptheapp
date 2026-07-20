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

/** VIEW access for the admin area: admins and view-only partners. */
export async function requireView(): Promise<Employee> {
  const user = await requireUser();
  if (user.role !== "admin" && user.role !== "partner") redirect("/scan");
  return user;
}

/** True when this account is allowed to change data. */
export function canWrite(user: Employee): boolean {
  return user.role === "admin";
}

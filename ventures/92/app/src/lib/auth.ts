/**
 * Accounts and sessions.
 *
 * The session cookie holds a random token; the database holds only its
 * SHA-256, so a copy of the sessions table cannot be used to sign in.
 *
 * **Every server action checks for itself.** A page that refuses is not a
 * guard: a stale tab or a hand-built form post reaches the action with no page
 * involved. So the `require*` helpers are called at the top of every action,
 * not only in the page that renders its form.
 */

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import crypto from "crypto";
import bcrypt from "bcryptjs";
import { db, nowIso } from "./db";

const COOKIE = "n92_session";
const SESSION_DAYS = 14;

export type Role = "admin" | "investor";
export type Standing = "new" | "submitted" | "approved" | "rejected" | "suspended";

export type User = {
  id: number;
  email: string;
  name: string;
  role: Role;
  created_at: string;
};

export type Me = User & { standing: Standing };

const sha = (s: string) => crypto.createHash("sha256").update(s).digest("hex");

export function hashPassword(pw: string): string {
  return bcrypt.hashSync(pw, 11);
}

/** A real hash of nothing, compared when an email is unknown, so timing does not say which emails exist. */
const DUMMY = bcrypt.hashSync("no-such-account", 11);

export async function checkPassword(email: string, pw: string): Promise<User | null> {
  const conn = await db();
  const row = await conn.get<User & { password_hash: string }>(
    "SELECT * FROM users WHERE email = ?",
    [normEmail(email)]
  );
  const ok = bcrypt.compareSync(pw, row?.password_hash ?? DUMMY);
  if (!row || !ok) return null;
  const { password_hash: _, ...user } = row;
  void _;
  return user;
}

export function normEmail(e: string): string {
  return String(e ?? "").trim().toLowerCase();
}

export async function startSession(userId: number) {
  const token = crypto.randomBytes(32).toString("hex");
  const expires = new Date(Date.now() + SESSION_DAYS * 86_400_000);
  const conn = await db();
  await conn.run("INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)", [
    sha(token),
    userId,
    nowIso(),
    expires.toISOString(),
  ]);
  const store = await cookies();
  store.set(COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    expires,
  });
}

export async function endSession() {
  const store = await cookies();
  const token = store.get(COOKIE)?.value;
  if (token) {
    const conn = await db();
    await conn.run("DELETE FROM sessions WHERE token_hash = ?", [sha(token)]);
  }
  store.delete(COOKIE);
}

/**
 * An investor's standing is read from history, never stored: the latest
 * review decides, and with no review it is whether they have submitted their
 * accreditation yet. Admins are always approved.
 */
export async function standingOf(userId: number, role: Role): Promise<Standing> {
  if (role === "admin") return "approved";
  const conn = await db();
  const review = await conn.get<{ decision: Standing }>(
    "SELECT decision FROM reviews WHERE user_id = ? ORDER BY id DESC LIMIT 1",
    [userId]
  );
  const acc = await conn.get<{ id: number }>(
    "SELECT id FROM accreditations WHERE user_id = ? ORDER BY id DESC LIMIT 1",
    [userId]
  );
  if (review?.decision === "suspended") return "suspended";
  if (review?.decision === "approved") return "approved";
  if (review?.decision === "rejected") {
    // A resubmission after a rejection goes back in the queue.
    const later = await conn.get<{ id: number }>(
      `SELECT a.id FROM accreditations a
       WHERE a.user_id = ? AND a.submitted_at > (SELECT MAX(reviewed_at) FROM reviews WHERE user_id = ?)`,
      [userId, userId]
    );
    return later ? "submitted" : "rejected";
  }
  return acc ? "submitted" : "new";
}

export async function currentUser(): Promise<Me | null> {
  const store = await cookies();
  const token = store.get(COOKIE)?.value;
  if (!token) return null;
  const conn = await db();
  const user = await conn.get<User>(
    `SELECT u.id, u.email, u.name, u.role, u.created_at
     FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ? AND s.expires_at > ?`,
    [sha(token), nowIso()]
  );
  if (!user) return null;
  return { ...user, standing: await standingOf(user.id, user.role) };
}

/** Signed in, any standing. */
export async function requireUser(): Promise<Me> {
  const me = await currentUser();
  if (!me) redirect("/login");
  return me;
}

/** Signed in and cleared to see deals. Anyone else is sent to finish onboarding. */
export async function requireApproved(): Promise<Me> {
  const me = await requireUser();
  if (me.standing !== "approved") redirect("/onboarding");
  return me;
}

export async function requireAdmin(): Promise<Me> {
  const me = await requireUser();
  if (me.role !== "admin") redirect("/portfolio");
  return me;
}

/** Where somebody lands after signing in, and where the brand mark sends them. */
export function homeOf(me: Me | null): string {
  if (!me) return "/";
  if (me.role === "admin") return "/admin";
  return me.standing === "approved" ? "/portfolio" : "/onboarding";
}

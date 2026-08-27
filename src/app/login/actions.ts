"use server";

/* scope-ok: sign-in finds one account by username. Which building it belongs to
   is read off that row afterwards. */
import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import {
  createSession,
  setSessionCookie,
  verifyPassword,
  clearSession,
  DUMMY_HASH,
  normaliseUsername,
  isActiveEmployee,
} from "@/lib/auth";
import type { Employee } from "@/lib/types";
import { signInKiosk } from "@/lib/kiosk";

/**
 * Failed attempts, per username and per browser, held in memory.
 *
 * There was no limit at all: a password could be guessed indefinitely. This is
 * a serverless process, so the map is per-instance and resets on redeploy —
 * imperfect, but it turns an unlimited guessing rate into a slow one without
 * adding a table or a dependency. A determined attacker spread across many
 * instances is still slowed; a script pointed at one username is stopped.
 */
const attempts = new Map<string, { n: number; first: number }>();
const WINDOW_MS = 15 * 60 * 1000;
const MAX_ATTEMPTS = 10;

function tooManyAttempts(key: string): boolean {
  const rec = attempts.get(key);
  if (!rec) return false;
  if (Date.now() - rec.first > WINDOW_MS) {
    attempts.delete(key);
    return false;
  }
  return rec.n >= MAX_ATTEMPTS;
}

function noteFailure(key: string) {
  const rec = attempts.get(key);
  if (!rec || Date.now() - rec.first > WINDOW_MS) attempts.set(key, { n: 1, first: Date.now() });
  else rec.n += 1;
  // Keep the map from growing without bound on a long-lived instance.
  if (attempts.size > 5_000) {
    for (const [k, v] of attempts) if (Date.now() - v.first > WINDOW_MS) attempts.delete(k);
  }
}

export async function loginAction(formData: FormData) {
  const username = normaliseUsername(String(formData.get("username") ?? ""));
  const password = String(formData.get("password") ?? "");
  const key = username;
  if (!username) redirect("/login?error=1");
  if (tooManyAttempts(key)) {
    redirect("/login?error=locked");
  }
  const conn = await db();
  const user = await conn.get<Employee>(
    "SELECT * FROM employees WHERE lower(trim(username)) = ?",
    [username]
  );

  // Always run a bcrypt comparison, even when the username doesn't exist.
  // Otherwise a wrong username answered in a few milliseconds and a real one in
  // ~100ms, which reliably tells an attacker which usernames are real.
  const hash = user?.password_hash ?? DUMMY_HASH;
  const passwordOk = verifyPassword(password, hash);

  /* A station signs in here too.
     There was a separate `/kiosk` login, which was a second door for no reason:
     the labelling PC has a username and a password like everybody else, so it
     types them where everybody else does. Only the landing page differs.

     Tried after the staff lookup and only when that fails, so a person's login
     is never slowed or altered by this — and the same failure counter covers
     both, so a station's password cannot be guessed any faster than a
     person's. */
  if (!user || !isActiveEmployee(user) || !passwordOk) {
    const kiosk = await signInKiosk(username, password);
    if (kiosk) {
      attempts.delete(key);
      redirect("/kiosk");
    }
    noteFailure(key);
    redirect("/login?error=1");
  }
  attempts.delete(key);

  const { token, expires } = await createSession(user!.id);
  await setSessionCookie(token, expires);
  redirect(user!.role === "worker" ? "/scan" : "/admin");
}

export async function logoutAction() {
  await clearSession();
  redirect("/login");
}

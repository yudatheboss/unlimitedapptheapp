"use server";

/**
 * Signing in, signing out, accepting an invite, and creating the first admin.
 *
 * 92 is invite-only. There is no open sign-up form, because a public offer to
 * invest is general solicitation (ventures/92/PLAN.md §5). An account exists
 * only because an admin issued an invite for it.
 */

import { redirect } from "next/navigation";
import crypto from "crypto";
import { db, logEvent, nowIso } from "@/lib/db";
import { checkPassword, endSession, hashPassword, normEmail, startSession } from "@/lib/auth";
import { back, str } from "@/lib/forms";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MIN_PASSWORD = 10;

export async function loginAction(fd: FormData) {
  const email = str(fd, "email", 200);
  const password = String(fd.get("password") ?? "");
  const user = await checkPassword(email, password);
  if (!user) back("/login", "That email and password do not match an account.");
  await startSession(user.id);
  redirect(user.role === "admin" ? "/admin" : "/portfolio");
}

export async function logoutAction() {
  await endSession();
  redirect("/login");
}

export async function joinAction(fd: FormData) {
  const code = str(fd, "code", 100);
  const name = str(fd, "name", 120);
  const email = normEmail(str(fd, "email", 200));
  const password = String(fd.get("password") ?? "");
  const here = `/join?code=${encodeURIComponent(code)}`;

  if (!name) back(here, "Enter your full name.");
  if (!EMAIL.test(email)) back(here, "Enter a valid email address.");
  if (password.length < MIN_PASSWORD) back(here, `Use a password of at least ${MIN_PASSWORD} characters.`);

  const conn = await db();
  const result = await conn.tx(async (c) => {
    const invite = await c.get<{ id: number; email: string | null; used_at: string | null }>(
      "SELECT id, email, used_at FROM invites WHERE code = ?",
      [code]
    );
    if (!invite || invite.used_at) return { error: "This invite link is not valid or has already been used." };
    if (invite.email && normEmail(invite.email) !== email) {
      return { error: "This invite was issued for a different email address." };
    }
    const taken = await c.get("SELECT id FROM users WHERE email = ?", [email]);
    if (taken) return { error: "An account with this email already exists. Sign in instead." };

    const user = await c.get<{ id: number }>(
      "INSERT INTO users (email, name, password_hash, role, created_at) VALUES (?, ?, ?, 'investor', ?) RETURNING id",
      [email, name, hashPassword(password), nowIso()]
    );
    /* Spend the invite in the same statement that checks it is unspent, so
       two people racing on one link cannot both get in. */
    const spent = await c.run("UPDATE invites SET used_by = ?, used_at = ? WHERE id = ? AND used_at IS NULL", [
      user!.id,
      nowIso(),
      invite.id,
    ]);
    if (spent.changes !== 1) throw new Error("invite already spent");
    await logEvent(c, { actor: user!.id, kind: "joined", subject: user!.id, detail: email });
    return { id: user!.id };
  });

  if ("error" in result) back(here, result.error as string);
  await startSession(result.id);
  redirect("/onboarding");
}

/**
 * The first admin. Works only while no admin exists, and only with the
 * SETUP_TOKEN from the environment, so a freshly deployed site cannot be
 * claimed by whoever finds it first.
 */
export async function setupAction(fd: FormData) {
  const expected = process.env.SETUP_TOKEN ?? "";
  const token = str(fd, "token", 200);
  const name = str(fd, "name", 120);
  const email = normEmail(str(fd, "email", 200));
  const password = String(fd.get("password") ?? "");

  if (!expected || expected.length < 16) back("/setup", "Set SETUP_TOKEN (16+ characters) in the environment first.");
  const a = Buffer.from(token);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) back("/setup", "The setup token is not correct.");
  if (!name) back("/setup", "Enter your name.");
  if (!EMAIL.test(email)) back("/setup", "Enter a valid email address.");
  if (password.length < MIN_PASSWORD) back("/setup", `Use a password of at least ${MIN_PASSWORD} characters.`);

  const conn = await db();
  const created = await conn.tx(async (c) => {
    const admin = await c.get("SELECT id FROM users WHERE role = 'admin' LIMIT 1");
    if (admin) return null;
    const u = await c.get<{ id: number }>(
      "INSERT INTO users (email, name, password_hash, role, created_at) VALUES (?, ?, ?, 'admin', ?) RETURNING id",
      [email, name, hashPassword(password), nowIso()]
    );
    await logEvent(c, { actor: u!.id, kind: "admin_created", subject: u!.id, detail: email });
    return u!.id;
  });
  if (!created) back("/login", "An admin already exists. Sign in.");
  await startSession(created);
  redirect("/admin");
}


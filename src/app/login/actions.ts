"use server";

import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { createSession, setSessionCookie, verifyPassword, clearSession } from "@/lib/auth";
import type { Employee } from "@/lib/types";

export async function loginAction(formData: FormData) {
  const username = String(formData.get("username") ?? "").trim();
  const password = String(formData.get("password") ?? "");
  const conn = await db();
  const user = await conn.get<Employee>(
    "SELECT * FROM employees WHERE lower(username) = lower(?)",
    [username]
  );

  if (!user || !user.active || !verifyPassword(password, user.password_hash)) {
    redirect("/login?error=1");
  }

  const { token, expires } = await createSession(user!.id);
  await setSessionCookie(token, expires);
  redirect(user!.role === "worker" ? "/scan" : "/admin");
}

export async function logoutAction() {
  await clearSession();
  redirect("/login");
}

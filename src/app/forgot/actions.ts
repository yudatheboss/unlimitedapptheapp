"use server";

/* scope-ok: password reset finds one account by username or email. */
import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { db } from "@/lib/db";
import { createResetToken, normaliseUsername, isActiveEmployee } from "@/lib/auth";
import { mailConfigured, sendMail, resetEmail } from "@/lib/email";
import type { Employee } from "@/lib/types";

const RESET_MINUTES = 60;

/** Where the app is reachable, so the emailed link points at the right host. */
async function baseUrl(): Promise<string> {
  if (process.env.APP_URL) return process.env.APP_URL.replace(/\/$/, "");
  const h = await headers();
  const host = h.get("host") ?? "unlimitedapp.net";
  return `${host.startsWith("localhost") ? "http" : "https"}://${host}`;
}

/**
 * Request a reset link.
 *
 * The reply is identical whether or not the account exists, so this page can't
 * be used to discover who has an account here.
 */
export async function requestResetAction(formData: FormData) {
  const who = normaliseUsername(String(formData.get("who") ?? ""));
  if (!who) redirect("/forgot");

  const conn = await db();
  const user = await conn.get<Employee>(
    "SELECT * FROM employees WHERE lower(trim(username)) = ? OR lower(trim(email)) = ?",
    [who, who]
  );

  if (user && isActiveEmployee(user) && user.email && mailConfigured()) {
    const token = await createResetToken(user.id);
    if (token) {
      const url = `${await baseUrl()}/reset/${token}`;
      const mail = resetEmail(user.name, url, RESET_MINUTES);
      try {
        await sendMail(user.email, mail.subject, mail.html, mail.text);
      } catch (err) {
        // Never leak mail-provider detail to the form; it is in the logs.
        console.error("reset email failed:", err);
      }
    }
  }

  redirect("/forgot?sent=1");
}

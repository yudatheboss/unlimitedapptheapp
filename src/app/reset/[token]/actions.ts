"use server";

import { redirect } from "next/navigation";
import { consumeResetToken, createSession, setSessionCookie, MIN_PASSWORD_LENGTH } from "@/lib/auth";

export async function setPasswordAction(formData: FormData) {
  const token = String(formData.get("token") ?? "");
  const password = String(formData.get("password") ?? "");
  const confirm = String(formData.get("confirm") ?? "");

  if (password.length < MIN_PASSWORD_LENGTH) {
    redirect(`/reset/${encodeURIComponent(token)}?error=short`);
  }
  if (password !== confirm) {
    redirect(`/reset/${encodeURIComponent(token)}?error=match`);
  }

  const employee = await consumeResetToken(token, password);
  if (!employee) redirect(`/reset/${encodeURIComponent(token)}?error=expired`);

  // Straight in — they just proved they own the mailbox and set the password.
  const { token: session, expires } = await createSession(employee!.id);
  await setSessionCookie(session, expires);
  redirect(employee!.role === "worker" ? "/scan" : "/admin");
}

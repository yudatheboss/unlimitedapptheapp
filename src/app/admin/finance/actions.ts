"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { db, nowIso } from "@/lib/db";
import { requireAdmin } from "@/lib/auth";

export async function addExpenseAction(formData: FormData) {
  const admin = await requireAdmin();
  const description = String(formData.get("description") ?? "").trim();
  const amount = Number(formData.get("amount"));
  const date = String(formData.get("date") ?? "").trim();
  if (!description || !Number.isFinite(amount) || amount <= 0 || !date) {
    redirect("/admin/finance?error=1");
  }
  const conn = await db();
  await conn.run(
    "INSERT INTO expenses (description, amount, date, entered_by, created_at) VALUES (?, ?, ?, ?, ?)",
    [description, amount, date, admin.id, nowIso()]
  );
  revalidatePath("/admin/finance");
  redirect("/admin/finance");
}

export async function deleteExpenseAction(formData: FormData) {
  await requireAdmin();
  const id = Number(formData.get("id"));
  const conn = await db();
  await conn.run("DELETE FROM expenses WHERE id = ?", [id]);
  revalidatePath("/admin/finance");
  redirect("/admin/finance");
}

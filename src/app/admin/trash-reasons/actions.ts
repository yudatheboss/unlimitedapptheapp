"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { requireAdmin } from "@/lib/auth";

export async function addReasonAction(formData: FormData) {
  await requireAdmin();
  const label = String(formData.get("label") ?? "").trim();
  if (label) {
    const conn = await db();
    await conn.run("INSERT INTO trash_reasons (label, active) VALUES (?, 1)", [label]);
  }
  revalidatePath("/admin/trash-reasons");
  redirect("/admin/trash-reasons");
}

export async function toggleReasonAction(formData: FormData) {
  await requireAdmin();
  const id = Number(formData.get("id"));
  const conn = await db();
  await conn.run("UPDATE trash_reasons SET active = 1 - active WHERE id = ?", [id]);
  revalidatePath("/admin/trash-reasons");
  redirect("/admin/trash-reasons");
}

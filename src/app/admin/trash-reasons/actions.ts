"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { requireAdmin } from "@/lib/auth";
import { STATIONS } from "@/lib/types";

export async function addReasonAction(formData: FormData) {
  await requireAdmin();
  const label = String(formData.get("label") ?? "").trim();
  const labelEs = String(formData.get("label_es") ?? "").trim() || null;
  // Blank = every station sees it, which is how every existing reason behaves.
  const raw = String(formData.get("station") ?? "").trim();
  const station = STATIONS.some((s) => s.value === raw) ? raw : null;
  if (label) {
    const conn = await db();
    await conn.run(
      "INSERT INTO trash_reasons (label, label_es, station, active) VALUES (?, ?, ?, 1)",
      [label, labelEs, station]
    );
  }
  revalidatePath("/admin/trash-reasons");
  redirect("/admin/trash-reasons");
}

/** Reword a reason in either language. Blank Spanish falls back to English. */
export async function updateReasonAction(formData: FormData) {
  await requireAdmin();
  const id = Number(formData.get("id"));
  const label = String(formData.get("label") ?? "").trim();
  const labelEs = String(formData.get("label_es") ?? "").trim() || null;
  if (id && label) {
    const conn = await db();
    await conn.run("UPDATE trash_reasons SET label = ?, label_es = ? WHERE id = ?", [label, labelEs, id]);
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

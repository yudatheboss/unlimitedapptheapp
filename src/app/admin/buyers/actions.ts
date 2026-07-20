"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { db, nowIso } from "@/lib/db";
import { requireAdmin } from "@/lib/auth";
import { bulkMoveToBuyer } from "@/lib/scan";

export async function createBuyerAction(formData: FormData) {
  await requireAdmin();
  const name = String(formData.get("name") ?? "").trim();
  const notes = String(formData.get("notes") ?? "").trim() || null;
  if (!name) redirect("/admin/buyers?error=name");
  const conn = await db();
  await conn.run("INSERT INTO buyers (name, notes, created_at) VALUES (?, ?, ?)", [name, notes, nowIso()]);
  revalidatePath("/admin/buyers");
  redirect("/admin/buyers");
}

export async function bulkMoveAction(formData: FormData) {
  const admin = await requireAdmin();
  const buyerId = Number(formData.get("buyer_id"));
  const model = String(formData.get("model") ?? "");
  const qty = Number(formData.get("quantity"));
  if (!buyerId || !model || !Number.isFinite(qty) || qty <= 0) {
    redirect("/admin/buyers?error=move");
  }
  const { moved } = await bulkMoveToBuyer(buyerId, model, Math.floor(qty), admin);
  revalidatePath("/admin/buyers");
  redirect(`/admin/buyers?moved=${moved}&requested=${Math.floor(qty)}`);
}

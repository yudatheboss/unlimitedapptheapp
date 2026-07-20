"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { db, nowIso } from "@/lib/db";
import { requireAdmin } from "@/lib/auth";
import { bulkMoveToBuyer } from "@/lib/scan";

export async function createClientAction(formData: FormData) {
  await requireAdmin();
  const name = String(formData.get("name") ?? "").trim();
  const notes = String(formData.get("notes") ?? "").trim() || null;
  if (!name) redirect("/admin/clients?error=name");
  const conn = await db();
  await conn.run("INSERT INTO buyers (name, notes, created_at) VALUES (?, ?, ?)", [name, notes, nowIso()]);
  revalidatePath("/admin/clients");
  redirect("/admin/clients");
}

export async function bulkMoveAction(formData: FormData) {
  const admin = await requireAdmin();
  const clientId = Number(formData.get("client_id"));
  const model = String(formData.get("model") ?? "");
  const qty = Number(formData.get("quantity"));
  const price = Number(formData.get("sale_price"));
  if (!clientId || !model || !Number.isFinite(qty) || qty <= 0) {
    redirect("/admin/clients?error=move");
  }
  const { moved } = await bulkMoveToBuyer(
    clientId,
    model,
    Math.floor(qty),
    admin,
    Number.isFinite(price) && price > 0 ? price : 0
  );
  revalidatePath("/admin/clients");
  redirect(`/admin/clients?moved=${moved}&requested=${Math.floor(qty)}`);
}

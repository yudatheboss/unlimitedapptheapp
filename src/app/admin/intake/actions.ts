"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { db, nowIso } from "@/lib/db";
import { requireAdmin } from "@/lib/auth";
import { addSourceToUntested, createUnits } from "@/lib/scan";

export async function createSourceAction(formData: FormData) {
  await requireAdmin();
  const name = String(formData.get("name") ?? "").trim();
  const track = String(formData.get("track") ?? "main") === "returns" ? "returns" : "main";
  if (!name) redirect("/admin/intake?error=name");
  const conn = await db();
  let id: number;
  try {
    const row = await conn.get<{ id: number }>(
      "INSERT INTO sources (name, track, created_at) VALUES (?, ?, ?) RETURNING id",
      [name, track, nowIso()]
    );
    id = Number(row!.id);
  } catch {
    redirect("/admin/intake?error=duplicate");
  }
  redirect(`/admin/intake/${id!}`);
}

/**
 * The picker: quantities per catalog model come in as qty_<model_number>.
 * Creates the labeled units and goes straight to the sticker print page.
 */
export async function generateUnitsAction(formData: FormData) {
  await requireAdmin();
  const sourceId = Number(formData.get("source_id"));
  let created = 0;
  for (const [key, value] of formData.entries()) {
    if (!key.startsWith("qty_")) continue;
    const model = key.slice(4);
    const qty = Math.floor(Number(value));
    if (!Number.isFinite(qty) || qty <= 0) continue;
    await createUnits(sourceId, model, qty);
    created += qty;
  }
  if (created === 0) {
    redirect(`/admin/intake/${sourceId}?error=${encodeURIComponent("Enter a quantity for at least one model.")}`);
  }
  revalidatePath(`/admin/intake/${sourceId}`);
  redirect(`/admin/intake/${sourceId}/print`);
}

export async function addToUntestedAction(formData: FormData) {
  await requireAdmin();
  const sourceId = Number(formData.get("source_id"));
  const n = await addSourceToUntested(sourceId);
  revalidatePath(`/admin/intake/${sourceId}`);
  redirect(`/admin/intake/${sourceId}?msg=${encodeURIComponent(`${n} units added to Untested Inventory.`)}`);
}

"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { db, nowIso } from "@/lib/db";
import { requireAdmin } from "@/lib/auth";
import { addSourceToUntested, createUnits } from "@/lib/scan";

/** Pull qty_<model> fields off the form. */
function quantities(formData: FormData): { model: string; qty: number }[] {
  const out: { model: string; qty: number }[] = [];
  for (const [key, value] of formData.entries()) {
    if (!key.startsWith("qty_")) continue;
    const qty = Math.floor(Number(value));
    if (Number.isFinite(qty) && qty > 0) out.push({ model: key.slice(4), qty });
  }
  return out;
}

/**
 * One screen, one action: name the shipment, say how many of each model came
 * in, and go straight to the sticker sheet.
 */
export async function createShipmentAction(formData: FormData) {
  await requireAdmin();
  const name = String(formData.get("name") ?? "").trim();
  const track = String(formData.get("track") ?? "main") === "returns" ? "returns" : "main";
  if (!name) redirect("/admin/intake?error=" + encodeURIComponent("Give the shipment a name."));

  const picked = quantities(formData);
  if (picked.length === 0) {
    redirect("/admin/intake?error=" + encodeURIComponent("Enter a quantity for at least one model."));
  }

  const conn = await db();
  let id: number;
  try {
    const row = await conn.get<{ id: number }>(
      "INSERT INTO sources (name, track, created_at) VALUES (?, ?, ?) RETURNING id",
      [name, track, nowIso()]
    );
    id = Number(row!.id);
  } catch {
    redirect("/admin/intake?error=" + encodeURIComponent(`"${name}" already exists — pick another name.`));
  }

  for (const { model, qty } of picked) await createUnits(id!, model, qty);

  revalidatePath("/admin/intake");
  redirect(`/admin/intake/${id!}/print`);
}

/** Add more machines to a shipment that already exists. */
export async function addUnitsAction(formData: FormData) {
  await requireAdmin();
  const sourceId = Number(formData.get("source_id"));
  const picked = quantities(formData);
  if (picked.length === 0) {
    redirect(`/admin/intake/${sourceId}?error=${encodeURIComponent("Enter a quantity for at least one model.")}`);
  }
  for (const { model, qty } of picked) await createUnits(sourceId, model, qty);
  revalidatePath(`/admin/intake/${sourceId}`);
  redirect(`/admin/intake/${sourceId}/print`);
}

export async function addToUntestedAction(formData: FormData) {
  await requireAdmin();
  const sourceId = Number(formData.get("source_id"));
  const n = await addSourceToUntested(sourceId);
  revalidatePath(`/admin/intake/${sourceId}`);
  redirect(`/admin/intake/${sourceId}?msg=${encodeURIComponent(`${n} machines added to Untested.`)}`);
}

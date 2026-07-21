"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { db, nowIso } from "@/lib/db";
import { requireAdmin } from "@/lib/auth";
import { createUnits } from "@/lib/scan";
import { START_STAGES, CONDITIONS, type UnitState, type UnitCondition } from "@/lib/types";

/** Only the three declared entry points are accepted. */
function startStage(formData: FormData): UnitState {
  const raw = String(formData.get("start_stage") ?? "UNPROCESSED");
  return (START_STAGES.some((s) => s.value === raw) ? raw : "UNPROCESSED") as UnitState;
}

/** Refurbished unless the form explicitly says otherwise. */
function unitCondition(formData: FormData): UnitCondition {
  const raw = String(formData.get("condition") ?? "REFURBISHED");
  return (CONDITIONS.some((c) => c.value === raw) ? raw : "REFURBISHED") as UnitCondition;
}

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

  const stage = startStage(formData);
  const condition = unitCondition(formData);
  const since = nowIso();
  for (const { model, qty } of picked) await createUnits(id!, model, qty, stage, condition);

  revalidatePath("/admin/intake");
  redirect(`/admin/intake/${id!}/print?since=${encodeURIComponent(since)}`);
}

/** Add more machines to a shipment that already exists. */
export async function addUnitsAction(formData: FormData) {
  await requireAdmin();
  const sourceId = Number(formData.get("source_id"));
  const picked = quantities(formData);
  if (picked.length === 0) {
    redirect(`/admin/intake/${sourceId}?error=${encodeURIComponent("Enter a quantity for at least one model.")}`);
  }
  const stage = startStage(formData);
  const condition = unitCondition(formData);
  const since = nowIso();
  for (const { model, qty } of picked) await createUnits(sourceId, model, qty, stage, condition);
  revalidatePath(`/admin/intake/${sourceId}`);
  redirect(`/admin/intake/${sourceId}/print?since=${encodeURIComponent(since)}`);
}

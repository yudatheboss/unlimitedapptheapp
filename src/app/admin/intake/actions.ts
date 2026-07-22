"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { db, nowIso } from "@/lib/db";
import { requireAdmin } from "@/lib/auth";
import { createUnits } from "@/lib/scan";
import { START_STAGES, CONDITIONS, SOURCE_KINDS, type UnitState, type UnitCondition, type SourceKind } from "@/lib/types";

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

/**
 * The state a freshly intaken unit enters at. New-in-box needs no work — it is
 * sealed and sold as-is — so choosing "New in box" drops it straight into NEW,
 * ready to fulfill, with no check-in scan. The start-stage radios only apply to
 * refurbished stock (unprocessed / already-tested / already-cleaned).
 */
function entryState(formData: FormData, condition: UnitCondition): UnitState {
  return condition === "NEW" ? "NEW" : startStage(formData);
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

/** Only returns run the separate flow; everything else is the main one. */
function sourceKind(formData: FormData): SourceKind {
  const raw = String(formData.get("kind") ?? "shipment");
  return (SOURCE_KINDS.some((k) => k.value === raw) ? raw : "shipment") as SourceKind;
}

/**
 * One screen, one action: name the batch, say how many of each model there are,
 * and go straight to the sticker sheet.
 */
export async function createShipmentAction(formData: FormData) {
  await requireAdmin();
  const name = String(formData.get("name") ?? "").trim();
  const kind = sourceKind(formData);
  const track = kind === "returns" ? "returns" : "main";
  if (!name) redirect("/admin/intake?error=" + encodeURIComponent("Give the batch a name."));

  const picked = quantities(formData);
  if (picked.length === 0) {
    redirect("/admin/intake?error=" + encodeURIComponent("Enter a quantity for at least one model."));
  }

  const conn = await db();
  let id: number;
  try {
    const row = await conn.get<{ id: number }>(
      "INSERT INTO sources (name, track, kind, created_at) VALUES (?, ?, ?, ?) RETURNING id",
      [name, track, kind, nowIso()]
    );
    id = Number(row!.id);
  } catch {
    redirect("/admin/intake?error=" + encodeURIComponent(`"${name}" already exists — pick another name.`));
  }

  const condition = unitCondition(formData);
  const stage = entryState(formData, condition);
  const since = nowIso();
  for (const { model, qty } of picked) await createUnits(id!, model, qty, stage, condition);

  revalidatePath("/admin/intake");
  redirect(`/admin/intake/${id!}/print?since=${encodeURIComponent(since)}`);
}

/** Add more machines to a batch that already exists. */
export async function addUnitsAction(formData: FormData) {
  await requireAdmin();
  const sourceId = Number(formData.get("source_id"));
  const picked = quantities(formData);
  if (picked.length === 0) {
    redirect(`/admin/intake/${sourceId}?error=${encodeURIComponent("Enter a quantity for at least one model.")}`);
  }
  const condition = unitCondition(formData);
  const stage = entryState(formData, condition);
  const since = nowIso();
  for (const { model, qty } of picked) await createUnits(sourceId, model, qty, stage, condition);
  revalidatePath(`/admin/intake/${sourceId}`);
  redirect(`/admin/intake/${sourceId}/print?since=${encodeURIComponent(since)}`);
}

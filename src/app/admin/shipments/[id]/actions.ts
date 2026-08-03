"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { db, nowIso } from "@/lib/db";
import { requireAdmin } from "@/lib/auth";
import { EXPENSE_CATEGORIES } from "@/lib/types";

/**
 * What a truck cost.
 *
 * Deliberately an ordinary expense carrying a `shipment_id`, not a new kind of
 * record. Money already has one home, and a second one would be a second answer
 * to "what did this load cost" — the two would drift and the finance page would
 * stop agreeing with this one. The invoice upload it already has comes free.
 *
 * Several lines per truck is the normal case: the machines, the freight, the
 * duty. They are separate expenses because they are separate money.
 */
export async function addShipmentCostAction(formData: FormData) {
  const me = await requireAdmin();
  const shipmentId = Number(formData.get("shipment_id"));
  const back = `/admin/shipments/${shipmentId}`;
  const description = String(formData.get("description") ?? "").trim();
  const amount = Number(formData.get("amount"));
  const date = String(formData.get("date") ?? "").trim();
  const rawCategory = String(formData.get("category") ?? "Other");
  const category = EXPENSE_CATEGORIES.includes(rawCategory as (typeof EXPENSE_CATEGORIES)[number])
    ? rawCategory
    : "Other";

  if (!Number.isFinite(shipmentId) || !description || !Number.isFinite(amount) || amount <= 0 || !date) {
    redirect(`${back}?error=${encodeURIComponent("A description, a positive amount and a date are required.")}`);
  }

  const conn = await db();
  const truck = await conn.get<{ id: number }>("SELECT id FROM shipments WHERE id = ?", [shipmentId]);
  if (!truck) redirect("/admin/shipments");

  await conn.run(
    `INSERT INTO expenses (description, amount, date, category, entered_by, is_demo, created_at, shipment_id)
     VALUES (?, ?, ?, ?, ?, 0, ?, ?)`,
    [description, amount, date, category, me.id, nowIso(), shipmentId]
  );

  revalidatePath(back);
  revalidatePath("/admin/shipments");
  redirect(back);
}

/** Untag a cost from this truck. The expense itself is never deleted — it stays
 *  on the books, it simply stops belonging to this load. */
export async function detachShipmentCostAction(formData: FormData) {
  await requireAdmin();
  const id = Number(formData.get("expense_id"));
  const shipmentId = Number(formData.get("shipment_id"));
  if (Number.isFinite(id)) {
    const conn = await db();
    await conn.run("UPDATE expenses SET shipment_id = NULL WHERE id = ?", [id]);
  }
  revalidatePath(`/admin/shipments/${shipmentId}`);
  redirect(`/admin/shipments/${shipmentId}`);
}

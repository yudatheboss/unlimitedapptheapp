"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { db, nowIso } from "@/lib/db";
import { todayKey } from "@/lib/format";
import { requireAdmin } from "@/lib/auth";
import { bulkMoveToBuyer } from "@/lib/scan";
import { STOCK_POOLS, type StockPool } from "@/lib/types";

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

/**
 * One client shipment, any number of models. The form posts a `qty__<model>`
 * (and matching `price__<model>`) per line; blank and zero lines are simply
 * skipped, so the same action handles a one-model sale and a mixed pallet.
 */
export async function bulkMoveAction(formData: FormData) {
  const admin = await requireAdmin();
  const clientId = Number(formData.get("client_id"));
  // Which shelf the sale comes off. Anything unrecognised falls back to working
  // stock — notably the technician's "For parts" pile, which is not sellable at
  // all and is not in STOCK_POOLS, so it can never be drained by a crafted post.
  const rawPool = String(formData.get("pool") ?? "");
  const pool: StockPool = STOCK_POOLS.some((p) => p.value === rawPool)
    ? (rawPool as StockPool)
    : "stock";
  // Backdating lets past client deals be entered so they land in the right
  // period on the sales chart. Midday avoids timezone drift across the date line.
  const day = String(formData.get("moved_on") ?? "").trim();
  const validDay = /^\d{4}-\d{2}-\d{2}$/.test(day) && day <= todayKey() ? day : todayKey();
  const movedAt = new Date(`${validDay}T12:00:00`).toISOString();

  const lines: { model: string; qty: number; price: number }[] = [];
  for (const [key, value] of formData.entries()) {
    if (!key.startsWith("qty__")) continue;
    const model = key.slice("qty__".length);
    const qty = Math.floor(Number(value));
    if (!model || !Number.isFinite(qty) || qty <= 0) continue;
    const price = Number(formData.get(`price__${model}`));
    lines.push({ model, qty, price: Number.isFinite(price) && price > 0 ? price : 0 });
  }

  if (!clientId || lines.length === 0) {
    redirect("/admin/clients?error=move");
  }

  // Each model is its own move, so the history keeps reading per model and the
  // per-model stock check stays exact. They share one timestamp, which is what
  // makes them one shipment.
  let moved = 0;
  let requested = 0;
  for (const line of lines) {
    const res = await bulkMoveToBuyer(clientId, line.model, line.qty, admin, line.price, movedAt, pool);
    moved += res.moved;
    requested += line.qty;
  }
  revalidatePath("/admin/clients");
  revalidatePath("/admin/inventory");
  redirect(
    `/admin/clients?moved=${moved}&requested=${requested}&pool=${pool}&models=${lines.length}`
  );
}

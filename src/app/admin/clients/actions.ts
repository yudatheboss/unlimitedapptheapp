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

export async function bulkMoveAction(formData: FormData) {
  const admin = await requireAdmin();
  const clientId = Number(formData.get("client_id"));
  const model = String(formData.get("model") ?? "");
  const qty = Number(formData.get("quantity"));
  const price = Number(formData.get("sale_price"));
  // Which shelf the sale comes off. Anything unrecognised falls back to working
  // stock, so a malformed form can never quietly sell out of a scrap pile.
  const rawPool = String(formData.get("pool") ?? "");
  const pool: StockPool = STOCK_POOLS.some((p) => p.value === rawPool)
    ? (rawPool as StockPool)
    : "stock";
  // Backdating lets past client deals be entered so they land in the right
  // period on the sales chart. Midday avoids timezone drift across the date line.
  const day = String(formData.get("moved_on") ?? "").trim();
  const validDay = /^\d{4}-\d{2}-\d{2}$/.test(day) && day <= todayKey() ? day : todayKey();
  const movedAt = new Date(`${validDay}T12:00:00`).toISOString();
  if (!clientId || !model || !Number.isFinite(qty) || qty <= 0) {
    redirect("/admin/clients?error=move");
  }
  const { moved } = await bulkMoveToBuyer(
    clientId,
    model,
    Math.floor(qty),
    admin,
    Number.isFinite(price) && price > 0 ? price : 0,
    movedAt,
    pool
  );
  revalidatePath("/admin/clients");
  revalidatePath("/admin/inventory");
  redirect(`/admin/clients?moved=${moved}&requested=${Math.floor(qty)}&pool=${pool}`);
}

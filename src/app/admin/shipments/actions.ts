"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { db, nowIso } from "@/lib/db";
import { requireAdmin } from "@/lib/auth";
import { currentWarehouse } from "@/lib/warehouse";

/**
 * Start a truck, with nothing on it yet.
 *
 * A truck exists before its machines do. It is booked, it is paid for, its
 * invoice arrives — and only later does anyone stand at a bench and log what
 * came off it. Requiring inventory to create one had the order backwards, and
 * meant the cost could not be recorded until the unloading was finished.
 *
 * Numbered, never named, for the same reason as everywhere else: this tag is
 * what decides whether a load made money, so "Shipment 3" and "shipment 3 "
 * must not become two trucks.
 */
export async function createTruckAction() {
  const me = await requireAdmin();
  const conn = await db();
  const existing = await conn.all<{ name: string }>(/* scope-ok: a truck name must be unique across the business, not per
       building — two "Shipment 1"s would be the confusion this prevents. */
    "SELECT name FROM shipments");
  const highest = existing.reduce((n, s) => {
    const m = /(\d+)\s*$/.exec(s.name);
    return m ? Math.max(n, Number(m[1])) : n;
  }, 0);

  let id: number | null = null;
  for (let attempt = 0; attempt < 25 && id === null; attempt++) {
    const name = `Shipment ${highest + 1 + attempt}`;
    try {
      const row = await conn.get<{ id: number }>(
        "INSERT INTO shipments (name, created_by, warehouse_id, created_at) VALUES (?, ?, ?, ?) RETURNING id",
        [name, me.id, (await currentWarehouse(me)).id, nowIso()]
      );
      if (row) id = Number(row.id);
    } catch {
      // name taken — try the next number
    }
  }

  revalidatePath("/admin/shipments");
  redirect(id === null ? "/admin/shipments" : `/admin/shipments/${id}`);
}

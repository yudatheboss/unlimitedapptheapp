"use server";

import { revalidatePath } from "next/cache";
import { requireInventoryWrite } from "@/lib/auth";
import { db } from "@/lib/db";
import { setPushEnabled } from "@/lib/goflow-sync";

/**
 * Turn pushing on or off for one building.
 *
 * The switch is the *intent*. It is not the only thing standing between the
 * shelf and a live listing: a building with no Goflow warehouse cannot push
 * whatever this says, and the run refuses on a big swing. Three gates, and this
 * is the one a person operates.
 */
export async function togglePushAction(fd: FormData): Promise<{ error?: string }> {
  await requireInventoryWrite();
  const id = Number(fd.get("id"));
  if (!Number.isFinite(id)) return { error: "Unknown warehouse." };

  const conn = await db();
  const w = await conn.get<{ name: string; goflow_warehouse_id: string | null }>(
    "SELECT name, goflow_warehouse_id FROM warehouses WHERE id = ?",
    [id]
  );
  if (!w) return { error: "Unknown warehouse." };

  const on = fd.get("on") === "1";
  /* Refuse to switch on a building with nowhere to send. Letting it flip would
     show a green switch that does nothing, which is worse than a refusal — it
     reads as "this is live" for as long as nobody checks. */
  if (on && !w.goflow_warehouse_id) {
    return {
      error: `${w.name} has no Goflow warehouse yet, so there is nothing to push to. Create one in Goflow with its real address first — that address is what sets its shipping rates.`,
    };
  }

  await setPushEnabled(id, on);
  revalidatePath("/admin/goflow");
  return {};
}

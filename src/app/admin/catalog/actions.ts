"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { requireAdmin } from "@/lib/auth";

export async function upsertModelAction(formData: FormData) {
  await requireAdmin();
  const model = String(formData.get("model") ?? "").trim().toUpperCase().replace(/\s+/g, "");
  const name = String(formData.get("name") ?? "").trim();
  const profit = Number(formData.get("profit") ?? 0);
  const shipping = Number(formData.get("shipping") ?? 0);
  const skip = formData.get("skip_testing") === "on" ? 1 : 0;
  if (!model || !name) redirect("/admin/catalog?error=1");
  const conn = await db();
  await conn.run(
    `INSERT INTO catalog (model_number, item_name, avg_net_profit, avg_shipping_cost, skip_testing)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT (model_number) DO UPDATE SET
       item_name = excluded.item_name,
       avg_net_profit = excluded.avg_net_profit,
       avg_shipping_cost = excluded.avg_shipping_cost,
       skip_testing = excluded.skip_testing`,
    [model, name, isFinite(profit) ? profit : 0, isFinite(shipping) ? shipping : 0, skip]
  );
  revalidatePath("/admin/catalog");
  redirect("/admin/catalog");
}

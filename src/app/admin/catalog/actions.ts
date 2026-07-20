"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import * as XLSX from "xlsx";
import { db } from "@/lib/db";
import { requireAdmin } from "@/lib/auth";

async function upsertModel(model: string, name: string, price: number, skip: number | null) {
  const conn = await db();
  await conn.run(
    `INSERT INTO catalog (model_number, item_name, avg_price, skip_testing)
     VALUES (?, ?, ?, ?)
     ON CONFLICT (model_number) DO UPDATE SET
       item_name = excluded.item_name,
       avg_price = excluded.avg_price` +
      (skip === null ? "" : ", skip_testing = excluded.skip_testing"),
    [model, name, isFinite(price) ? price : 0, skip ?? 0]
  );
}

export async function upsertModelAction(formData: FormData) {
  await requireAdmin();
  const model = String(formData.get("model") ?? "").trim().toUpperCase().replace(/\s+/g, "");
  const name = String(formData.get("name") ?? "").trim();
  const price = Number(formData.get("price") ?? 0);
  const skip = formData.get("skip_testing") === "on" ? 1 : 0;
  if (!model || !name) redirect("/admin/catalog?error=1");
  await upsertModel(model, name, price, skip);
  revalidatePath("/admin/catalog");
  redirect("/admin/catalog");
}

/** Standardized catalog sheet: model number · item name · avg sale price. */
export async function uploadCatalogAction(formData: FormData) {
  await requireAdmin();
  const file = formData.get("file") as File | null;
  if (!file || file.size === 0) redirect("/admin/catalog?error=nofile");

  const wb = XLSX.read(await file!.arrayBuffer(), { type: "array" });
  const sheet = wb.Sheets[wb.SheetNames[0]];
  const raw = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: "" });
  if (raw.length === 0) redirect("/admin/catalog?error=" + encodeURIComponent("The file has no data rows."));

  const keys = Object.keys(raw[0]);
  const findKey = (...needles: string[]) =>
    keys.find((k) => needles.some((n) => k.toLowerCase().replace(/[^a-z]/g, "").includes(n)));
  const modelKey = findKey("model", "sku");
  const nameKey = findKey("itemname", "name", "item", "product");
  const priceKey = findKey("price", "sale", "value");
  if (!modelKey) {
    redirect(
      "/admin/catalog?error=" +
        encodeURIComponent(`Could not find a model column. Found headers: ${keys.join(", ")}. Need: model number, item name, avg sale price.`)
    );
  }

  let added = 0;
  const problems: string[] = [];
  for (let i = 0; i < raw.length; i++) {
    const r = raw[i];
    const model = String(r[modelKey!] ?? "").trim().toUpperCase().replace(/\s+/g, "");
    if (!model) continue; // blank row
    const name = String((nameKey && r[nameKey]) ?? "").trim() || model;
    const price = Number((priceKey && r[priceKey]) ?? 0);
    if (priceKey && r[priceKey] !== "" && !isFinite(price)) {
      problems.push(`Row ${i + 2}: bad price "${r[priceKey]}" for ${model} — saved with $0.`);
    }
    await upsertModel(model, name, isFinite(price) ? price : 0, null);
    added++;
  }

  revalidatePath("/admin/catalog");
  const msg =
    `${added} models added/updated from "${file!.name}".` +
    (problems.length ? ` Warnings: ${problems.join(" ")}` : "");
  redirect("/admin/catalog?msg=" + encodeURIComponent(msg));
}

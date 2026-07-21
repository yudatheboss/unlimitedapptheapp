"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import * as XLSX from "@e965/xlsx";
import { db, type Conn } from "@/lib/db";
import { requireAdmin } from "@/lib/auth";

const MAX_CATALOG_FILE_BYTES = 5 * 1024 * 1024;
const MAX_CATALOG_ROWS = 2_000;
const MODEL_NUMBER = /^[A-Z0-9][A-Z0-9._/-]{0,79}$/;

function normalizeModel(value: unknown): string {
  return String(value ?? "").trim().toUpperCase().replace(/\s+/g, "");
}

async function upsertModel(conn: Conn, model: string, name: string, price: number) {
  await conn.run(
    `INSERT INTO catalog (model_number, item_name, avg_price)
     VALUES (?, ?, ?)
     ON CONFLICT (model_number) DO UPDATE SET
       item_name = excluded.item_name,
       avg_price = excluded.avg_price`,
    [model, name, isFinite(price) ? price : 0]
  );
}

export async function upsertModelAction(formData: FormData) {
  await requireAdmin();
  const model = normalizeModel(formData.get("model"));
  const name = String(formData.get("name") ?? "").trim();
  const price = Number(formData.get("price") ?? 0);
  if (!model || !name || !MODEL_NUMBER.test(model) || !Number.isFinite(price) || price < 0) {
    redirect("/admin/catalog?error=1");
  }
  const conn = await db();
  await upsertModel(conn, model, name, price);
  revalidatePath("/admin/catalog");
  redirect("/admin/catalog");
}

/** Standardized catalog sheet: model number · item name · avg sale price. */
export async function uploadCatalogAction(formData: FormData) {
  await requireAdmin();
  const file = formData.get("file") as File | null;
  if (!file || file.size === 0) redirect("/admin/catalog?error=nofile");
  if (file.size > MAX_CATALOG_FILE_BYTES) {
    redirect("/admin/catalog?error=" + encodeURIComponent("Catalog files must be 5 MB or smaller."));
  }
  const extension = file.name.toLowerCase().match(/\.(xlsx|xls|csv)$/)?.[1];
  if (!extension) {
    redirect("/admin/catalog?error=" + encodeURIComponent("Use an .xlsx, .xls, or .csv catalog file."));
  }

  const wb = XLSX.read(await file.arrayBuffer(), { type: "array", cellFormula: false });
  const sheet = wb.Sheets[wb.SheetNames[0]];
  const raw = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: "" });
  if (raw.length === 0) redirect("/admin/catalog?error=" + encodeURIComponent("The file has no data rows."));
  if (raw.length > MAX_CATALOG_ROWS) {
    redirect("/admin/catalog?error=" + encodeURIComponent(`Catalog files may contain at most ${MAX_CATALOG_ROWS} rows.`));
  }

  const keys = Object.keys(raw[0]);
  const findKey = (...needles: string[]) =>
    keys.find((k) => needles.some((n) => k.toLowerCase().replace(/[^a-z]/g, "").includes(n)));
  const modelKey = findKey("model", "sku");
  const nameKey = findKey("itemname", "name", "item", "product");
  const priceKey = findKey("price", "sale", "value");
  if (!modelKey || !priceKey) {
    redirect(
      "/admin/catalog?error=" +
        encodeURIComponent(`Could not find model number and avg sale price columns. Found headers: ${keys.join(", ")}.`)
    );
  }

  const problems: string[] = [];
  const rows: { model: string; name: string; price: number }[] = [];
  for (let i = 0; i < raw.length; i++) {
    const r = raw[i];
    const model = normalizeModel(r[modelKey!]);
    if (!model) continue; // blank row
    const name = String((nameKey && r[nameKey]) ?? "").trim() || model;
    const rawPrice = r[priceKey!];
    const price = Number(rawPrice);
    if (!MODEL_NUMBER.test(model)) {
      problems.push(`Row ${i + 2}: "${model}" is not a valid model number.`);
    } else if (name.length > 160) {
      problems.push(`Row ${i + 2}: item name for ${model} is longer than 160 characters.`);
    } else if (rawPrice === "" || !Number.isFinite(price) || price < 0) {
      problems.push(`Row ${i + 2}: enter a non-negative sale price for ${model}.`);
    } else {
      rows.push({ model, name, price });
    }
  }
  if (problems.length) {
    redirect("/admin/catalog?error=" + encodeURIComponent(`Nothing was imported. ${problems.slice(0, 12).join(" ")}`));
  }
  if (rows.length === 0) redirect("/admin/catalog?error=" + encodeURIComponent("The file has no usable model rows."));

  const conn = await db();
  await conn.tx(async (tx) => {
    for (const row of rows) await upsertModel(tx, row.model, row.name, row.price);
  });

  revalidatePath("/admin/catalog");
  const msg = `${rows.length} models added/updated from "${file.name}".`;
  redirect("/admin/catalog?msg=" + encodeURIComponent(msg));
}

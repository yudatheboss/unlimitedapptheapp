"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import * as XLSX from "xlsx";
import { db, nowIso } from "@/lib/db";
import { requireAdmin } from "@/lib/auth";
import { addSourceToUntested, createUnits } from "@/lib/scan";

export async function createSourceAction(formData: FormData) {
  await requireAdmin();
  const name = String(formData.get("name") ?? "").trim();
  const track = String(formData.get("track") ?? "main") === "returns" ? "returns" : "main";
  if (!name) redirect("/admin/intake?error=name");
  const conn = await db();
  let id: number;
  try {
    const row = await conn.get<{ id: number }>(
      "INSERT INTO sources (name, track, created_at) VALUES (?, ?, ?) RETURNING id",
      [name, track, nowIso()]
    );
    id = Number(row!.id);
  } catch {
    redirect("/admin/intake?error=duplicate");
  }
  redirect(`/admin/intake/${id!}`);
}

interface ParsedRow {
  model: string;
  name: string;
  quantity: number;
}

/** Standardized file: model number, item name, quantity (header names are matched loosely). */
function parseExcel(buf: ArrayBuffer): { rows: ParsedRow[]; problems: string[] } {
  const wb = XLSX.read(buf, { type: "array" });
  const sheet = wb.Sheets[wb.SheetNames[0]];
  const raw = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: "" });
  const problems: string[] = [];
  const rows: ParsedRow[] = [];
  if (raw.length === 0) return { rows, problems: ["The file has no data rows."] };

  const keys = Object.keys(raw[0]);
  const findKey = (...needles: string[]) =>
    keys.find((k) => needles.some((n) => k.toLowerCase().replace(/[^a-z]/g, "").includes(n)));
  const modelKey = findKey("model", "sku");
  const nameKey = findKey("itemname", "name", "item", "product");
  const qtyKey = findKey("quantity", "qty", "count", "units");
  if (!modelKey || !qtyKey) {
    return {
      rows,
      problems: [
        `Could not find the required columns. Found headers: ${keys.join(", ")}. Need: model number, item name, quantity.`,
      ],
    };
  }
  raw.forEach((r, i) => {
    const model = String(r[modelKey] ?? "").trim().toUpperCase().replace(/\s+/g, "");
    const name = String((nameKey && r[nameKey]) ?? "").trim();
    const qty = Number(r[qtyKey]);
    if (!model) return; // blank row
    if (!Number.isFinite(qty) || qty <= 0 || qty !== Math.floor(qty)) {
      problems.push(`Row ${i + 2}: bad quantity "${r[qtyKey]}" for ${model} — skipped.`);
      return;
    }
    rows.push({ model, name: name || model, quantity: qty });
  });
  return { rows, problems };
}

export async function uploadExcelAction(formData: FormData) {
  await requireAdmin();
  const sourceId = Number(formData.get("source_id"));
  const file = formData.get("file") as File | null;
  if (!file || file.size === 0) redirect(`/admin/intake/${sourceId}?error=nofile`);

  const { rows, problems } = parseExcel(await file!.arrayBuffer());
  if (rows.length === 0) {
    redirect(`/admin/intake/${sourceId}?error=${encodeURIComponent(problems[0] ?? "No usable rows.")}`);
  }

  const conn = await db();
  let created = 0;
  const newModels: string[] = [];
  for (const row of rows) {
    const existing = await conn.get("SELECT 1 AS x FROM catalog WHERE model_number = ?", [row.model]);
    if (!existing) {
      // Auto-create the catalog entry; admin must fill avg profit later (dashboard depends on it).
      await conn.run(
        "INSERT INTO catalog (model_number, item_name, avg_net_profit, avg_shipping_cost) VALUES (?, ?, 0, 0)",
        [row.model, row.name]
      );
      newModels.push(row.model);
    }
    await createUnits(sourceId, row.model, row.quantity);
    created += row.quantity;
  }
  await conn.run("UPDATE sources SET excel_filename = ? WHERE id = ?", [file!.name, sourceId]);

  revalidatePath(`/admin/intake/${sourceId}`);
  const msg =
    `Created ${created} labeled units from ${rows.length} lines.` +
    (newModels.length ? ` New catalog models (set their avg profit!): ${newModels.join(", ")}.` : "") +
    (problems.length ? ` Warnings: ${problems.join(" ")}` : "");
  redirect(`/admin/intake/${sourceId}?msg=${encodeURIComponent(msg)}`);
}

export async function manualLineAction(formData: FormData) {
  await requireAdmin();
  const sourceId = Number(formData.get("source_id"));
  const model = String(formData.get("model") ?? "").trim().toUpperCase().replace(/\s+/g, "");
  const name = String(formData.get("name") ?? "").trim();
  const qty = Number(formData.get("quantity"));
  if (!model || !Number.isFinite(qty) || qty <= 0) {
    redirect(`/admin/intake/${sourceId}?error=${encodeURIComponent("Model and a positive quantity are required.")}`);
  }
  const conn = await db();
  const existing = await conn.get("SELECT 1 AS x FROM catalog WHERE model_number = ?", [model]);
  if (!existing) {
    await conn.run(
      "INSERT INTO catalog (model_number, item_name, avg_net_profit, avg_shipping_cost) VALUES (?, ?, 0, 0)",
      [model, name || model]
    );
  }
  await createUnits(sourceId, model, Math.floor(qty));
  revalidatePath(`/admin/intake/${sourceId}`);
  redirect(`/admin/intake/${sourceId}?msg=${encodeURIComponent(`Added ${qty} × ${model}.`)}`);
}

export async function addToUntestedAction(formData: FormData) {
  await requireAdmin();
  const sourceId = Number(formData.get("source_id"));
  const n = await addSourceToUntested(sourceId);
  revalidatePath(`/admin/intake/${sourceId}`);
  redirect(`/admin/intake/${sourceId}?msg=${encodeURIComponent(`${n} units added to Untested Inventory.`)}`);
}

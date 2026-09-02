"use server";

/* scope-ok: the model list is one vocabulary for the company rather than the
   property of a building. A Vertuo Pop is not a Groveland Vertuo Pop, and two buildings
   keeping two lists is two lists that drift. Nothing here reads or writes a
   scoped table. */

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/auth";
import { db, nowIso } from "@/lib/db";
import { insertSku, nextSkuSortOrder, skuLinkCount } from "@/lib/consignment-skus";

const PAGE = "/admin/consignment/skus";

function revalidateAll() {
  revalidatePath(PAGE);
  revalidatePath("/admin/consignment");
  revalidatePath("/admin/consignment/by-sku");
}

/** Short, typed by a person, and the same however it was typed. */
function cleanCode(raw: unknown): string {
  return String(raw ?? "").trim().toUpperCase().replace(/\s+/g, " ").slice(0, 40);
}

function clean(raw: unknown, max: number): string {
  return String(raw ?? "").trim().replace(/\s+/g, " ").slice(0, max);
}

export async function createSkuAction(formData: FormData) {
  const me = await requireAdmin();
  const sku = cleanCode(formData.get("sku"));
  const product = clean(formData.get("product"), 160);
  if (!sku || !product) redirect(`${PAGE}?error=required`);

  const conn = await db();
  const clash = await conn.get<{ id: number }>(
    "SELECT id FROM consignment_skus WHERE LOWER(TRIM(sku)) = LOWER(TRIM(?))",
    [sku]
  );
  if (clash) redirect(`${PAGE}?error=exists`);

  try {
    await insertSku(conn, {
      sku,
      product,
      category: clean(formData.get("category"), 60) || null,
      notes: clean(formData.get("notes"), 240) || null,
      sortOrder: await nextSkuSortOrder(),
      createdBy: me.id,
      createdAt: nowIso(),
    });
  } catch {
    /* The unique index caught what the SELECT above could not see: two
       requests in flight, which is what a double-clicked Add is. */
    redirect(`${PAGE}?error=exists`);
  }
  revalidateAll();
  redirect(PAGE);
}

/**
 * Rename, recategorise, renumber.
 *
 * The code itself can be corrected too. Links point at the row id, never at
 * its text, so fixing a typo in a code cannot orphan a single link.
 */
export async function updateSkuAction(formData: FormData) {
  await requireAdmin();
  const id = Number(formData.get("id"));
  const sku = cleanCode(formData.get("sku"));
  const product = clean(formData.get("product"), 160);
  if (!id || !sku || !product) redirect(`${PAGE}?error=required`);

  const conn = await db();
  const clash = await conn.get<{ id: number }>(
    "SELECT id FROM consignment_skus WHERE LOWER(TRIM(sku)) = LOWER(TRIM(?)) AND id <> ?",
    [sku, id]
  );
  if (clash) redirect(`${PAGE}?error=exists`);

  const order = Number(formData.get("sort_order"));
  try {
    await conn.run(
      `UPDATE consignment_skus
          SET sku = ?, product = ?, category = ?, notes = ?, sort_order = ?
        WHERE id = ?`,
      [
        sku,
        product,
        clean(formData.get("category"), 60) || null,
        clean(formData.get("notes"), 240) || null,
        Number.isFinite(order) ? order : 0,
        id,
      ]
    );
  } catch {
    redirect(`${PAGE}?error=exists`);
  }
  revalidateAll();
  redirect(PAGE);
}

/**
 * Retire, or bring back. Never delete.
 *
 * A retired SKU drops out of every dropdown and stays in every figure it was
 * already part of. A settlement from June linked to a model we have stopped
 * carrying still says what it said, and deleting the row would turn a recorded
 * decision into a dangling number.
 */
export async function setSkuActiveAction(formData: FormData) {
  await requireAdmin();
  const id = Number(formData.get("id"));
  const active = String(formData.get("active")) === "1" ? 1 : 0;
  if (!id) redirect(PAGE);
  const conn = await db();
  await conn.run("UPDATE consignment_skus SET active = ? WHERE id = ?", [active, id]);
  revalidateAll();
  redirect(PAGE);
}

/**
 * Delete, and only while nothing points at it.
 *
 * The escape hatch for a row added by mistake five seconds ago. Anything a
 * person has ever linked to is retired instead, and the check is here rather
 * than in the UI because a stale tab reaches the action with no page involved.
 */
export async function deleteSkuAction(formData: FormData) {
  await requireAdmin();
  const id = Number(formData.get("id"));
  if (!id) redirect(PAGE);
  if ((await skuLinkCount(id)) > 0) redirect(`${PAGE}?error=linked`);
  const conn = await db();
  await conn.run("DELETE FROM consignment_skus WHERE id = ?", [id]);
  revalidateAll();
  redirect(PAGE);
}

/** Move one row past its neighbour, which is what a person means by reorder. */
export async function moveSkuAction(formData: FormData) {
  await requireAdmin();
  const id = Number(formData.get("id"));
  const up = String(formData.get("dir")) === "up";
  if (!id) redirect(PAGE);

  const conn = await db();
  const me = await conn.get<{ id: number; sort_order: number; active: number }>(
    "SELECT id, sort_order, active FROM consignment_skus WHERE id = ?",
    [id]
  );
  if (!me) redirect(PAGE);
  /* Within the same active group, because the list draws live rows above
     retired ones and a swap across that line would look like nothing moved. */
  const neighbour = await conn.get<{ id: number; sort_order: number }>(
    up
      ? `SELECT id, sort_order FROM consignment_skus
          WHERE active = ? AND (sort_order < ? OR (sort_order = ? AND id < ?))
          ORDER BY sort_order DESC, id DESC LIMIT 1`
      : `SELECT id, sort_order FROM consignment_skus
          WHERE active = ? AND (sort_order > ? OR (sort_order = ? AND id > ?))
          ORDER BY sort_order, id LIMIT 1`,
    [me.active, me.sort_order, me.sort_order, id]
  );
  if (!neighbour) redirect(PAGE);

  await conn.tx(async (c) => {
    await c.run("UPDATE consignment_skus SET sort_order = ? WHERE id = ?", [
      Number(neighbour.sort_order),
      me.id,
    ]);
    await c.run("UPDATE consignment_skus SET sort_order = ? WHERE id = ?", [
      Number(me.sort_order),
      neighbour.id,
    ]);
  });
  /* Equal numbers would leave the pair in the same order they started in, so
     the tie is broken by pushing the moved row clear of its neighbour. */
  if (Number(neighbour.sort_order) === Number(me.sort_order)) {
    await conn.run("UPDATE consignment_skus SET sort_order = ? WHERE id = ?", [
      Number(me.sort_order) + (up ? -1 : 1),
      me.id,
    ]);
  }
  revalidateAll();
  redirect(PAGE);
}

export type ImportRow = { sku: string; product: string; category: string; notes: string };

/**
 * Bring the list the owner keeps in from a CSV.
 *
 * Adds what is new and updates the product name and category of what is
 * already there. **It never retires anything and never deletes anything**: a
 * row missing from a later CSV is a row somebody left out of a spreadsheet,
 * not an instruction to retire a model that links already point at.
 */
export async function importSkusAction(
  rows: ImportRow[]
): Promise<{ error: string } | { added: number; updated: number; skipped: number }> {
  const me = await requireAdmin();
  if (!Array.isArray(rows) || !rows.length) return { error: "That file had no rows to import." };
  if (rows.length > 2000) return { error: "That file has too many rows to import at once." };

  const conn = await db();
  let added = 0;
  let updated = 0;
  let skipped = 0;
  const seen = new Set<string>();
  let order = await nextSkuSortOrder();
  const now = nowIso();

  try {
    await conn.tx(async (c) => {
      for (const raw of rows) {
        const sku = cleanCode(raw?.sku);
        const product = clean(raw?.product, 160);
        if (!sku || !product) {
          skipped += 1;
          continue;
        }
        /* A CSV that lists one code twice is a spreadsheet mistake, and taking
           the first is the only reading that cannot half-apply. */
        if (seen.has(sku.toLowerCase())) {
          skipped += 1;
          continue;
        }
        seen.add(sku.toLowerCase());
        const category = clean(raw?.category, 60) || null;
        const notes = clean(raw?.notes, 240) || null;
        const existing = await c.get<{ id: number }>(
          "SELECT id FROM consignment_skus WHERE LOWER(TRIM(sku)) = LOWER(TRIM(?))",
          [sku]
        );
        if (existing) {
          await c.run(
            "UPDATE consignment_skus SET product = ?, category = ?, notes = COALESCE(?, notes) WHERE id = ?",
            [product, category, notes, existing.id]
          );
          updated += 1;
        } else {
          await insertSku(c, {
            sku,
            product,
            category,
            notes,
            sortOrder: order,
            createdBy: me.id,
            createdAt: now,
          });
          order += 10;
          added += 1;
        }
      }
    });
  } catch {
    return { error: "The list was not imported." };
  }

  revalidateAll();
  return { added, updated, skipped };
}

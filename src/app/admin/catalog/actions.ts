"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { db, nowIso, type Conn } from "@/lib/db";
import { requireAdmin, requireCatalogWrite, requirePriceWrite } from "@/lib/auth";
import { CATEGORIES, CATEGORY_LABEL, type Category } from "@/lib/category";
import { todayKey, money2 } from "@/lib/format";

const MAX_CATALOG_ROWS = 2_000;
const MODEL_NUMBER = /^[A-Z0-9][A-Z0-9._/-]{0,79}$/;
const CHANNELS = ["amazon", "ebay", "single"] as const;
type Channel = (typeof CHANNELS)[number];
const CHANNEL_LABEL: Record<Channel, string> = { amazon: "Amazon", ebay: "eBay", single: "single price" };

/** A price field: "" → null (not set), a number → validated, anything else → NaN. */
function priceField(value: unknown): number | null | typeof NaN {
  const s = String(value ?? "").trim();
  if (s === "") return null;
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 ? n : NaN;
}

function normalizeModel(value: unknown): string {
  return String(value ?? "").trim().toUpperCase().replace(/\s+/g, "");
}

/**
 * Upsert one model.
 *
 * `price === null` means the sheet had no price for it. The name is still
 * updated, but a stored price is left exactly as it is — the master list is
 * uploaded repeatedly while prices are still being filled in, and a blank must
 * never wipe a real number.
 */
async function upsertModel(
  conn: Conn,
  model: string,
  name: string,
  price: number | null,
  priceNew: number | null = null,
  upc: string | null = null
) {
  await conn.run(
    `INSERT INTO catalog (model_number, item_name, avg_price, price_new, upc)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT (model_number) DO UPDATE SET
       item_name = excluded.item_name,
       avg_price = CASE WHEN ? = 1 THEN excluded.avg_price ELSE catalog.avg_price END,
       price_new = CASE WHEN ? = 1 THEN excluded.price_new ELSE catalog.price_new END,
       upc       = CASE WHEN ? = 1 THEN excluded.upc       ELSE catalog.upc       END`,
    [model, name, price ?? 0, priceNew, upc,
     price === null ? 0 : 1, priceNew === null ? 0 : 1, upc === null ? 0 : 1]
  );
}

/**
 * What a client pays for one of these — refurbished, and new in box.
 *
 * These are the only prices the catalogue still holds. The per-channel prices,
 * the channel switch and the average shipping cost were removed on 2026-08-02:
 * Amazon's ledger supplies the real price, the real commission and the real
 * refund per order line, and an editable estimate beside a measured figure is
 * how two numbers start disagreeing.
 *
 * The old action did something more dangerous than estimate. It pushed the new
 * price into the price timeline, which **restamped past sales** — editing a
 * catalogue price silently rewrote what historical machines had sold for. This
 * writes two columns and touches nothing else. A client sale still records its
 * own price at the moment of the move; this is only the figure that form starts
 * from.
 */
export async function setClientPricesAction(formData: FormData) {
  await requireAdmin();
  const model = normalizeModel(formData.get("model_number"));
  const refurb = priceField(formData.get("avg_price"));
  const brandNew = priceField(formData.get("price_new"));

  if (!MODEL_NUMBER.test(model)) redirect("/admin/catalog?error=1");
  if ([refurb, brandNew].some((v) => Number.isNaN(v))) {
    redirect("/admin/catalog?error=" + encodeURIComponent("Prices must be zero or more."));
  }

  const conn = await db();
  const existing = await conn.get<{ model_number: string }>(
    "SELECT model_number FROM catalog WHERE model_number = ?",
    [model]
  );
  if (!existing) {
    redirect("/admin/catalog?error=" + encodeURIComponent(`${model} is not in the catalog.`));
  }

  await conn.run(
    "UPDATE catalog SET avg_price = ?, price_new = ? WHERE model_number = ?",
    [refurb ?? 0, brandNew, model]
  );

  revalidatePath("/admin/catalog");
  revalidatePath("/admin/clients");
  redirect(
    "/admin/catalog?msg=" +
      encodeURIComponent(`${model} client price set to ${money2(refurb ?? 0)}.`)
  );
}

/**
 * Where a scrapped one of this model goes. This is the rule the technician
 * never has to think about: he marks a dead machine broken, and the model
 * decides — trash, sell to the bulk buyer, or hold for a warranty claim.
 */
export async function setScrapRouteAction(formData: FormData) {
  await requireAdmin();
  const model = normalizeModel(formData.get("model"));
  const raw = String(formData.get("scrap_route") ?? "").trim();
  // 'trash' is the default, stored as NULL so the column stays empty until set.
  const route = raw === "salvage" || raw === "warranty" ? raw : null;
  if (model) {
    const conn = await db();
    await conn.run("UPDATE catalog SET scrap_route = ? WHERE model_number = ?", [route, model]);
  }
  revalidatePath("/admin/catalog");
  redirect("/admin/catalog");
}

export async function upsertModelAction(formData: FormData) {
  /* Admins and managers. A model number, a name and a UPC describe the thing;
     none of them is money. See `canEditCatalog`. */
  await requireCatalogWrite();
  const model = normalizeModel(formData.get("model"));
  const name = String(formData.get("name") ?? "").trim();
  const price = Number(formData.get("price") ?? 0);
  const upc = String(formData.get("upc") ?? "").trim().replace(/\s+/g, "") || null;
  const rawNew = String(formData.get("price_new") ?? "").trim();
  const priceNew = rawNew === "" ? null : Number(rawNew);
  if (!model || !name || !MODEL_NUMBER.test(model) || !Number.isFinite(price) || price < 0) {
    redirect("/admin/catalog?error=1");
  }
  if (priceNew !== null && (!Number.isFinite(priceNew) || priceNew < 0)) {
    redirect("/admin/catalog?error=1");
  }
  const conn = await db();
  await upsertModel(conn, model, name, price, priceNew, upc);
  revalidatePath("/admin/catalog");
  redirect("/admin/catalog");
}

/**
 * Apply a catalog import that the admin has already reviewed on screen.
 *
 * The sheet is parsed in the browser so the changes can be previewed; this
 * action re-validates every row it receives and is the only thing that writes.
 */
export async function importCatalogAction(formData: FormData) {
  await requireAdmin();

  let parsed: unknown;
  try {
    parsed = JSON.parse(String(formData.get("payload") ?? "[]"));
  } catch {
    redirect("/admin/catalog?error=" + encodeURIComponent("The import could not be read. Pick the file again."));
  }
  if (!Array.isArray(parsed) || parsed.length === 0) {
    redirect("/admin/catalog?error=" + encodeURIComponent("Nothing to import."));
  }
  if ((parsed as unknown[]).length > MAX_CATALOG_ROWS) {
    redirect("/admin/catalog?error=" + encodeURIComponent(`At most ${MAX_CATALOG_ROWS} models at a time.`));
  }

  const rows: { model: string; name: string; price: number | null; upc: string | null }[] = [];
  for (const item of parsed as Record<string, unknown>[]) {
    const model = normalizeModel(item?.m);
    const name = String(item?.n ?? "").trim() || model;
    const raw = item?.p;
    const price = raw === null || raw === undefined ? null : Number(raw);
    if (!MODEL_NUMBER.test(model) || name.length > 160) {
      redirect("/admin/catalog?error=" + encodeURIComponent(`Nothing was imported — "${model}" is not valid.`));
    }
    if (price !== null && (!Number.isFinite(price) || price < 0)) {
      redirect("/admin/catalog?error=" + encodeURIComponent(`Nothing was imported — bad price for ${model}.`));
    }
    const upc = item?.u === null || item?.u === undefined ? null : String(item.u).trim().slice(0, 32) || null;
    rows.push({ model, name, price, upc });
  }

  const conn = await db();
  await conn.tx(async (tx) => {
    for (const row of rows) await upsertModel(tx, row.model, row.name, row.price, null, row.upc);
  });

  revalidatePath("/admin/catalog");
  redirect("/admin/catalog?msg=" + encodeURIComponent(`${rows.length} model${rows.length === 1 ? "" : "s"} updated.`));
}

/**
 * Set one model's price.
 *
 * **Admin or partner, never a manager.** A price is money, and a manager sees no
 * money anywhere in the application; a field that let one set it would be a door
 * around that. The partner is the exception because he does the buying — see
 * `canSetPrice`.
 *
 * The change is written twice on purpose: `catalog.avg_price` is what every
 * screen reads, and a row is appended to `catalog_prices` so the previous value
 * survives. A price corrected in a hurry is exactly the kind of edit somebody
 * wants to check a week later, and an UPDATE alone destroys the only copy of
 * what it was before.
 */
export async function setModelPriceAction(formData: FormData) {
  /* Admin or partner. The partner buys the stock, so he is the one who knows
     what a machine is worth; this is the only write he has. Guarded here rather
     than only in the page, because a hidden form is still reachable by post. */
  const me = await requirePriceWrite();
  const model = String(formData.get("model_number") ?? "").trim();
  if (!model) redirect("/admin/catalog");

  const raw = String(formData.get("price") ?? "").trim();
  const price = Number(raw);
  if (raw === "" || !Number.isFinite(price) || price < 0) {
    redirect(`/admin/catalog?error=${encodeURIComponent("A price must be a number, zero or more.")}`);
  }

  const conn = await db();
  const exists = await conn.get<{ model_number: string }>(
    "SELECT model_number FROM catalog WHERE model_number = ?", [model]
  );
  if (!exists) redirect(`/admin/catalog?error=${encodeURIComponent(`${model} is not in the catalog.`)}`);

  await conn.tx(async (t) => {
    const moved = await t.run("UPDATE catalog SET avg_price = ? WHERE model_number = ?", [price, model]);
    if (moved.changes !== 1) throw new Error("the model moved while saving its price");
    /* Additive: the old figure stays readable in catalog_prices. */
    await t.run(
      `INSERT INTO catalog_prices (model_number, effective_from, price, set_by, set_at)
       VALUES (?, ?, ?, ?, ?)`,
      [model, nowIso(), price, me.id, nowIso()]
    );
  });

  revalidatePath("/admin/catalog");
  revalidatePath("/admin/inventory");
  redirect(`/admin/catalog?msg=${encodeURIComponent(`${model} set to $${price.toLocaleString()}.`)}`);
}

/**
 * Set what kind of thing a model is.
 *
 * The category decides whether the scanner may scrap one. Coffee machines can be
 * scrapped; everything else is put aside when it is broken, because a dead drone
 * is not rubbish.
 */
export async function setCategoryAction(formData: FormData) {
  /* "Kind" is part of describing the model, so it travels with editing one. */
  await requireCatalogWrite();
  const model = String(formData.get("model_number") ?? "").trim();
  const category = String(formData.get("category") ?? "").trim();
  if (!model) redirect("/admin/catalog");
  if (!(CATEGORIES as readonly string[]).includes(category)) {
    redirect(`/admin/catalog?error=${encodeURIComponent("That is not a category.")}`);
  }

  const conn = await db();
  /* Moving a model out of coffee takes its scrap route with it: a salvage or
     warranty route on something that can no longer be scrapped is a setting
     nothing reads, and a setting nothing reads is one somebody will later act
     on believing it means something. */
  await conn.tx(async (t) => {
    await t.run("UPDATE catalog SET category = ? WHERE model_number = ?", [category, model]);
    if (category !== "coffee") {
      await t.run("UPDATE catalog SET scrap_route = NULL WHERE model_number = ?", [model]);
    }
  });
  revalidatePath("/admin/catalog");
  redirect(`/admin/catalog?msg=${encodeURIComponent(`${model} is now ${CATEGORY_LABEL[category as Category]}.`)}`);
}

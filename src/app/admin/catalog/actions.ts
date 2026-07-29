"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { db, type Conn } from "@/lib/db";
import { requireAdmin } from "@/lib/auth";
import { setPriceFrom } from "@/lib/pricing";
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
 * Set a model's channel prices and which channel is live. The two channels the
 * switch is not on are still saved, so flipping back and forth is lossless. The
 * live price is pushed into the price timeline effective today, which applies it
 * from today forward, backfills every earlier $0 sale of this model, and leaves
 * already-priced sales alone — holding until the next change.
 */
export async function setItemPricingAction(formData: FormData) {
  const me = await requireAdmin();
  const model = normalizeModel(formData.get("model"));
  const channel = String(formData.get("channel") ?? "single") as Channel;
  const amazon = priceField(formData.get("price_amazon"));
  const ebay = priceField(formData.get("price_ebay"));
  const single = priceField(formData.get("price_single"));
  const shipAvg = priceField(formData.get("ship_avg"));

  if (!MODEL_NUMBER.test(model) || !CHANNELS.includes(channel)) {
    redirect("/admin/catalog?error=1");
  }
  if ([amazon, ebay, single, shipAvg].some((v) => Number.isNaN(v))) {
    redirect("/admin/catalog?error=" + encodeURIComponent("Prices must be zero or more."));
  }

  const active = channel === "amazon" ? amazon : channel === "ebay" ? ebay : single;
  // Blocked on purpose: switching to a channel with no price would silently set
  // the model to $0. Make them enter that channel's price first.
  if (active === null) {
    redirect(
      "/admin/catalog?error=" +
        encodeURIComponent(`Enter ${channel === "single" ? "a price" : "an " + CHANNEL_LABEL[channel] + " price"} before switching to it.`)
    );
  }

  const conn = await db();
  const existing = await conn.get<{ model_number: string }>(
    "SELECT model_number FROM catalog WHERE model_number = ?",
    [model]
  );
  if (!existing) redirect("/admin/catalog?error=" + encodeURIComponent(`${model} is not in the catalog.`));

  await conn.run(
    "UPDATE catalog SET price_amazon = ?, price_ebay = ?, price_single = ?, price_channel = ?, ship_avg = ? WHERE model_number = ?",
    [amazon, ebay, single, channel, shipAvg, model]
  );
  // active is non-null here (guarded above); the timeline engine does the rest.
  const { restamped, delta } = await setPriceFrom(model, todayKey(), active as number, me.id);

  revalidatePath("/admin/catalog");
  revalidatePath("/admin/finance");
  revalidatePath("/admin");

  const moved =
    delta === 0
      ? restamped > 0
        ? ` ${restamped} past sale${restamped === 1 ? "" : "s"} re-priced.`
        : ""
      : ` ${restamped} past sale${restamped === 1 ? "" : "s"} re-priced · revenue ${delta > 0 ? "up" : "down"} ${money2(Math.abs(delta))}.`;
  redirect(
    "/admin/catalog?msg=" +
      encodeURIComponent(`${model} is ${money2(active as number)} (${CHANNEL_LABEL[channel]}), today onward.${moved}`)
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
  await requireAdmin();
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

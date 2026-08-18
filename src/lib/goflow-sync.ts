/**
 * What we would tell Goflow, and whether we are allowed to tell it.
 *
 * Reads the shelf, works out one number per SKU per building, and either sends
 * it or — far more often, and by design — reports what it *would* have sent.
 *
 * **It sends `available`, not `on hand`.** Goflow subtracts what its own orders
 * reserve; it does not run our eBay auctions and cannot see them. A machine
 * mid-auction is on the shelf and is not for sale. See `GOFLOW.md` §2a.
 *
 * Nothing here writes to our database except a run stamp, and nothing here
 * touches the scanner.
 */

import { db } from "./db";
import { findProductId, goflowConfigured, pushInventory, GoflowError } from "./goflow";

/** CLEANED sells as used-very-good, NEW IN BOX sells as new. Nothing else sells. */
const SELLABLE = "('CLEANED','NEW')";

/**
 * A run that moves the building's total by more than this is *reported*, not
 * refused.
 *
 * It used to refuse, and that was wrong twice over. It would have fired on
 * ordinary business — a 200-machine pallet sale to a client is a 22% swing on a
 * building holding 916 — and blocked a perfectly correct push. And the disaster
 * it was guarding against cannot happen anyway: an absolute adjustment only
 * touches the products named in the payload, and a query returning nothing sends
 * nothing. A bad push is also undone by the next good one fifteen minutes later.
 * Nothing here is destroyed, only delayed.
 *
 * So it is a notice on the status page. Loud, and out of the way.
 */
const SWING_NOTICE = 0.2;

export type SkuLine = {
  sku: string;
  model: string;
  itemName: string | null;
  onHand: number;
  /** How many of them one of our own eBay auctions is holding. */
  held: number;
  available: number;
  productId: number | null;
};

export type WarehousePlan = {
  warehouseId: number;
  code: string;
  name: string;
  /** Goflow's own warehouse uuid. Null means this building cannot push at all. */
  goflowWarehouseId: string | null;
  enabled: boolean;
  lines: SkuLine[];
  /** SKUs not yet matched to a Goflow product — skipped, never guessed at. */
  unresolved: string[];
  /** True when this was a page render, which never calls Goflow. */
  fromCache: boolean;
  totalAvailable: number;
  lastRun: string | null;
  lastTotal: number | null;
  /** Set when the run refused to send — the three gates, never a swing. */
  blocked: string | null;
  /** A big move worth a person's eye. Reported; it never stops the push. */
  notice: string | null;
};

/** settings is a plain key/value table; these are the only keys we own. */
const KEY = {
  enabled: (w: number) => `goflow_push_enabled_${w}`,
  lastRun: (w: number) => `goflow_last_run_${w}`,
  lastTotal: (w: number) => `goflow_last_total_${w}`,
  productMap: "goflow_product_map",
};

async function getSetting(key: string): Promise<string | null> {
  const conn = await db();
  const r = await conn.get<{ value: string }>("SELECT value FROM settings WHERE key = ?", [key]);
  return r?.value ?? null;
}

async function putSetting(key: string, value: string): Promise<void> {
  const conn = await db();
  const existing = await conn.get<{ value: string }>("SELECT value FROM settings WHERE key = ?", [key]);
  if (existing) await conn.run("UPDATE settings SET value = ? WHERE key = ?", [value, key]);
  else await conn.run("INSERT INTO settings (key, value) VALUES (?, ?)", [key, value]);
}

export async function isPushEnabled(warehouseId: number): Promise<boolean> {
  return (await getSetting(KEY.enabled(warehouseId))) === "1";
}

export async function setPushEnabled(warehouseId: number, on: boolean): Promise<void> {
  await putSetting(KEY.enabled(warehouseId), on ? "1" : "0");
}

/**
 * SKU → Goflow product id, cached in `settings` as one JSON object.
 *
 * Resolving is one API call per unknown SKU, and there are 79 of them against a
 * limit of 60 a minute — so the map is built once and only ever asked about SKUs
 * it has not seen. It is a cache of somebody else's ids, not our data, which is
 * why it lives in settings rather than earning a table.
 */
async function loadProductMap(): Promise<Record<string, number>> {
  const raw = await getSetting(KEY.productMap);
  if (!raw) return {};
  try {
    return JSON.parse(raw) as Record<string, number>;
  } catch {
    return {};
  }
}

/**
 * How many unknown SKUs one run is willing to look up.
 *
 * Goflow allows 60 requests a minute. The first version asked about all 79 at
 * once, from a page render, and the 79th answered 429 and took the whole page
 * down with it. The map is permanent once built, so filling it over two runs
 * costs nothing and staying under the limit costs nothing either.
 */
const LOOKUPS_PER_RUN = 40;

/**
 * SKU → product id, from the cache; looks up what it has never seen.
 *
 * `allowLookup` is false when a page is rendering. **A screen must never make 79
 * API calls to draw itself** — it reads what is already known and says so where
 * it does not know. Filling the map is the scheduled job's work.
 */
export async function resolveProductIds(
  skus: string[],
  allowLookup = true
): Promise<Record<string, number>> {
  const map = await loadProductMap();
  /* With no token there is nothing to ask. The page still has to render — its
     whole job today is to show what we *would* send, and "we cannot reach
     Goflow" is one of the things it is there to say. */
  if (!allowLookup || !goflowConfigured()) return map;

  const unknown = skus.filter((s) => !(s in map)).slice(0, LOOKUPS_PER_RUN);
  let learned = false;
  for (const sku of unknown) {
    try {
      const id = await findProductId(sku);
      if (id !== null) {
        map[sku] = id;
        learned = true;
      }
    } catch {
      /* One SKU that cannot be looked up is not a reason to lose the 40 that
         could. It stays unknown, is reported as unchecked, and the next run
         tries again. */
      break;
    }
  }
  if (learned) await putSetting(KEY.productMap, JSON.stringify(map));
  return map;
}

/**
 * One number per SKU per building: cleaned or new-in-box, minus anything a live
 * or won eBay auction is holding.
 *
 * A won auction still counts as held — the machine is sold and waiting to be
 * packed, and it is not available to anyone else in the meantime.
 */
async function shelfByWarehouse(warehouseId: number): Promise<Omit<SkuLine, "productId">[]> {
  const conn = await db();
  return conn.all<Omit<SkuLine, "productId">>(
    `SELECT (CASE WHEN u.state = 'NEW' THEN 'NEW' ELSE 'UVG' END) || '-' || u.model_number AS sku,
            u.model_number AS model,
            MAX(c.item_name) AS "itemName",
            COUNT(*) AS "onHand",
            SUM(CASE WHEN a.serial IS NULL THEN 0 ELSE 1 END) AS held,
            SUM(CASE WHEN a.serial IS NULL THEN 1 ELSE 0 END) AS available
       FROM units u
       LEFT JOIN catalog c ON c.model_number = u.model_number
       LEFT JOIN auction_listings a
              ON a.serial = u.serial AND a.status IN ('live','sold')
      WHERE u.warehouse_id = ?
        AND u.state IN ${SELLABLE}
      GROUP BY (CASE WHEN u.state = 'NEW' THEN 'NEW' ELSE 'UVG' END) || '-' || u.model_number,
               u.model_number
      ORDER BY 4 DESC`,
    [warehouseId]
  );
}

/**
 * Work out what one building would send. Sends it only when `commit` is true
 * AND the building is switched on AND it has a Goflow warehouse to send to.
 */
export async function planWarehouse(
  w: { id: number; code: string; name: string; goflow_warehouse_id: string | null },
  commit = false
): Promise<WarehousePlan> {
  const enabled = await isPushEnabled(w.id);
  const rows = await shelfByWarehouse(w.id);
  /* Only a real run looks anything up. A page render reads the cache. */
  const map = rows.length ? await resolveProductIds(rows.map((r) => r.sku), commit) : {};

  const lines: SkuLine[] = rows.map((r) => ({
    ...r,
    onHand: Number(r.onHand),
    held: Number(r.held),
    available: Number(r.available),
    productId: map[r.sku] ?? null,
  }));
  const unresolved = lines.filter((l) => l.productId === null).map((l) => l.sku);
  const totalAvailable = lines.reduce((a, l) => a + l.available, 0);

  const lastRun = await getSetting(KEY.lastRun(w.id));
  const lastTotalRaw = await getSetting(KEY.lastTotal(w.id));
  const lastTotal = lastTotalRaw === null ? null : Number(lastTotalRaw);

  const plan: WarehousePlan = {
    warehouseId: w.id,
    code: w.code,
    name: w.name,
    goflowWarehouseId: w.goflow_warehouse_id,
    enabled,
    lines,
    unresolved,
    totalAvailable,
    lastRun,
    lastTotal,
    blocked: null,
    notice: null,
    fromCache: !commit,
  };

  /* Worked out whether or not this run sends, so the page can show it even while
     the switches are off. */
  if (lastTotal !== null && lastTotal > 0) {
    const swing = (totalAvailable - lastTotal) / lastTotal;
    if (Math.abs(swing) > SWING_NOTICE) {
      plan.notice =
        `Big move since the last push: ${lastTotal} → ${totalAvailable} ` +
        `(${swing > 0 ? "+" : ""}${Math.round(swing * 100)}%). Sent anyway — worth a look if you were not expecting it.`;
    }
  }

  if (!commit) return plan;

  /* The three refusals, in the order they matter. Each one is a case where
     sending would be worse than sending nothing. */
  if (!goflowConfigured()) {
    plan.blocked = "No API token is set, so the app cannot reach Goflow.";
    return plan;
  }
  if (!w.goflow_warehouse_id) {
    plan.blocked = `${w.name} has no Goflow warehouse, so there is nowhere to send its stock.`;
    return plan;
  }
  if (!enabled) {
    plan.blocked = `Pushing is switched off for ${w.name}.`;
    return plan;
  }
  const sendable = lines.filter((l) => l.productId !== null);
  try {
    await pushInventory(
      w.goflow_warehouse_id,
      sendable.map((l) => ({ product_id: l.productId!, quantity: l.available })),
      `sync-${w.code}-${new Date().toISOString()}`
    );
  } catch (e) {
    plan.blocked = e instanceof GoflowError ? `${e.message} ${e.body ?? ""}`.trim() : String(e);
    return plan;
  }

  await putSetting(KEY.lastRun(w.id), new Date().toISOString());
  await putSetting(KEY.lastTotal(w.id), String(totalAvailable));
  plan.lastRun = new Date().toISOString();
  plan.lastTotal = totalAvailable;
  return plan;
}

/** Every building, in order. The status page and the cron both use this. */
export async function planAll(commit = false): Promise<WarehousePlan[]> {
  const conn = await db();
  const ws = await conn.all<{ id: number; code: string; name: string; goflow_warehouse_id: string | null }>(
    "SELECT id, code, name, goflow_warehouse_id FROM warehouses WHERE active = 1 ORDER BY id"
  );
  const out: WarehousePlan[] = [];
  // Sequentially: each building resolves SKUs against a 60-a-minute limit, and
  // running them at once is how you find that out the hard way.
  for (const w of ws) out.push(await planWarehouse(w, commit));
  return out;
}

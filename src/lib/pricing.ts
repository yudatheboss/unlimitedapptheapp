import { db, nowIso, localDay } from "./db";

/**
 * What a model sells for, and from when.
 *
 * `catalog_prices` is a timeline: each row says "from this day, this model sells
 * for this much". A price holds until the next row supersedes it, so saying
 * "we sold Pixies for $100 on Tuesday" prices Tuesday *and every day after it*
 * until the day you say something different. Nothing has to be re-entered.
 *
 * Every fulfilled unit still carries its own `sold_price` stamp — that is what
 * the dashboard and Finance read. Changing the timeline recomputes those stamps
 * from scratch, so the stamps can never drift out of step with the timeline no
 * matter what order prices are entered in.
 */

/** The fulfilment scan is what dates a sale. */
const SOLD_ON = `(SELECT MAX(s.scanned_at) FROM scans s
   WHERE s.serial = units.serial AND s.accepted = 1 AND s.to_state = 'FULFILLED')`;

export interface PricePoint {
  model_number: string;
  effective_from: string;
  price: number;
}

/** Every price change for a model, oldest first. */
export async function priceHistory(modelNumber: string): Promise<PricePoint[]> {
  const conn = await db();
  return conn.all<PricePoint>(
    "SELECT model_number, effective_from, price FROM catalog_prices WHERE model_number = ? ORDER BY effective_from",
    [modelNumber]
  );
}

/**
 * Set what a model sells for, starting on `day` (YYYY-MM-DD) and continuing
 * until the next price change.
 */
export async function setPriceFrom(
  modelNumber: string,
  day: string,
  price: number,
  employeeId: number
): Promise<{ restamped: number; delta: number }> {
  const conn = await db();
  return conn.tx(async (c) => {
    await c.run(
      `INSERT INTO catalog_prices (model_number, effective_from, price, set_by, set_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (model_number, effective_from) DO UPDATE SET
         price = excluded.price, set_by = excluded.set_by, set_at = excluded.set_at`,
      [modelNumber, day, price, employeeId, nowIso()]
    );
    return recomputeStamps(c, modelNumber);
  });
}

/** Drop a price change. The period it covered falls back to the one before it. */
export async function removePrice(
  modelNumber: string,
  day: string
): Promise<{ restamped: number; delta: number }> {
  const conn = await db();
  return conn.tx(async (c) => {
    await c.run("DELETE FROM catalog_prices WHERE model_number = ? AND effective_from = ?", [
      modelNumber,
      day,
    ]);
    return recomputeStamps(c, modelNumber);
  });
}

type Runner = {
  get: <T>(q: string, p?: unknown[]) => Promise<T | undefined>;
  run: (q: string, p?: unknown[]) => Promise<{ changes: number }>;
};

/**
 * Re-stamp every fulfilled unit of this model from the price timeline, and
 * point the catalog at the price in force today so new sales stamp correctly.
 *
 * Deliberately a full recompute rather than a targeted update: entering an old
 * price after a newer one must not clobber the newer one.
 */
async function recomputeStamps(c: Runner, modelNumber: string) {
  // The price timeline records the REFURBISHED price, so only refurbished sales
  // may be re-stamped from it. New-in-box units shipped at `price_new`, and
  // re-pricing the model used to overwrite them with the refurb price: ten
  // sealed Aeroccinos sold at $95 were silently rewritten to $45, erasing $500
  // of revenue from a closed period with no way back.
  const RESTAMPABLE = "state = 'FULFILLED' AND condition = 'REFURBISHED'";
  const before = await c.get<{ total: number }>(
    `SELECT COALESCE(SUM(COALESCE(sold_price, 0)), 0) AS total FROM units
      WHERE model_number = ? AND ${RESTAMPABLE}`,
    [modelNumber]
  );

  // The price in force on the day each unit shipped. Units that shipped before
  // the earliest price change keep whatever they already had.
  const priceOnSaleDay = `(
    SELECT p.price FROM catalog_prices p
     WHERE p.model_number = units.model_number
       AND p.effective_from <= ${localDay(SOLD_ON)}
     ORDER BY p.effective_from DESC LIMIT 1)`;

  const res = await c.run(
    `UPDATE units SET sold_price = ${priceOnSaleDay}
      WHERE model_number = ? AND ${RESTAMPABLE} AND ${priceOnSaleDay} IS NOT NULL`,
    [modelNumber]
  );

  // Sales from before the first price was ever set have no price to look up.
  // If they are still sitting at $0 — nobody ever said what they were worth —
  // the earliest price reaches back and covers them too. Anything that already
  // recorded a real number is left alone; to change those, price their own day.
  const earliest = `(SELECT p.price FROM catalog_prices p
     WHERE p.model_number = units.model_number ORDER BY p.effective_from LIMIT 1)`;
  const backfilled = await c.run(
    `UPDATE units SET sold_price = ${earliest}
      WHERE model_number = ? AND ${RESTAMPABLE}
        AND COALESCE(sold_price, 0) = 0
        AND ${localDay(SOLD_ON)} < (
          SELECT MIN(p.effective_from) FROM catalog_prices p
           WHERE p.model_number = units.model_number)`,
    [modelNumber]
  );

  // Today's price becomes the catalog price, so the fulfil scan stamps it.
  const current = await c.get<{ price: number }>(
    `SELECT price FROM catalog_prices
      WHERE model_number = ? AND effective_from <= ?
      ORDER BY effective_from DESC LIMIT 1`,
    [modelNumber, nowIso().slice(0, 10)]
  );
  if (current) {
    await c.run("UPDATE catalog SET avg_price = ? WHERE model_number = ?", [
      current.price,
      modelNumber,
    ]);
  }

  const after = await c.get<{ total: number }>(
    `SELECT COALESCE(SUM(COALESCE(sold_price, 0)), 0) AS total FROM units
      WHERE model_number = ? AND ${RESTAMPABLE}`,
    [modelNumber]
  );
  return {
    restamped: res.changes + backfilled.changes,
    delta: Number(after?.total ?? 0) - Number(before?.total ?? 0),
  };
}

export interface SaleDayRow {
  day: string;
  model_number: string;
  item_name: string | null;
  upc: string | null;
  units: number;
  /** Distinct stamped prices on that day — normally one. */
  price: number | null;
  mixed: number;
  total: number;
  /** True when a price change is pinned to exactly this day for this model. */
  pinned: number;
}

/**
 * Fulfilled units grouped by the day they shipped and the model, newest first.
 * This is the view prices are set from: you see a day's sales and say what they
 * were worth.
 */
export async function salesByDay(
  limitDays = 60,
  /** Only days inside this range, as ET YYYY-MM-DD. Omit for every day. */
  range?: { from: string; to: string }
): Promise<SaleDayRow[]> {
  const conn = await db();
  // Filtering on the grouped day column, for the same reason the day is a plain
  // column at all: an expression here is illegal on Postgres.
  const dayFilter = range ? "HAVING f.day >= ? AND f.day <= ?" : "";
  const params: (string | number)[] = range
    ? [range.from, range.to, limitDays * 20]
    : [limitDays * 20];
  // The sale day is computed as a plain column (f.day) in the inner query.
  // Postgres cannot match a localDay(...) *expression* between the GROUP BY
  // and the pinned-EXISTS subquery — it errors with "subquery uses ungrouped
  // column" — while SQLite accepts it, so the sandbox passed and production
  // 500'd. A simple grouped column is legal on both.
  return conn.all<SaleDayRow>(
    `SELECT f.day AS day,
            u.model_number,
            c.item_name,
            c.upc,
            COUNT(*) AS units,
            MIN(COALESCE(u.sold_price, 0)) AS price,
            CASE WHEN MIN(COALESCE(u.sold_price, 0)) = MAX(COALESCE(u.sold_price, 0)) THEN 0 ELSE 1 END AS mixed,
            COALESCE(SUM(COALESCE(u.sold_price, 0)), 0) AS total,
            CASE WHEN EXISTS (
              SELECT 1 FROM catalog_prices p
               WHERE p.model_number = u.model_number
                 AND p.effective_from = f.day
            ) THEN 1 ELSE 0 END AS pinned
       FROM units u
       JOIN (SELECT serial, MAX(scanned_at) AS at, ${localDay("MAX(scanned_at)")} AS day
               FROM scans
              WHERE accepted = 1 AND to_state = 'FULFILLED' GROUP BY serial) f
         ON f.serial = u.serial
       LEFT JOIN catalog c ON c.model_number = u.model_number
      /* Not filtered on u.state — the fulfilment scan is what says it sold,
         and a return must not erase the sale from the day it happened. */
      GROUP BY f.day, u.model_number, c.item_name, c.upc
      ${dayFilter}
      ORDER BY day DESC, COUNT(*) DESC
      LIMIT ?`,
    params
  );
}

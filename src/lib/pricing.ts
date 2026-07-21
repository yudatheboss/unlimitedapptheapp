import { db } from "./db";

/**
 * Prices for machines that already went out the door.
 *
 * A unit stamps `sold_price` the moment it is fulfilled. If no price was in the
 * catalog yet, that stamp is 0 and the sale is recorded as worth nothing. This
 * is the way to go back and say what those sales were actually worth, and to
 * set the price everything from here on gets stamped with.
 */

/** The fulfilment scan is what dates a sale. */
const FULFILLED_AT = `(SELECT MAX(s.scanned_at) FROM scans s
   WHERE s.serial = units.serial AND s.accepted = 1 AND s.to_state = 'FULFILLED')`;

export interface SoldModelRow {
  model_number: string;
  item_name: string | null;
  /** The catalog price future sales will be stamped with. */
  catalog_price: number;
  sold: number;
  /** Fulfilled units recorded as $0 because no price existed at the time. */
  unpriced: number;
  first_sale: string | null;
  last_sale: string | null;
  /** What the priced ones were stamped at, when they all agree. */
  priced_at: number | null;
}

export async function soldModels(): Promise<SoldModelRow[]> {
  const conn = await db();
  return conn.all<SoldModelRow>(
    `SELECT u.model_number,
            c.item_name,
            COALESCE(c.avg_price, 0) AS catalog_price,
            COUNT(*) AS sold,
            SUM(CASE WHEN COALESCE(u.sold_price, 0) = 0 THEN 1 ELSE 0 END) AS unpriced,
            MIN(f.at) AS first_sale,
            MAX(f.at) AS last_sale,
            CASE WHEN MIN(NULLIF(u.sold_price, 0)) = MAX(NULLIF(u.sold_price, 0))
                 THEN MIN(NULLIF(u.sold_price, 0)) END AS priced_at
     FROM units u
     LEFT JOIN catalog c ON c.model_number = u.model_number
     LEFT JOIN (
       SELECT serial, MAX(scanned_at) AS at FROM scans
       WHERE accepted = 1 AND to_state = 'FULFILLED' GROUP BY serial
     ) f ON f.serial = u.serial
     WHERE u.state = 'FULFILLED'
     GROUP BY u.model_number, c.item_name, c.avg_price
     ORDER BY SUM(CASE WHEN COALESCE(u.sold_price, 0) = 0 THEN 1 ELSE 0 END) DESC, COUNT(*) DESC`
  );
}

export interface ApplyPriceResult {
  updated: number;
  delta: number;
}

/**
 * Set what a model sells for.
 *
 * `from` (ISO date, optional) limits the change to sales on or after that day —
 * this is what makes a price change take effect "from here on" without
 * disturbing the months before it.
 *
 * With `overwrite` false only $0 sales are filled in, so a sale that already
 * booked a real number is never quietly restated.
 */
export async function applyPrice(
  modelNumber: string,
  price: number,
  opts: { from?: string | null; overwrite?: boolean; setCatalog?: boolean } = {}
): Promise<ApplyPriceResult> {
  const { from = null, overwrite = false, setCatalog = true } = opts;
  const conn = await db();

  const where: string[] = ["model_number = ?", "state = 'FULFILLED'"];
  const args: (string | number)[] = [modelNumber];
  if (!overwrite) where.push("COALESCE(sold_price, 0) = 0");
  if (from) {
    where.push(`${FULFILLED_AT} >= ?`);
    args.push(from);
  }
  const whereSql = where.join(" AND ");

  return conn.tx(async (c) => {
    // Measure the effect before changing anything, so the caller can report it.
    const before = await c.get<{ n: number; total: number }>(
      `SELECT COUNT(*) AS n, COALESCE(SUM(COALESCE(sold_price, 0)), 0) AS total
       FROM units WHERE ${whereSql}`,
      args
    );
    const n = Number(before?.n ?? 0);

    if (n > 0) {
      await c.run(`UPDATE units SET sold_price = ? WHERE ${whereSql}`, [price, ...args]);
    }
    if (setCatalog) {
      // Everything fulfilled from now on stamps this.
      await c.run("UPDATE catalog SET avg_price = ? WHERE model_number = ?", [price, modelNumber]);
    }
    return { updated: n, delta: n * price - Number(before?.total ?? 0) };
  });
}

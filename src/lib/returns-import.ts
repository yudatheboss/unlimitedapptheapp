import { db } from "./db";
import { BUSINESS_START } from "./business";

/**
 * Fill the returns queue from Airbyte's copy of Amazon, rather than the SP-API.
 *
 * `returns-sync.ts` was written to call Amazon's Reports API directly and has
 * never run: it needs SP-API credentials we do not have, so `return_requests`
 * sat empty while Airbyte quietly accumulated 1,567 returns two tables away.
 * This is the missing pipe. Everything downstream — the queue, the counts, the
 * tracking lookup — already works and simply had nothing to read.
 *
 * **On dates.** Amazon's four date columns arrive NULL: the connector cannot
 * serialise `DD-MMM-YYYY` into a timestamp and nulls the field rather than fail
 * the row, and Airbyte Cloud offers no type override for a pre-built connector.
 * So `requested_at` is when we *first saw* the row, which the 6-hourly sync
 * makes accurate to within a few hours going forward, and meaningless for
 * history. That is stated here rather than hidden, because a refund clock
 * running off the wrong start is worse than one that admits its own precision.
 *
 * **On delivery.** `delivered_at` stays NULL. Amazon's delivery date is one of
 * the nulled columns, and inventing one would put boxes at the top of the queue
 * on a date we made up. A return is marked delivered when someone scans it in.
 */

/**
 * What Amazon has already refunded on this return, as a number.
 *
 * The column is text and carries a single space when nothing has been refunded
 * yet, so a blank must not become 0 — "refunded nothing" and "not refunded yet"
 * are different facts, and only one of them should ever be subtracted.
 */
function refundOf(raw: string | null): number | null {
  if (!raw) return null;
  const n = Number(raw.trim());
  return Number.isFinite(n) && n > 0 ? n : null;
}

/**
 * A return we have never seen before goes into the queue. Always.
 *
 * There is no date threshold here on purpose. The first import had one — pre-May
 * returns were archived on arrival, because their boxes were settled long ago
 * and queueing 890 of them would have buried the 661 that are actually on the
 * floor. That was a one-off judgement about history, and it has been made.
 *
 * Baking that date in permanently would have been a slow-acting bug: a fixed
 * cutoff ages, and a year from now "after May 2026" means everything, so the
 * queue would fill with stale returns and nobody would know why. A rolling
 * window would be no better — it would quietly close returns nobody had dealt
 * with yet.
 *
 * So the rule is simply: **new to us means open**, and a return leaves the queue
 * only when a person processes it. Nothing expires on a timer, and this function
 * behaves the same on its thousandth run as its second.
 */

export interface ImportResult {
  seen: number;
  inserted: number;
  updated: number;
  unresolved: number;
  /** How many landed in the queue rather than straight into history. */
  queued: number;
}

/**
 * Run the import if nobody has for a while.
 *
 * The cron runs once a day — Vercel's Hobby plan allows no more — while Airbyte
 * refreshes every six hours. That left a return able to sit up to a day before
 * anybody saw it, on a four-day refund clock.
 *
 * So the desk refreshes itself: opening the page pulls anything new if the last
 * pull is older than the window. The person who most needs the queue current is
 * the one looking at it.
 *
 * The timestamp is written *before* the work, not after, so two people opening
 * the page together cannot both start an import. Failure leaves the marker set
 * and the next attempt waits out the window — a queue a few minutes stale is
 * better than one hammering the database in a retry loop.
 */
const REFRESH_AFTER_MINUTES = 30;

export async function refreshIfStale(): Promise<ImportResult | null> {
  const conn = await db();
  const row = await conn.get<{ value: string }>(
    "SELECT value FROM settings WHERE key = 'returns_import_at'"
  );
  const last = row?.value ? new Date(row.value).getTime() : 0;
  if (Date.now() - last < REFRESH_AFTER_MINUTES * 60_000) return null;

  const now = new Date().toISOString();
  await conn.run(
    `INSERT INTO settings (key, value) VALUES ('returns_import_at', ?)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
    [now]
  );
  try {
    return await importReturnsFromAirbyte();
  } catch {
    // Never take the desk down because a refresh failed; it still shows
    // everything already imported.
    return null;
  }
}

/**
 * Bring every Amazon return into the queue, newest first.
 *
 * Idempotent: keyed on the RMA, so re-running only adds what is new and
 * refreshes what Amazon has changed. Never touches a return somebody has
 * already processed — `status` and everything downstream of it is ours, not
 * Amazon's, and an import must not undo a day's work on the floor.
 */
export async function importReturnsFromAirbyte(): Promise<ImportResult> {
  const conn = await db();

  const rows = await conn.all<{
    rma_id: string;
    order_id: string;
    tracking_id: string | null;
    carrier: string | null;
    sku: string | null;
    asin: string | null;
    item_name: string | null;
    model_number: string | null;
    quantity: number;
    reason: string | null;
    refunded: string | null;
    first_seen: string;
  }>(
    `SELECT r."Amazon_RMA_ID"                        AS rma_id,
            r."Order_ID"                             AS order_id,
            NULLIF(TRIM(r."Tracking_ID"), '')        AS tracking_id,
            NULLIF(TRIM(r."Return_carrier"), '')     AS carrier,
            NULLIF(TRIM(r."Merchant_SKU"), '')       AS sku,
            NULLIF(TRIM(r."ASIN"), '')               AS asin,
            NULLIF(TRIM(r."Item_Name"), '')          AS item_name,
            pm.model_number                          AS model_number,
            GREATEST(COALESCE(NULLIF(TRIM(r."Return_quantity"), '')::numeric, 1), 1)::int AS quantity,
            NULLIF(TRIM(r."Return_Reason"), '')      AS reason,
            NULLIF(TRIM(r."Refunded_Amount"), '')    AS refunded,
            MIN(r."_airbyte_extracted_at")::text     AS first_seen
       FROM amazon."GET_FLAT_FILE_RETURNS_DATA_BY_RETURN_DATE" r
       LEFT JOIN platform_map pm
         ON pm.external_id = r."ASIN" AND pm.platform = 'amazon'
       JOIN amazon."Orders" o ON o."AmazonOrderId" = r."Order_ID"
      WHERE NULLIF(TRIM(r."Amazon_RMA_ID"), '') IS NOT NULL
        -- Only returns against orders placed after the business was bought.
        -- Without this the cron would quietly re-import the previous owner's
        -- 890 returns every night, undoing the removal.
        AND o."PurchaseDate" >= ?
      GROUP BY r."Amazon_RMA_ID", r."Order_ID", r."Tracking_ID", r."Return_carrier",
               r."Merchant_SKU", r."ASIN", r."Item_Name", pm.model_number,
               r."Return_quantity", r."Return_Reason", r."Refunded_Amount"`,
    [BUSINESS_START]
  );

  const existing = new Set(
    (await conn.all<{ rma_id: string }>("SELECT rma_id FROM return_requests")).map((r) => r.rma_id)
  );

  const now = new Date().toISOString();
  let inserted = 0;
  let updated = 0;
  let unresolved = 0;
  let queued = 0;

  for (const r of rows) {
    if (!r.model_number) unresolved += 1;
    if (existing.has(r.rma_id)) {
      // Only the columns Amazon owns. `status`, `serial`, `outcome` and
      // `refund_state` belong to the floor and are never overwritten here.
      await conn.run(
        `UPDATE return_requests
            SET tracking_id = ?, carrier = ?, sku = ?, asin = ?, item_name = ?,
                model_number = COALESCE(?, model_number), quantity = ?, reason = ?,
                refund_amount = COALESCE(?, refund_amount), updated_at = ?
          WHERE rma_id = ?`,
        [
          r.tracking_id, r.carrier, r.sku, r.asin, r.item_name,
          r.model_number, r.quantity, r.reason, refundOf(r.refunded), now, r.rma_id,
        ]
      );
      updated += 1;
    } else {
      await conn.run(
        `INSERT INTO return_requests
           (rma_id, order_id, tracking_id, carrier, sku, asin, item_name,
            model_number, quantity, reason, refund_amount, requested_at,
            amazon_status, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Approved', 'open', ?, ?)`,
        [
          r.rma_id, r.order_id, r.tracking_id, r.carrier, r.sku, r.asin,
          r.item_name, r.model_number, r.quantity, r.reason,
          refundOf(r.refunded), r.first_seen, now, now,
        ]
      );
      queued += 1;
      inserted += 1;
    }
  }

  return { seen: rows.length, inserted, updated, unresolved, queued };
}

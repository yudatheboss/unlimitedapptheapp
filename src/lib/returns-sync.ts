import { db, nowIso } from "./db";
import {
  RETURNS_REPORT,
  amazonConfigured,
  fetchReport,
  parseReturnsReport,
  type ReturnRow,
} from "./amazon";

/**
 * Pull Amazon's returns report into `return_requests`.
 *
 * Two rules shape this:
 *
 * 1. **Upsert, never append.** Amazon back-fills rows after the fact — status,
 *    delivery date and refund fields all arrive later — so the same RMA is seen
 *    many times with more filled in each time. Appending would multiply it.
 *
 * 2. **Only Amazon's fields are overwritten.** Our own workflow columns
 *    (status, received_at, serial, outcome, refund_state) are never touched by
 *    a sync, or re-pulling the window would undo the warehouse's work.
 */

/** How far back to re-pull each time. Amazon caps a request at 60 days. */
const LOOKBACK_DAYS = 30;

export interface SyncResult {
  ok: boolean;
  fetched: number;
  inserted: number;
  updated: number;
  status: string;
  message?: string;
}

export async function syncAmazonReturns(lookbackDays = LOOKBACK_DAYS): Promise<SyncResult> {
  if (!amazonConfigured()) {
    return { ok: false, fetched: 0, inserted: 0, updated: 0, status: "NOT_CONNECTED",
      message: "Amazon is not connected yet." };
  }
  const to = new Date();
  const from = new Date(to.getTime() - lookbackDays * 86_400_000);

  const { text, status } = await fetchReport(RETURNS_REPORT, from, to);
  if (!text) {
    // An empty document is genuinely ambiguous — Amazon returns one both for
    // "no returns" and for "not ready yet" — so it must never be read as proof
    // that there are none.
    return { ok: true, fetched: 0, inserted: 0, updated: 0, status,
      message: "Amazon returned no data for this window." };
  }
  const rows = parseReturnsReport(text);
  return saveReturnRows(rows, status);
}

/** Shared by the live sync and the CSV import, so both behave identically. */
export async function saveReturnRows(rows: ReturnRow[], status = "IMPORT"): Promise<SyncResult> {
  const conn = await db();
  // Best-effort model match: many sellers use the model number as the SKU. When
  // it doesn't match we leave it null rather than guessing — the worker picks
  // the model while processing, and a wrong guess would be worse than none.
  const catalog = await conn.all<{ model_number: string }>("SELECT model_number FROM catalog");
  const known = new Set(catalog.map((c) => c.model_number.toUpperCase()));

  let inserted = 0;
  let updated = 0;
  const now = nowIso();

  await conn.tx(async (c) => {
    for (const r of rows) {
      const skuUpper = (r.sku ?? "").trim().toUpperCase();
      const model = known.has(skuUpper) ? skuUpper : null;
      const existing = await c.get<{ id: number }>(
        "SELECT id FROM return_requests WHERE rma_id = ?",
        [r.rmaId]
      );
      if (existing) {
        // Amazon's columns only. Our workflow columns are deliberately absent.
        await c.run(
          `UPDATE return_requests SET
             order_id = ?, tracking_id = ?, carrier = ?, sku = ?, asin = ?,
             item_name = ?, model_number = COALESCE(model_number, ?), quantity = ?,
             reason = ?, customer_comment = ?, requested_at = ?, delivered_at = ?,
             amazon_status = ?, raw = ?, updated_at = ?
           WHERE rma_id = ?`,
          [
            r.orderId, r.trackingId, r.carrier, r.sku, r.asin, r.itemName, model,
            r.quantity, r.reason, r.customerComment, r.requestedAt ?? now,
            r.deliveredAt, r.amazonStatus, JSON.stringify(r.raw), now, r.rmaId,
          ]
        );
        updated++;
      } else {
        await c.run(
          `INSERT INTO return_requests
             (rma_id, order_id, tracking_id, carrier, sku, asin, item_name,
              model_number, quantity, reason, customer_comment, requested_at,
              delivered_at, amazon_status, status, raw, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, ?)`,
          [
            r.rmaId, r.orderId, r.trackingId, r.carrier, r.sku, r.asin, r.itemName,
            model, r.quantity, r.reason, r.customerComment, r.requestedAt ?? now,
            r.deliveredAt, r.amazonStatus, JSON.stringify(r.raw), now, now,
          ]
        );
        inserted++;
      }
    }
  });

  return { ok: true, fetched: rows.length, inserted, updated, status };
}

export interface QueuedReturn {
  id: number;
  rma_id: string;
  order_id: string;
  tracking_id: string | null;
  item_name: string | null;
  model_number: string | null;
  sku: string | null;
  quantity: number;
  reason: string | null;
  customer_comment: string | null;
  requested_at: string;
  delivered_at: string | null;
  status: string;
  refund_state: string;
  serial: string | null;
  outcome: string | null;
}

/**
 * The queue, ordered by what runs out of time first.
 *
 * Delivered boxes come first because their refund clock is already running;
 * everything still in transit follows, oldest request first. Sorting by arrival
 * would bury the one that is about to auto-refund.
 */
export async function openReturns(limit = 500): Promise<QueuedReturn[]> {
  const conn = await db();
  return conn.all<QueuedReturn>(
    `SELECT * FROM return_requests
      WHERE status = 'open'
      ORDER BY (CASE WHEN delivered_at IS NULL THEN 1 ELSE 0 END),
               delivered_at ASC, requested_at ASC
      LIMIT ?`,
    [limit]
  );
}

/** Returns processed by us that somebody still has to refund in Seller Central. */
export async function awaitingRefund(limit = 200): Promise<QueuedReturn[]> {
  const conn = await db();
  return conn.all<QueuedReturn>(
    `SELECT * FROM return_requests
      WHERE status = 'received' AND refund_state = 'pending'
      ORDER BY received_at ASC
      LIMIT ?`,
    [limit]
  );
}

/** Counts for the badge and the red banner. */
export async function returnCounts(): Promise<{ open: number; due: number; toRefund: number }> {
  const conn = await db();
  const open = await conn.get<{ n: number }>(
    "SELECT COUNT(*) AS n FROM return_requests WHERE status = 'open'"
  );
  const due = await conn.get<{ n: number }>(
    `SELECT COUNT(*) AS n FROM return_requests
      WHERE status = 'open' AND delivered_at IS NOT NULL`
  );
  const toRefund = await conn.get<{ n: number }>(
    `SELECT COUNT(*) AS n FROM return_requests
      WHERE status = 'received' AND refund_state = 'pending'`
  );
  return {
    open: Number(open?.n ?? 0),
    due: Number(due?.n ?? 0),
    toRefund: Number(toRefund?.n ?? 0),
  };
}

/**
 * Match a scanned code to a waiting return.
 *
 * Tracking first, then the RMA, then the order id — because tracking is blank
 * whenever Amazon didn't issue the label, and the worker needs something to
 * type off the packing slip in that case. Several rows can share one tracking
 * number (a multi-item order), so this returns a list and the worker chooses;
 * picking automatically would silently close the wrong return.
 */
export async function findReturnByCode(code: string): Promise<QueuedReturn[]> {
  const c = code.trim();
  if (!c) return [];
  const conn = await db();
  return conn.all<QueuedReturn>(
    `SELECT * FROM return_requests
      WHERE status = 'open'
        AND (UPPER(tracking_id) = UPPER(?) OR UPPER(rma_id) = UPPER(?) OR UPPER(order_id) = UPPER(?))
      ORDER BY requested_at ASC`,
    [c, c, c]
  );
}

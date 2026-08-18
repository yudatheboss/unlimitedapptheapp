/* scope-ok: links a machine to the order it shipped against, one serial at a
   time. Amazon and eBay orders are Groveland's. */
import { db } from "./db";

/**
 * Which Amazon order a machine was sold against.
 *
 * The packer scans a serial and nothing else — he has no idea which order the
 * box is for, and asking him would be a second job for no gain. So the link is
 * inferred afterwards: a fulfilled serial claims the most recent **unclaimed**
 * Amazon order of its own model and grade, bought in the days before it shipped.
 *
 * That is a guess, and it is stored as one. Two identical machines and two
 * identical orders can be paired either way round with the same result — within
 * one model and grade, net proceeds vary by about 1–4% on the machines we
 * actually refurbish, so which of them claims which order costs a couple of
 * dollars on a $370 machine.
 *
 * It is also self-correcting. When a machine comes back, its RMA names the real
 * order, and `confirmFromReturn` upgrades the link to `confirmed`. Nothing is
 * overwritten: the old row is marked superseded and kept, so a correction can
 * always be compared against the guess it replaced.
 *
 * Nothing in here writes to `units`. The scanner's table is untouched.
 */

/** How long before it shipped an order may have been placed. */
const CLAIM_WINDOW_DAYS = 21;

export interface LinkOutcome {
  linked: number;
  unmatched: number;
  alreadyLinked: number;
}

interface Candidate {
  order_id: string;
  order_item_id: string;
  model: string;
  cond: string;
  purchased: string;
}

/**
 * Link every fulfilled machine that has no live link yet.
 *
 * Safe to re-run: serials that already carry a live link are skipped, so this
 * only ever adds. It never reassigns an existing link, because doing so would
 * silently rewrite money that has already been reported.
 */
export async function linkFulfilments(): Promise<LinkOutcome> {
  const conn = await db();

  // Every machine we have shipped, oldest first — an earlier shipment should
  // get first refusal on an earlier order.
  // The full timestamp, not the date. Comparing dates let a machine that
  // shipped at 9am claim an order placed at 6pm the same day — 12 of the first
  // 81 links were wrong that way. A machine cannot be sold after it leaves.
  const shipped = await conn.all<{ serial: string; model: string; cond: string; shipped_on: string }>(
    `SELECT u.serial AS serial, u.model_number AS model,
            u.condition AS cond, MIN(s.scanned_at)::text AS shipped_on
       FROM scans s
       JOIN units u ON u.serial = s.serial
      -- work-ok: FULFILLED only; no swap writes that state
      WHERE s.to_state = 'FULFILLED' AND s.accepted = 1
      GROUP BY u.serial, u.model_number, u.condition
      ORDER BY MIN(s.scanned_at)`
  );

  // Orders already claimed by a live link are out of the running.
  const taken = new Set(
    (
      await conn.all<{ order_item_id: string }>(
        `SELECT order_item_id FROM unit_order_link
          WHERE superseded_at IS NULL AND order_item_id IS NOT NULL`
      )
    ).map((r) => r.order_item_id)
  );
  const linkedSerials = new Set(
    (
      await conn.all<{ serial: string }>(
        `SELECT serial FROM unit_order_link WHERE superseded_at IS NULL`
      )
    ).map((r) => r.serial)
  );

  // Only orders that could still be claimed. A machine can claim an order at
  // most CLAIM_WINDOW_DAYS older than its own shipment, so anything older than
  // the oldest unlinked fulfilment can never match. Without this the query grows
  // forever — two years in it already loads 11,269 rows on every run, and it
  // would keep climbing for the life of the business.
  const unlinkedOldest = shipped.find((u) => !linkedSerials.has(u.serial))?.shipped_on;
  if (!unlinkedOldest) {
    return { linked: 0, unmatched: 0, alreadyLinked: shipped.length };
  }
  const earliest = new Date(
    new Date(unlinkedOldest).getTime() - CLAIM_WINDOW_DAYS * 86_400_000
  ).toISOString();

  const orders = await conn.all<Candidate>(
    `SELECT i."AmazonOrderId" AS order_id,
            i."OrderItemId"   AS order_item_id,
            pm.model_number   AS model,
            CASE WHEN i."ConditionId" = 'New' THEN 'NEW' ELSE 'REFURBISHED' END AS cond,
            o."PurchaseDate"::text AS purchased
       FROM amazon."OrderItems" i
       JOIN platform_map pm
         ON pm.external_id = i."ASIN" AND pm.platform = 'amazon'
       JOIN amazon."Orders" o ON o."AmazonOrderId" = i."AmazonOrderId"
      WHERE o."OrderStatus" <> 'Canceled'
        AND o."PurchaseDate" >= ?
      ORDER BY o."PurchaseDate"`,
    [earliest]
  );

  // Bucket by model+grade so each serial only looks at what it could be.
  const pool = new Map<string, Candidate[]>();
  for (const o of orders) {
    const k = `${o.model}|${o.cond}`;
    if (!pool.has(k)) pool.set(k, []);
    pool.get(k)!.push(o);
  }

  const now = new Date().toISOString();
  let linked = 0;
  let unmatched = 0;
  let alreadyLinked = 0;

  for (const u of shipped) {
    if (linkedSerials.has(u.serial)) {
      alreadyLinked += 1;
      continue;
    }
    const shipDay = new Date(u.shipped_on).getTime();
    const list = pool.get(`${u.model}|${u.cond}`) ?? [];

    // Sold before it shipped, and not so long before that it is a different
    // sale entirely. Nearest first — the freshest order is the likeliest.
    let best: Candidate | null = null;
    let bestGap = Infinity;
    for (const c of list) {
      if (taken.has(c.order_item_id)) continue;
      const gap = (shipDay - new Date(c.purchased).getTime()) / 86_400_000;
      if (gap < 0 || gap > CLAIM_WINDOW_DAYS) continue;
      if (gap < bestGap) {
        bestGap = gap;
        best = c;
      }
    }

    if (!best) {
      // No Amazon order it could be — almost always an eBay sale. Left with no
      // row at all rather than a false link.
      unmatched += 1;
      continue;
    }

    await conn.run(
      `INSERT INTO unit_order_link
         (serial, platform, order_id, order_item_id, confidence, method, linked_at)
       VALUES (?, 'amazon', ?, ?, 'inferred', ?, ?)`,
      [u.serial, best.order_id, best.order_item_id, `model+grade within ${CLAIM_WINDOW_DAYS}d`, now]
    );
    taken.add(best.order_item_id);
    linkedSerials.add(u.serial);
    linked += 1;
  }

  return { linked, unmatched, alreadyLinked };
}

/**
 * A returned machine names its true order — record that as fact.
 *
 * The old guess is kept and marked superseded rather than edited, so the
 * correction and the thing it corrected both remain readable.
 */
export async function confirmFromReturn(
  serial: string,
  orderId: string,
  orderItemId: string | null
): Promise<void> {
  const conn = await db();
  const now = new Date().toISOString();
  const live = await conn.get<{ id: number; order_id: string; confidence: string }>(
    `SELECT id, order_id, confidence FROM unit_order_link
      WHERE serial = ? AND platform = 'amazon' AND superseded_at IS NULL`,
    [serial]
  );
  // Already right, and already certain — nothing to record.
  if (live && live.order_id === orderId && live.confidence === "confirmed") return;

  if (live) {
    await conn.run("UPDATE unit_order_link SET superseded_at = ? WHERE id = ?", [now, live.id]);
  }
  await conn.run(
    `INSERT INTO unit_order_link
       (serial, platform, order_id, order_item_id, confidence, method, linked_at)
     VALUES (?, 'amazon', ?, ?, 'confirmed', 'return named the order', ?)`,
    [serial, orderId, orderItemId, now]
  );
}

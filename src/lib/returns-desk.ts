import { db } from "./db";
import { reasonInfo, type ReasonInfo } from "./return-reasons";

/**
 * The returns desk: a to-do list, and the way stock gets back on the shelf.
 *
 * The point of the whole thing is recovery. A returned machine has already cost
 * us the refund; every one that gets graded and re-shelved earns that back. So
 * the desk is built around the two actions that move money — **process the box**
 * and **refund the customer** — and shows nothing else as a task.
 *
 * A return is in exactly one of three places:
 *
 *   open      Amazon says it is coming. Nothing to do.
 *   received  Graded, serial issued, back in stock. Now owes a refund.
 *   closed    Refunded. Done.
 *
 * "Arrived" is deliberately not a state of its own. The worker is standing at
 * the bench with the box open — scanning it in and grading it are one action, so
 * splitting them would invent a step that does not exist on the floor.
 */

/**
 * How long this return has been waiting.
 *
 * **Not a deadline.** There was a countdown here and it was removed, because it
 * could not be honest. Amazon's refund clock runs from the day the box is
 * *delivered*, and that date arrives NULL from the connector — so the countdown
 * ran from when we first saw the return instead, which is 3–7 days earlier. A
 * box would read "2 days overdue" with five days still on it.
 *
 * False urgency is worse than none: people stop believing the number, and then
 * stop believing the ones that are real. And it was solving little — Amazon
 * refunds **70%** of returns itself before anybody opens the box, so the clock's
 * practical job was only ever ordering the bench.
 *
 * Age does that job honestly. Oldest first.
 */
export function daysWaiting(r: { requested_at: string }, now = new Date()): number {
  return Math.floor((now.getTime() - new Date(r.requested_at).getTime()) / 86_400_000);
}

/** Plain words for how long it has sat. Emphasis grows with age, not a deadline. */
export function waited(days: number): { text: string; tone: string } {
  if (days <= 0) return { text: "today", tone: "bg-slate-100 text-slate-600" };
  if (days === 1) return { text: "1 day", tone: "bg-slate-100 text-slate-600" };
  if (days < 7) return { text: `${days} days`, tone: "bg-slate-100 text-slate-600" };
  if (days < 21) return { text: `${days} days`, tone: "bg-amber-100 text-amber-900" };
  return { text: `${days} days`, tone: "bg-red-100 text-red-800" };
}

export interface DeskReturn {
  id: number;
  rma_id: string;
  order_id: string;
  tracking_id: string | null;
  item_name: string | null;
  model_number: string | null;
  quantity: number;
  reason: string | null;
  refund_amount: number | null;
  requested_at: string;
  status: string;
  refund_state: string;
  serial: string | null;
  received_at: string | null;
  /** What it sold for, from Amazon's ledger, when we can find the order line. */
  sold_for: number | null;
}

/**
 * Deliberately does not touch the `amazon` schema.
 *
 * That schema is Airbyte's and exists only on production Postgres; the local
 * SQLite sandbox has no such thing. A correlated subquery into it would make the
 * whole desk unopenable on a fresh install, and it would run a JSON scan per row
 * besides. What it sold for is fetched separately, for one return at a time,
 * and the desk works without it.
 */
const SELECT = `
  SELECT r.id, r.rma_id, r.order_id, r.tracking_id, r.item_name, r.model_number,
         r.quantity, r.reason, r.refund_amount, r.requested_at, r.status,
         r.refund_state, r.serial, r.received_at, NULL AS sold_for
    FROM return_requests r`;

/**
 * What this order actually paid us, from Amazon's ledger.
 *
 * Only asked for the one return being graded, never for a list. Returns null
 * rather than throwing when the ledger is not there — on the sandbox it never
 * is, and a missing sale price must not stop somebody putting stock back on the
 * shelf.
 */
export async function soldFor(orderId: string): Promise<number | null> {
  try {
    const conn = await db();
    const row = await conn.get<{ amount: number | null }>(
      `SELECT MAX((c->'ChargeAmount'->>'CurrencyAmount')::numeric) AS amount
         FROM amazon."ListFinancialEvents" fe,
              jsonb_array_elements(fe."ShipmentEventList") e,
              jsonb_array_elements(e->'ShipmentItemList') it,
              jsonb_array_elements(it->'ItemChargeList') c
        WHERE e->>'AmazonOrderId' = ? AND c->>'ChargeType' = 'Principal'`,
      [orderId]
    );
    return row?.amount === null || row?.amount === undefined ? null : Number(row.amount);
  } catch {
    return null;
  }
}

/**
 * Boxes on the bench, most urgent first.
 *
 * Oldest-first *is* most-urgent-first here, because every return gets the same
 * window from the moment we see it — so the one that has been waiting longest is
 * always the one closest to being late.
 */
export async function toProcess(limit = 400): Promise<DeskReturn[]> {
  const conn = await db();
  return conn.all<DeskReturn>(
    `${SELECT} WHERE r.status = 'open' ORDER BY r.requested_at ASC LIMIT ?`,
    [limit]
  );
}

/** Graded and back in stock; the customer is still owed their money. */
export async function toRefund(limit = 400): Promise<DeskReturn[]> {
  const conn = await db();
  return conn.all<DeskReturn>(
    `${SELECT} WHERE r.status = 'received' AND r.refund_state = 'pending'
      ORDER BY r.received_at ASC LIMIT ?`,
    [limit]
  );
}

export interface DeskCounts {
  toProcess: number;
  toRefund: number;
  /** Of those owed a refund, how many should carry a restocking fee. */
  toCharge: number;
  /** Money already refunded on boxes still unprocessed — what is at stake. */
  atStake: number;
  /** Waiting three weeks or more — the ones genuinely going stale. */
  stale: number;
}

/**
 * The numbers behind the badge.
 *
 * `atStake` is the one worth watching: refunds already paid out on machines
 * still sitting in boxes. That is money spent with nothing recovered yet, and it
 * is the whole argument for working the queue down.
 */
export async function deskCounts(): Promise<DeskCounts> {
  const conn = await db();
  const p = await conn.get<{ n: number; money: number }>(
    `SELECT COUNT(*) AS n, COALESCE(SUM(refund_amount), 0) AS money
       FROM return_requests WHERE status = 'open'`
  );
  const open = await conn.all<{ requested_at: string }>(
    "SELECT requested_at FROM return_requests WHERE status = 'open'"
  );
  const rows = await conn.all<{ reason: string | null }>(
    `SELECT reason FROM return_requests
      WHERE status = 'received' AND refund_state = 'pending'`
  );
  return {
    toProcess: Number(p?.n ?? 0),
    atStake: Number(p?.money ?? 0),
    toRefund: rows.length,
    toCharge: rows.filter((r) => reasonInfo(r.reason).restock).length,
    stale: open.filter((r) => daysWaiting(r) >= 21).length,
  };
}

/** One return, by id — for the processing screen. */
export async function getReturn(id: number): Promise<DeskReturn | undefined> {
  const conn = await db();
  return conn.get<DeskReturn>(`${SELECT} WHERE r.id = ?`, [id]);
}

/**
 * Find a waiting return from whatever the worker scanned.
 *
 * Tracking first because that is what is printed on the box, then the RMA, then
 * the order number off the packing slip. Several returns can share one tracking
 * number when an order came back in one carton, so this returns a list and the
 * worker picks — choosing automatically would close the wrong one silently.
 */
export async function findOpen(code: string): Promise<DeskReturn[]> {
  const c = code.trim();
  if (!c) return [];
  const conn = await db();
  return conn.all<DeskReturn>(
    `${SELECT}
      WHERE r.status = 'open'
        AND (UPPER(r.tracking_id) = UPPER(?) OR UPPER(r.rma_id) = UPPER(?)
             OR UPPER(r.order_id) = UPPER(?))
      ORDER BY r.requested_at ASC LIMIT 25`,
    [c, c, c]
  );
}

/** What the desk should do about this one, in plain words. */
export function advice(r: DeskReturn): ReasonInfo {
  return reasonInfo(r.reason);
}

/**
 * The four outcomes a worker can pick, and where each puts the machine.
 *
 * These are the states the rest of the system already uses — a returned machine
 * becomes an ordinary machine the moment it is graded, and is scanned, cleaned
 * and sold like any other. `TRASH` routes by model exactly as it does on the
 * floor today: a scrapped Magnifica to Sell-broken, a Specialista to Warranty.
 */
export const OUTCOMES = [
  { key: "CLEANED",     label: "Works, clean",   stage: "CLEANED",     condition: "REFURBISHED", blurb: "Straight back on the shelf." },
  { key: "NEW",         label: "Sealed, unused", stage: "NEW",         condition: "NEW",         blurb: "Never opened — back as new stock." },
  { key: "UNPROCESSED", label: "Needs testing",  stage: "UNPROCESSED", condition: "REFURBISHED", blurb: "Into the technician's queue." },
  { key: "TRASH",       label: "Broken",         stage: "TRASH",       condition: "REFURBISHED", blurb: "Pulled from stock, routed by model." },
] as const;

export type OutcomeKey = (typeof OUTCOMES)[number]["key"];

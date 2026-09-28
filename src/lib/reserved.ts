/* **No default warehouse in this file, on purpose.**
 *
 * Every function here took `warehouseId = 1`. A default that is right most of
 * the time is indistinguishable from a bug until the day it is wrong, and that
 * day arrived twice: the eBay page drew Groveland's reserved machines under a
 * New York header, and the stock screen showed an Arte Evo in New York as
 * reserved because a Groveland one was on an auction. Both times the data was
 * perfect and the screen was answering about the wrong building.
 *
 * The parameter is required now, so forgetting it fails the build instead of
 * quietly reporting Groveland.
 */
import { db } from "./db";

/**
 * Reserved for auction — one definition, read from everywhere.
 *
 * **A machine on auction is NOT moved to a new unit state.** It keeps the state
 * it already had (CLEANED, NEW, UNPROCESSED), and its reservation lives in the
 * `auction_listings` row beside it. "Reserved" is a *lens*, not a place.
 *
 * That is deliberate, and it is what makes a cancelled sale cheap. If listing
 * rewrote `units.state` to RESERVED, the state it came from would be gone — and
 * when the buyer cancels there is nothing to put it back to. Was it CLEANED, or
 * NEW, or still UNPROCESSED? The one copy of that answer was overwritten to
 * create the reservation. Keeping the reservation in its own row means the
 * machine's real state was never disturbed and a cancel is a single delete.
 *
 * It is also why Goflow cannot get confused: available is *computed* from
 * on-hand minus reserved, so the two can never drift. They are one row read
 * twice, not two counts kept in step.
 *
 * ### The lifecycle, and where stock actually leaves
 *
 * ```
 * auction goes live   → RESERVED   still on hand, unavailable to every other channel
 * somebody wins it    → RESERVED   still on hand — the buyer may yet cancel
 * the packer scans it → FULFILLED  it physically leaves; this is the decrement
 * buyer cancels first → available  the reservation is dropped, nothing to unwind
 * ```
 *
 * **Stock leaves when the machine ships, not when it sells** — the packer's scan
 * is the event, exactly as it already is for an Amazon order. A sale is a promise
 * and promises get broken; a scan is a machine going out of the door. Decrementing
 * on the sale would mean every cancelled auction needed an inventory correction,
 * and corrections are how counts drift.
 *
 * Between the sale and the scan the machine stays **reserved**, so nothing else
 * can take it while it waits to be packed.
 */

/** A machine is spoken for while its auction is live, and after it sells, until it ships. */
export const RESERVED_STATUSES = "('live','sold')";

/** In the building and therefore reservable — not merely cleaned. */
export const IN_BUILDING = "('UNPROCESSED','REPAIRED','CLEANED','NEW')";

/**
 * `NOT EXISTS` against the reservation, as a SQL fragment.
 *
 * Written once so no caller can accidentally count a machine that is already on
 * an auction. `alias` is the `units` alias in the surrounding query.
 */
export function notReserved(alias = "u"): string {
  return `NOT EXISTS (
    SELECT 1 FROM auction_listings a
     WHERE a.serial = ${alias}.serial AND a.status IN ${RESERVED_STATUSES}
  )`;
}

export type ReservedUnit = {
  id: number;
  serial: string;
  model_number: string;
  state: string;
  ebay_item_id: string;
  status: "live" | "sold";
  bid_count: number;
  current_price: number | null;
  started_at: string | null;
  ends_at: string | null;
};

/** Every machine currently spoken for by an auction, newest first. */
export async function reservedUnits(warehouseId: number): Promise<ReservedUnit[]> {
  const conn = await db();
  return conn.all<ReservedUnit>(
    `SELECT a.id, a.serial, a.model_number, u.state, a.ebay_item_id, a.status,
            a.bid_count, a.current_price, a.started_at, a.ends_at
       FROM auction_listings a
       JOIN units u ON u.serial = a.serial
      WHERE a.status IN ${RESERVED_STATUSES} AND u.warehouse_id = COALESCE(NULLIF(?,0), u.warehouse_id)
      ORDER BY a.started_at DESC`,
    [warehouseId]
  );
}

/** How many of each model are reserved, keyed by UPPERCASE model number. */
export async function reservedByModel(warehouseId: number): Promise<Map<string, { live: number; sold: number }>> {
  const conn = await db();
  const rows = await conn.all<{ model_number: string; status: string; n: number }>(
    `SELECT a.model_number, a.status, COUNT(*) AS n
       FROM auction_listings a JOIN units u ON u.serial = a.serial
      WHERE a.status IN ${RESERVED_STATUSES} AND u.warehouse_id = COALESCE(NULLIF(?,0), u.warehouse_id)
      GROUP BY a.model_number, a.status`,
    [warehouseId]
  );
  const out = new Map<string, { live: number; sold: number }>();
  for (const r of rows) {
    const key = r.model_number.toUpperCase();
    const cur = out.get(key) ?? { live: 0, sold: 0 };
    if (r.status === "sold") cur.sold += Number(r.n);
    else cur.live += Number(r.n);
    out.set(key, cur);
  }
  return out;
}

/**
 * On hand, reserved, and what is genuinely free to sell — per model.
 *
 * `available = onHand − reserved`, computed rather than stored, which is the
 * only way the two cannot disagree.
 */
export async function availabilityByModel(warehouseId: number): Promise<
  Map<string, { onHand: number; reserved: number; available: number }>
> {
  const conn = await db();
  const onHand = await conn.all<{ model_number: string; n: number }>(
    `SELECT model_number, COUNT(*) AS n FROM units
      WHERE track = 'main' AND state IN ${IN_BUILDING} AND warehouse_id = COALESCE(NULLIF(?,0), warehouse_id)
      GROUP BY model_number`,
    [warehouseId]
  );
  const reserved = await reservedByModel(warehouseId);
  const out = new Map<string, { onHand: number; reserved: number; available: number }>();
  for (const r of onHand) {
    const key = r.model_number.toUpperCase();
    const res = reserved.get(key);
    const held = (res?.live ?? 0) + (res?.sold ?? 0);
    const n = Number(r.n);
    out.set(key, { onHand: n, reserved: held, available: Math.max(0, n - held) });
  }
  /* A model can be fully reserved with nothing left on hand — it still belongs in
     the map, or its availability reads as "unknown" rather than "none". */
  for (const [key, res] of reserved) {
    if (!out.has(key)) out.set(key, { onHand: 0, reserved: res.live + res.sold, available: 0 });
  }
  return out;
}

/**
 * Machines an auction is holding **that could otherwise be sold** — reserved
 * *and* cleaned or new-in-box.
 *
 * `reservedByModel` counts every held machine whatever state it is in, which is
 * the right answer to "what is spoken for" and the wrong one to "what can I
 * sell". A reserved machine still sitting untested was never sellable, so
 * subtracting it from the sellable pile takes the same machine away twice.
 */
export async function sellableHeldByModel(warehouseId: number): Promise<Map<string, number>> {
  const conn = await db();
  const rows = await conn.all<{ model_number: string; n: number }>(
    `SELECT a.model_number, COUNT(*) AS n
       FROM auction_listings a JOIN units u ON u.serial = a.serial
      WHERE a.status IN ${RESERVED_STATUSES}
        AND u.warehouse_id = COALESCE(NULLIF(?,0), u.warehouse_id)
        AND u.state IN ('CLEANED','NEW')
      GROUP BY a.model_number`,
    [warehouseId]
  );
  const out = new Map<string, number>();
  for (const r of rows) out.set(r.model_number.toUpperCase(), Number(r.n));
  return out;
}

/**
 * On hand, reserved and free — counting **only machines that can actually ship**.
 *
 * `availabilityByModel` counts everything in the building, which is the right
 * answer to "how many do I own" and the wrong one to "how many can I sell". The
 * eBay page asked the second question and got the first, so a listing with 92
 * untested machines and nothing cleaned read "92 free" and could be switched on
 * — putting a machine up for sale that nobody had finished.
 *
 * `state` is the shelf the listing sells from: a used listing draws from
 * CLEANED, a new-in-box listing from NEW. The same rule the relister picks by,
 * so the number on the screen and the machine it would choose agree. A used
 * listing set to keep going past its cleaned machines (v97) also draws from
 * REPAIRED and then UNPROCESSED, so those two shelves can be asked for too.
 */
export async function sellableByModel(
  state: "CLEANED" | "NEW" | "REPAIRED" | "UNPROCESSED",
  warehouseId: number
): Promise<Map<string, { onHand: number; reserved: number; available: number }>> {
  const conn = await db();
  const rows = await conn.all<{ model_number: string; on_hand: number; held: number }>(
    `SELECT u.model_number,
            COUNT(*) AS on_hand,
            SUM(CASE WHEN a.serial IS NULL THEN 0 ELSE 1 END) AS held
       FROM units u
       LEFT JOIN auction_listings a
              ON a.serial = u.serial AND a.status IN ${RESERVED_STATUSES}
      WHERE u.track = 'main' AND u.warehouse_id = COALESCE(NULLIF(?,0), u.warehouse_id) AND u.state = ?
      GROUP BY u.model_number`,
    [warehouseId, state]
  );
  const out = new Map<string, { onHand: number; reserved: number; available: number }>();
  for (const r of rows) {
    const onHand = Number(r.on_hand);
    const reserved = Number(r.held);
    out.set(r.model_number.toUpperCase(), { onHand, reserved, available: Math.max(0, onHand - reserved) });
  }
  return out;
}

export type ShippedAuction = {
  id: number;
  /** The serial the auction reserved. A placeholder — see `shipped_serial`. */
  serial: string;
  model_number: string;
  ebay_item_id: string;
  shipped_at: string | null;
  tracking_number: string | null;
  sold_price: number | null;
  bid_count: number;
  /** The machine that actually went out, once attribution has named it. */
  shipped_serial: string | null;
  order_id: string | null;
};

/**
 * Auctions that sold and have left the building, newest first.
 *
 * These hold nothing. eBay confirmed the parcel is moving, the reservation
 * ended, and the machine itself went out on the packer's scan like any other
 * order. This is the record of what happened, not a queue of work.
 *
 * `shipped_serial` is the machine that physically shipped, which is usually not
 * the one the auction reserved — the packer takes whichever of that model is
 * finished. It is null until `attributeShippedAuctions` has matched it to a
 * scan, and stays null if no unclaimed scan was found that day, which is worth
 * seeing rather than hiding.
 */
export async function shippedAuctions(warehouseId: number, limit = 60): Promise<ShippedAuction[]> {
  const conn = await db();
  return conn.all<ShippedAuction>(
    `SELECT a.id, a.serial, a.model_number, a.ebay_item_id, a.shipped_at,
            a.tracking_number, a.sold_price, a.bid_count,
            l.serial AS shipped_serial, l.order_id
       FROM auction_listings a
       JOIN units u ON u.serial = a.serial
       LEFT JOIN unit_order_link l
              ON l.platform = 'ebay' AND l.superseded_at IS NULL
             AND l.order_item_id = a.ebay_item_id
      WHERE a.status = 'shipped' AND u.warehouse_id = COALESCE(NULLIF(?,0), u.warehouse_id)
      ORDER BY a.shipped_at DESC
      LIMIT ${Number(limit)}`,
    [warehouseId]
  );
}

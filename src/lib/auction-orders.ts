import { db, nowIso } from "./db";
import { getSellerOrders, type EbayOrder } from "./ebay";

/**
 * What happened to the machines that sold.
 *
 * The poller knows an auction ended and somebody won it. This is the next
 * question: did the buyer actually go through with it, and which order was it?
 *
 * Two things come out of one call to `GetOrders`:
 *
 * **1. The serial gets linked to the order.** Written to `unit_order_link`, the
 * same table Amazon's pairings live in, with `platform = 'ebay'`. An auction is
 * the one case where this link is *certain* rather than inferred: eBay forces
 * quantity 1, so one listing is one machine and the item id names it exactly.
 * It is recorded `confirmed`, not `inferred`, and it is added beside whatever is
 * already there rather than replacing anything.
 *
 * **2. A cancelled order puts the machine back.** This is the gap that mattered:
 * between winning and shipping, the machine is reserved and unsellable, and if
 * the buyer backs out nothing would otherwise tell us to free it.
 *
 * ### It will not "release" a machine that has already gone
 *
 * A cancellation only releases the reservation while the machine is **still in
 * the building**. Once the packer has scanned it out it has physically left, and
 * a cancellation after that is a *return* — it comes back through the returns
 * flow like any other, with `returned_at` set and a returns worker looking at it.
 * Freeing it here instead would invent a machine that is not on the shelf.
 *
 * That check is the whole reason this reads `units.state` before writing.
 */

export type OrderOutcome = {
  serial: string;
  itemId: string;
  action: "linked" | "released" | "no order yet" | "already linked" | "shipped already";
  detail: string;
};

/** eBay's cancel states that mean the sale is off. `NotApplicable` means it is fine. */
const CANCELLED = new Set([
  "CancelComplete",
  "CancelClosedWithRefund",
  "CancelClosedNoRefund",
  "CancelClosedUnknownRefund",
]);

/** Still in the building — a cancellation can free it. */
const IN_BUILDING = ["UNPROCESSED", "REPAIRED", "CLEANED", "NEW"];

export async function reconcileAuctionOrders(opts: { dryRun: boolean }): Promise<OrderOutcome[]> {
  const conn = await db();
  const out: OrderOutcome[] = [];

  const sold = await conn.all<{ id: number; serial: string; ebay_item_id: string; state: string }>(
    `SELECT a.id, a.serial, a.ebay_item_id, u.state
       FROM auction_listings a JOIN units u ON u.serial = a.serial
      WHERE a.status = 'sold' ORDER BY a.id`
  );
  if (sold.length === 0) return out;

  /* One call covers every sold auction — asking per machine would be a request
     each and hit the rate limit for no gain. 30 days comfortably covers the gap
     between an auction ending and a buyer paying or backing out. */
  let orders: EbayOrder[];
  try {
    orders = await getSellerOrders(30);
  } catch (e) {
    return sold.map((s) => ({
      serial: s.serial,
      itemId: s.ebay_item_id,
      action: "no order yet" as const,
      detail: e instanceof Error ? e.message : "eBay would not answer",
    }));
  }

  const byItem = new Map<string, EbayOrder>();
  for (const o of orders) for (const item of o.itemIds) byItem.set(item, o);

  for (const row of sold) {
    const order = byItem.get(row.ebay_item_id);
    if (!order) {
      /* Normal for a little while: the auction has ended but eBay has not opened
         the order yet, or the winner has not paid. The machine stays reserved. */
      out.push({ serial: row.serial, itemId: row.ebay_item_id, action: "no order yet", detail: "eBay has no order for this listing yet" });
      continue;
    }

    const cancelled = CANCELLED.has(order.cancelStatus) || order.status === "Cancelled";

    if (cancelled) {
      if (!IN_BUILDING.includes(row.state)) {
        /* It has already shipped. A cancellation now is a return, and returns
           come back through the returns flow with somebody looking at the
           machine — not by quietly adding one to the count. */
        out.push({
          serial: row.serial,
          itemId: row.ebay_item_id,
          action: "shipped already",
          detail: `order ${order.orderId} was cancelled, but this machine has already left — handle it as a return`,
        });
        continue;
      }
      if (!opts.dryRun) {
        await conn.run(
          "UPDATE auction_listings SET status = 'cancelled', ended_at = ? WHERE id = ? AND status = 'sold'",
          [nowIso(), row.id]
        );
      }
      out.push({
        serial: row.serial,
        itemId: row.ebay_item_id,
        action: "released",
        detail: `order ${order.orderId} cancelled — back in stock as ${row.state}`,
      });
      continue;
    }

    const existing = await conn.get<{ id: number }>(
      "SELECT id FROM unit_order_link WHERE serial = ? AND platform = 'ebay' AND order_id = ? AND superseded_at IS NULL",
      [row.serial, order.orderId]
    );
    if (existing) {
      out.push({ serial: row.serial, itemId: row.ebay_item_id, action: "already linked", detail: `order ${order.orderId}` });
      continue;
    }

    if (!opts.dryRun) {
      /* `confirmed`, not `inferred`: eBay forces quantity 1 on an auction, so the
         item id names exactly one machine. Added beside anything already there. */
      await conn.run(
        `INSERT INTO unit_order_link (serial, platform, order_id, order_item_id, confidence, method, linked_at)
         VALUES (?, 'ebay', ?, ?, 'confirmed', 'ebay-auction-item-id', ?)`,
        [row.serial, order.orderId, row.ebay_item_id, nowIso()]
      );
    }
    out.push({ serial: row.serial, itemId: row.ebay_item_id, action: "linked", detail: `order ${order.orderId}` });
  }

  return out;
}

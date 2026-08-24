/* scope-ok: eBay is Groveland-only (WAREHOUSES.md §7). Every machine reachable
   from an auction row is Groveland's, so there is no second building here. */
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
  action: "linked" | "released" | "no order yet" | "already linked" | "shipped already" | "shipped" | "failed";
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

  const sold = await conn.all<{ id: number; serial: string; ebay_item_id: string; state: string; started_at: string | null }>(
    `SELECT a.id, a.serial, a.ebay_item_id, u.state, a.started_at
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

  /* An item id does NOT identify one sale. A fixed-price listing sells over and
     over under a single id — across 30 days of this account's orders, 71 orders
     covered only 62 listings, and 9 ids appeared under two different orders.

     Our relisted auctions are genuinely one-to-one (eBay forces quantity 1 and a
     relist mints a fresh id), but matching on the id alone would still be one
     stray fixed-price listing away from linking a machine to a stranger's order —
     or, far worse, reading somebody else's cancellation and putting a machine
     that really did sell back on the shelf.

     So a candidate must also have been created AFTER the auction went up, and
     the earliest such order wins. */
  const byItem = new Map<string, EbayOrder[]>();
  for (const o of orders) {
    for (const item of o.itemIds) {
      const list = byItem.get(item) ?? [];
      list.push(o);
      byItem.set(item, list);
    }
  }
  const matchFor = (itemId: string, startedAt: string | null): EbayOrder | undefined => {
    const candidates = (byItem.get(itemId) ?? []).filter(
      (o) => !startedAt || !o.createdAt || o.createdAt >= startedAt
    );
    return candidates.sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0];
  };

  for (const row of sold) {
   /* **One machine's problem stays one machine's problem.**
      This loop used to run bare, so a single failing row threw out of the whole
      function and every machine behind it went unprocessed. That is exactly how
      one stale order number stopped thirteen machines being released for three
      days. A row that cannot be handled is reported and stepped over. */
   try {
    const order = matchFor(row.ebay_item_id, row.started_at);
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

    /* **Ask the question the database asks.** The unique index is
       `(serial, platform) WHERE superseded_at IS NULL` — one live link per
       machine per platform, whatever the order number. Matching on the order id
       as well asked something narrower, so when eBay changed its order-number
       format on 21 Aug 2026 (`287531390420-10084359404711` became
       `19-15046-89849`) the check found nothing, the insert hit the index, and
       the exception took the whole run with it. Machines are processed oldest
       first, so the two already-linked ones sat at the front and the thirteen
       behind them were never reached — for three days. */
    const existing = await conn.get<{ id: number }>(
      "SELECT id FROM unit_order_link WHERE serial = ? AND platform = 'ebay' AND superseded_at IS NULL",
      [row.serial]
    );
    if (!existing && !opts.dryRun) {
      /* `confirmed`, not `inferred`: eBay forces quantity 1 on an auction, so the
         item id names exactly one machine. Added beside anything already there. */
      await conn.run(
        `INSERT INTO unit_order_link (serial, platform, order_id, order_item_id, confidence, method, linked_at)
         VALUES (?, 'ebay', ?, ?, 'confirmed', 'ebay-auction-item-id', ?)`,
        [row.serial, order.orderId, row.ebay_item_id, nowIso()]
      );
    }

    /* ------------------------------------------------------------------
     * SHIPPED — the sale is over and the machine is released.
     *
     * eBay setting `ShippedTime` means the label was used and the parcel is
     * moving. That is the end of the sale, and holding stock past it is holding
     * stock for goods that are gone.
     *
     * **It deliberately does not care which serial left.** The packer ships
     * whichever machine of the model is finished, which is almost never the one
     * the auction named. Insisting the two agree is what left fifteen machines
     * reserved. One serial is one machine of that model and they are
     * interchangeable — the same rule the client-sale swap has always run on.
     *
     * The machine's own state is untouched. A machine leaves stock when somebody
     * scans it out, because that is the only moment anyone actually saw it go.
     * This ends the reservation; the scan ends the machine.
     * ---------------------------------------------------------------- */
    if (order.shippedTime) {
      if (!opts.dryRun) {
        await conn.run(
          `UPDATE auction_listings
             SET status = 'shipped', shipped_at = ?, tracking_number = ?
           WHERE id = ? AND status = 'sold'`,
          [order.shippedTime, order.trackingNumber || null, row.id]
        );
      }
      out.push({
        serial: row.serial,
        itemId: row.ebay_item_id,
        action: "shipped",
        detail:
          `order ${order.orderId} shipped ${order.shippedTime.slice(0, 10)}` +
          (order.trackingNumber ? ` · ${order.trackingNumber}` : "") +
          ` — ${row.serial} is no longer reserved`,
      });
      continue;
    }

    out.push(
      existing
        ? { serial: row.serial, itemId: row.ebay_item_id, action: "already linked", detail: `order ${order.orderId}` }
        : { serial: row.serial, itemId: row.ebay_item_id, action: "linked", detail: `order ${order.orderId}` }
    );
   } catch (e) {
    out.push({
      serial: row.serial,
      itemId: row.ebay_item_id,
      action: "failed",
      detail: e instanceof Error ? e.message : "could not be reconciled",
    });
   }
  }

  return out;
}

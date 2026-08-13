import { db, nowIso } from "./db";
import { getItemState } from "./ebay";

/**
 * Watch the live auctions and close the ones that have ended.
 *
 * The relister puts machines up; this is what notices anything happened. It
 * reads bids while an auction runs and settles it when it ends.
 *
 * **Sold and unsold are told apart by `QuantitySold`, not by the listing being
 * over.** An auction that nobody bid on ends `Completed` exactly like one that
 * sold for £400. Reading the status alone would mark dud auctions as sold and
 * quietly delete real machines from stock.
 *
 * **A sale does NOT mark the machine shipped.** It is sold but still on the
 * shelf, waiting to be packed; the packer's scan is what moves it to FULFILLED,
 * exactly as it does for an Amazon order. What the sale does is keep the machine
 * *reserved* — the row stays, with `status='sold'`, so nothing else can take it.
 *
 * **An unsold auction releases the machine completely.** The row closes, the
 * unit is free, and the relister may put it up again tonight — which is the
 * owner's whole strategy: most auctions end with no buyer, and that is normal.
 */

export type PollOutcome = {
  serial: string;
  itemId: string;
  action: "still running" | "sold" | "unsold" | "unreadable";
  detail: string;
};

type LiveRow = {
  id: number;
  serial: string;
  model_number: string;
  ebay_item_id: string;
  bid_count: number;
};

export async function pollAuctions(opts: { dryRun: boolean }): Promise<PollOutcome[]> {
  const conn = await db();
  const out: PollOutcome[] = [];

  const live = await conn.all<LiveRow>(
    "SELECT id, serial, model_number, ebay_item_id, bid_count FROM auction_listings WHERE status = 'live' ORDER BY id"
  );

  for (const row of live) {
    /* A reservation still waiting for its listing id. The relister is mid-flight
       or died between reserving and calling eBay; either way there is nothing to
       ask eBay about yet. */
    if (row.ebay_item_id.startsWith("PENDING-")) {
      out.push({ serial: row.serial, itemId: row.ebay_item_id, action: "still running", detail: "reserved, not yet listed" });
      continue;
    }

    let state;
    try {
      state = await getItemState(row.ebay_item_id);
    } catch (e) {
      out.push({ serial: row.serial, itemId: row.ebay_item_id, action: "unreadable", detail: e instanceof Error ? e.message : "network error" });
      continue;
    }

    if (!state.ok) {
      /* Left alone on purpose. A machine stays reserved while we cannot see its
         auction — releasing it on a failed read is how a live auction ends up
         with its machine sold to somebody else. */
      out.push({ serial: row.serial, itemId: row.ebay_item_id, action: "unreadable", detail: state.error ?? "eBay would not say" });
      continue;
    }

    if (!state.ended) {
      const bids = state.bidCount > 0 ? `${state.bidCount} bid${state.bidCount === 1 ? "" : "s"}` : "no bids yet";
      if (!opts.dryRun) {
        await conn.run(
          "UPDATE auction_listings SET bid_count = ?, current_price = ?, ends_at = ? WHERE id = ?",
          [state.bidCount, state.price, state.endsAt, row.id]
        );
      }
      out.push({ serial: row.serial, itemId: row.ebay_item_id, action: "still running", detail: `${bids}${state.price ? ` · $${state.price}` : ""}` });
      continue;
    }

    if (state.sold) {
      if (!opts.dryRun) {
        await conn.run(
          `UPDATE auction_listings
             SET status = 'sold', bid_count = ?, current_price = ?, sold_price = ?, ended_at = ?
           WHERE id = ?`,
          [state.bidCount, state.price, state.price, nowIso(), row.id]
        );
      }
      out.push({ serial: row.serial, itemId: row.ebay_item_id, action: "sold", detail: `$${state.price ?? "?"} · stays reserved until the packer scans it out` });
      continue;
    }

    if (!opts.dryRun) {
      await conn.run(
        "UPDATE auction_listings SET status = 'unsold', bid_count = ?, ended_at = ? WHERE id = ?",
        [state.bidCount, nowIso(), row.id]
      );
    }
    out.push({ serial: row.serial, itemId: row.ebay_item_id, action: "unsold", detail: "released — the relister may put it up again" });
  }

  return out;
}

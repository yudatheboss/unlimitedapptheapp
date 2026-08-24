/* scope-ok: eBay is Groveland-only (WAREHOUSES.md §7). Every machine reachable
   from an auction row is Groveland's, so there is no second building here. */
import { db, nowIso, BUSINESS_TZ } from "./db";

/**
 * Which machine actually went out against an eBay sale.
 *
 * **The auction names one machine; a different one ships.** The relister
 * reserves a machine the moment a listing opens, but the packer takes whichever
 * of that model is finished and to hand. Both are correct — one serial is one
 * machine of that model and they are interchangeable — so the reserved serial is
 * a placeholder, not a promise about which box leaves the building.
 *
 * The count has never needed this. A machine leaves stock when the packer scans
 * it out, and that already happens for every outbound parcel whatever channel
 * it sold on. Verified 24 Aug 2026: every one of the four eBay shipments had a
 * matching `FULFILLED` scan of the same model on the same day.
 *
 * What was missing is the **attribution** — which serial went to which buyer.
 * Without it there is no way to answer "we shipped this one, where did it go",
 * and no way to notice the day a parcel leaves without anyone scanning it.
 *
 * ### How the match is made
 *
 * Auctions end at 8:30pm and ship the next business day, so eBay's `ShippedTime`
 * and the packer's scan fall on the same calendar day in New York. That day plus
 * the model is enough: take the earliest `FULFILLED` scan of that model on that
 * day which no other order has already claimed.
 *
 * **A day with no unclaimed scan is reported, never guessed.** That is the case
 * worth seeing — a parcel that left without being scanned means stock is
 * overstated by one, and silently picking some other machine would hide exactly
 * the problem this exists to surface.
 *
 * ### The old link is superseded, not overwritten
 *
 * The reserved serial may already carry a link from when the order was first
 * seen. That row stays and is marked `superseded_at`; the new one is added
 * beside it. A correction has to be comparable against what it corrected.
 */

export type Attribution = {
  itemId: string;
  model: string;
  orderId: string;
  /** The serial the auction had reserved — a placeholder, not what shipped. */
  reservedSerial: string;
  action: "attributed" | "already attributed" | "no scan that day" | "no order";
  detail: string;
};

/** The business day of a stored UTC timestamp, in New York. */
function businessDay(col: string): string {
  return process.env.DATABASE_URL
    ? `to_char((${col})::timestamptz AT TIME ZONE '${BUSINESS_TZ}', 'YYYY-MM-DD')`
    : `date(${col}, 'localtime')`;
}

export async function attributeShippedAuctions(opts: { dryRun: boolean }): Promise<Attribution[]> {
  const conn = await db();
  const out: Attribution[] = [];

  /* Only auctions eBay has confirmed shipped, and only those whose reserved
     machine is still sitting here — if that serial itself was scanned out, the
     packer took the very machine the auction named and there is nothing to
     correct. */
  const shipped = await conn.all<{
    id: number; serial: string; model_number: string; ebay_item_id: string; shipped_at: string;
  }>(
    `SELECT a.id, a.serial, a.model_number, a.ebay_item_id, a.shipped_at
       FROM auction_listings a JOIN units u ON u.serial = a.serial
      WHERE a.status = 'shipped' AND a.shipped_at IS NOT NULL
        AND u.state IN ('UNPROCESSED','REPAIRED','CLEANED','NEW')
      ORDER BY a.shipped_at`
  );
  if (shipped.length === 0) return out;

  for (const row of shipped) {
    try {
      /* The order this sale belongs to, as recorded when it was linked.
         **Superseded rows count here.** Once this has run, the placeholder on
         the reserved serial is retired — reading only live rows made the second
         run unable to find the order at all and report "no order" on work it had
         itself just completed. The retired row is still the honest record of
         which order this auction was. */
      const link = await conn.get<{ order_id: string }>(
        `SELECT order_id FROM unit_order_link
          WHERE serial = ? AND platform = 'ebay'
          ORDER BY id DESC`,
        [row.serial]
      );
      if (!link) {
        out.push({
          itemId: row.ebay_item_id, model: row.model_number, orderId: "",
          reservedSerial: row.serial, action: "no order",
          detail: "shipped, but no eBay order is linked to it yet",
        });
        continue;
      }

      /* Already done? The order will be sitting on some OTHER serial. */
      const done = await conn.get<{ serial: string }>(
        `SELECT serial FROM unit_order_link
          WHERE platform = 'ebay' AND order_id = ? AND serial <> ? AND superseded_at IS NULL`,
        [link.order_id, row.serial]
      );
      if (done) {
        out.push({
          itemId: row.ebay_item_id, model: row.model_number, orderId: link.order_id,
          reservedSerial: row.serial, action: "already attributed",
          detail: `order ${link.order_id} is on ${done.serial}`,
        });
        continue;
      }

      /* The earliest machine of this model scanned out that day which nothing
         else has claimed. `bookkeeping = 0` because a swap row is a note about
         paperwork, not a parcel leaving. */
      const cand = await conn.get<{ serial: string; scanned_at: string }>(
        `SELECT s.serial, s.scanned_at
           FROM scans s JOIN units u ON u.serial = s.serial
          WHERE s.to_state = 'FULFILLED' AND s.accepted = 1 AND s.bookkeeping = 0
            AND u.model_number = ?
            AND ${businessDay("s.scanned_at")} = ${businessDay("?")}
            AND NOT EXISTS (
              SELECT 1 FROM unit_order_link l
               WHERE l.serial = s.serial AND l.superseded_at IS NULL)
          ORDER BY s.scanned_at LIMIT 1`,
        [row.model_number, row.shipped_at]
      );

      if (!cand) {
        /* Deliberately loud. Either the parcel went out without a scan, in which
           case the count is one too high, or the scan landed on another day. */
        out.push({
          itemId: row.ebay_item_id, model: row.model_number, orderId: link.order_id,
          reservedSerial: row.serial, action: "no scan that day",
          detail:
            `eBay shipped a ${row.model_number} on ${row.shipped_at.slice(0, 10)} but no ` +
            `unclaimed ${row.model_number} was scanned out that day — check nothing left unscanned`,
        });
        continue;
      }

      if (!opts.dryRun) {
        /* The placeholder is retired, not deleted. */
        await conn.run(
          `UPDATE unit_order_link SET superseded_at = ?
            WHERE serial = ? AND platform = 'ebay' AND order_id = ? AND superseded_at IS NULL`,
          [nowIso(), row.serial, link.order_id]
        );
        await conn.run(
          `INSERT INTO unit_order_link
             (serial, platform, order_id, order_item_id, confidence, method, linked_at)
           VALUES (?, 'ebay', ?, ?, 'confirmed', 'ebay-shipment-day-match', ?)`,
          [cand.serial, link.order_id, row.ebay_item_id, nowIso()]
        );
      }

      out.push({
        itemId: row.ebay_item_id, model: row.model_number, orderId: link.order_id,
        reservedSerial: row.serial, action: "attributed",
        detail: `order ${link.order_id} shipped as ${cand.serial} (scanned ${cand.scanned_at.slice(0, 16)})`,
      });
    } catch (e) {
      out.push({
        itemId: row.ebay_item_id, model: row.model_number, orderId: "",
        reservedSerial: row.serial, action: "no order",
        detail: e instanceof Error ? e.message : "could not be attributed",
      });
    }
  }

  return out;
}

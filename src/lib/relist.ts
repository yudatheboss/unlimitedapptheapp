import { db, nowIso } from "./db";
import { relistItem, promoteListing } from "./ebay";

/**
 * The relister. One job: keep each slot's target number of auctions running,
 * and never list a machine that is already spoken for.
 *
 * **It maintains a target rather than following a clock.** "Opera, two running"
 * is the instruction; when one ends the count drops to one and the next run puts
 * it back. That is the same behaviour as relisting the moment an auction
 * finishes, but it self-heals: a missed run, a failed call or a machine sold
 * elsewhere all correct themselves on the next pass instead of leaving a gap
 * nobody notices until the evening's takings are short.
 *
 * **A machine is reserved before eBay is called, not after.** The reservation row
 * goes in first with a placeholder id, then the listing is created, then the row
 * is filled in. If eBay refuses, the row is removed and the machine is free
 * again. Doing it the other way round would leave a live auction against a
 * machine nothing had reserved — and that machine could then sell on Amazon.
 *
 * The unique index on `serial WHERE status='live'` is the backstop under all of
 * this: two runners racing cannot reserve the same machine, whatever the code
 * above them believes.
 */

export type SlotRow = {
  id: number;
  model_number: string;
  label: string;
  ebay_item_id: string;
  start_price: number | null;
  duration_days: number;
  running: number;
  start_time: string;
  every_days: number;
  min_stock: number;
  promo_campaign_id: string | null;
  promo_percent: number | null;
  active: number;
};

export type RunOutcome = {
  slot: string;
  action: "listed" | "would list" | "at target" | "blocked: stock" | "blocked: no machine" | "failed" | "no price";
  detail: string;
  /* Set when the listing went up but the ad did not. Deliberately NOT a failure:
     the auction is live and selling, it is simply not promoted, and rolling the
     listing back over an ad would be worse than the problem. */
  promoWarning?: string;
};

/** What a slot may draw on: in the building, not merely cleaned. */
const IN_BUILDING = "('UNPROCESSED','REPAIRED','CLEANED','NEW')";

export async function runRelister(opts: { dryRun: boolean; onlySlotId?: number }): Promise<RunOutcome[]> {
  const conn = await db();
  const out: RunOutcome[] = [];

  const slots = opts.onlySlotId
    ? await conn.all<SlotRow>("SELECT * FROM auction_slots WHERE id = ?", [opts.onlySlotId])
    : await conn.all<SlotRow>("SELECT * FROM auction_slots WHERE active = 1 ORDER BY start_time, label");

  for (const slot of slots) {
    const live = await conn.get<{ n: number }>(
      "SELECT COUNT(*) AS n FROM auction_listings WHERE status = 'live' AND model_number = ?",
      [slot.model_number]
    );
    const liveCount = Number(live?.n ?? 0);

    /* A manual relist is a deliberate act — it lists one, target or not. That is
       the whole point of the button: the owner deciding to sell a machine the
       automatic rules would hold back. */
    if (!opts.onlySlotId && liveCount >= slot.running) {
      out.push({ slot: slot.label, action: "at target", detail: `${liveCount} of ${slot.running} live` });
      continue;
    }

    const stock = await conn.get<{ n: number }>(
      `SELECT COUNT(*) AS n FROM units WHERE model_number = ? AND track = 'main' AND state IN ${IN_BUILDING}`,
      [slot.model_number]
    );
    const inBuilding = Number(stock?.n ?? 0);
    if (!opts.onlySlotId && inBuilding < slot.min_stock) {
      out.push({ slot: slot.label, action: "blocked: stock", detail: `${inBuilding} in the building, minimum ${slot.min_stock}` });
      continue;
    }

    if (slot.start_price == null || slot.start_price <= 0) {
      out.push({ slot: slot.label, action: "no price", detail: "the slot has no start price" });
      continue;
    }

    /* Oldest first, and never one already on a live auction. FIFO matters here
       for the same reason it does on a client pallet: the machine that has sat
       longest is the one to move. */
    const machine = await conn.get<{ serial: string }>(
      `SELECT u.serial FROM units u
        WHERE u.model_number = ? AND u.track = 'main' AND u.state IN ${IN_BUILDING}
          AND NOT EXISTS (SELECT 1 FROM auction_listings a WHERE a.serial = u.serial AND a.status = 'live')
        ORDER BY u.created_at LIMIT 1`,
      [slot.model_number]
    );
    if (!machine) {
      out.push({ slot: slot.label, action: "blocked: no machine", detail: "every one of these is already on an auction" });
      continue;
    }

    if (opts.dryRun) {
      out.push({
        slot: slot.label,
        action: "would list",
        detail:
          `${machine.serial} · relist ${slot.ebay_item_id} · ${slot.duration_days}d · $${slot.start_price} · SKU UVG-${slot.model_number}` +
          (slot.promo_campaign_id && slot.promo_percent
            ? ` · promote at ${slot.promo_percent}%`
            : " · no promotion"),
      });
      continue;
    }

    // --- reserve first, so the machine cannot be sold from under the listing ---
    const pending = `PENDING-${slot.id}-${Date.now()}`;
    try {
      await conn.run(
        `INSERT INTO auction_listings (serial, model_number, ebay_item_id, relisted_from, started_at, status, created_at)
         VALUES (?,?,?,?,?, 'live', ?)`,
        [machine.serial, slot.model_number, pending, slot.ebay_item_id, nowIso(), nowIso()]
      );
    } catch {
      /* The unique index refused it: something reserved this machine between the
         select above and here. Another runner, most likely. Leave it alone. */
      out.push({ slot: slot.label, action: "blocked: no machine", detail: `${machine.serial} was reserved by something else` });
      continue;
    }

    const res = await relistItem({
      itemId: slot.ebay_item_id,
      durationDays: slot.duration_days,
      startPrice: slot.start_price,
      sku: `UVG-${slot.model_number}`,
    });

    if (!res.ok) {
      // eBay said no, so the machine was never really spoken for. Release it.
      await conn.run("DELETE FROM auction_listings WHERE ebay_item_id = ?", [pending]);
      out.push({ slot: slot.label, action: "failed", detail: res.error });
      continue;
    }

    await conn.run(
      "UPDATE auction_listings SET ebay_item_id = ?, ends_at = ? WHERE ebay_item_id = ?",
      [res.itemId, res.endsAt, pending]
    );
    /* The slot now points at the new listing, which is what the next relist will
       be built from. eBay issues a new id every run; relisted_from keeps the
       chain walkable. */
    await conn.run("UPDATE auction_slots SET ebay_item_id = ? WHERE id = ?", [res.itemId, slot.id]);

    /* The ad does NOT survive a relist — the new item id is not in the campaign,
       and nothing errors, the listing simply gets less traffic. So it is added
       every time. A failure here is reported, never rolled back: an auction that
       is live but unpromoted is worth far more than no auction. */
    let promoWarning: string | undefined;
    if (slot.promo_campaign_id && slot.promo_percent) {
      const promo = await promoteListing({
        campaignId: slot.promo_campaign_id,
        itemId: res.itemId,
        bidPercentage: slot.promo_percent,
      });
      if (!promo.ok) promoWarning = `listed, but not promoted: ${promo.error}`;
    }

    out.push({
      slot: slot.label,
      action: "listed",
      detail:
        `${machine.serial} → item ${res.itemId}` +
        (slot.promo_campaign_id && slot.promo_percent && !promoWarning ? ` · promoted ${slot.promo_percent}%` : "") +
        (res.warning ? ` (eBay noted: ${res.warning})` : ""),
      promoWarning,
    });
  }

  return out;
}

import { db, nowIso, BUSINESS_TZ } from "./db";
import { relistItem, promoteListing, endItem } from "./ebay";
import { IN_BUILDING, notReserved } from "./reserved";
import { EBAY_WAREHOUSE_ID } from "./warehouse";

/**
 * The relister. One job: keep each slot's target number of auctions running,
 * and never list a machine that is already spoken for.
 *
 * **It maintains a target rather than following a clock.** "Opera, one running"
 * is the instruction; when it ends the count drops to zero and the next run puts
 * it back. That is the same behaviour as relisting the moment an auction
 * finishes, but it self-heals: a missed run, a failed call or a machine sold
 * elsewhere all correct themselves on the next pass instead of leaving a gap
 * nobody notices until the evening's takings are short.
 *
 * That target is always one, because a slot owns one eBay listing and a listing
 * cannot be live twice. Two auctions of a model at once is two slots — which is
 * what "with box" and "no box" already are.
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
 *
 * **Nothing lists outside its scheduled hour.** An auction ends at the clock
 * time it began, so a relist at 2am is an auction ending at 2am — in front of
 * nobody. The runner therefore only acts inside a short window after each slot's
 * `start_time`, in New York, and does nothing the rest of the day however often
 * it is called.
 */

/* eBay is Groveland's, by decision. New York is a fulfilment centre and does not
   auction, so a New York machine can never be drawn onto an auction and the
   auction tables need no warehouse column that somebody would later misread.

   The number now comes from `warehouse.ts`, because pinning it *here* only ever
   bound the runner. The eBay page had its own idea and showed Groveland's
   listings under a New York header. One constant, one rule, both sides. */
const GROVELAND = EBAY_WAREHOUSE_ID;

/** Minutes after `start_time` during which a slot may go up. Comfortably wider
 *  than the cron's 15-minute cadence, so a slow run does not miss its evening. */
const WINDOW_MINUTES = 25;

/** Minutes after `start_time` during which a slot that has NOTHING live may
 *  still go up. Three hours: late enough to cover an auction that ran its full
 *  time with bids and ended after the window, early enough that a 7:15pm slot
 *  can never become a 2am auction. */
const CATCH_UP_MINUTES = 180;

/**
 * How close to its finish an auction must be before the runner will stop it
 * early to hold the slot's hour. Wide enough to cover several nights of drift,
 * and nowhere near the ~24 hours a freshly listed auction has left, so this can
 * never reach one that has only just gone up.
 */
const ENDING_SOON_MINUTES = 90;

/**
 * The SKU a listing carries — **the LISTING's condition, then the model.**
 *
 * This is the same rule Goflow computes its own item numbers from (`GOFLOW.md`
 * §2): a sealed machine is `NEW-`, a refurbished one is `UVG-`. It has to match,
 * because the SKU is how an eBay order finds the product it belongs to. Send
 * `UVG-` for a sealed machine and the order resolves to the refurbished product
 * — wrong price, wrong count, on the wrong line.
 *
 * It follows the listing rather than the machine on purpose. An eBay listing
 * describes a condition — its title, photos and description are a refurbished
 * machine or a sealed one — and that is what the buyer is buying. Reading it off
 * whichever machine the runner reached for meant one listing could send `UVG-`
 * one evening and `NEW-` the next, filing its own sales against two products.
 *
 * Every listing today is `UVG`, which is why that is the default.
 */
function skuFor(conditionCode: string | null, model: string): string {
  return `${conditionCode === "NEW" ? "NEW" : "UVG"}-${model}`;
}

/** "HH:MM" and "YYYY-MM-DD" in New York, whatever the server thinks it is. */
function nowInNewYork(): { hhmm: string; date: string; minutes: number } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: BUSINESS_TZ,
    hour12: false,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).formatToParts(new Date());
  const g = (t: string) => parts.find((p) => p.type === t)?.value ?? "00";
  const hh = g("hour") === "24" ? "00" : g("hour");
  return {
    hhmm: `${hh}:${g("minute")}`,
    date: `${g("year")}-${g("month")}-${g("day")}`,
    minutes: Number(hh) * 60 + Number(g("minute")),
  };
}

const toMinutes = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
};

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
  relist_today: string | null;
  /** "UVG" or "NEW" — what this LISTING sells, not what a machine happens to be. */
  condition_code: string | null;
  /** v97 — 1: a used listing keeps going past cleaned stock, tested then untested. */
  sell_uncleaned: number;
  active: number;
};

/**
 * The shelves a listing may draw a machine from, in the order it tries them.
 *
 * A new-in-box listing sells sealed machines and nothing else: a sealed machine
 * is never sold as used, and a used one never as sealed. A used listing sells
 * cleaned machines, and **only if the owner has switched it on for that
 * listing**, tested machines next and untested after those. Owner, 28 Sep 2026:
 * *"keep them going until the unclean stock runs out... if there's no stock at
 * all it shouldn't work."* He chose to include untested.
 *
 * Exported because the switch on the eBay page has to ask the same question
 * the runner does, or the page says a listing can go up when it cannot.
 */
export function shelvesFor(slot: { condition_code: string | null; sell_uncleaned?: number | null }): string[] {
  if (slot.condition_code === "NEW") return ["NEW"];
  return slot.sell_uncleaned === 1 ? ["CLEANED", "REPAIRED", "UNPROCESSED"] : ["CLEANED"];
}

export type RunOutcome = {
  slot: string;
  action:
    | "listed"
    | "would list"
    | "at target"
    | "not its hour"
    | "blocked: stock"
    | "blocked: no machine"
    /* The listing was on with nothing to sell, so the runner turned it off. */
    | "switched off: no machine"
    | "failed"
    | "no price";
  detail: string;
  /* Set when the listing went up but the ad did not. Deliberately NOT a failure:
     the auction is live and selling, it is simply not promoted, and rolling the
     listing back over an ad would be worse than the problem. */
  promoWarning?: string;
};


export async function runRelister(opts: {
  dryRun: boolean;
  onlySlotId?: number;
  /** Dry runs only — see what tonight would do without waiting for tonight. */
  ignoreClock?: boolean;
}): Promise<RunOutcome[]> {
  const conn = await db();
  const out: RunOutcome[] = [];

  const slots = opts.onlySlotId
    ? await conn.all<SlotRow>("SELECT * FROM auction_slots WHERE id = ?", [opts.onlySlotId])
    : await conn.all<SlotRow>("SELECT * FROM auction_slots WHERE active = 1 ORDER BY start_time, label");

  const ny = nowInNewYork();

  /* Machines already spoken for *by this run*.
     A live run does not need this — each slot writes its reservation before the
     next one looks, so the database already answers correctly. A dry run writes
     nothing, so without it the same machine is offered to two slots and the
     preview reads as though one serial were being listed twice. It is not, but a
     preview that looks like a double-listing is worse than no preview.
     Two slots on one model is normal here: boxed and unboxed are separate
     listings of the same machine. */
  const claimed = new Set<string>();

  for (const slot of slots) {
    /* The clock comes first. Everything below is about whether a slot *should*
       list; this is about whether it may list *now*. `ignoreClock` exists only
       for the dry run on the page, so somebody can see what tonight will do
       without waiting until tonight. */
    if (!opts.ignoreClock) {
      const due = toMinutes(slot.start_time);
      const since = ny.minutes - due;
      /* **A slot with nothing live may catch up late; a slot holding an
         auction may not.** The 25-minute window exists so the runner never
         ends a live auction at some random hour to tidy a schedule. But a
         slot that has nothing running at all is not tidying anything: it is
         dark, and the only question is whether an auction ending an hour late
         tomorrow is worse than no auction tonight. It is not.

         Owner, 19 Sep 2026: *"We have to have two sales minimum per day."*
         The 8:50pm Airwrap had 7 bids, so the runner rightly let it run its
         full time; it ended at 9:10, five minutes before the window shut, the
         poll had not yet marked it ended, and by the next pass the window was
         closed. Sold, and then dark for a day.

         So: inside the window, everything below applies as before. Past the
         window but within CATCH_UP_MINUTES, only a slot with no live auction
         goes on; anything holding one is left alone. The drift a late start
         creates is the drift the ending-soon rule already corrects the next
         evening. */
      const inWindow = since >= 0 && since < WINDOW_MINUTES;
      const inCatchUp = since >= WINDOW_MINUTES && since < CATCH_UP_MINUTES;
      if (!inWindow && !inCatchUp) {
        out.push({
          slot: slot.label,
          action: "not its hour",
          detail: `goes up at ${slot.start_time} New York; it is ${ny.hhmm}`,
        });
        continue;
      }
      if (inCatchUp) {
        const held = await conn.get<{ n: number }>(
          `SELECT COUNT(*) AS n FROM auction_listings
            WHERE status = 'live'
              AND (slot_id = ? OR (slot_id IS NULL AND model_number = ?))`,
          [slot.id, slot.model_number]
        );
        if (Number(held?.n ?? 0) > 0) {
          out.push({
            slot: slot.label,
            action: "not its hour",
            detail: `goes up at ${slot.start_time} New York; it is ${ny.hhmm}, and its auction is still running`,
          });
          continue;
        }
      }
    }

    /* **The stock-minimum override is gone** (20 Aug 2026, with the "Relist
       today" button). Nothing can set `relist_today` any more, and no row
       carries one, so this is always false. Kept as a named constant rather
       than deleted inline so the rule below still reads as the sentence it is:
       a listing goes up when it is above its minimum, full stop. */
    const overrideToday = false;
    const live = await conn.get<{ n: number }>(
      /* **Per LISTING, not per model.** Two listings can sell the same model —
         "Opera (no box)" and "Opera (with box)" — and counting by model meant one
         live Opera made both of them believe they were at target. Three were
         asked for and one was running. Rows from before slot_id existed fall
         back to the model, which is exactly the old behaviour for the only case
         where it was ever correct: a model with a single listing. */
      `SELECT COUNT(*) AS n FROM auction_listings
        WHERE status = 'live'
          AND (slot_id = ? OR (slot_id IS NULL AND model_number = ?))`,
      [slot.id, slot.model_number]
    );
    const liveCount = Number(live?.n ?? 0);

    /* --- hold the slot's hour -------------------------------------------
       eBay ends an auction exactly 24 hours after it starts, and the next one
       cannot go up until the last has ended, so every evening's start lands a
       little later than the one before — by as much as the cron's own cadence.
       After two or three nights the finish falls past this window altogether:
       the slot reads "at target" for the whole time the window is open, the
       auction then ends unattended, and the listing sits dark until the
       following evening.

       It is not theoretical and it is not rare. "Magnifica Evo (no box)" drifted
       20:40 → 20:45 → 20:46 → 20:50 between 19 and 22 Aug 2026, finished at
       21:00 on the 23rd — five minutes after the window shut — and was still
       dark the next afternoon. Linea Classic lost 22 Aug the same way. Every
       slot does this on a roughly four-night cycle.

       So when the only thing holding a slot at target is its own auction, and
       that auction is minutes from finishing with nobody bidding, it is stopped
       here and relisted now. A zero-bid auction loses nothing by ending early,
       and because the replacement starts at the slot's hour rather than whenever
       the old one happened to expire, the drift never accumulates.

       **An auction carrying a bid is never touched.** Ending one would destroy a
       live sale to keep a schedule tidy, and no schedule is worth a sale. It
       keeps its full run and the slot picks it up the next evening. eBay refuses
       to end a bid-on auction inside its last 12 hours in any case, so this
       agrees with the rule rather than leaning on it. */
    /* **A slot can hold exactly one live auction, whatever `running` says.**
       A slot owns one eBay listing and relists that listing; a listing cannot be
       live twice over. So a slot asking for two spends every window trying to
       relist the very item that is still running, eBay refuses it, and the slot
       lists nothing at all — worse than asking for one, not better.

       Slots 1, 5 and 6 were set to 2 on 13 Aug 2026 and not one of them ever
       reached it. Capping here rather than rewriting the column keeps the rule
       where it can be read: it follows from one slot owning one listing, so it
       belongs next to that fact and not in a value somebody can set back.

       Two auctions of one model at once is a real thing to want, and it already
       works — it is two slots, which is exactly what "with box" and "no box"
       are. */
    const target = Math.min(slot.running, 1);

    let heldClock = "";
    if (liveCount >= target) {
      const blocking = await conn.get<{
        id: number;
        ebay_item_id: string;
        ends_at: string | null;
        bid_count: number | null;
      }>(
        `SELECT id, ebay_item_id, ends_at, bid_count FROM auction_listings
          WHERE status = 'live' AND slot_id = ?
          ORDER BY ends_at LIMIT 1`,
        [slot.id]
      );
      const bids = Number(blocking?.bid_count ?? 0);
      /* NaN when `ends_at` is missing or unreadable, and NaN fails the comparison
         below, so an auction we cannot time is left alone. */
      const minutesLeft = blocking?.ends_at
        ? (Date.parse(blocking.ends_at) - Date.now()) / 60_000
        : Number.NaN;

      if (!blocking || bids > 0 || !(minutesLeft <= ENDING_SOON_MINUTES)) {
        out.push({
          slot: slot.label,
          action: "at target",
          detail:
            `${liveCount} of ${target} live` +
            (bids > 0
              ? ` · ${blocking!.ebay_item_id} has ${bids} bid${bids === 1 ? "" : "s"}, so it runs its full time`
              : ""),
        });
        continue;
      }

      if (opts.dryRun) {
        heldClock = `would stop ${blocking.ebay_item_id} first (no bids, ${Math.round(minutesLeft)} min left) · `;
      } else {
        const stopped = await endItem(blocking.ebay_item_id);
        if (!stopped.ok) {
          /* Not a failure of the slot. The old auction simply runs on and the
             next pass tries again. */
          out.push({
            slot: slot.label,
            action: "at target",
            detail: `${liveCount} of ${target} live · could not stop ${blocking.ebay_item_id} early: ${stopped.error}`,
          });
          continue;
        }
        /* Unsold is the truth: it ended with no bids. The poller only reads
           rows that are still `live`, so it will not revisit this one. */
        await conn.run(
          "UPDATE auction_listings SET status = 'unsold', ended_at = ? WHERE id = ? AND status = 'live'",
          [nowIso(), blocking.id]
        );
        heldClock = `stopped ${blocking.ebay_item_id} early to hold ${slot.start_time} · `;
      }
    }

    /* The minimum is measured against what is genuinely FREE, not against what is
       physically here. Counting on-hand meant machines already on auction were
       counted as spare: five in the building with four on auction read as five,
       and the slot happily listed the last one while believing it was keeping a
       cushion of five. Reserved stock is stock that is already spoken for. */
    const stock = await conn.get<{ n: number }>(
      `SELECT COUNT(*) AS n FROM units u
        WHERE u.model_number = ? AND u.track = 'main' AND u.state IN ${IN_BUILDING}
          AND u.warehouse_id = ${GROVELAND}
          AND ${notReserved("u")}`,
      [slot.model_number]
    );
    const available = Number(stock?.n ?? 0);
    /* The override buys past the minimum and nothing else. There must still be
       a machine, and it must still be this slot's hour. */
    if (available < slot.min_stock && !overrideToday) {
      out.push({ slot: slot.label, action: "blocked: stock", detail: `${available} free, minimum ${slot.min_stock}` });
      continue;
    }

    if (slot.start_price == null || slot.start_price <= 0) {
      out.push({ slot: slot.label, action: "no price", detail: "the slot has no start price" });
      continue;
    }

    /* **Only finished machines go on an auction.**
       This used to take any machine in the building, oldest first — including
       ones nobody had tested or cleaned yet. Two things went wrong with that.
       Machines were listed for sale that physically could not ship, and because
       the auction sat on the oldest machine of its model, it sat on exactly the
       one the floor was about to work: on 18 Aug every one of the thirteen
       reserved machines was the oldest of its kind and seven had never been
       touched. Each time a worker picked one up the reservation had to hop to
       another machine, and each hop wrote a row that got counted as work.

       A cleaned machine is finished. Nobody but the packer touches it, and the
       packer shipping it is the correct end of the story rather than a
       collision. The listing's own condition decides which shelf it draws from —
       a used listing takes a cleaned machine, a new-in-box listing takes a
       sealed one — so a sealed machine can never be sold as used, or the
       reverse.

       Oldest first within that shelf. FIFO matters here for the same reason it
       does on a client pallet: the machine that has sat longest is the one to
       move.

       `notReserved` covers sold-but-not-yet-shipped as well as live. Excluding
       only live auctions would let a machine that has already been WON be put
       straight back up for sale while it sits waiting to be packed. */
    const sellableState = slot.condition_code === "NEW" ? "NEW" : "CLEANED";
    /* **Past the cleaned shelf, only where the owner has said so.**
       A listing switched to keep going (v97) takes a cleaned machine while one
       exists, then a tested one, then an untested one. Within the cleaned shelf
       it is still oldest first, for the reason above. Past it, **newest first**:
       the floor works the oldest machines first, so an auction sitting on the
       newest unfinished one is the least likely to be picked up next and made
       to hop. A hop is harmless, the scanner moves the hold to another machine,
       but every one is a bookkeeping row and fewer is tidier. */
    const shelves = shelvesFor(slot);
    const taken = [...claimed];
    const machine = await conn.get<{ serial: string; state: string }>(
      `SELECT u.serial, u.state FROM units u
        WHERE u.model_number = ? AND u.track = 'main'
          AND u.state IN (${shelves.map(() => "?").join(",")})
          AND u.warehouse_id = ${GROVELAND}
          AND ${notReserved("u")}
          ${taken.length ? `AND u.serial NOT IN (${taken.map(() => "?").join(",")})` : ""}
        ORDER BY CASE u.state WHEN 'CLEANED' THEN 0 WHEN 'NEW' THEN 0 WHEN 'REPAIRED' THEN 1 ELSE 2 END,
                 CASE WHEN u.state IN ('CLEANED','NEW') THEN u.created_at END ASC,
                 u.created_at DESC
        LIMIT 1`,
      [slot.model_number, ...shelves, ...taken]
    );
    if (!machine) {
      /* **A listing with nothing to sell switches itself off.**
         It used to stay on and simply fail every night, so the switch said ON
         while the shelf was empty — the Cool Touch Fryer sat like that with
         zero cleaned machines behind it. Off is the truthful position, and the
         owner turns it back on when there is stock, which the toggle already
         refuses to do while there is none. Nothing is listed either way; this
         only stops the screen claiming otherwise. */
      if (!opts.dryRun) {
        await conn.run("UPDATE auction_slots SET active = 0 WHERE id = ?", [slot.id]);
      }
      out.push({
        slot: slot.label,
        action: "switched off: no machine",
        detail: shelves.length > 1
          ? `no ${slot.model_number} is left in the building that is not already on an auction. The listing has been switched off; turn it back on once there is stock.`
          : `no ${sellableState === "NEW" ? "new-in-box" : "cleaned"} ${slot.model_number} is free — either they are all on auctions, or none has been cleaned yet. The listing has been switched off; turn it back on once there is stock.`,
      });
      continue;
    }
    claimed.add(machine.serial);

    if (opts.dryRun) {
      out.push({
        slot: slot.label,
        action: "would list",
        detail:
          heldClock +
          `${machine.serial}${machine.state === "CLEANED" || machine.state === "NEW" ? "" : machine.state === "REPAIRED" ? " (tested, not cleaned)" : " (untested)"} · relist ${slot.ebay_item_id} · ${slot.duration_days}d · $${slot.start_price} · SKU ${skuFor(slot.condition_code, slot.model_number)}` +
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
        /* slot_id is written at reservation time, so the auction knows which
           listing owns it before eBay is even called. */
        `INSERT INTO auction_listings (serial, model_number, slot_id, ebay_item_id, relisted_from, started_at, status, created_at)
         VALUES (?,?,?,?,?,?, 'live', ?)`,
        [machine.serial, slot.model_number, slot.id, pending, slot.ebay_item_id, nowIso(), nowIso()]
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
      sku: skuFor(slot.condition_code, slot.model_number),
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
    /* The slot now points at the new listing, and the one-evening override is
       spent — leaving it set would quietly bypass the minimum every night. */
    await conn.run(
      "UPDATE auction_slots SET ebay_item_id = ?, relist_today = NULL WHERE id = ?",
      [res.itemId, slot.id]
    );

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
        heldClock +
        `${machine.serial} → item ${res.itemId}` +
        (slot.promo_campaign_id && slot.promo_percent && !promoWarning ? ` · promoted ${slot.promo_percent}%` : "") +
        (res.warning ? ` (eBay noted: ${res.warning})` : ""),
      promoWarning,
    });
  }

  return out;
}

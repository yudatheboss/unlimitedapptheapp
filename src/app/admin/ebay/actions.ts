"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireInventoryWrite } from "@/lib/auth";
import { db, nowIso } from "@/lib/db";
import { currentWarehouse, sellsOnEbay } from "@/lib/warehouse";

/**
 * **Every eBay action refuses outside Groveland.**
 *
 * The page hides itself in New York, but a hidden page is not a guard: a form
 * post, a stale tab or a back button reaches the action all the same. This is
 * the guard. It refuses; it never changes what a permitted action does.
 */
async function requireEbayWarehouse() {
  const me = await requireInventoryWrite();
  const here = await currentWarehouse(me);
  if (!sellsOnEbay(here)) {
    redirect(`/admin/ebay?error=${encodeURIComponent(`eBay relisting belongs to Groveland. ${here.name} does not auction.`)}`);
  }
  return me;
}

/**
 * The eBay relisting slots — the playbook, made editable.
 *
 * A slot is a standing instruction: "this listing, $299, a 1-day auction, two
 * running, started at 19:15, never below 1 in the building". The runner relists
 * it when the count drops below the target.
 *
 * **"Relist today" queues; it does not list.** An auction ends at the clock time
 * it began, so listing the moment somebody clicks at 2am would end the auction
 * at 2am, in front of nobody. The button marks the slot due for tonight and the
 * runner puts it up at its scheduled hour. It exists only to buy past the stock
 * minimum for one evening — the Maestro holds four and sells six.
 *
 * Admin only. A slot decides what goes on sale and at what price.
 */

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
/** eBay item ids are numeric and long. Anything else is a paste of the wrong thing. */
const ITEM_ID = /^\d{9,15}$/;

function num(v: FormDataEntryValue | null, fallback: number, min: number, max: number): number {
  const n = Math.floor(Number(String(v ?? "").trim()));
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

/** The variants a listing can be. Free text drifted into eleven spellings. */
const VARIANTS = new Set(["With box", "No box", "Machine only", "For parts"]);

/**
 * Save one listing's settings.
 *
 * **The eBay item id cannot be changed here.** It is shown and nothing more: a
 * typo in it points the listing at a stranger's auction, relists somebody else's
 * item under our SKU, and there is no undo. Adding a listing sets it once; after
 * that it is fixed, and pointing at a different item means adding a new one.
 *
 * The **name is not stored** either. It comes from the catalog, so a listing
 * reads the same here as the machine does in inventory and cannot drift from it.
 * What used to be typed into the name — "(no box)", "(with box)" — is now
 * `variant`, a field with four choices, because it is the only thing separating
 * two listings of one model and it belongs somewhere the software can read.
 */
export async function saveSlotAction(formData: FormData) {
  await requireEbayWarehouse();
  const conn = await db();

  const id = Number(formData.get("id") ?? 0);

  const startTime = String(formData.get("start_time") ?? "").trim();
  if (!HHMM.test(startTime)) redirect("/admin/ebay?error=Start+time+must+look+like+19%3A15.");

  /* A price of 0 would open an auction at nothing, so it is refused rather than
     quietly stored — the one field here that can lose real money. */
  const rawPrice = Number(String(formData.get("start_price") ?? "").trim());
  const price = Number.isFinite(rawPrice) && rawPrice > 0 ? rawPrice : null;
  if (price === null) redirect("/admin/ebay?error=Give+a+start+price+above+zero.");

  const duration = num(formData.get("duration_days"), 1, 1, 10);
  const running = num(formData.get("running"), 1, 1, 20);
  const every = num(formData.get("every_days"), 1, 1, 30);
  const minStock = num(formData.get("min_stock"), 5, 0, 500);

  /* Only two, and UVG unless told otherwise — every listing today is UVG. */
  const conditionCode = String(formData.get("condition_code") ?? "").trim() === "NEW" ? "NEW" : "UVG";
  const rawVariant = String(formData.get("variant") ?? "").trim();
  const variant = VARIANTS.has(rawVariant) ? rawVariant : null;

  const rawPct = Number(String(formData.get("promo_percent") ?? "").trim());
  const pct = Number.isFinite(rawPct) && rawPct > 0 ? Math.min(100, rawPct) : null;

  if (id > 0) {
    /* Note what is absent: model_number and ebay_item_id. Which listing this is
       was decided when it was added and is not a setting. */
    await conn.run(
      `UPDATE auction_slots SET start_price=?, duration_days=?, running=?, start_time=?,
         every_days=?, min_stock=?, promo_percent=?, variant=?, condition_code=?
       WHERE id=?`,
      [price, duration, running, startTime, every, minStock, pct, variant, conditionCode, id]
    );
    revalidatePath("/admin/ebay");
    redirect("/admin/ebay?msg=Saved.");
  }

  /* Adding a listing is the one time the item id and model are set. */
  const model = String(formData.get("model_number") ?? "").trim().toUpperCase();
  const item = String(formData.get("ebay_item_id") ?? "").trim();
  if (!model) redirect("/admin/ebay?error=Which+model+is+this+listing+for%3F");
  if (!ITEM_ID.test(item)) {
    redirect("/admin/ebay?error=That+is+not+an+eBay+item+id+%E2%80%94+it+should+be+9+to+15+digits.");
  }
  const known = await conn.get<{ n: number }>("SELECT COUNT(*) AS n FROM catalog WHERE model_number = ?", [model]);
  if (!Number(known?.n ?? 0)) {
    redirect("/admin/ebay?error=" + encodeURIComponent(`${model} is not in the catalogue — add it there first, so this listing takes its name.`));
  }

  try {
    await conn.run(
      `INSERT INTO auction_slots
         (model_number, label, ebay_item_id, start_price, duration_days, running,
          start_time, every_days, min_stock, promo_campaign_id, promo_percent, variant,
          condition_code, active, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      /* `label` is legacy and no longer read; the model goes in so old rows and
         new ones look the same to anything still touching it. */
      [model, model, item, price, duration, running, startTime, every, minStock, "13886011018", pct, variant, conditionCode, 0, nowIso()]
    );
  } catch {
    /* The unique index on ebay_item_id is the only thing that can fail here, and
       it means this listing is already set up. Two slots on one listing would
       relist it twice the same evening and bid against themselves. */
    redirect("/admin/ebay?error=That+eBay+listing+is+already+here.");
  }

  revalidatePath("/admin/ebay");
  redirect("/admin/ebay?msg=Added+%E2%80%94+switch+it+on+when+you+are+ready.");
}

/**
 * Mark a slot to go up tonight despite being under its stock minimum.
 *
 * Stored as a business date, not a flag, so a click that is never acted on
 * expires by itself at midnight rather than lying in wait to bypass the minimum
 * on some future evening. The runner clears it the moment it is used.
 */
export async function relistTodayAction(formData: FormData) {
  await requireEbayWarehouse();
  const id = Number(formData.get("id"));
  if (!id) redirect("/admin/ebay");

  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());

  const conn = await db();
  await conn.run("UPDATE auction_slots SET relist_today = ? WHERE id = ?", [today, id]);
  revalidatePath("/admin/ebay");
  redirect("/admin/ebay?msg=Queued+for+tonight+at+its+scheduled+time.");
}

/** Change of mind before the evening comes round. */
export async function cancelTodayAction(formData: FormData) {
  await requireEbayWarehouse();
  const id = Number(formData.get("id"));
  if (!id) redirect("/admin/ebay");
  const conn = await db();
  await conn.run("UPDATE auction_slots SET relist_today = NULL WHERE id = ?", [id]);
  revalidatePath("/admin/ebay");
  redirect("/admin/ebay");
}

/**
 * The auto-relist switch.
 *
 * Off, never deleted — a slot carries its price, its schedule and the reason it
 * exists. Turning it off stops the runner touching it and leaves everything else
 * exactly where it was, so turning it back on needs no re-typing.
 */
/**
 * The on/off switch.
 *
 * **Returns instead of redirecting.** It used to end with `redirect()`, which
 * turned flipping a switch into a full page navigation: post, three-oh-three,
 * fetch the whole page again, re-render every card. About a fifth of a second of
 * work wrapped in a round trip that felt like a stall, for a change that is one
 * column on one row.
 *
 * Now it writes, revalidates, and hands back a message if there is one. The card
 * moves the switch the instant it is clicked and only corrects itself if the
 * server disagrees.
 *
 * **Nothing is sent to eBay here.** Switching a listing on marks it as due; the
 * runner puts it up at its own hour. A switch that listed on click would create
 * an auction ending at whatever time somebody happened to press it.
 */
export async function toggleSlotAction(formData: FormData): Promise<{ error?: string }> {
  await requireEbayWarehouse();
  const id = Number(formData.get("id"));
  if (!id) return { error: "No such listing." };
  const conn = await db();

  const slot = await conn.get<{ active: number; model_number: string; condition_code: string | null }>(
    "SELECT active, model_number, condition_code FROM auction_slots WHERE id = ?",
    [id]
  );
  if (!slot) return { error: "No such listing." };

  /* **Switching ON needs a FINISHED machine to sell.** This used to accept
     anything in the building, so a listing with ninety untested machines and
     nothing cleaned switched on happily and then offered a machine nobody had
     tested. The shelf is the one the listing sells from — cleaned for a used
     listing, new-in-box for a sealed one — which is exactly how the runner picks.

     Switching OFF is always allowed; stopping something never needs stock. */
  if (!slot.active) {
    const shelf = slot.condition_code === "NEW" ? "NEW" : "CLEANED";
    const free = await conn.get<{ n: number }>(
      `SELECT COUNT(*) AS n FROM units u
        WHERE u.model_number = ? AND u.track = 'main' AND u.warehouse_id = 1
          AND u.state = ?
          AND NOT EXISTS (
            SELECT 1 FROM auction_listings a
             WHERE a.serial = u.serial AND a.status IN ('live','sold'))`,
      [slot.model_number, shelf]
    );
    if (!Number(free?.n ?? 0)) {
      return {
        error: `Nothing ${shelf === "NEW" ? "new in box" : "cleaned"} — no ${slot.model_number} is ready to ship, so this cannot be switched on.`,
      };
    }
  }

  await conn.run("UPDATE auction_slots SET active = CASE WHEN active = 1 THEN 0 ELSE 1 END WHERE id = ?", [id]);
  revalidatePath("/admin/ebay");
  return {};
}

/**
 * The buyer cancelled before the machine shipped — put it back.
 *
 * **Nothing needs unwinding in inventory, and that is the point of the design.**
 * The machine never left: it kept its own state the whole time and was merely
 * *reserved* by the auction row beside it. Releasing it is one status change, and
 * the machine is instantly available again in exactly the condition it was in —
 * CLEANED, NEW, whatever it was — because that was never overwritten.
 *
 * Had listing moved the unit to a "reserved" state, this action would have to
 * guess what state to put it back to, and would guess wrong.
 *
 * The row is kept, not deleted. It is the record that this machine was on auction
 * and what happened — a correction supersedes, it does not erase.
 */
export async function releaseAuctionAction(formData: FormData) {
  await requireEbayWarehouse();
  const id = Number(formData.get("id"));
  if (!id) redirect("/admin/ebay");

  const conn = await db();
  const row = await conn.get<{ serial: string; status: string }>(
    "SELECT serial, status FROM auction_listings WHERE id = ?",
    [id]
  );
  if (!row) redirect("/admin/ebay?error=That+auction+is+no+longer+there.");

  /* Only a machine still being held can be released. One already scanned out has
     physically gone; freeing it would invent a machine that is not on the shelf. */
  if (row.status !== "live" && row.status !== "sold") {
    redirect("/admin/ebay?error=That+auction+is+already+closed.");
  }

  await conn.run(
    "UPDATE auction_listings SET status = 'cancelled', ended_at = ? WHERE id = ? AND status IN ('live','sold')",
    [nowIso(), id]
  );
  revalidatePath("/admin/ebay");
  revalidatePath("/admin/inventory");
  redirect(`/admin/ebay?msg=${encodeURIComponent(`${row.serial} is back in stock.`)}`);
}

/**
 * Ask eBay whether this listing would go up — without listing it.
 *
 * `VerifyRelistItem` runs the identical call the runner makes at 8:30, with this
 * slot's own duration, price and SKU, and reports what eBay says. Nothing is
 * created and nothing is reserved.
 *
 * It exists because the alternative was finding out at 8:31pm, or the next
 * morning. A system that can only be tested by using it is a system nobody
 * tests — and this one sat broken for four nights without anybody knowing.
 */
export async function testSlotAction(formData: FormData) {
  await requireEbayWarehouse();
  const id = Number(formData.get("id"));
  if (!id) redirect("/admin/ebay");

  const conn = await db();
  const slot = await conn.get<{
    label: string; ebay_item_id: string; model_number: string;
    start_price: number | null; duration_days: number;
  }>(
    "SELECT label, ebay_item_id, model_number, start_price, duration_days FROM auction_slots WHERE id = ?",
    [id]
  );
  if (!slot) redirect("/admin/ebay?error=No+such+listing.");
  if (!slot.start_price || slot.start_price <= 0) {
    redirect("/admin/ebay?error=" + encodeURIComponent(`${slot.label}: no start price, so there is nothing to test.`));
  }

  const { verifyRelistItem } = await import("@/lib/ebay");
  const res = await verifyRelistItem({
    itemId: slot.ebay_item_id,
    durationDays: slot.duration_days,
    startPrice: slot.start_price,
    sku: `UVG-${slot.model_number}`,
  });

  if (!res.ok) {
    redirect("/admin/ebay?error=" + encodeURIComponent(`${slot.label} would FAIL: ${res.error}`));
  }
  const cost = res.fees.reduce((a, f) => a + f.amount, 0);
  const detail = cost > 0 ? ` · eBay would charge $${cost.toFixed(2)}` : "";
  redirect(
    "/admin/ebay?msg=" +
      encodeURIComponent(`${slot.label} would list fine — ${slot.duration_days}-day, $${slot.start_price}${detail}. Nothing was listed.`)
  );
}

/**
 * Pull an auction back — end it on eBay and put the machine back in stock.
 *
 * The listing is ended FIRST. If that fails the machine stays reserved, because
 * a machine freed while its auction is still running is one that can be sold
 * twice — and eBay refusing is usually eBay protecting a live bid.
 *
 * Only then is the reservation closed. The row is kept and marked `cancelled`,
 * with whatever bids it had: a correction supersedes, it does not erase.
 */
export async function endAuctionAction(formData: FormData) {
  await requireEbayWarehouse();
  const id = Number(formData.get("id"));
  if (!id) redirect("/admin/ebay");

  const conn = await db();
  const row = await conn.get<{ serial: string; ebay_item_id: string; status: string; model_number: string }>(
    "SELECT serial, ebay_item_id, status, model_number FROM auction_listings WHERE id = ?",
    [id]
  );
  if (!row) redirect("/admin/ebay?error=That+auction+is+no+longer+there.");
  if (row.status !== "live" && row.status !== "sold") {
    redirect("/admin/ebay?error=That+auction+is+already+closed.");
  }

  if (row.ebay_item_id.startsWith("PENDING-")) {
    redirect("/admin/ebay?error=That+listing+is+still+being+created+%E2%80%94+try+again+in+a+moment.");
  }

  const { endItem } = await import("@/lib/ebay");
  const res = await endItem(row.ebay_item_id);
  if (!res.ok) {
    redirect(
      "/admin/ebay?error=" +
        encodeURIComponent(
          `eBay would not end that listing: ${res.error} — the machine is still reserved.`
        )
    );
  }

  await conn.run(
    "UPDATE auction_listings SET status = 'cancelled', ended_at = ? WHERE id = ? AND status IN ('live','sold')",
    [nowIso(), id]
  );
  revalidatePath("/admin/ebay");
  revalidatePath("/admin/inventory");
  redirect(
    "/admin/ebay?msg=" +
      encodeURIComponent(`Auction ended. ${row.model_number} is back in stock.`)
  );
}

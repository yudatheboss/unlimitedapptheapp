"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/auth";
import { db, nowIso } from "@/lib/db";

/**
 * The eBay relisting slots — the playbook, made editable.
 *
 * A slot is a standing instruction: "this listing, $299, a 1-day auction, two
 * running, started at 19:15, never below 1 in the building". The runner relists
 * it when the count drops below the target.
 *
 * **There is no relist-now action, on purpose.** It existed and was removed: a
 * relist off-schedule finishes off-schedule, and the whole strategy rests on
 * auctions ending in the evening. A button that quietly moves an auction's
 * ending to 3pm is worse than no button.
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

export async function saveSlotAction(formData: FormData) {
  await requireAdmin();
  const conn = await db();

  const id = Number(formData.get("id") ?? 0);
  const model = String(formData.get("model_number") ?? "").trim().toUpperCase();
  const label = String(formData.get("label") ?? "").trim();
  const item = String(formData.get("ebay_item_id") ?? "").trim();

  if (!model || !label) redirect("/admin/ebay?error=The+listing+name+and+model+are+both+needed.");
  if (!ITEM_ID.test(item)) {
    redirect("/admin/ebay?error=That+is+not+an+eBay+item+id+%E2%80%94+it+should+be+9+to+15+digits.");
  }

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

  /* Promotion is optional and all-or-nothing: a campaign with no percentage
     cannot be acted on, and a percentage with no campaign has nowhere to go, so
     either both are set or neither is. */
  const campaign = String(formData.get("promo_campaign_id") ?? "").trim() || null;
  const rawPct = Number(String(formData.get("promo_percent") ?? "").trim());
  const pct = Number.isFinite(rawPct) && rawPct > 0 ? Math.min(100, rawPct) : null;
  if ((campaign && !pct) || (pct && !campaign)) {
    redirect("/admin/ebay?error=Promotion+needs+both+a+campaign+id+and+a+percentage%2C+or+neither.");
  }
  const active = formData.get("active") === "on" ? 1 : 0;

  try {
    if (id > 0) {
      await conn.run(
        `UPDATE auction_slots SET model_number=?, label=?, ebay_item_id=?, start_price=?,
           duration_days=?, running=?, start_time=?, every_days=?, min_stock=?,
           promo_campaign_id=?, promo_percent=?, active=?
         WHERE id=?`,
        [model, label, item, price, duration, running, startTime, every, minStock, campaign, pct, active, id]
      );
    } else {
      await conn.run(
        `INSERT INTO auction_slots
           (model_number, label, ebay_item_id, start_price, duration_days, running,
            start_time, every_days, min_stock, promo_campaign_id, promo_percent, active, created_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [model, label, item, price, duration, running, startTime, every, minStock, campaign, pct, active, nowIso()]
      );
    }
  } catch {
    /* The unique index on ebay_item_id is the only thing that can fail here, and
       it means this listing is already a slot. Two slots on one listing would
       relist it twice the same evening and bid against themselves. */
    redirect("/admin/ebay?error=That+listing+is+already+a+slot.");
  }

  revalidatePath("/admin/ebay");
  redirect("/admin/ebay?msg=Saved.");
}

/**
 * The auto-relist switch.
 *
 * Off, never deleted — a slot carries its price, its schedule and the reason it
 * exists. Turning it off stops the runner touching it and leaves everything else
 * exactly where it was, so turning it back on needs no re-typing.
 */
export async function toggleSlotAction(formData: FormData) {
  await requireAdmin();
  const id = Number(formData.get("id"));
  if (!id) redirect("/admin/ebay");
  const conn = await db();
  await conn.run("UPDATE auction_slots SET active = CASE WHEN active = 1 THEN 0 ELSE 1 END WHERE id = ?", [id]);
  revalidatePath("/admin/ebay");
  redirect("/admin/ebay");
}

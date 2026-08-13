"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/auth";
import { db, nowIso } from "@/lib/db";

/**
 * The eBay relisting slots — the playbook, made editable.
 *
 * A slot is a standing instruction, not a machine and not a listing: "Opera,
 * $299, 1-day, one running, finishing 19:15, never below 1 in stock". It points
 * at an eBay listing, and the runner relists that listing when the slot is due.
 *
 * Everything here is admin-only. A slot decides what goes on sale and at what
 * price, which is the same authority as setting a client price.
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

  if (!model || !label) redirect("/admin/ebay?error=Model+and+name+are+both+needed.");
  if (!ITEM_ID.test(item)) {
    redirect("/admin/ebay?error=That+is+not+an+eBay+item+id+%E2%80%94+it+should+be+9+to+15+digits.");
  }

  const finish = String(formData.get("finish_time") ?? "").trim();
  if (!HHMM.test(finish)) redirect("/admin/ebay?error=Finish+time+must+look+like+19%3A15.");

  /* A price of 0 would open an auction at nothing, so it is refused rather than
     quietly stored — the one field here that can lose real money. */
  const rawPrice = Number(String(formData.get("start_price") ?? "").trim());
  const price = Number.isFinite(rawPrice) && rawPrice > 0 ? rawPrice : null;
  if (price === null) redirect("/admin/ebay?error=Give+a+start+price+above+zero.");

  const duration = num(formData.get("duration_days"), 1, 1, 10);
  const running = num(formData.get("running"), 1, 1, 20);
  const every = num(formData.get("every_days"), 1, 1, 30);
  const minStock = num(formData.get("min_stock"), 5, 0, 500);
  const active = formData.get("active") === "on" ? 1 : 0;

  try {
    if (id > 0) {
      await conn.run(
        `UPDATE auction_slots SET model_number=?, label=?, ebay_item_id=?, start_price=?,
           duration_days=?, running=?, finish_time=?, every_days=?, min_stock=?, active=?
         WHERE id=?`,
        [model, label, item, price, duration, running, finish, every, minStock, active, id]
      );
    } else {
      await conn.run(
        `INSERT INTO auction_slots
           (model_number, label, ebay_item_id, start_price, duration_days, running,
            finish_time, every_days, min_stock, active, created_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
        [model, label, item, price, duration, running, finish, every, minStock, active, nowIso()]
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
 * Relist one slot now, by hand.
 *
 * **Deliberately ignores the target and the minimum stock.** That is the whole
 * point: the Maestro holds four and sells six, and the owner wanting to put one
 * up tonight is a decision, not a rule to be enforced. It still cannot list a
 * machine that is already on a live auction — that guard is the database's, not
 * a preference.
 */
export async function relistNowAction(formData: FormData) {
  await requireAdmin();
  const id = Number(formData.get("id"));
  if (!id) redirect("/admin/ebay");

  if (process.env.EBAY_RELIST_ENABLED !== "true") {
    redirect("/admin/ebay?error=Relisting+is+switched+off.+Set+EBAY_RELIST_ENABLED%3Dtrue+to+let+it+list+for+real.");
  }

  const { runRelister } = await import("@/lib/relist");
  const [result] = await runRelister({ dryRun: false, onlySlotId: id });
  revalidatePath("/admin/ebay");

  if (!result) redirect("/admin/ebay?error=That+slot+no+longer+exists.");
  if (result.action === "listed") redirect(`/admin/ebay?msg=${encodeURIComponent(`${result.slot}: ${result.detail}`)}`);
  redirect(`/admin/ebay?error=${encodeURIComponent(`${result.slot} — ${result.detail}`)}`);
}

/** Off, not deleted — a slot carries its price history and why it existed. */
export async function toggleSlotAction(formData: FormData) {
  await requireAdmin();
  const id = Number(formData.get("id"));
  if (!id) redirect("/admin/ebay");
  const conn = await db();
  await conn.run("UPDATE auction_slots SET active = CASE WHEN active = 1 THEN 0 ELSE 1 END WHERE id = ?", [id]);
  revalidatePath("/admin/ebay");
  redirect("/admin/ebay");
}

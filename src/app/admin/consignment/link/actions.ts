"use server";

/* scope-ok: every write resolves its line up through the document it belongs
   to and refuses one outside the caller's building, with the
   COALESCE(NULLIF(?,0), warehouse_id) form. `lineBelongsTo` is that check, and
   it is here rather than only on the page because a stale tab posts a line id
   to the action with no page involved. */

import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/auth";
import { db, nowIso } from "@/lib/db";
import { currentWarehouse, currentView } from "@/lib/warehouse";
import {
  docLineIds,
  dropLine,
  lineBelongsTo,
  linkableSkuIds,
  removeLink,
  restoreLine,
  saveLink,
  storedSkuIdsFor,
  suggestionForLine,
  type LinkSide,
  type LinkState,
} from "@/lib/consignment-skus";

export type SavedRow = {
  lineId: number;
  skuId: number;
  qty: number;
  confirmedAt: string | null;
  confirmedBy: string | null;
};

function isSide(raw: unknown): raw is LinkSide {
  return raw === "placed" || raw === "sold";
}

function revalidateFor(side: LinkSide, docId: number) {
  revalidatePath(`/admin/consignment/link/${side}/${docId}`);
  revalidatePath("/admin/consignment");
  revalidatePath("/admin/consignment/by-sku");
  revalidatePath(
    side === "placed"
      ? `/admin/consignment/placements/${docId}`
      : `/admin/consignment/reports/${docId}`
  );
}

/**
 * Link one line to one model.
 *
 * `confirm` is the whole difference between a note and a fact. Only confirmed
 * links are counted anywhere, so saving without confirming is a safe way to
 * park a pick somebody is not sure about, and a pre-selected suggestion never
 * becomes a number until a person has said so.
 */
export async function saveLinkAction(payload: {
  side: string;
  docId: number;
  lineId: number;
  skuId: number;
  qty: number;
  confirm: boolean;
}): Promise<{ error: string } | { ok: true; row: SavedRow }> {
  const me = await requireAdmin();
  if (!isSide(payload.side)) return { error: "That is not a document side." };
  const side = payload.side;
  const lineId = Number(payload.lineId);
  const docId = Number(payload.docId);
  const skuId = Number(payload.skuId);
  const qty = Number(payload.qty);

  if (!lineId || !docId || !skuId) return { error: "Choose a model first." };
  /* The quantity is the units of the SKU this line represents, which is not
     the line's own number. "45 x 10 CT Vertuo Pods" is 450 capsules. A zero or
     a fraction is not a quantity of anything. */
  if (!Number.isInteger(qty) || qty <= 0) {
    return { error: "The quantity has to be a whole number above zero." };
  }

  const here = await currentWarehouse(me);
  const view = await currentView(me);
  const scope = view.all ? 0 : here.id;
  if (!(await lineBelongsTo(side, lineId, docId, scope))) {
    return { error: "That line is not on this document." };
  }

  const conn = await db();
  const sku = await conn.get<{ id: number; active: number }>(
    "SELECT id, active FROM consignment_skus WHERE id = ?",
    [skuId]
  );
  if (!sku) return { error: "That model is not on the list." };
  /* A retired model can stay linked and cannot be newly chosen. Retiring is
     how the list stops offering something; letting a form post it back would
     make the retirement advisory. */
  if (sku.active !== 1) {
    const existing = await conn.get<{ sku_id: number }>(
      "SELECT sku_id FROM consignment_line_sku WHERE side = ? AND line_id = ?",
      [side, lineId]
    );
    if (Number(existing?.sku_id ?? 0) !== skuId) {
      return { error: "That model is retired. Bring it back to link to it." };
    }
  }

  const now = nowIso();
  try {
    await saveLink(conn, {
      side,
      lineId,
      skuId,
      qty,
      confirm: Boolean(payload.confirm),
      employeeId: me.id,
      now,
    });
  } catch {
    return { error: "The link was not saved." };
  }

  revalidateFor(side, docId);
  return {
    ok: true,
    row: {
      lineId,
      skuId,
      qty,
      confirmedAt: payload.confirm ? now : null,
      confirmedBy: payload.confirm ? me.name : null,
    },
  };
}

/**
 * Unlink. The line itself is untouched, because it always was.
 *
 * The suggestion comes back with it. A stored link hides the suggestion while
 * it exists, so removing one has to hand back what history says the name means
 * — otherwise unlinking would look like it had also forgotten that.
 */
export async function unlinkAction(payload: {
  side: string;
  docId: number;
  lineId: number;
}): Promise<{ error: string } | { ok: true; suggested: LinkState["suggested"] }> {
  const me = await requireAdmin();
  if (!isSide(payload.side)) return { error: "That is not a document side." };
  const side = payload.side;
  const lineId = Number(payload.lineId);
  const docId = Number(payload.docId);
  if (!lineId || !docId) return { error: "That line is not on this document." };

  const here = await currentWarehouse(me);
  const view = await currentView(me);
  const scope = view.all ? 0 : here.id;
  if (!(await lineBelongsTo(side, lineId, docId, scope))) {
    return { error: "That line is not on this document." };
  }

  const conn = await db();
  try {
    await removeLink(conn, side, lineId);
  } catch {
    return { error: "The link was not removed." };
  }
  revalidateFor(side, docId);
  return { ok: true, suggested: await suggestionForLine(side, lineId, scope) };
}

/**
 * Take one line out of the count, with a reason.
 *
 * Owner, 2 Sep 2026: *"order number 8 has replacement water tanks, that is not
 * a consignment sell, it was for damaged product."* Replacement parts and
 * warranty swaps ride in on the same invoice as the goods, and counting them
 * says we placed twenty machines when we placed none.
 *
 * **The line is not deleted.** The invoice still lists it and the PDF is still
 * open beside it, so removing the row would leave the screen disagreeing with
 * the paper in somebody's hand. A row beside it says "not goods" and every
 * count reads that. It comes back with one press.
 *
 * Dropping a line drops its link too. A model total must not keep counting a
 * line that no longer counts, and leaving a confirmed link behind a dropped
 * line is exactly the kind of half-state that gets found six months later.
 */
export async function dropLineAction(payload: {
  side: string;
  docId: number;
  lineId: number;
  reason: string;
}): Promise<{ error: string } | { ok: true }> {
  const me = await requireAdmin();
  if (!isSide(payload.side)) return { error: "That is not a document side." };
  const side = payload.side;
  const lineId = Number(payload.lineId);
  const docId = Number(payload.docId);
  if (!lineId || !docId) return { error: "That line is not on this document." };
  const reason = String(payload.reason ?? "").trim();
  if (!reason) return { error: "Say what this line is, so the number can be explained later." };
  if (reason.length > 200) return { error: "Keep the reason under 200 characters." };

  const here = await currentWarehouse(me);
  const view = await currentView(me);
  const scope = view.all ? 0 : here.id;
  if (!(await lineBelongsTo(side, lineId, docId, scope))) {
    return { error: "That line is not on this document." };
  }

  const conn = await db();
  try {
    await conn.tx(async (t) => {
      await removeLink(t, side, lineId);
      await dropLine(t, side, lineId, reason, me.id);
    });
  } catch {
    return { error: "The line was not removed." };
  }
  revalidateFor(side, docId);
  return { ok: true };
}

/** Put a removed line back among the goods. It returns unlinked. */
export async function restoreLineAction(payload: {
  side: string;
  docId: number;
  lineId: number;
}): Promise<{ error: string } | { ok: true }> {
  const me = await requireAdmin();
  if (!isSide(payload.side)) return { error: "That is not a document side." };
  const side = payload.side;
  const lineId = Number(payload.lineId);
  const docId = Number(payload.docId);
  if (!lineId || !docId) return { error: "That line is not on this document." };

  const here = await currentWarehouse(me);
  const view = await currentView(me);
  const scope = view.all ? 0 : here.id;
  if (!(await lineBelongsTo(side, lineId, docId, scope))) {
    return { error: "That line is not on this document." };
  }

  const conn = await db();
  try {
    await restoreLine(conn, side, lineId);
  } catch {
    return { error: "The line was not put back." };
  }
  revalidateFor(side, docId);
  return { ok: true };
}

/**
 * Confirm several rows at once.
 *
 * A person who has read down the page and agrees with every pre-selection
 * should not have to press twenty buttons. Each row is still confirmed BY a
 * person, on this document, having seen it: the bulk button is the same
 * decision made once about rows they are looking at, not an automatic pass.
 *
 * **Checked once, written once.** The first version of this called the
 * single-row action in a loop, which on a 199-line settlement meant a
 * permission check, a warehouse lookup, a line lookup, a model lookup and four
 * cache invalidations per row — around a thousand round trips against a pool
 * of five, to save one document. Everything that is the same for every row is
 * now resolved once, the rows are validated against sets held in memory, and
 * the writes go in a single transaction.
 *
 * Bad rows are dropped and counted rather than failing the batch. Losing
 * nineteen good confirmations over one is exactly the thing that makes people
 * stop using a screen.
 */
export async function confirmManyAction(payload: {
  side: string;
  docId: number;
  rows: { lineId: number; skuId: number; qty: number }[];
}): Promise<{ error: string } | { ok: true; saved: SavedRow[]; failed: number }> {
  const me = await requireAdmin();
  if (!isSide(payload.side)) return { error: "That is not a document side." };
  const side = payload.side;
  const docId = Number(payload.docId);
  if (!docId) return { error: "That document does not exist." };
  if (!Array.isArray(payload.rows) || !payload.rows.length) {
    return { error: "There is nothing to confirm." };
  }
  if (payload.rows.length > 500) return { error: "That is too many lines at once." };

  const here = await currentWarehouse(me);
  const view = await currentView(me);
  const scope = view.all ? 0 : here.id;

  const lines = await docLineIds(side, docId, scope);
  if (!lines.size) return { error: "That document is not one of this building's." };
  const live = await linkableSkuIds();
  const already = await storedSkuIdsFor(side, [...lines]);

  const now = nowIso();
  const wanted: { lineId: number; skuId: number; qty: number }[] = [];
  let failed = 0;
  const seen = new Set<number>();
  for (const r of payload.rows) {
    const lineId = Number(r.lineId);
    const skuId = Number(r.skuId);
    const qty = Number(r.qty);
    /* Same four refusals the single-row write makes, asked of sets rather than
       of the database. A retired model stays allowed only where it is already
       the answer, so retiring stops it being chosen without breaking what it
       already explains. */
    const ok =
      lines.has(lineId) &&
      !seen.has(lineId) &&
      skuId > 0 &&
      Number.isInteger(qty) &&
      qty > 0 &&
      (live.has(skuId) || already.get(lineId) === skuId);
    if (!ok) {
      failed += 1;
      continue;
    }
    seen.add(lineId);
    wanted.push({ lineId, skuId, qty });
  }
  if (!wanted.length) return { ok: true, saved: [], failed };

  const conn = await db();
  try {
    await conn.tx(async (c) => {
      for (const r of wanted) {
        await saveLink(c, {
          side,
          lineId: r.lineId,
          skuId: r.skuId,
          qty: r.qty,
          confirm: true,
          employeeId: me.id,
          now,
        });
      }
    });
  } catch {
    /* All or nothing. A half-written batch would leave the page and the book
       disagreeing about a document somebody thinks they just finished. */
    return { error: "Nothing was confirmed. Try the rows one at a time." };
  }

  revalidateFor(side, docId);
  return {
    ok: true,
    saved: wanted.map((r) => ({
      lineId: r.lineId,
      skuId: r.skuId,
      qty: r.qty,
      confirmedAt: now,
      confirmedBy: me.name,
    })),
    failed,
  };
}

/**
 * Say who a line belongs to.
 *
 * **Two sides, two questions, one control.** Owner, 3 Sep 2026:
 *
 * - On an invoice: which deal these goods are part of. A mixed truck is lines
 *   pointing at different deals, and whose goods they are follows from the
 *   deal, because that is where the parties are.
 * - On a settlement: *"When I upload a statement from Kevin, I should be able
 *   to select which deal each line belongs to."*
 *
 * They are the same shape and they save the same way: on their own, the moment
 * the choice is made, with no Confirm. Attributing a line is not a claim about
 * what the line *is* — that is the model link, which is confirmed on purpose
 * because it is a reading of the document. Whose it is, is just a fact somebody
 * has and the app does not.
 *
 * **NULL is a real answer**, not an empty one: on a deal it means ours, and on
 * a settlement it means "work it out from the model links", which is what the
 * app has always done and will keep doing for the 199 lines nobody is going to
 * go back and label.
 */
export async function attributeLineAction(payload: {
  side: string;
  docId: number;
  lineId: number;
  /** The deal this line belongs to, on either side. */
  targetId: number | null;
}): Promise<{ error: string } | { ok: true }> {
  const me = await requireAdmin();
  if (!isSide(payload.side)) return { error: "That is not a document side." };
  const side = payload.side;
  const lineId = Number(payload.lineId);
  const docId = Number(payload.docId);
  if (!lineId || !docId) return { error: "That line is not on this document." };

  const here = await currentWarehouse(me);
  const view = await currentView(me);
  const scope = view.all ? 0 : here.id;
  if (!(await lineBelongsTo(side, lineId, docId, scope))) {
    return { error: "That line is not on this document." };
  }

  const target =
    payload.targetId === null || payload.targetId === 0 ? null : Number(payload.targetId);
  const conn = await db();

  if (target !== null) {
    /* The deal has to be in this building's book — otherwise a stale tab could
       post a line onto another warehouse's deal and the money would follow it
       there. */
    const ok = await conn.get<{ n: number }>(
      `SELECT COUNT(*) AS n FROM consignment_deals
        WHERE id = ? AND warehouse_id = COALESCE(NULLIF(?,0), warehouse_id)`,
      [target, scope]
    );
    if (Number(ok?.n ?? 0) === 0) return { error: "That deal is not in this book." };
  }

  try {
    if (side === "sold") {
      await conn.run("UPDATE consignment_report_lines SET deal_id = ? WHERE id = ?", [target, lineId]);
    } else {
      await conn.run("UPDATE consignment_placement_lines SET deal_id = ? WHERE id = ?", [target, lineId]);
    }
  } catch {
    return { error: "That was not saved." };
  }
  revalidateFor(side, docId);
  return { ok: true };
}

/**
 * Record what the settlement says comes back to us for one line.
 *
 * **The counterparty already did this arithmetic and printed it.** VIP's
 * settlements carry a Supplier column against every SKU — 465 PSUDO Shoes,
 * $8,038.31 of revenue, **$3,554.16 to the supplier** — and the app was
 * ignoring it and recomputing from a 50/50 model, which produced $3,706.55.
 * Near enough to look right and wrong enough to be wrong. On that settlement
 * the seller's actual share runs 42% to 50% by line, so no single percentage
 * reproduces it.
 *
 * Where this is filled in it is the answer: the seller's cut is the difference
 * from gross, no fee or refund is applied on top, and the rest is divided among
 * the supply side. Clearing it goes back to the computed split.
 */
export async function setSupplierAmountAction(payload: {
  reportId: number;
  lineId: number;
  amount: number | null;
}): Promise<{ error: string } | { ok: true }> {
  const me = await requireAdmin();
  const lineId = Number(payload.lineId);
  const docId = Number(payload.reportId);
  if (!lineId || !docId) return { error: "That line is not on this settlement." };

  const here = await currentWarehouse(me);
  const view = await currentView(me);
  const scope = view.all ? 0 : here.id;
  if (!(await lineBelongsTo("sold", lineId, docId, scope))) {
    return { error: "That line is not on this settlement." };
  }

  const amount =
    payload.amount === null || payload.amount === undefined ? null : Number(payload.amount);
  if (amount !== null && (!Number.isFinite(amount) || amount < 0)) {
    return { error: "That is not an amount." };
  }

  const conn = await db();
  try {
    await conn.run("UPDATE consignment_report_lines SET supplier_amount = ? WHERE id = ?", [
      amount, lineId,
    ]);
  } catch {
    return { error: "That was not saved." };
  }
  revalidateFor("sold", docId);
  return { ok: true };
}

/**
 * Put every line of one settlement on the same deal.
 *
 * **Because two hundred lines is not a thing anybody should click through.**
 * Owner, 4 Sep 2026: *"Why do they all say work it out? Everything except the
 * PSUDO should be from the Coffee Appliances deal — select every single one and
 * choose Coffee Appliances."* On a book with one standing agreement that is the
 * answer for almost every line, and asking for it one row at a time is asking
 * for it not to be done.
 *
 * **Lines already assigned are left alone.** A settlement can carry goods from
 * two deals — the shoes and the coffee arrived on the same document — and a
 * bulk action that overwrote a stated deal would undo exactly the judgement it
 * is meant to save time on.
 */
export async function assignWholeSettlementAction(formData: FormData) {
  const me = await requireAdmin();
  const reportId = Number(formData.get("report_id"));
  const raw = String(formData.get("deal_id") ?? "").trim();
  const dealId = raw === "" || raw === "0" ? null : Number(raw);
  if (!Number.isFinite(reportId) || reportId <= 0) return;

  const here = await currentWarehouse(me);
  const view = await currentView(me);
  const scope = view.all ? 0 : here.id;
  const conn = await db();

  const doc = await conn.get<{ id: number }>(
    `SELECT id FROM consignment_reports
      WHERE id = ? AND warehouse_id = COALESCE(NULLIF(?,0), warehouse_id)`,
    [reportId, scope]
  );
  if (!doc) return;

  if (dealId !== null) {
    const deal = await conn.get<{ id: number }>(
      `SELECT id FROM consignment_deals
        WHERE id = ? AND warehouse_id = COALESCE(NULLIF(?,0), warehouse_id)`,
      [dealId, scope]
    );
    if (!deal) return;
    await conn.run(
      "UPDATE consignment_report_lines SET deal_id = ? WHERE report_id = ? AND deal_id IS NULL",
      [dealId, reportId]
    );
  } else {
    /* Clearing is the deliberate opposite and does take every line, because
       "none of these are stated" is itself a whole-document statement. */
    await conn.run("UPDATE consignment_report_lines SET deal_id = NULL WHERE report_id = ?", [reportId]);
  }
  revalidateFor("sold", reportId);
}

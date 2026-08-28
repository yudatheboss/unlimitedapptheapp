"use server";

/* scope-ok: every write stamps warehouse_id from currentWarehouse. Reads that
   list a building's placements/reports/wires take a scope token and use
   COALESCE(NULLIF(?,0), warehouse_id). Sellers and providers are shared on
   purpose: the same company takes goods from both docks. */

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdmin, requireFinanceView } from "@/lib/auth";
import { db, nowIso } from "@/lib/db";
import { currentWarehouse, currentView } from "@/lib/warehouse";
import { todayKey } from "@/lib/format";
import { signedUploadUrl, deleteOrphan } from "@/lib/storage";
import {
  insertFile,
  insertIncomingWire,
  insertPlacement,
  insertReport,
  linesFromBulkMoveGroup,
  openLinesForSeller,
  owedOnReports,
  recognizeOurSheet,
  type DraftLine,
  type IncomingReportLine,
} from "@/lib/consignment";
import { allocateFifo, suggestMatch } from "@/lib/consignment-match";
import { bucketNames, listBuckets, nameKey } from "@/lib/consignment-buckets";

function revalidateAll() {
  revalidatePath("/admin/consignment");
}

function validDay(raw: string): string {
  const day = String(raw ?? "").trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : todayKey();
}

function pct(raw: unknown, fallback: number): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0 || n > 100) return fallback;
  return n;
}

export async function createProviderAction(formData: FormData) {
  await requireAdmin();
  const name = String(formData.get("name") ?? "").trim();
  if (!name) redirect("/admin/consignment?error=provider");
  const conn = await db();
  const existing = await conn.get<{ id: number }>(
    "SELECT id FROM consignment_providers WHERE LOWER(TRIM(name)) = LOWER(TRIM(?))",
    [name]
  );
  if (!existing) {
    try {
      await conn.run(
        "INSERT INTO consignment_providers (name, is_us, created_at) VALUES (?, 0, ?)",
        [name, nowIso()]
      );
    } catch {
      // unique index: the row exists either way
    }
  }
  revalidateAll();
  redirect("/admin/consignment");
}

export async function signConsignmentUploadAction(
  filename: string
): Promise<{ path: string; url: string } | { error: string }> {
  await requireAdmin();
  const signed = await signedUploadUrl(String(filename ?? "file").slice(-120), "consignment");
  if ("error" in signed) return { error: signed.error };
  return { path: signed.path, url: signed.url };
}

export async function bulkMoveLinesAction(
  buyerId: number,
  performedAt: string
): Promise<{ sku: string; name: string; model_number: string; qty: number }[]> {
  await requireFinanceView();
  if (!buyerId || !performedAt) return [];
  return linesFromBulkMoveGroup(buyerId, performedAt);
}

export async function openLinesAction(sellerId: number): Promise<
  { id: number; placement_id: number; sku: string | null; name: string; model_number: string | null; remaining: number }[]
> {
  const me = await requireFinanceView();
  const here = await currentWarehouse(me);
  const view = await currentView(me);
  const scope = view.all ? 0 : here.id;
  if (!sellerId) return [];
  const rows = await openLinesForSeller(sellerId, scope);
  return rows.map((r) => ({
    id: r.id,
    placement_id: r.placement_id,
    sku: r.sku,
    name: r.name,
    model_number: r.model_number,
    remaining: r.remaining,
  }));
}

/** What each settlement still owes us, which is what a wire pays down. */
export async function owedAction(
  sellerId: number
): Promise<
  { report_id: number; reported_on: string; period_start: string | null; period_end: string | null; owed: number }[]
> {
  const me = await requireFinanceView();
  const here = await currentWarehouse(me);
  const view = await currentView(me);
  const scope = view.all ? 0 : here.id;
  if (!sellerId) return [];
  return owedOnReports(sellerId, scope);
}

type Uploaded = { path: string; name: string; type: string; size: number };

export async function createPlacementAction(payload: {
  sellerId: number;
  providerId: number;
  placedOn: string;
  /* Which agreement this deal was written under. Both regimes are live, so
     it is stored and never assumed. */
  terms: "straight" | "waterfall";
  platformFeePct: number;
  orderNumber: string | null;
  freight: number | null;
  bulkMoveBuyerId: number | null;
  bulkMoveAt: string | null;
  sellerSplitPct: number;
  providerOfRemainderPct: number;
  note: string | null;
  lines: DraftLine[];
  file: Uploaded | null;
  /* A brokered pickup produces one. It is proof and a cost, never a fourth
     thing to reconcile: it does not touch placed, sold or remaining. */
  shippingFile: Uploaded | null;
}): Promise<{ error: string } | { id: number }> {
  const me = await requireAdmin();
  const here = await currentWarehouse(me);
  if (!payload.sellerId || !payload.providerId || !payload.lines.length) {
    return { error: "A seller, a provider and at least one line are required." };
  }
  const lines = payload.lines.filter((l) => l.name.trim() && l.qty > 0);
  if (!lines.length) return { error: "A seller, a provider and at least one line are required." };

  const conn = await db();
  const seller = await conn.get<{ id: number }>("SELECT id FROM buyers WHERE id = ?", [payload.sellerId]);
  if (!seller) return { error: "That seller does not exist." };

  /* **An imported Clients lot is ours by definition.**
     It came off our own shelves and left through `bulkMoveToBuyer`, so the
     provider is the company and not a question worth asking. Decided here
     rather than trusted from the form, because a stale tab could post any
     provider id against a lot that plainly belongs to us, and the split of our
     remainder would then pay a third party for our own machines. */
  let providerId = payload.providerId;
  if (payload.bulkMoveBuyerId && payload.bulkMoveAt) {
    const lot = await conn.get<{ n: number }>(
      /* scope-ok: one grouped sale, named by the pair Clients groups on. */
      `SELECT COUNT(*) AS n FROM bulk_moves
        WHERE buyer_id = ? AND performed_at = ? AND deal_kind = 'consignment'`,
      [payload.bulkMoveBuyerId, payload.bulkMoveAt]
    );
    if (!Number(lot?.n ?? 0)) return { error: "That Clients order is not a consignment." };
    if (payload.bulkMoveBuyerId !== payload.sellerId) {
      return { error: "The seller must be the client that order went to." };
    }
    const already = await conn.get<{ id: number }>(
      `SELECT id FROM consignment_placements
        WHERE bulk_move_buyer_id = ? AND bulk_move_at = ?`,
      [payload.bulkMoveBuyerId, payload.bulkMoveAt]
    );
    if (already) return { error: "That Clients order has already been imported." };
    const us = await conn.get<{ id: number }>(
      "SELECT id FROM consignment_providers WHERE is_us = 1"
    );
    if (!us) return { error: "There is no provider row for the company." };
    providerId = us.id;
  }

  const provider = await conn.get<{ is_us: number }>(
    "SELECT is_us FROM consignment_providers WHERE id = ?",
    [providerId]
  );
  if (!provider) return { error: "That provider does not exist." };

  const sellerSplit = pct(payload.sellerSplitPct, 50);
  const providerRemainder = provider.is_us ? 0 : pct(payload.providerOfRemainderPct, 50);

  try {
    const id = await conn.tx(async (c) => {
      const placementId = await insertPlacement(c, {
        sellerId: payload.sellerId,
        providerId,
        placedOn: validDay(payload.placedOn),
        terms: payload.terms === "waterfall" ? "waterfall" : "straight",
        /* A fee only exists under the waterfall. Storing one on a straight
           deal would sit there waiting for somebody to start applying it. */
        platformFeePct: payload.terms === "waterfall" ? pct(payload.platformFeePct, 20) : 0,
        orderNumber: payload.orderNumber,
        freight: payload.freight != null && payload.freight > 0 ? payload.freight : null,
        bulkMoveBuyerId: payload.bulkMoveBuyerId,
        bulkMoveAt: payload.bulkMoveAt,
        sellerSplitPct: sellerSplit,
        providerOfRemainderPct: providerRemainder,
        note: payload.note,
        warehouseId: here.id,
        createdBy: me.id,
        createdAt: nowIso(),
        lines,
      });
      if (payload.file) {
        await insertFile(c, "placement", placementId, payload.file, me.id, nowIso(), "manifest");
      }
      if (payload.shippingFile) {
        await insertFile(c, "placement", placementId, payload.shippingFile, me.id, nowIso(), "shipping_invoice");
      }
      return placementId;
    });
    revalidateAll();
    return { id };
  } catch {
    if (payload.file) await deleteOrphan(payload.file.path);
    if (payload.shippingFile) await deleteOrphan(payload.shippingFile.path);
    /* The unique index catches an import the SELECT above could not see: two
       requests in flight at once, which is what a double-clicked Save is. */
    return {
      error: payload.bulkMoveBuyerId
        ? "That Clients order has already been imported."
        : "The placement was not saved.",
    };
  }
}

/** Is a file the person picked actually our own Clients sheet? */
export async function recognizeSheetAction(
  filename: string
): Promise<{ buyer_id: number; performed_at: string; buyer_name: string; qty: number; order_number: string | null } | null> {
  const me = await requireFinanceView();
  const here = await currentWarehouse(me);
  const view = await currentView(me);
  const scope = view.all ? 0 : here.id;
  const hit = await recognizeOurSheet(filename, scope);
  if (!hit) return null;
  return {
    buyer_id: hit.buyer_id,
    performed_at: hit.performed_at,
    buyer_name: hit.buyer_name,
    qty: Number(hit.qty),
    order_number: hit.order_number,
  };
}

export async function createReportAction(payload: {
  sellerId: number;
  periodStart: string | null;
  periodEnd: string | null;
  reportedOn: string;
  /* Off the gross before anybody's split, exactly as the settlement states. */
  refunds: number;
  eventIds: string | null;
  channel: string | null;
  partial: boolean;
  lines: IncomingReportLine[];
  file: Uploaded | null;
}): Promise<{ error: string } | { id: number }> {
  const me = await requireAdmin();
  const here = await currentWarehouse(me);
  if (!payload.sellerId || !payload.lines.length) {
    return { error: "A seller and at least one line are required." };
  }
  const lines = payload.lines.filter((l) => l.qty_sold > 0);
  if (!lines.length) return { error: "A seller and at least one line are required." };

  const conn = await db();
  const seller = await conn.get<{ id: number }>("SELECT id FROM buyers WHERE id = ?", [payload.sellerId]);
  if (!seller) return { error: "That seller does not exist." };

  /* **A match can only consume what is still out of that product.**
     The recon key is a product and a quantity, so 250 reported against 200
     placed is not a match for 250: it is a match for what remains and a
     leftover quantity somebody has to explain. Allowing the overshoot made a
     placement read -50 remaining and, because a provider's figure sums its
     placements, quietly pulled that 50 off genuinely outstanding stock
     elsewhere. Nothing errored and the total simply understated what was out.

     Summed across the whole submission, because two lines can each fit and
     still not fit together. A line matched to another seller's placement is
     not in `open` at all, so this refuses that too. */
  const view = await currentView(me);
  const scope = view.all ? 0 : here.id;
  const wanted = new Map<number, number>();
  for (const l of lines) {
    if (l.placement_line_id) {
      wanted.set(l.placement_line_id, (wanted.get(l.placement_line_id) ?? 0) + l.qty_sold);
    }
  }
  if (wanted.size) {
    const open = await openLinesForSeller(payload.sellerId, scope);
    const byId = new Map(open.map((o) => [o.id, o]));
    const over = [...wanted.entries()]
      .filter(([id, qty]) => qty > (byId.get(id)?.remaining ?? 0))
      .map(([id, qty]) => `${byId.get(id)?.name ?? "That product"} has ${byId.get(id)?.remaining ?? 0} still out, not ${qty}`);
    if (over.length) {
      return { error: `${over.join(". ")}. Leave the extra unmatched.` };
    }
  }

  try {
    const id = await conn.tx(async (c) => {
      const reportId = await insertReport(c, {
        sellerId: payload.sellerId,
        periodStart: payload.periodStart,
        periodEnd: payload.periodEnd,
        reportedOn: validDay(payload.reportedOn),
        status: "confirmed",
        refunds: Number.isFinite(payload.refunds) && payload.refunds > 0 ? payload.refunds : 0,
        eventIds: payload.eventIds,
        channel: payload.channel,
        partial: Boolean(payload.partial),
        warehouseId: here.id,
        createdBy: me.id,
        createdAt: nowIso(),
        lines,
      });
      if (payload.file) {
        await insertFile(c, "report", reportId, payload.file, me.id, nowIso(), "report");
      }
      return reportId;
    });
    revalidateAll();
    return { id };
  } catch {
    if (payload.file) await deleteOrphan(payload.file.path);
    return { error: "The report was not saved." };
  }
}

/**
 * Remove a placement that has never matched a sale.
 *
 * The linked Clients lot, if any, is left exactly as it is so the import can
 * be tried again. Only consignment rows and any uploaded files go away.
 */
export async function deletePlacementAction(
  placementId: number
): Promise<{ error: string } | { ok: true }> {
  await requireAdmin();
  if (!placementId) return { error: "That placement does not exist." };

  const conn = await db();
  const placement = await conn.get<{ id: number; provider_id: number }>(
    "SELECT id, provider_id FROM consignment_placements WHERE id = ?",
    [placementId]
  );
  if (!placement) return { error: "That placement does not exist." };

  const lines = await conn.all<{ sold_qty: number }>(
    `SELECT COALESCE((SELECT SUM(rl.qty_sold)
                        FROM consignment_report_lines rl
                        JOIN consignment_reports r ON r.id = rl.report_id AND r.status = 'confirmed'
                       WHERE rl.placement_line_id = l.id), 0) AS sold_qty
       FROM consignment_placement_lines l
      WHERE l.placement_id = ?`,
    [placementId]
  );
  if (lines.some((l) => Number(l.sold_qty) > 0)) {
    return { error: "This placement has matched sales and cannot be deleted." };
  }

  const wireAlloc = await conn.get<{ n: number }>(
    "SELECT COUNT(*) AS n FROM consignment_wire_allocations WHERE placement_id = ?",
    [placementId]
  );
  if (Number(wireAlloc?.n ?? 0) > 0) {
    return { error: "An incoming wire is allocated to this placement and it cannot be deleted." };
  }

  const reportRefs = await conn.get<{ n: number }>(
    `SELECT COUNT(*) AS n
       FROM consignment_report_lines rl
       JOIN consignment_placement_lines pl ON pl.id = rl.placement_line_id
      WHERE pl.placement_id = ?`,
    [placementId]
  );
  if (Number(reportRefs?.n ?? 0) > 0) {
    return { error: "A report still references this placement and it cannot be deleted." };
  }

  const files = await conn.all<{ storage_path: string }>(
    "SELECT storage_path FROM consignment_files WHERE placement_id = ?",
    [placementId]
  );

  try {
    await conn.tx(async (c) => {
      await c.run("DELETE FROM consignment_files WHERE placement_id = ?", [placementId]);
      await c.run("DELETE FROM consignment_placement_lines WHERE placement_id = ?", [placementId]);
      const removed = await c.run("DELETE FROM consignment_placements WHERE id = ?", [placementId]);
      if (!removed.changes) throw new Error("placement missing");
    });
  } catch {
    return { error: "The placement was not deleted." };
  }

  for (const f of files) {
    await deleteOrphan(f.storage_path);
  }

  revalidateAll();
  revalidatePath(`/admin/consignment/placements/${placementId}`);
  revalidatePath(`/admin/consignment/providers/${placement.provider_id}`);
  return { ok: true };
}

export async function createWireAction(payload: {
  sellerId: number;
  amount: number;
  wiredOn: string;
  note: string | null;
  confirmationNo: string | null;
  file: Uploaded | null;
}): Promise<{ error: string } | { id: number }> {
  const me = await requireAdmin();
  const here = await currentWarehouse(me);
  if (!payload.sellerId || !Number.isFinite(payload.amount) || payload.amount <= 0) {
    return { error: "A seller and a positive amount are required." };
  }
  const view = await currentView(me);
  const scope = view.all ? 0 : here.id;
  /* Onto settlements, oldest first. Their memo is a date range, so a payment
     usually matches one settlement's payout exactly. */
  const owed = await owedOnReports(payload.sellerId, scope);
  const allocations = allocateFifo(payload.amount, owed);

  const conn = await db();
  try {
    const id = await conn.tx(async (c) => {
      const wireId = await insertIncomingWire(c, {
        sellerId: payload.sellerId,
        amount: payload.amount,
        wiredOn: validDay(payload.wiredOn),
        note: payload.note,
        confirmationNo: payload.confirmationNo,
        warehouseId: here.id,
        createdBy: me.id,
        createdAt: nowIso(),
        allocations,
      });
      if (payload.file) {
        await insertFile(c, "wire", wireId, payload.file, me.id, nowIso(), "wire");
      }
      return wireId;
    });
    revalidateAll();
    return { id };
  } catch {
    if (payload.file) await deleteOrphan(payload.file.path);
    return { error: "The wire was not saved." };
  }
}

/* ---------------------------------------------------------------------------
   Buckets — mapping product names to what the count is kept in.

   Every write here touches `consignment_buckets` and `consignment_bucket_names`
   only. The document tables are never written: a settlement line keeps saying
   what the settlement said, and the classification sits beside it. So a wrong
   bucket is always one click from being right and can never cost a document.
   --------------------------------------------------------------------------- */

export async function createBucketAction(
  sellerId: number, name: string, kind: "machine" | "consumable"
): Promise<{ error: string } | { id: number }> {
  const me = await requireAdmin();
  const clean = String(name ?? "").trim().slice(0, 80);
  if (!clean) return { error: "A bucket needs a name." };
  const conn = await db();
  try {
    const row = await conn.get<{ id: number }>(
      `INSERT INTO consignment_buckets (seller_id, name, kind, sort_order, created_by, created_at)
       VALUES (?, ?, ?, 0, ?, ?) RETURNING id`,
      [sellerId, clean, kind === "consumable" ? "consumable" : "machine", me.id, nowIso()]
    );
    revalidateAll();
    revalidatePath("/admin/consignment/buckets");
    revalidatePath("/admin/consignment/holding");
    if (!row?.id) return { error: "The bucket was not saved." };
    return { id: row.id };
  } catch {
    /* The unique index on (seller_id, name) did its job. */
    return { error: "There is already a bucket with that name." };
  }
}

/**
 * Put one product name in a bucket, or take it out.
 *
 * `bucketId` of 0 unmaps. The row is deleted rather than pointed at nothing,
 * because "not mapped" and "mapped to nowhere" are the same fact and two ways
 * of writing it is two things to read.
 */
export async function assignNameAction(
  sellerId: number, side: "placed" | "sold", name: string, bucketId: number
): Promise<{ error: string } | { ok: true }> {
  const me = await requireAdmin();
  if (side !== "placed" && side !== "sold") return { error: "Unknown side." };
  const key = nameKey(name);
  if (!key) return { error: "That name cannot be mapped." };

  const conn = await db();
  try {
    await conn.tx(async (c) => {
      await c.run("DELETE FROM consignment_bucket_names WHERE side = ? AND name_key = ?", [side, key]);
      if (bucketId) {
        /* Confirm the bucket belongs to this seller before pointing at it. A
           form post can name any id, and one seller's name in another's bucket
           would put goods on the wrong book. */
        const owns = await c.get<{ id: number }>(
          "SELECT id FROM consignment_buckets WHERE id = ? AND seller_id = ?",
          [bucketId, sellerId]
        );
        if (!owns?.id) throw new Error("bucket not on this book");
        await c.run(
          `INSERT INTO consignment_bucket_names
             (bucket_id, side, name_key, name, confidence, created_by, created_at)
           VALUES (?, ?, ?, ?, 'confirmed', ?, ?)`,
          [bucketId, side, key, String(name).slice(0, 200), me.id, nowIso()]
        );
      }
    });
  } catch {
    return { error: "That name was not moved." };
  }
  revalidateAll();
  revalidatePath("/admin/consignment/buckets");
  revalidatePath("/admin/consignment/holding");
  return { ok: true };
}

/**
 * Offer a bucket for every name that has none, using the same name score the
 * settlement upload uses.
 *
 * Written as **suggestions**, never confirmations. A suggestion counts in the
 * totals exactly like a confirmation does, because refusing to count it would
 * make the screen answer a different question than the one asked. What it does
 * is stay visibly a suggestion until somebody says otherwise, so nobody reads a
 * guess as a decision.
 */
export async function suggestBucketsAction(
  sellerId: number
): Promise<{ error: string } | { mapped: number; left: number }> {
  const me = await requireAdmin();
  const view = await currentView(me);
  const here = await currentWarehouse(me);
  const scope = view.all ? 0 : here.id;

  const buckets = await listBuckets(sellerId);
  if (buckets.length === 0) return { error: "Make a bucket first, then names can go in one." };
  const names = await bucketNames(sellerId, scope);
  const open = names.filter((n) => n.bucketId == null);
  if (open.length === 0) return { mapped: 0, left: 0 };

  const targets = buckets.map((b) => ({
    id: b.id, sku: null, name: b.name, model_number: null, remaining: 1,
  }));

  const conn = await db();
  let mapped = 0;
  await conn.tx(async (c) => {
    for (const n of open) {
      const sug = suggestMatch({ sku: "", name: n.name }, targets);
      if (sug.targetId == null) continue;
      await c.run(
        `INSERT INTO consignment_bucket_names
           (bucket_id, side, name_key, name, confidence, created_by, created_at)
         VALUES (?, ?, ?, ?, 'suggested', ?, ?)`,
        [sug.targetId, n.side, n.nameKey, n.name.slice(0, 200), me.id, nowIso()]
      );
      mapped++;
    }
  });
  revalidateAll();
  revalidatePath("/admin/consignment/buckets");
  revalidatePath("/admin/consignment/holding");
  return { mapped, left: open.length - mapped };
}

/**
 * Save the whole mapping screen in one submit.
 *
 * 162 names is 162 decisions, and a save button per row would be 162 round
 * trips and a page that jumps under the cursor. The screen posts every select
 * at once as `map:<side>:<name_key>` and this replaces the mapping wholesale
 * for the keys it was given.
 *
 * Only keys present in the form are touched, so a filtered or paged screen can
 * post its own subset later without wiping what it did not show. The name
 * itself rides along as `name:<side>:<name_key>` because the key is lossy by
 * design and the screen has to be able to print what the document said.
 */
export async function saveBucketMapAction(formData: FormData): Promise<void> {
  const me = await requireAdmin();
  const sellerId = Number(formData.get("sellerId"));
  if (!sellerId) redirect("/admin/consignment/buckets?error=seller");

  const mine = new Set((await listBuckets(sellerId)).map((b) => b.id));
  const rows: { side: string; key: string; name: string; bucketId: number }[] = [];
  for (const [field, value] of formData.entries()) {
    if (!field.startsWith("map:")) continue;
    const [, side, key] = field.split(":");
    if ((side !== "placed" && side !== "sold") || !key) continue;
    const bucketId = Number(value) || 0;
    /* A form post can name any bucket. One seller's name inside another's
       bucket would put goods on the wrong book, so anything not on this book
       is dropped rather than trusted. */
    if (bucketId && !mine.has(bucketId)) continue;
    rows.push({
      side, key,
      name: String(formData.get(`name:${side}:${key}`) ?? "").slice(0, 200),
      bucketId,
    });
  }
  if (rows.length === 0) redirect("/admin/consignment/buckets");

  const conn = await db();
  const at = nowIso();
  await conn.tx(async (c) => {
    for (const r of rows) {
      await c.run(
        "DELETE FROM consignment_bucket_names WHERE side = ? AND name_key = ?",
        [r.side, r.key]
      );
      if (r.bucketId) {
        await c.run(
          `INSERT INTO consignment_bucket_names
             (bucket_id, side, name_key, name, confidence, created_by, created_at)
           VALUES (?, ?, ?, ?, 'confirmed', ?, ?)`,
          [r.bucketId, r.side, r.key, r.name, me.id, at]
        );
      }
    }
  });
  revalidateAll();
  revalidatePath("/admin/consignment/buckets");
  revalidatePath("/admin/consignment/holding");
  redirect("/admin/consignment/buckets?saved=1");
}

/** Form wrappers, so a page can post straight to these without a client shim. */
export async function createBucketFormAction(formData: FormData): Promise<void> {
  const sellerId = Number(formData.get("sellerId"));
  const name = String(formData.get("name") ?? "");
  const kind = String(formData.get("kind") ?? "machine") === "consumable" ? "consumable" : "machine";
  const res = await createBucketAction(sellerId, name, kind);
  if ("error" in res) redirect(`/admin/consignment/buckets?error=${encodeURIComponent(res.error)}`);
  redirect("/admin/consignment/buckets");
}

export async function suggestBucketsFormAction(formData: FormData): Promise<void> {
  const sellerId = Number(formData.get("sellerId"));
  const res = await suggestBucketsAction(sellerId);
  if ("error" in res) redirect(`/admin/consignment/buckets?error=${encodeURIComponent(res.error)}`);
  redirect(`/admin/consignment/buckets?suggested=${res.mapped}`);
}

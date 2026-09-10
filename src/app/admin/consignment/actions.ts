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
  insertDepositAccount,
  insertFile,
  insertIncomingWire,
  insertOutgoingWire,
  insertPlacement,
  insertReport,
  linesFromBulkMoveGroup,
  openLinesForSeller,
  owedOnReports,
  recognizeOurSheet,
  updateWireRecord,
  type DocType,
  type DraftLine,
  type IncomingReportLine,
} from "@/lib/consignment";
import { allocateFifo } from "@/lib/consignment-match";
import { droppedSql, saveLink } from "@/lib/consignment-skus";
import { isWireMethod } from "@/lib/wire-method";
import { replaceOwners } from "@/lib/consignment-owners";

function revalidateAll() {
  revalidatePath("/admin/consignment");
  revalidatePath("/admin/consignment/settings");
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

/**
 * Add an account money can land in.
 *
 * **The last four digits, never the number.** The form asks for a hint and this
 * keeps only digits and only the last four of them, so a full account number
 * pasted into the box cannot be stored even by accident. There is no column
 * that could hold one.
 */
export async function createDepositAccountAction(formData: FormData) {
  const me = await requireAdmin();
  const entityName = String(formData.get("entity_name") ?? "").trim();
  if (!entityName) redirect("/admin/consignment/settings?error=account");
  const bankName = String(formData.get("bank_name") ?? "").trim() || null;
  const rawHint = String(formData.get("account_hint") ?? "").replace(/\D/g, "");
  const accountHint = rawHint ? rawHint.slice(-4) : null;
  const notes = String(formData.get("notes") ?? "").trim() || null;

  const conn = await db();
  try {
    await conn.tx((c) =>
      insertDepositAccount(c, {
        entityName, bankName, accountHint, notes,
        createdBy: me.id, createdAt: nowIso(),
      })
    );
  } catch {
    // the unique index already holds this entity + bank + last four
  }
  revalidateAll();
  redirect("/admin/consignment/settings");
}

/**
 * Record what the bank says about a payment already entered.
 *
 * Thirteen payments existed before any of this was asked for, so the method and
 * the account they landed in have to be fillable after the fact. Nothing is
 * inferred: an empty box stays empty, and a receipt for a payment with no
 * account simply does not issue.
 */
export async function updateWireAction(formData: FormData) {
  await requireAdmin();
  const id = Number(formData.get("id"));
  if (!Number.isFinite(id) || id <= 0) redirect("/admin/consignment");

  const rawMethod = String(formData.get("method") ?? "").trim();
  const method = isWireMethod(rawMethod) ? rawMethod : null;
  const rawAccount = Number(formData.get("deposit_account_id"));
  const depositAccountId = Number.isFinite(rawAccount) && rawAccount > 0 ? rawAccount : null;
  const confirmationNo = String(formData.get("confirmation_no") ?? "").trim() || null;
  const note = String(formData.get("note") ?? "").trim() || null;

  const conn = await db();
  await conn.tx((c) => updateWireRecord(c, id, { method, depositAccountId, confirmationNo, note }));
  revalidateAll();
  revalidatePath(`/admin/consignment/wires/${id}`);
  redirect(`/admin/consignment/wires/${id}?saved=1`);
}

/**
 * Replace a deal's ownership.
 *
 * **The slices must make 100 and the check is here, not in the schema.** A deal
 * being typed passes through totals that do not add up, so the table stays
 * permissive and the one write path enforces the invariant. A pie at 90% would
 * leave a tenth of the money with no claimant and no error.
 *
 * Replace rather than merge: editing a pie is one decision about the whole pie,
 * so a partner removed and another added land in the same transaction and the
 * deal is never half-edited.
 */
/**
 * Pay a partner what their slices earned.
 *
 * Recorded, not allocated: the ledger is earned-less-paid, so a payment simply
 * reduces the balance. Overpaying is allowed and shows as a negative owed — a
 * figure somebody can see and correct is better than a refusal that hides a
 * mistake already made at the bank.
 */
export async function payProviderAction(formData: FormData) {
  const me = await requireAdmin();
  const here = await currentWarehouse(me);
  const providerId = Number(formData.get("provider_id"));
  const amount = Number(formData.get("amount"));
  if (!Number.isFinite(providerId) || providerId <= 0) redirect("/admin/consignment");
  if (!Number.isFinite(amount) || amount <= 0) {
    redirect("/admin/consignment/pay?error=amount");
  }
  const rawMethod = String(formData.get("method") ?? "").trim();
  const conn = await db();
  await conn.tx((c) =>
    insertOutgoingWire(c, {
      providerId,
      amount,
      wiredOn: validDay(String(formData.get("wired_on") ?? "")),
      note: String(formData.get("note") ?? "").trim() || null,
      confirmationNo: String(formData.get("confirmation_no") ?? "").trim() || null,
      method: isWireMethod(rawMethod) ? rawMethod : null,
      warehouseId: here.id,
      createdBy: me.id,
      createdAt: nowIso(),
    })
  );
  revalidateAll();
  revalidatePath("/admin/consignment/people");
  redirect("/admin/consignment/people?paid=1");
}

export async function saveOwnersAction(payload: {
  placementId: number;
  slices: { providerId: number; pct: number; invested: number | null; note: string | null }[];
}): Promise<{ error: string } | { ok: true }> {
  const me = await requireAdmin();
  const dealId = Number(payload.placementId);
  if (!Number.isFinite(dealId) || dealId <= 0) {
    return { error: "That is not a deal." };
  }
  /* **A stake is typed and a contribution is recorded beside it.** For a day
     the percentages were derived from what each partner paid in. Owner, 3 Sep
     2026: *"Each one of the parties is gonna have an investment amount or
     whatever — none of this amount is stake ownership."* Right: people take a
     share for work, for finding the goods, for carrying the risk, and the money
     on the table is one input to that and not the conclusion. So the stakes
     must make 100 and the money is never consulted. */
  const slices = (payload.slices ?? []).filter(
    (s) => Number.isFinite(s.providerId) && s.providerId > 0 && Number.isFinite(s.pct) && s.pct > 0
  );
  if (slices.length === 0) return { error: "A deal needs at least one party." };

  const seen = new Set<number>();
  for (const s of slices) {
    if (seen.has(s.providerId)) return { error: "The same party is on this deal twice." };
    seen.add(s.providerId);
    if (s.pct > 100) return { error: "No stake can be more than 100%." };
    if ((s.invested ?? 0) < 0) return { error: "A contribution cannot be negative." };
  }
  const total = slices.reduce((a, s) => a + s.pct, 0);
  /* Rounded before comparing: 33.34 + 33.33 + 33.33 is a finished pie. */
  if (Math.abs(total - 100) > 0.005) {
    return { error: `The stakes add up to ${total.toFixed(2)}%. They have to make 100.` };
  }

  const conn = await db();
  const here = await currentWarehouse(me);
  const view = await currentView(me);
  const scope = view.all ? 0 : here.id;
  /* The deal has to be one this person can see, or the id in the payload is a
     way into another building's book. */
  const deal = await conn.get<{ id: number }>(
    `SELECT id FROM consignment_deals
      WHERE id = ? AND warehouse_id = COALESCE(NULLIF(?,0), warehouse_id)`,
    [dealId, scope]
  );
  if (!deal) return { error: "That deal is not in this building's book." };

  try {
    await conn.tx((c) =>
      replaceOwners(
        c,
        dealId,
        slices.map((s) => ({
          providerId: s.providerId,
          pct: s.pct,
          invested: (s.invested ?? 0) > 0 ? (s.invested as number) : null,
          note: s.note,
        })),
        me.id,
        nowIso()
      )
    );
  } catch {
    return { error: "The ownership was not saved." };
  }
  revalidateAll();
  revalidatePath(`/admin/consignment/deals/${dealId}`);
  return { ok: true };
}

/**
 * Make a deal.
 *
 * **A deal is an agreement, not a shipment.** Owner, 3 Sep 2026: *"It's not a
 * specific deal, it's more of like a lifetime deal with that person."* So it is
 * created once, named after who it is with, and invoices are pointed at it
 * afterwards — which is why this takes a name and nothing else. Everything a
 * deal knows beyond its name is either edited on its page or derived from the
 * invoices assigned to it.
 */
export async function createDealAction(formData: FormData) {
  const me = await requireAdmin();
  const name = String(formData.get("name") ?? "").trim();
  if (!name) return;
  const here = await currentWarehouse(me);
  const conn = await db();
  await conn.run(
    `INSERT INTO consignment_deals (name, warehouse_id, created_by, created_at)
     VALUES (?, ?, ?, ?)`,
    [name, here.id, me.id, nowIso()]
  );
  revalidateAll();
  redirect("/admin/consignment/deals");
}

/**
 * Rename a deal, or state what the whole thing is worth.
 *
 * **The size is an override and normally should not be set.** Adding up the
 * invoices is the better answer whenever it exists, because it cannot drift
 * from the paperwork. But plenty of consignment invoices carry no cost at all,
 * and a partnership whose worth nobody can state is one whose split cannot be
 * worked out from what each person paid in. Clearing the box goes back to
 * adding the invoices up.
 */
export async function updateDealAction(formData: FormData) {
  const me = await requireAdmin();
  const id = Number(formData.get("deal_id"));
  if (!Number.isFinite(id) || id <= 0) return;
  const here = await currentWarehouse(me);
  const view = await currentView(me);
  const scope = view.all ? 0 : here.id;
  const conn = await db();
  const deal = await conn.get<{ id: number }>(
    `SELECT id FROM consignment_deals
      WHERE id = ? AND warehouse_id = COALESCE(NULLIF(?,0), warehouse_id)`,
    [id, scope]
  );
  if (!deal) return;

  const name = String(formData.get("name") ?? "").trim();
  const rawSize = String(formData.get("size") ?? "").trim();
  const size = rawSize === "" ? null : Number(rawSize);
  const note = String(formData.get("note") ?? "").trim() || null;
  if (!name) return;
  if (size !== null && (!Number.isFinite(size) || size < 0)) return;

  /* **v93 — what the deal cost, in its two halves.** Owner, 10 Sep 2026: *"We
     have the product total cost, and then we have the shipping total cost."*
     Both are stated rather than summed, so both are edited here beside the
     name. An empty box is NULL, which means nobody has said yet, and that is a
     different fact from zero.

     Absent fields are left alone rather than blanked, so a form that sends only
     the name does not quietly wipe two figures somebody typed last week. */
  const money = (key: string): { set: boolean; value: number | null } => {
    if (!formData.has(key)) return { set: false, value: null };
    const raw = String(formData.get(key) ?? "").trim();
    if (raw === "") return { set: true, value: null };
    const n = Number(raw);
    return Number.isFinite(n) && n >= 0 ? { set: true, value: n } : { set: false, value: null };
  };
  const product = money("product_cost");
  const shipping = money("shipping_cost");

  await conn.run(
    "UPDATE consignment_deals SET name = ?, size = ?, note = ? WHERE id = ?",
    [name, size, note, id]
  );
  if (product.set) {
    await conn.run("UPDATE consignment_deals SET product_cost = ? WHERE id = ?", [product.value, id]);
  }
  if (shipping.set) {
    await conn.run("UPDATE consignment_deals SET shipping_cost = ? WHERE id = ?", [shipping.value, id]);
  }
  revalidateAll();
  revalidatePath(`/admin/consignment/deals/${id}`);
}

/**
 * Put an invoice into a deal, or take it out.
 *
 * *"I should be able to apply the first 11 invoices to one VIP deal in which we
 * both are 50-50."* This is that. An invoice belongs to exactly one agreement,
 * so this is an assignment rather than a link table: two agreements over one
 * shipment would be two answers to whose goods those were.
 */
export async function assignInvoiceAction(formData: FormData) {
  const me = await requireAdmin();
  const placementId = Number(formData.get("placement_id"));
  const raw = String(formData.get("deal_id") ?? "").trim();
  const dealId = raw === "" || raw === "0" ? null : Number(raw);
  if (!Number.isFinite(placementId) || placementId <= 0) return;

  const here = await currentWarehouse(me);
  const view = await currentView(me);
  const scope = view.all ? 0 : here.id;
  const conn = await db();
  const inv = await conn.get<{ id: number }>(
    `SELECT id FROM consignment_placements
      WHERE id = ? AND warehouse_id = COALESCE(NULLIF(?,0), warehouse_id)`,
    [placementId, scope]
  );
  if (!inv) return;
  if (dealId !== null) {
    const deal = await conn.get<{ id: number }>(
      `SELECT id FROM consignment_deals
        WHERE id = ? AND warehouse_id = COALESCE(NULLIF(?,0), warehouse_id)`,
      [dealId, scope]
    );
    if (!deal) return;
  }
  await conn.run("UPDATE consignment_placements SET deal_id = ? WHERE id = ?", [dealId, placementId]);
  revalidateAll();
  revalidatePath(`/admin/consignment/placements/${placementId}`);
  if (dealId) revalidatePath(`/admin/consignment/deals/${dealId}`);
}

export async function createProviderAction(formData: FormData) {
  await requireAdmin();
  const name = String(formData.get("name") ?? "").trim();
  if (!name) redirect("/admin/consignment/settings?error=provider");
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
  redirect("/admin/consignment/settings");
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
  /** The agreement this invoice joins. NULL makes it one of its own. */
  dealId?: number | null;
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
        /* Join an existing agreement, or let `insertPlacement` make one. A deal
           from another building is refused rather than silently ignored: an
           invoice's money would then be divided by another warehouse's pie. */
        dealId: payload.dealId ?? null,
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
  revalidatePath("/admin/consignment/people");
  return { ok: true };
}

export async function createWireAction(payload: {
  sellerId: number;
  amount: number;
  wiredOn: string;
  note: string | null;
  confirmationNo: string | null;
  method: string | null;
  depositAccountId: number | null;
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
        method: isWireMethod(payload.method) ? payload.method : null,
        depositAccountId:
          Number.isFinite(payload.depositAccountId) && Number(payload.depositAccountId) > 0
            ? Number(payload.depositAccountId)
            : null,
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

/**
 * Change an invoice's freight, and whether everybody shares it.
 *
 * **Because $7,000 of it was invisible and unfixable.** Owner, 4 Sep 2026:
 * *"It says $403 on the shoes. I don't know where that is coming from."* It was
 * freight, entered once on the invoice form and then shown nowhere and editable
 * nowhere — an $8,038 sale reduced to $413 by a number with no way back to it.
 *
 * **The switch matters as much as the amount.** Freight off the pool means every
 * party carries their share of it; freight off nobody means whoever paid it
 * simply paid it. Both happen, so it is a choice rather than a rule.
 */
export async function setFreightAction(formData: FormData) {
  const me = await requireAdmin();
  const placementId = Number(formData.get("placement_id"));
  if (!Number.isFinite(placementId) || placementId <= 0) return;

  const here = await currentWarehouse(me);
  const view = await currentView(me);
  const scope = view.all ? 0 : here.id;
  const conn = await db();
  const inv = await conn.get<{ id: number; deal_id: number | null }>(
    `SELECT id, deal_id FROM consignment_placements
      WHERE id = ? AND warehouse_id = COALESCE(NULLIF(?,0), warehouse_id)`,
    [placementId, scope]
  );
  if (!inv) return;

  const raw = String(formData.get("freight") ?? "").trim();
  const freight = raw === "" ? null : Number(raw);
  if (freight !== null && (!Number.isFinite(freight) || freight < 0)) return;
  /* **A dropdown now, and a checkbox before it.** The deal page asks this as
     "the parties share it" or "we absorb it"; an unticked checkbox and a
     missing field both mean the same thing, so both spellings of yes are
     taken and everything else is no. */
  const sharedRaw = String(formData.get("freight_from_pool") ?? "").trim();
  const shared = sharedRaw === "on" || sharedRaw === "1" ? 1 : 0;

  await conn.run(
    "UPDATE consignment_placements SET freight = ?, freight_from_pool = ? WHERE id = ?",
    [freight, shared, placementId]
  );
  revalidateAll();
  revalidatePath(`/admin/consignment/placements/${placementId}`);
  if (inv.deal_id) revalidatePath(`/admin/consignment/deals/${inv.deal_id}`);
}

/* ------------------------------------------------- refunds on a settlement ---- */

/**
 * Add a refund line to a settlement.
 *
 * **A refund is a line, not a rate.** Owner, 6 Sep 2026: *"I should be able to
 * add a line item that says refund in the settlement, and then link the amount
 * of refunds and the product, to understand that that would deduct."*
 *
 * The old model held one `refunds` total per document and spread it across the
 * document's lines in proportion to gross. That guess had already moved money
 * between deals — a shoe line belonging to one deal absorbed part of a refund
 * raised against another. A line naming the product, the money and the deal
 * needs no spreading, and while a settlement has any of these its document-level
 * total stops being apportioned, because two sources for one fact subtract it
 * twice.
 */
export async function addRefundLineAction(formData: FormData) {
  const me = await requireAdmin();
  const reportId = Number(formData.get("report_id"));
  const name = String(formData.get("name") ?? "").trim();
  const sku = String(formData.get("sku") ?? "").trim();
  const rawDeal = String(formData.get("deal_id") ?? "").trim();
  const dealId = rawDeal === "" || rawDeal === "0" ? null : Number(rawDeal);
  const qty = Math.trunc(Number(formData.get("qty") ?? 0));
  const amount = Number(formData.get("amount") ?? 0);
  const note = String(formData.get("note") ?? "").trim();

  if (!Number.isFinite(reportId) || reportId <= 0) return;
  if (!name) return;
  /* Money only, and positive. The sign is the table's job, not the typist's:
     somebody entering -250 means the same thing as 250 and should not be able
     to add a refund back onto the pool by typing a minus. */
  if (!Number.isFinite(amount) || amount <= 0) return;

  const here = await currentWarehouse(me);
  const view = await currentView(me);
  const scope = view.all ? 0 : here.id;
  const conn = await db();

  const report = await conn.get<{ id: number }>(
    `SELECT id FROM consignment_reports
      WHERE id = ? AND warehouse_id = COALESCE(NULLIF(?,0), warehouse_id)`,
    [reportId, scope]
  );
  if (!report) return;

  if (dealId !== null) {
    const deal = await conn.get<{ id: number }>(
      `SELECT id FROM consignment_deals
        WHERE id = ? AND warehouse_id = COALESCE(NULLIF(?,0), warehouse_id)`,
      [dealId, scope]
    );
    if (!deal) return;
  }

  await conn.run(
    `INSERT INTO consignment_refund_lines
       (report_id, deal_id, sku, name, qty, amount, note, created_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [reportId, dealId, sku || null, name, Number.isFinite(qty) ? Math.abs(qty) : 0,
     Math.abs(amount), note || null, me.id, nowIso()]
  );

  revalidatePath(`/admin/consignment/reports/${reportId}`);
  revalidatePath("/admin/consignment");
  revalidatePath("/admin/consignment/deals");
}

/** Remove a refund line. A typo on a settlement should not need a migration. */
export async function deleteRefundLineAction(formData: FormData) {
  const me = await requireAdmin();
  const lineId = Number(formData.get("line_id"));
  const reportId = Number(formData.get("report_id"));
  if (!Number.isFinite(lineId) || lineId <= 0) return;

  const here = await currentWarehouse(me);
  const view = await currentView(me);
  const scope = view.all ? 0 : here.id;
  const conn = await db();

  /* Only a line on a settlement this building can see. */
  const row = await conn.get<{ id: number }>(
    `SELECT rf.id FROM consignment_refund_lines rf
       JOIN consignment_reports r ON r.id = rf.report_id
      WHERE rf.id = ? AND r.warehouse_id = COALESCE(NULLIF(?,0), r.warehouse_id)`,
    [lineId, scope]
  );
  if (!row) return;

  await conn.run("DELETE FROM consignment_refund_lines WHERE id = ?", [lineId]);
  revalidatePath(`/admin/consignment/reports/${reportId}`);
  revalidatePath("/admin/consignment");
  revalidatePath("/admin/consignment/deals");
}

/* ------------------------------------------- lines on an invoice's manifest ---- */

/**
 * Add a line to what an invoice says was placed.
 *
 * **Because an invoice with no manifest was a dead end.** Owner, 6 Sep 2026:
 * *"There's still no line where I can add the shoes. There should be an option
 * to add a line item so that I can link, I can confirm what's on the invoice."*
 *
 * The pseudo deal was raised to hold shoes that only appear on a settlement, so
 * it was created with no lines. Nothing on the page could then add one: a
 * manifest arrived whole, at creation, from a parsed document or not at all.
 * The page said "0 of 0 confirmed", which named the absence and still left
 * nothing to do about it.
 *
 * A line typed here is the same row a parsed invoice writes, so it links to a
 * model on the master list exactly like any other and the sold side can then be
 * matched against it.
 */
export async function addPlacementLineAction(formData: FormData) {
  const me = await requireAdmin();
  const placementId = Number(formData.get("placement_id"));
  const skuId = Number(formData.get("sku_id"));
  const qty = Math.trunc(Number(formData.get("qty") ?? 0));
  const rawCost = String(formData.get("cost") ?? "").trim();
  const cost = rawCost === "" ? null : Number(rawCost);
  const rawDeal = String(formData.get("deal_id") ?? "").trim();
  const dealId = rawDeal === "" || rawDeal === "0" ? null : Number(rawDeal);

  /* **No returns on this side.** Owner, 6 Sep 2026: *"There is no reason for a
     deduction to appear on the placement page. Deductions only appear on the
     side of the settlements — these are things that we sent them."*

     Right, and it is the cleaner model. An invoice records what left the
     building; nothing that leaves un-leaves. Money coming back is a refund on
     the settlement, which is where `consignment_refund_lines` already puts it.
     A negative line here would have been a second, competing way to say the
     same thing, on the wrong document. */

  if (!Number.isFinite(placementId) || placementId <= 0) return;
  /* **The item is chosen from the model list, not typed.** *"The item placed is
     not a random number — it should be the drop-down of my model list."* A typed
     name is a string that then has to be linked to a model by hand, which is the
     job this page exists to finish, not start. Picking the model does both: the
     line is written and confirmed against that model in one go. */
  if (!Number.isFinite(skuId) || skuId <= 0) return;
  if (!Number.isFinite(qty) || qty <= 0) return;
  /* A cost typed as nonsense is left out rather than stored as NaN: base-cost
     recovery reads this column, and a bad number there moves real money. */
  if (cost !== null && (!Number.isFinite(cost) || cost < 0)) return;

  const here = await currentWarehouse(me);
  const view = await currentView(me);
  const scope = view.all ? 0 : here.id;
  const conn = await db();

  const inv = await conn.get<{ id: number }>(
    `SELECT id FROM consignment_placements
      WHERE id = ? AND warehouse_id = COALESCE(NULLIF(?,0), warehouse_id)`,
    [placementId, scope]
  );
  if (!inv) return;

  /* Onto the end of the manifest, in the order they were typed. */
  const last = await conn.get<{ n: number | null }>(
    "SELECT MAX(sort_order) AS n FROM consignment_placement_lines WHERE placement_id = ?",
    [placementId]
  );

  if (dealId !== null) {
    const deal = await conn.get<{ id: number }>(
      `SELECT id FROM consignment_deals
        WHERE id = ? AND warehouse_id = COALESCE(NULLIF(?,0), warehouse_id)`,
      [dealId, scope]
    );
    if (!deal) return;
  }

  /* The chosen model supplies the wording, so the line reads the same as one
     parsed off a document and the two sides can be compared. */
  const chosen = await conn.get<{ id: number; sku: string; product: string }>(
    "SELECT id, sku, product FROM consignment_skus WHERE id = ? AND active = 1",
    [skuId]
  );
  if (!chosen) return;

  await conn.run(
    `INSERT INTO consignment_placement_lines
       (placement_id, deal_id, sku, name, model_number, qty, cost, sort_order)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [placementId, dealId, chosen.sku, chosen.product, chosen.sku,
     qty, cost, Number(last?.n ?? -1) + 1]
  );

  /* And it is linked, confirmed, immediately. Somebody picking a model from the
     list has already made the decision the linking screen asks for; making them
     make it twice is how a line ends up sitting unlinked next to the model it
     obviously is. */
  const made = await conn.get<{ id: number }>(
    `SELECT id FROM consignment_placement_lines
      WHERE placement_id = ? ORDER BY id DESC LIMIT 1`,
    [placementId]
  );
  if (made) {
    await saveLink(conn, {
      side: "placed",
      lineId: Number(made.id),
      skuId,
      qty,
      confirm: true,
      employeeId: me.id,
      now: nowIso(),
    });
  }

  revalidatePath(`/admin/consignment/placements/${placementId}`);
  revalidatePath("/admin/consignment");
  revalidatePath("/admin/consignment/deals");
}

/**
 * Remove a line from a manifest.
 *
 * **It refuses once the line has been matched.** A placed line that a sold line
 * points at is load-bearing: deleting it would orphan the match and silently
 * change what a deal is owed. The page says so rather than cascading.
 */
export async function deletePlacementLineAction(formData: FormData) {
  const me = await requireAdmin();
  const lineId = Number(formData.get("line_id"));
  const placementId = Number(formData.get("placement_id"));
  if (!Number.isFinite(lineId) || lineId <= 0) return;

  const here = await currentWarehouse(me);
  const view = await currentView(me);
  const scope = view.all ? 0 : here.id;
  const conn = await db();

  const row = await conn.get<{ id: number }>(
    `SELECT l.id FROM consignment_placement_lines l
       JOIN consignment_placements p ON p.id = l.placement_id
      WHERE l.id = ? AND p.warehouse_id = COALESCE(NULLIF(?,0), p.warehouse_id)`,
    [lineId, scope]
  );
  if (!row) return;

  const matched = await conn.get<{ n: number }>(
    "SELECT COUNT(*) AS n FROM consignment_report_lines WHERE placement_line_id = ?",
    [lineId]
  );
  if (Number(matched?.n ?? 0) > 0) return;

  await conn.run(
    "DELETE FROM consignment_line_sku WHERE side = 'placed' AND line_id = ?", [lineId]
  );
  await conn.run("DELETE FROM consignment_placement_lines WHERE id = ?", [lineId]);

  revalidatePath(`/admin/consignment/placements/${placementId}`);
  revalidatePath("/admin/consignment");
  revalidatePath("/admin/consignment/deals");
}

/**
 * Say which deal one line of an invoice belongs to.
 *
 * **One truck can carry two agreements.** Owner, 6 Sep 2026: *"I can select
 * which deal a line item is part of."* The column has been there since v77 and
 * attribution has always read `COALESCE(l.deal_id, p.deal_id)`, so a line that
 * names its own deal already outranks the invoice around it. Nothing on screen
 * ever let anybody set it.
 *
 * Blank means "whatever the invoice says", which is the right default and not
 * the same as belonging to no deal.
 */
export async function setPlacementLineDealAction(formData: FormData) {
  const me = await requireAdmin();
  const lineId = Number(formData.get("line_id"));
  const placementId = Number(formData.get("placement_id"));
  const raw = String(formData.get("deal_id") ?? "").trim();
  const dealId = raw === "" || raw === "0" ? null : Number(raw);
  if (!Number.isFinite(lineId) || lineId <= 0) return;

  const here = await currentWarehouse(me);
  const view = await currentView(me);
  const scope = view.all ? 0 : here.id;
  const conn = await db();

  const row = await conn.get<{ id: number }>(
    `SELECT l.id FROM consignment_placement_lines l
       JOIN consignment_placements p ON p.id = l.placement_id
      WHERE l.id = ? AND p.warehouse_id = COALESCE(NULLIF(?,0), p.warehouse_id)`,
    [lineId, scope]
  );
  if (!row) return;

  if (dealId !== null) {
    const deal = await conn.get<{ id: number }>(
      `SELECT id FROM consignment_deals
        WHERE id = ? AND warehouse_id = COALESCE(NULLIF(?,0), warehouse_id)`,
      [dealId, scope]
    );
    if (!deal) return;
  }

  await conn.run(
    "UPDATE consignment_placement_lines SET deal_id = ? WHERE id = ?", [dealId, lineId]
  );

  revalidatePath(`/admin/consignment/placements/${placementId}`);
  revalidatePath("/admin/consignment");
  revalidatePath("/admin/consignment/deals");
}

/* ------------------------------------ a settlement takes goods back off an invoice ---- */

/**
 * Mark units on a settlement as refunded, taking them off the provided side.
 *
 * **A refund is units, not money.** Owner, 7 Sep 2026: *"I'm not trying to
 * deduct the money from the refund, because that money was never sent in a
 * wire — the money has just been deducted from the money before we received
 * it, so the money is not a variable."* The settlement states its own net
 * payout and the books already agree with it, so nothing here touches a price,
 * a gross or a share.
 *
 * What it fixes is the count. *"It's not accurate to compare those 600 against
 * the 600 sold of [which] 300 have been refunded... I would think to myself,
 * how did 50% of my items disappear? They did not disappear."* A machine that
 * came back defective is not stock sitting with the seller, so it stops being
 * counted as provided.
 *
 * **It is a placement line with a negative quantity**, on the invoice that
 * supplied the model, linked and confirmed like any other line. That is why
 * there is no returns table: placed quantity is summed in eight places and all
 * eight are a `SUM`, so one negative row deducts in every one of them at once.
 * A separate table would need the subtraction repeated in each, and the first
 * one missed would go on counting returned goods as still out there.
 *
 * **Repeatable by design.** It is entered per settlement, per model, as many
 * times as there are refunds to record; `from_report_id` says which settlement
 * raised each one, so the same settlement can be added to later without
 * double-counting what was already taken off.
 */
export async function addSettlementRefundAction(formData: FormData) {
  const me = await requireAdmin();
  const reportId = Number(formData.get("report_id"));
  const skuId = Number(formData.get("sku_id"));
  const qty = Math.trunc(Number(formData.get("qty") ?? 0));

  if (!Number.isFinite(reportId) || reportId <= 0) return;
  if (!Number.isFinite(skuId) || skuId <= 0) return;
  /* Positive in, negative out. The sign is the record's job: somebody typing
     -400 means the same thing, and must not be able to put goods back onto an
     invoice by typing a minus into a box labelled "units refunded". */
  if (!Number.isFinite(qty) || qty <= 0) return;

  /* **Writes use the real building, never the combined view.** `scope` is 0 on
     the all-warehouses page, and a 0 passed into the invoice lookup would let a
     Florida settlement deduct goods off a New York invoice. */
  const here = await currentWarehouse(me);
  const conn = await db();

  const report = await conn.get<{ id: number; seller_id: number }>(
    "SELECT id, seller_id FROM consignment_reports WHERE id = ? AND warehouse_id = ?",
    [reportId, here.id]
  );
  if (!report) return;

  /* Never more than this settlement counted sold of that model, net of what it
     has already taken off. A settlement that has refunded more than it sold is
     a figure nobody can defend. Confirmed links only, and dropped lines are not
     goods. */
  const sold = await conn.get<{ n: number }>(
    `SELECT COALESCE(SUM(ls.qty), 0) AS n
       FROM consignment_report_lines l
       JOIN consignment_line_sku ls
         ON ls.side = 'sold' AND ls.line_id = l.id AND ls.confirmed_at IS NOT NULL
      WHERE l.report_id = ? AND ls.sku_id = ? AND ${droppedSql("l", "sold")}`,
    [reportId, skuId]
  );
  const already = await conn.get<{ n: number }>(
    `SELECT COALESCE(SUM(-ls.qty), 0) AS n
       FROM consignment_placement_lines pl
       JOIN consignment_line_sku ls ON ls.side = 'placed' AND ls.line_id = pl.id
      WHERE pl.from_report_id = ? AND pl.qty < 0 AND ls.sku_id = ?`,
    [reportId, skuId]
  );
  if (qty > Number(sold?.n ?? 0) - Number(already?.n ?? 0)) return;

  /* **The seller's own invoices, oldest first** — the order attribution already
     walks. Matching the seller matters: without it a refund on one seller's
     settlement could deduct goods off another seller's invoice. */
  const supply = await conn.all<{
    placementId: number; net: number; srcId: number | null;
  }>(
    `SELECT p.id AS "placementId",
            COALESCE((SELECT SUM(ls2.qty)
                        FROM consignment_placement_lines l2
                        JOIN consignment_line_sku ls2
                          ON ls2.side = 'placed' AND ls2.line_id = l2.id
                         AND ls2.confirmed_at IS NOT NULL
                       WHERE l2.placement_id = p.id AND ls2.sku_id = ?), 0) AS net,
            (SELECT l3.id
               FROM consignment_placement_lines l3
               JOIN consignment_line_sku ls3
                 ON ls3.side = 'placed' AND ls3.line_id = l3.id
                AND ls3.confirmed_at IS NOT NULL
              WHERE l3.placement_id = p.id AND ls3.sku_id = ? AND l3.qty > 0
              ORDER BY l3.id LIMIT 1) AS "srcId"
       FROM consignment_placements p
      WHERE p.seller_id = ? AND p.warehouse_id = ?
      ORDER BY p.placed_on, p.id`,
    [skuId, skuId, report.seller_id, here.id]
  );

  /* **Spread across invoices when no single one has enough.** The oldest
     invoice is precisely the one attribution has already drawn down, so
     stopping at the first would refuse refunds that the book can plainly
     cover. */
  const draw: { placementId: number; srcId: number; take: number }[] = [];
  let left = qty;
  for (const s of supply) {
    if (left <= 0) break;
    const free = Number(s.net);
    if (free <= 0 || s.srcId == null) continue;
    const take = Math.min(free, left);
    draw.push({ placementId: Number(s.placementId), srcId: Number(s.srcId), take });
    left -= take;
  }
  /* Refuse rather than half-do it. A refund that deducted 40 of 46 and said
     nothing would be a figure nobody could reconcile later. */
  if (left > 0) return;

  /* **All of it or none of it.** Two writes per invoice drawn from, and a
     failure between them would leave a line nothing counts, or a count with no
     line behind it. */
  const now = nowIso();
  await conn.tx(async (t) => {
    for (const d of draw) {
      const src = await t.get<{
        deal_id: number | null; sku: string | null; name: string;
        model_number: string | null; cost: number | null;
      }>(
        `SELECT deal_id, sku, name, model_number, cost
           FROM consignment_placement_lines WHERE id = ?`,
        [d.srcId]
      );
      if (!src) throw new Error("the invoice line went away");
      const last = await t.get<{ n: number | null }>(
        "SELECT MAX(sort_order) AS n FROM consignment_placement_lines WHERE placement_id = ?",
        [d.placementId]
      );
      /* The cost rides along so the per-unit base cost of that model on that
         invoice is unchanged: both halves of the average move together. */
      const made = await t.get<{ id: number }>(
        `INSERT INTO consignment_placement_lines
           (placement_id, deal_id, sku, name, model_number, qty, cost, sort_order, from_report_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
        [d.placementId, src.deal_id, src.sku, `${src.name} — refunded`,
         src.model_number, -d.take, src.cost, Number(last?.n ?? -1) + 1, reportId]
      );
      if (!made) throw new Error("the refund line was not written");
      await saveLink(t, {
        side: "placed", lineId: Number(made.id), skuId,
        qty: -d.take, confirm: true, employeeId: me.id, now,
      });
    }
  });

  for (const d of draw) {
    revalidatePath(`/admin/consignment/placements/${d.placementId}`);
    revalidatePath(`/admin/consignment/link/placed/${d.placementId}`);
  }
  revalidatePath(`/admin/consignment/reports/${reportId}`);
  revalidatePath("/admin/consignment");
  revalidatePath("/admin/consignment/deals");
}

/**
 * Undo one refund, from the settlement that raised it.
 *
 * **One row, named by its own id.** Deleting by `from_report_id` alone would
 * take every refund on the settlement with it, which is how undoing one line
 * quietly undid five.
 */
export async function deleteSettlementRefundAction(formData: FormData) {
  const me = await requireAdmin();
  const lineId = Number(formData.get("line_id"));
  const reportId = Number(formData.get("report_id"));
  if (!Number.isFinite(lineId) || lineId <= 0) return;
  if (!Number.isFinite(reportId) || reportId <= 0) return;

  const here = await currentWarehouse(me);
  const conn = await db();

  /* Only a refund row, only one raised by this settlement, and only on an
     invoice this building holds. An ordinary invoice line is not this button's
     to delete. */
  const row = await conn.get<{ id: number; placement_id: number }>(
    `SELECT pl.id, pl.placement_id
       FROM consignment_placement_lines pl
       JOIN consignment_placements p ON p.id = pl.placement_id
      WHERE pl.id = ? AND pl.from_report_id = ? AND pl.qty < 0
        AND p.warehouse_id = ?`,
    [lineId, reportId, here.id]
  );
  if (!row) return;

  await conn.tx(async (t) => {
    await t.run("DELETE FROM consignment_line_sku WHERE side = 'placed' AND line_id = ?", [lineId]);
    await t.run("DELETE FROM consignment_placement_lines WHERE id = ?", [lineId]);
  });

  revalidatePath(`/admin/consignment/placements/${row.placement_id}`);
  revalidatePath(`/admin/consignment/link/placed/${row.placement_id}`);
  revalidatePath(`/admin/consignment/reports/${reportId}`);
  revalidatePath("/admin/consignment");
  revalidatePath("/admin/consignment/deals");
}

/* ------------------------------------------------------ a deal's own paper ---
 * Owner, 10 Sep 2026: *"There is no way to update the deal right now with an
 * invoice. There should be a way to add these documents to the deal after, but
 * hide the menu or something. It shouldn't be easy to delete or add. I don't
 * want to mess with it, and only the admin can edit them."*
 *
 * So three properties, all of them deliberate:
 *
 * 1. **Admin only.** `requireAdmin` on both, and the controls are not rendered
 *    for anybody else. Hiding a form is not a guard, so the actions refuse on
 *    their own — a stale tab or a back button reaches them with no page
 *    involved.
 * 2. **Not easy to add.** The whole thing sits behind a closed disclosure that
 *    has to be opened on purpose, and the figures are typed rather than
 *    inferred from the file.
 * 3. **Not easy to delete.** Removing one means typing its invoice number back,
 *    exactly. A misclick cannot do it and neither can a double-submit.
 *
 * **None of these figures reach the split.** Owner, same day: *"No base cost,
 * the percentages are already set."*
 */

function num(v: FormDataEntryValue | null): number | null {
  if (v == null) return null;
  const s = String(v).replace(/[$,\s]/g, "");
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function text(v: FormDataEntryValue | null, max = 200): string | null {
  const s = String(v ?? "").trim();
  return s ? s.slice(0, max) : null;
}

/**
 * What a single uploaded paper is, inside a cost.
 *
 * A freight cost carries a freight invoice and a bill of lading; a purchase
 * cost carries the purchase invoice. The row's own type is the default so the
 * common case needs nothing said, and anything unrecognised falls to "other"
 * rather than being refused, because a document filed under a vague heading is
 * still filed and one refused is lost.
 */
function fileDocType(raw: string, rowType: DocType): DocType {
  /* **A manifest is one of these now.** v93 put every kind of deal paperwork
     behind one control, and the owner's reasoning is why: *"the manifest and
     the invoices and the product documents are the same thing."* They were
     filed in two different places because of how they arrived, not because
     they are different, and only invoices were legal here. */
  const ok: DocType[] = [
    "purchase_invoice", "freight_invoice", "bol", "manifest", "shipping_invoice", "other",
  ];
  const found = ok.find((t) => t === raw);
  return found ?? rowType;
}

/**
 * Put another paper on a cost that is already filed.
 *
 * **This is why the arrow was reversed.** He stated the freight before its
 * invoices existed, so the ordinary course is a figure first and its documents
 * later, one at a time, however many there turn out to be. Admin only, like
 * everything else in this section.
 */
export async function attachDealDocFileAction(
  formData: FormData
): Promise<{ error: string } | undefined> {
  const me = await requireAdmin();
  const docId = Number(formData.get("doc_id"));
  if (!Number.isFinite(docId) || docId <= 0) return { error: "That is not a filed cost." };

  const here = await currentWarehouse(me);
  const view = await currentView(me);
  const scope = view.all ? 0 : here.id;
  const conn = await db();
  const doc = await conn.get<{ id: number; deal_id: number; doc_type: DocType }>(
    `SELECT d.id, d.deal_id, d.doc_type
       FROM consignment_deal_docs d
       JOIN consignment_deals dl ON dl.id = d.deal_id
      WHERE d.id = ? AND dl.warehouse_id = COALESCE(NULLIF(?,0), dl.warehouse_id)`,
    [docId, scope]
  );
  if (!doc) return { error: "That cost is not in this building's book." };

  const path = text(formData.get("file_path"), 500);
  const name = text(formData.get("file_name"), 120);
  if (!path || !name) return { error: "No file arrived." };

  try {
    await conn.tx((c) =>
      insertFile(
        c, "deal", doc.deal_id,
        {
          path, name,
          type: text(formData.get("file_type"), 120) ?? "",
          size: num(formData.get("file_size")) ?? 0,
        },
        me.id, nowIso(),
        fileDocType(String(formData.get("doc_type") ?? ""), doc.doc_type),
        doc.id
      )
    );
  } catch {
    await deleteOrphan(path);
    return { error: "The file was not attached." };
  }
  revalidateAll();
  revalidatePath(`/admin/consignment/deals/${doc.deal_id}`);
}

/**
 * File a cost against a deal, with however many papers it came with.
 *
 * **It says why it refused.** Every branch here used to `return` bare, so a post
 * naming another building's deal, or one that threw on the way in, closed the
 * form and refreshed as though it had worked. "I filed it and nothing happened"
 * is the worst shape a failure can take, because nobody goes looking for a bug
 * they were told they did not have.
 */
export async function addDealDocAction(
  formData: FormData
): Promise<{ error: string } | undefined> {
  const me = await requireAdmin();
  const dealId = Number(formData.get("deal_id"));
  if (!Number.isFinite(dealId) || dealId <= 0) return { error: "That is not a deal." };

  const here = await currentWarehouse(me);
  const view = await currentView(me);
  const scope = view.all ? 0 : here.id;
  const conn = await db();
  /* The deal has to be one this building can see, for the same reason an
     invoice cannot join another warehouse's agreement. */
  const deal = await conn.get<{ id: number }>(
    `SELECT id FROM consignment_deals
      WHERE id = ? AND warehouse_id = COALESCE(NULLIF(?,0), warehouse_id)`,
    [dealId, scope]
  );
  if (!deal) return { error: "That deal is not in this building's book." };

  const docType = String(formData.get("doc_type") ?? "purchase_invoice");
  const kind =
    docType === "freight_invoice" ? "freight_invoice"
    : docType === "other" ? "other"
    : "purchase_invoice";

  /* **Any number of documents, not one.** A shipment bills once and ships on a
     bill of lading, so a cost carries several papers. The form sends them as
     file0/file1/..., each with its own doc_type, and the count is whatever the
     caller uploaded. Zero is fine: he stated the freight before its invoices
     arrived, and a figure waiting for its paper is an ordinary state here. */
  const attached: { path: string; name: string; type: string; size: number; docType: DocType }[] = [];
  /* **However many arrived, not twelve.** The bound used to be a literal 12
     while the form let somebody pick any number, so files thirteen and up were
     uploaded to storage, dropped here without a word, and never cleaned up:
     paid for, orphaned, and reported as saved. It reads until the numbering
     stops. */
  for (let i = 0; ; i++) {
    const path = text(formData.get(`file${i}_path`), 500);
    const name = text(formData.get(`file${i}_name`), 120);
    if (!path || !name) break;
    attached.push({
      path,
      name,
      type: text(formData.get(`file${i}_type`), 120) ?? "",
      size: num(formData.get(`file${i}_size`)) ?? 0,
      docType: fileDocType(String(formData.get(`file${i}_doc_type`) ?? ""), kind),
    });
  }

  const qty = num(formData.get("qty"));
  const unitPrice = num(formData.get("unit_price"));
  let amount = num(formData.get("amount"));
  /* Stated beats computed, but a total nobody typed is worth working out from
     the two numbers that are on the same piece of paper. */
  if (amount == null && qty != null && unitPrice != null) amount = qty * unitPrice;

  /* **Who pays for it**, one field with three answers: a party's id, the word
     "shared", or nothing said. It is verified against this deal's own parties
     rather than the whole provider list, because a person who is not in the
     deal cannot be the one bearing its costs. */
  const whoRaw = String(formData.get("paid_by") ?? "").trim();
  const paidShared = whoRaw === "shared" ? 1 : 0;
  let paidBy: number | null = null;
  if (whoRaw !== "" && whoRaw !== "shared") {
    const asId = Number(whoRaw);
    if (Number.isFinite(asId) && asId > 0) {
      const party = await conn.get<{ provider_id: number }>(
        "SELECT provider_id FROM consignment_deal_owners WHERE deal_id = ? AND provider_id = ?",
        [dealId, asId]
      );
      if (party) paidBy = asId;
    }
  }

  try {
    await conn.tx(async (c) => {
      const made = await c.get<{ id: number }>(
        `INSERT INTO consignment_deal_docs
           (deal_id, doc_type, supplier, doc_number, doc_date,
            qty, unit_price, amount, description, note,
            paid_by, paid_shared, entered_by, entered_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
        [
          dealId,
          kind,
          text(formData.get("supplier")),
          text(formData.get("doc_number"), 60),
          text(formData.get("doc_date"), 20),
          qty,
          unitPrice,
          amount,
          text(formData.get("description"), 500),
          text(formData.get("note"), 500),
          paidBy,
          paidShared,
          me.id,
          nowIso(),
        ]
      );
      if (!made?.id) throw new Error("cost id missing");
      for (const f of attached) {
        await insertFile(c, "deal", dealId, f, me.id, nowIso(), f.docType, made.id);
      }
    });
  } catch {
    for (const f of attached) await deleteOrphan(f.path);
    return { error: "The cost was not saved." };
  }
  revalidateAll();
  revalidatePath(`/admin/consignment/deals/${dealId}`);
}

/**
 * Put a paper on a deal, and a figure with it when the paper carries one.
 *
 * **One door for every kind of paper.** Owner, 10 Sep 2026, working it out
 * aloud: *"the manifest and the invoices and the product documents are the same
 * thing. So that should be in one file. One button is the invoices for
 * everything."* Filing a manifest and filing a freight invoice used to be two
 * different acts in two different panels; they are the same act now, and what
 * separates them is a dropdown saying which it is.
 *
 * **A figure is optional, because most papers are not costs.** A manifest lists
 * what went out and has no amount; a freight invoice has one. When an amount
 * comes in, the paper is filed against a cost row so the money and the proof
 * stay together. When it does not, the paper hangs off the deal on its own.
 *
 * Nothing here reaches the split. The deal's product and shipping figures are
 * stated on the deal itself, and what the parties divide is what the sales
 * brought in.
 */
export async function addDealFilesAction(
  formData: FormData
): Promise<{ error: string } | undefined> {
  const me = await requireAdmin();
  const dealId = Number(formData.get("deal_id"));
  if (!Number.isFinite(dealId) || dealId <= 0) return { error: "That is not a deal." };

  const here = await currentWarehouse(me);
  const view = await currentView(me);
  const scope = view.all ? 0 : here.id;
  const conn = await db();
  const deal = await conn.get<{ id: number }>(
    `SELECT id FROM consignment_deals
      WHERE id = ? AND warehouse_id = COALESCE(NULLIF(?,0), warehouse_id)`,
    [dealId, scope]
  );
  if (!deal) return { error: "That deal is not in this building's book." };

  /* What the paper IS, in the words on the dropdown. */
  const kind = fileDocType(String(formData.get("doc_type") ?? ""), "other");

  /* What a cost row may be called. A manifest is not a cost, so when one
     carries a figure anyway the row is filed as "other" and the paper keeps its
     own name. */
  const costType =
    kind === "purchase_invoice" ? "purchase_invoice"
    : kind === "freight_invoice" ? "freight_invoice"
    : "other";

  const attached: { path: string; name: string; type: string; size: number }[] = [];
  for (let i = 0; ; i++) {
    const path = text(formData.get(`file${i}_path`), 500);
    const name = text(formData.get(`file${i}_name`), 120);
    if (!path || !name) break;
    attached.push({
      path, name,
      type: text(formData.get(`file${i}_type`), 120) ?? "",
      size: num(formData.get(`file${i}_size`)) ?? 0,
    });
  }

  const amount = num(formData.get("amount"));
  if (attached.length === 0 && amount == null) {
    return { error: "Choose a file, or give the amount." };
  }

  try {
    await conn.tx(async (c) => {
      let costId: number | null = null;
      if (amount != null) {
        const made = await c.get<{ id: number }>(
          `INSERT INTO consignment_deal_docs
             (deal_id, doc_type, supplier, doc_number, doc_date,
              qty, unit_price, amount, description, note, entered_by, entered_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
          [
            dealId, costType,
            text(formData.get("supplier")),
            text(formData.get("doc_number"), 60),
            text(formData.get("doc_date"), 20),
            num(formData.get("qty")),
            null,
            amount,
            text(formData.get("description"), 500),
            null,
            me.id, nowIso(),
          ]
        );
        if (!made?.id) throw new Error("cost id missing");
        costId = made.id;
      }
      for (const f of attached) {
        await insertFile(c, "deal", dealId, f, me.id, nowIso(), kind, costId ?? undefined);
      }
    });
  } catch {
    for (const f of attached) await deleteOrphan(f.path);
    return { error: "It was not filed." };
  }
  revalidateAll();
  revalidatePath(`/admin/consignment/deals/${dealId}`);
}

/* **There is no delete action, deliberately.** Owner, 10 Sep 2026: *"There
   should not be a delete option, to be honest. Delete it from the back end if
   necessary. I don't think there's a point of a delete button."*

   An earlier version of this file had one behind a type-the-invoice-number
   confirmation. It is gone rather than hidden, because a server action that
   exists is reachable whether or not a button points at it, and the whole
   value of these rows is that they are proof. Removing one is a database job
   done on purpose by somebody who has decided to do it. */

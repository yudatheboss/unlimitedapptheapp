"use server";

/**
 * Everything an admin can change. Each action calls `requireAdmin()` itself;
 * the admin pages hiding their forms from investors is not the guard.
 *
 * **A deal's economic terms freeze when it opens.** Units, costs, the price
 * assumption and every percentage can be edited while it is a draft. Once an
 * investor can see it, those are the terms they are committing to, and
 * changing them underneath a commitment would change what they bought.
 */

import crypto from "crypto";
import { revalidatePath } from "next/cache";
import { db, logEvent, nowIso, type Conn } from "@/lib/db";
import { requireAdmin } from "@/lib/auth";
import { capitalCents, lockStakes, shareOfPool, type DealTerms } from "@/lib/deal-math";
import { parseCents, usd } from "@/lib/money";
import { back, date, done, int, percent, str } from "@/lib/forms";
import type { Deal, DealStatus } from "@/lib/queries";

// ------------------------------------------------------------ investors ----

export async function createInviteAction(fd: FormData) {
  const me = await requireAdmin();
  const email = str(fd, "email", 200).toLowerCase();
  const note = str(fd, "note", 200);
  const code = crypto.randomBytes(18).toString("base64url");
  const conn = await db();
  await conn.tx(async (c) => {
    await c.run("INSERT INTO invites (code, email, note, created_by, created_at) VALUES (?, ?, ?, ?, ?)", [
      code,
      email || null,
      note || null,
      me.id,
      nowIso(),
    ]);
    await logEvent(c, { actor: me.id, kind: "invite_created", detail: email || note || "open invite" });
  });
  done("/admin/investors", "Invite created. Copy the link below and send it.");
}

export async function revokeInviteAction(fd: FormData) {
  const me = await requireAdmin();
  const id = int(fd, "invite_id");
  const conn = await db();
  await conn.tx(async (c) => {
    /* Revoking spends the invite against nobody, rather than deleting the row,
       so the record of who was invited stays. */
    const r = await c.run("UPDATE invites SET used_at = ? WHERE id = ? AND used_at IS NULL", [nowIso(), id]);
    if (r.changes === 1) await logEvent(c, { actor: me.id, kind: "invite_revoked", detail: String(id) });
  });
  done("/admin/investors", "Invite revoked.");
}

export async function reviewInvestorAction(fd: FormData) {
  const me = await requireAdmin();
  const userId = int(fd, "user_id");
  const decision = str(fd, "decision");
  const note = str(fd, "note", 500);
  if (!userId || !["approved", "rejected", "suspended"].includes(decision)) back("/admin/investors", "Choose a decision.");
  const conn = await db();
  const user = await conn.get<{ id: number; role: string }>("SELECT id, role FROM users WHERE id = ?", [userId]);
  if (!user || user.role !== "investor") back("/admin/investors", "That investor does not exist.");
  await conn.tx(async (c) => {
    await c.run("INSERT INTO reviews (user_id, decision, note, reviewed_by, reviewed_at) VALUES (?, ?, ?, ?, ?)", [
      userId,
      decision,
      note || null,
      me.id,
      nowIso(),
    ]);
    await logEvent(c, { actor: me.id, kind: `investor_${decision}`, subject: userId, detail: note || undefined });
  });
  done("/admin/investors", `Investor ${decision}.`);
}

// ----------------------------------------------------------------- deals ----

type Terms = DealTerms & { min_ticket_cents: number };

function readTerms(fd: FormData, here: string): Terms {
  const units = int(fd, "units");
  const unitCost = parseCents(fd.get("unit_cost"));
  const freight = parseCents(fd.get("freight") || "0");
  const other = parseCents(fd.get("other_costs") || "0");
  const price = parseCents(fd.get("projected_unit_price"));
  const fee = percent(fd, "platform_fee_pct");
  const seller = percent(fd, "seller_split_pct");
  const inv = percent(fd, "investor_pool_pct");
  const minTicket = parseCents(fd.get("min_ticket") || "0");

  if (!units || units <= 0) back(here, "Enter the number of units in the lot.");
  if (unitCost === null) back(here, "Enter the cost per unit, in dollars.");
  if (freight === null || other === null) back(here, "Freight and other costs must be dollar amounts.");
  if (price === null) back(here, "Enter the projected sale price per unit, in dollars.");
  if (fee === null || seller === null || inv === null) back(here, "Percentages must be between 0 and 100.");
  if (minTicket === null) back(here, "The minimum ticket must be a dollar amount.");

  const terms: Terms = {
    units,
    unit_cost_cents: unitCost,
    freight_cents: freight,
    other_costs_cents: other,
    projected_unit_price_cents: price,
    platform_fee_pct: fee,
    seller_split_pct: seller,
    investor_pool_pct: inv,
    min_ticket_cents: minTicket,
  };
  if (capitalCents(terms) <= 0) back(here, "The deal needs a cost. Units times cost per unit plus freight is zero.");
  if (minTicket > capitalCents(terms)) back(here, "The minimum ticket is larger than the whole raise.");
  return terms;
}

function readText(fd: FormData) {
  return {
    name: str(fd, "name", 120),
    summary: str(fd, "summary", 300),
    description: str(fd, "description", 8000) || null,
    category: str(fd, "category", 80) || null,
    supplier: str(fd, "supplier", 120) || null,
    seller: str(fd, "seller", 120) || null,
    wire_instructions: str(fd, "wire_instructions", 2000) || null,
  };
}

function slugify(s: string): string {
  return (
    s
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60) || "deal"
  );
}

async function uniqueSlug(c: Conn, name: string): Promise<string> {
  const base = slugify(name);
  for (let i = 0; i < 50; i++) {
    const slug = i === 0 ? base : `${base}-${i + 1}`;
    if (!(await c.get("SELECT id FROM deals WHERE slug = ?", [slug]))) return slug;
  }
  return `${base}-${crypto.randomBytes(3).toString("hex")}`;
}

export async function createDealAction(fd: FormData) {
  const me = await requireAdmin();
  const here = "/admin/deals/new";
  const text = readText(fd);
  if (!text.name) back(here, "Name the deal.");
  if (!text.summary) back(here, "Write a one-line summary investors will see first.");
  const t = readTerms(fd, here);

  const conn = await db();
  const id = await conn.tx(async (c) => {
    const slug = await uniqueSlug(c, text.name);
    const row = await c.get<{ id: number }>(
      `INSERT INTO deals (slug, name, summary, description, category, supplier, seller,
         units, unit_cost_cents, freight_cents, other_costs_cents, projected_unit_price_cents,
         platform_fee_pct, seller_split_pct, investor_pool_pct, min_ticket_cents, wire_instructions,
         status, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?) RETURNING id`,
      [
        slug,
        text.name,
        text.summary,
        text.description,
        text.category,
        text.supplier,
        text.seller,
        t.units,
        t.unit_cost_cents,
        t.freight_cents,
        t.other_costs_cents,
        t.projected_unit_price_cents,
        t.platform_fee_pct,
        t.seller_split_pct,
        t.investor_pool_pct,
        t.min_ticket_cents,
        text.wire_instructions,
        me.id,
        nowIso(),
      ]
    );
    await logEvent(c, { actor: me.id, kind: "deal_created", deal: row!.id, detail: text.name });
    return row!.id;
  });
  done(`/admin/deals/${id}`, "Deal created as a draft. Investors cannot see it until you open it.");
}

async function loadDeal(fd: FormData): Promise<Deal> {
  const id = int(fd, "deal_id");
  const conn = await db();
  const deal = id ? await conn.get<Deal>("SELECT * FROM deals WHERE id = ?", [id]) : undefined;
  if (!deal) back("/admin", "That deal does not exist.");
  return deal;
}

export async function updateDealAction(fd: FormData) {
  const me = await requireAdmin();
  const deal = await loadDeal(fd);
  const here = `/admin/deals/${deal.id}`;
  const text = readText(fd);
  if (!text.name || !text.summary) back(here, "A deal needs a name and a summary.");

  const conn = await db();
  if (deal.status === "draft") {
    const t = readTerms(fd, here);
    await conn.tx(async (c) => {
      const r = await c.run(
        `UPDATE deals SET name = ?, summary = ?, description = ?, category = ?, supplier = ?, seller = ?,
           wire_instructions = ?, units = ?, unit_cost_cents = ?, freight_cents = ?, other_costs_cents = ?,
           projected_unit_price_cents = ?, platform_fee_pct = ?, seller_split_pct = ?, investor_pool_pct = ?,
           min_ticket_cents = ?
         WHERE id = ? AND status = 'draft'`,
        [
          text.name,
          text.summary,
          text.description,
          text.category,
          text.supplier,
          text.seller,
          text.wire_instructions,
          t.units,
          t.unit_cost_cents,
          t.freight_cents,
          t.other_costs_cents,
          t.projected_unit_price_cents,
          t.platform_fee_pct,
          t.seller_split_pct,
          t.investor_pool_pct,
          t.min_ticket_cents,
          deal.id,
        ]
      );
      if (r.changes !== 1) throw new Error("deal left draft while editing");
      await logEvent(c, { actor: me.id, kind: "deal_edited", deal: deal.id });
    });
  } else {
    await conn.tx(async (c) => {
      await c.run(
        `UPDATE deals SET name = ?, summary = ?, description = ?, category = ?, supplier = ?, seller = ?,
           wire_instructions = ? WHERE id = ?`,
        [text.name, text.summary, text.description, text.category, text.supplier, text.seller, text.wire_instructions, deal.id]
      );
      /* Wire instructions changing after investors can see them is the one
         edit worth a loud line in the log: it is how payment fraud works. */
      const wireChanged = (deal.wire_instructions ?? "") !== (text.wire_instructions ?? "");
      await logEvent(c, {
        actor: me.id,
        kind: wireChanged ? "wire_instructions_changed" : "deal_edited",
        deal: deal.id,
      });
    });
  }
  revalidatePath(`/deals/${deal.slug}`);
  done(here, "Saved.");
}

const NEXT: Record<DealStatus, DealStatus | null> = {
  draft: "open",
  open: "funded",
  funded: "selling",
  selling: "closed",
  closed: null,
};

/**
 * Move a deal to its next stage. The only stage change with consequences is
 * open -> funded: it closes the raise and writes the cap table, once, from the
 * commitments that were actually funded.
 */
export async function advanceDealAction(fd: FormData) {
  const me = await requireAdmin();
  const deal = await loadDeal(fd);
  const here = `/admin/deals/${deal.id}`;
  const to = str(fd, "to") as DealStatus;
  if (NEXT[deal.status] !== to) back(here, `A ${deal.status} deal cannot move to ${to}.`);

  if (to === "open" && !deal.wire_instructions) {
    back(here, "Add wire instructions before opening the deal. Investors need to know where to send money.");
  }

  const conn = await db();
  const error = await conn.tx(async (c): Promise<string | null> => {
    const fresh = await c.get<Deal>("SELECT * FROM deals WHERE id = ?", [deal.id]);
    if (!fresh || fresh.status !== deal.status) return "The deal changed while you were looking at it. Reload.";

    if (to === "funded") {
      const pending = await c.get<{ n: number }>(
        "SELECT COUNT(*) AS n FROM commitments WHERE deal_id = ? AND status = 'pending'",
        [deal.id]
      );
      if (Number(pending?.n ?? 0) > 0) {
        return "Some commitments are still pending. Mark each one funded or cancel it first.";
      }
      const existing = await c.get<{ n: number }>("SELECT COUNT(*) AS n FROM stakes WHERE deal_id = ?", [deal.id]);
      if (Number(existing?.n ?? 0) > 0) return "This deal's cap table is already locked.";

      const funded = await c.all<{ user_id: number; invested_cents: number }>(
        "SELECT user_id, SUM(amount_cents) AS invested_cents FROM commitments WHERE deal_id = ? AND status = 'funded' GROUP BY user_id",
        [deal.id]
      );
      const stakes = lockStakes(
        fresh,
        funded.map((f) => ({ user_id: Number(f.user_id), invested_cents: Number(f.invested_cents) }))
      );
      const total = stakes.reduce((a, s) => a + s.pct, 0);
      if (Math.abs(total - 100) > 1e-6) throw new Error(`stakes add to ${total}, not 100`);
      for (const s of stakes) {
        await c.run(
          "INSERT INTO stakes (deal_id, user_id, pct, invested_cents, locked_at, locked_by) VALUES (?, ?, ?, ?, ?, ?)",
          [deal.id, s.user_id, s.pct, s.invested_cents, nowIso(), me.id]
        );
      }
      const written = await c.get<{ n: number }>("SELECT COUNT(*) AS n FROM stakes WHERE deal_id = ?", [deal.id]);
      if (Number(written?.n) !== stakes.length) throw new Error("cap table row count mismatch");
    }

    const stamp = { open: "opened_at", funded: "funded_at", selling: "selling_at", closed: "closed_at" }[to as Exclude<DealStatus, "draft">];
    const r = await c.run(`UPDATE deals SET status = ?, ${stamp} = ? WHERE id = ? AND status = ?`, [
      to,
      nowIso(),
      deal.id,
      deal.status,
    ]);
    if (r.changes !== 1) throw new Error("deal status changed underneath");
    await logEvent(c, { actor: me.id, kind: `deal_${to}`, deal: deal.id });
    return null;
  });
  if (error) back(here, error);
  revalidatePath(`/deals/${deal.slug}`);
  done(here, `Deal is now ${to}.`);
}

// ------------------------------------------------------------ commitments --

export async function settleCommitmentAction(fd: FormData) {
  const me = await requireAdmin();
  const id = int(fd, "commitment_id");
  const verdict = str(fd, "verdict");
  const conn = await db();
  const row = id
    ? await conn.get<{ id: number; deal_id: number; user_id: number; status: string; amount_cents: number; deal_status: string }>(
        `SELECT c.id, c.deal_id, c.user_id, c.status, c.amount_cents, d.status AS deal_status
         FROM commitments c JOIN deals d ON d.id = c.deal_id WHERE c.id = ?`,
        [id]
      )
    : undefined;
  if (!row) back("/admin", "That commitment does not exist.");
  const here = `/admin/deals/${row.deal_id}`;
  if (row.status !== "pending") back(here, "Only a pending commitment can be marked funded or cancelled.");
  if (row.deal_status !== "open") back(here, "The raise is closed. Commitments can no longer change.");
  if (verdict !== "funded" && verdict !== "cancelled") back(here, "Choose funded or cancelled.");

  await conn.tx(async (c) => {
    const sql =
      verdict === "funded"
        ? "UPDATE commitments SET status = 'funded', funded_at = ?, funded_by = ? WHERE id = ? AND status = 'pending'"
        : "UPDATE commitments SET status = 'cancelled', cancelled_at = ?, cancelled_by = ? WHERE id = ? AND status = 'pending'";
    const r = await c.run(sql, [nowIso(), me.id, row.id]);
    if (r.changes !== 1) throw new Error("commitment changed underneath");
    await logEvent(c, {
      actor: me.id,
      kind: verdict === "funded" ? "wire_received" : "commitment_cancelled",
      deal: row.deal_id,
      subject: row.user_id,
      detail: usd(row.amount_cents),
    });
  });
  done(here, verdict === "funded" ? "Marked funded." : "Commitment cancelled.");
}

// ------------------------------------------------------- stock and money ----

export async function addPlacementAction(fd: FormData) {
  const me = await requireAdmin();
  const deal = await loadDeal(fd);
  const here = `/admin/deals/${deal.id}`;
  if (deal.status !== "funded" && deal.status !== "selling") back(here, "Stock is placed once the raise is funded.");
  const units = int(fd, "units");
  const on = date(fd, "placed_on");
  const note = str(fd, "note", 300);
  if (!units || units <= 0) back(here, "Enter how many units were sent to the seller.");
  if (!on) back(here, "Enter the date they were sent.");

  const conn = await db();
  const error = await conn.tx(async (c) => {
    const placed = await c.get<{ n: number }>("SELECT COALESCE(SUM(units), 0) AS n FROM placements WHERE deal_id = ?", [deal.id]);
    if (Number(placed?.n ?? 0) + units > deal.units) {
      return `That would place more than the ${deal.units.toLocaleString()} units in the deal.`;
    }
    await c.run("INSERT INTO placements (deal_id, units, placed_on, note, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?)", [
      deal.id,
      units,
      on,
      note || null,
      me.id,
      nowIso(),
    ]);
    await logEvent(c, { actor: me.id, kind: "placed", deal: deal.id, detail: `${units} units` });
    return null;
  });
  if (error) back(here, error);
  revalidatePath(`/deals/${deal.slug}`);
  done(here, "Placement recorded.");
}

/**
 * Record money the seller sent. `received` is what arrived in the deal's
 * account, as stated on the settlement. It is not recomputed from gross and
 * the seller's split: when the source says the number, that is the number.
 */
export async function addSettlementAction(fd: FormData) {
  const me = await requireAdmin();
  const deal = await loadDeal(fd);
  const here = `/admin/deals/${deal.id}`;
  if (deal.status !== "funded" && deal.status !== "selling") back(here, "Settlements are recorded while a deal is funded or selling.");
  const on = date(fd, "settled_on");
  const sold = int(fd, "units_sold");
  const received = parseCents(fd.get("received"));
  const grossRaw = str(fd, "gross_sales");
  const gross = grossRaw ? parseCents(grossRaw) : null;
  const reference = str(fd, "reference", 120);
  const note = str(fd, "note", 300);
  if (!on) back(here, "Enter the settlement date.");
  if (sold === null) back(here, "Enter how many units this settlement covers. Zero is allowed.");
  if (received === null) back(here, "Enter the amount received, in dollars.");
  if (grossRaw && gross === null) back(here, "Gross sales must be a dollar amount, or left empty.");

  const conn = await db();
  const error = await conn.tx(async (c) => {
    const soldSoFar = await c.get<{ n: number }>(
      "SELECT COALESCE(SUM(units_sold), 0) AS n FROM settlements WHERE deal_id = ?",
      [deal.id]
    );
    if (Number(soldSoFar?.n ?? 0) + sold > deal.units) {
      return `That would make more units sold than the ${deal.units.toLocaleString()} in the deal.`;
    }
    await c.run(
      `INSERT INTO settlements (deal_id, settled_on, units_sold, gross_sales_cents, received_cents, reference, note, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [deal.id, on, sold, gross, received, reference || null, note || null, me.id, nowIso()]
    );
    if (deal.status === "funded") {
      await c.run("UPDATE deals SET status = 'selling', selling_at = ? WHERE id = ? AND status = 'funded'", [nowIso(), deal.id]);
    }
    await logEvent(c, { actor: me.id, kind: "settlement", deal: deal.id, detail: `${usd(received)} for ${sold} units` });
    return null;
  });
  if (error) back(here, error);
  revalidatePath(`/deals/${deal.slug}`);
  done(here, "Settlement recorded.");
}

/**
 * Record that every investor has been paid what they are owed on a deal.
 * Owed is computed inside the transaction from the locked stakes, the money
 * received and every earlier distribution, so a double click pays nobody twice.
 */
export async function payOwedAction(fd: FormData) {
  const me = await requireAdmin();
  const deal = await loadDeal(fd);
  const here = `/admin/deals/${deal.id}`;
  const on = date(fd, "paid_on");
  const reference = str(fd, "reference", 120);
  if (!on) back(here, "Enter the date the payments were sent.");

  const conn = await db();
  const paidOut = await conn.tx(async (c) => {
    const stakes = await c.all<{ user_id: number | null; pct: number }>(
      `SELECT user_id, pct FROM stakes WHERE deal_id = ?
       ORDER BY CASE WHEN user_id IS NULL THEN 1 ELSE 0 END, pct DESC, id`,
      [deal.id]
    );
    if (stakes.length === 0) return -1;
    const rec = await c.get<{ n: number }>(
      "SELECT COALESCE(SUM(received_cents), 0) AS n FROM settlements WHERE deal_id = ?",
      [deal.id]
    );
    const earned = shareOfPool(Number(rec?.n ?? 0), stakes.map((s) => ({ pct: Number(s.pct) })));
    const paidRows = await c.all<{ user_id: number; paid: number }>(
      "SELECT user_id, SUM(amount_cents) AS paid FROM distributions WHERE deal_id = ? GROUP BY user_id",
      [deal.id]
    );
    const paid = new Map(paidRows.map((r) => [Number(r.user_id), Number(r.paid)]));
    let total = 0;
    for (let i = 0; i < stakes.length; i++) {
      const uid = stakes[i].user_id;
      if (uid === null) continue;
      const owed = earned[i] - (paid.get(Number(uid)) ?? 0);
      if (owed <= 0) continue;
      await c.run(
        `INSERT INTO distributions (deal_id, user_id, amount_cents, paid_on, reference, created_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [deal.id, uid, owed, on, reference || null, me.id, nowIso()]
      );
      await logEvent(c, { actor: me.id, kind: "distribution", deal: deal.id, subject: Number(uid), detail: usd(owed) });
      total += owed;
    }
    return total;
  });
  if (paidOut < 0) back(here, "The cap table is not locked yet. Close the raise first.");
  if (paidOut === 0) back(here, "Nobody is owed anything on this deal right now.");
  revalidatePath(`/deals/${deal.slug}`);
  done(here, `Recorded ${usd(paidOut)} in distributions.`);
}

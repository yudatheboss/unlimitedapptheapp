"use server";

import { db, logEvent, nowIso } from "@/lib/db";
import { requireApproved } from "@/lib/auth";
import { capitalCents } from "@/lib/deal-math";
import { usd, parseCents } from "@/lib/money";
import { back, done, int } from "@/lib/forms";
import type { Deal } from "@/lib/queries";

/**
 * Commit to a deal. The commitment is pending until an admin sees the wire
 * land in the deal's account and marks it funded.
 *
 * The room left is checked inside the transaction, against every pending and
 * funded commitment, so two investors committing at the same moment cannot
 * oversubscribe the raise between them.
 */
export async function commitAction(fd: FormData) {
  const me = await requireApproved();
  const dealId = int(fd, "deal_id");
  const amount = parseCents(fd.get("amount"));
  const conn = await db();
  const deal = dealId ? await conn.get<Deal>("SELECT * FROM deals WHERE id = ?", [dealId]) : undefined;
  if (!deal) back("/deals", "That deal does not exist.");
  const here = `/deals/${deal.slug}`;

  if (deal.status !== "open") back(here, "This deal is not taking commitments.");
  if (amount === null || amount <= 0) back(here, "Enter the amount to commit, in dollars.");
  if (amount < deal.min_ticket_cents) back(here, `The minimum for this deal is ${usd(deal.min_ticket_cents, true)}.`);

  const outcome = await conn.tx(async (c) => {
    const fresh = await c.get<Deal>("SELECT * FROM deals WHERE id = ?", [deal.id]);
    if (!fresh || fresh.status !== "open") return "This deal is not taking commitments.";
    const taken = await c.get<{ total: number }>(
      "SELECT COALESCE(SUM(amount_cents), 0) AS total FROM commitments WHERE deal_id = ? AND status IN ('pending','funded')",
      [deal.id]
    );
    const room = capitalCents(fresh) - Number(taken?.total ?? 0);
    if (amount > room) return room > 0 ? `Only ${usd(room)} is left in this raise.` : "This raise is full.";
    await c.run(
      "INSERT INTO commitments (deal_id, user_id, amount_cents, status, created_at) VALUES (?, ?, ?, 'pending', ?)",
      [deal.id, me.id, amount, nowIso()]
    );
    await logEvent(c, { actor: me.id, kind: "committed", deal: deal.id, subject: me.id, detail: usd(amount) });
    return null;
  });
  if (outcome) back(here, outcome);
  done(here, "Commitment recorded. Wire instructions are below.");
}

/** An investor may withdraw a commitment that has not been funded yet. */
export async function withdrawAction(fd: FormData) {
  const me = await requireApproved();
  const id = int(fd, "commitment_id");
  const conn = await db();
  const row = id
    ? await conn.get<{ id: number; deal_id: number; user_id: number; status: string; slug: string }>(
        "SELECT c.id, c.deal_id, c.user_id, c.status, d.slug FROM commitments c JOIN deals d ON d.id = c.deal_id WHERE c.id = ?",
        [id]
      )
    : undefined;
  if (!row || row.user_id !== me.id) back("/portfolio", "That commitment does not exist.");
  const here = `/deals/${row.slug}`;
  if (row.status !== "pending") back(here, "Only a commitment that has not been funded can be withdrawn.");

  await conn.tx(async (c) => {
    const r = await c.run(
      "UPDATE commitments SET status = 'cancelled', cancelled_at = ?, cancelled_by = ? WHERE id = ? AND status = 'pending'",
      [nowIso(), me.id, row.id]
    );
    if (r.changes !== 1) throw new Error("commitment changed underneath");
    await logEvent(c, { actor: me.id, kind: "withdrew", deal: row.deal_id, subject: me.id });
  });
  done(here, "Commitment withdrawn.");
}

/**
 * Every read the pages make. Money arithmetic is in `deal-math.ts`; this file
 * only fetches rows and hands them to it.
 *
 * **Queries run one after another, never inside `Promise.all`.** A page that
 * fans out across a small connection pool, and calls a function that fans out
 * again, can hold every connection while waiting for one more. That is how a
 * dashboard in the warehouse app stopped loading on 17 Aug 2026.
 */

import { db } from "./db";
import {
  capitalCents,
  shareOfPool,
  stakeForInvestment,
  type DealTerms,
} from "./deal-math";

export type DealStatus = "draft" | "open" | "funded" | "selling" | "closed";

export type Deal = DealTerms & {
  id: number;
  slug: string;
  name: string;
  summary: string;
  description: string | null;
  category: string | null;
  supplier: string | null;
  seller: string | null;
  min_ticket_cents: number;
  wire_instructions: string | null;
  status: DealStatus;
  created_at: string;
  opened_at: string | null;
  funded_at: string | null;
  selling_at: string | null;
  closed_at: string | null;
};

export type Progress = {
  capital: number;
  pending: number;
  funded: number;
  /** Room left in the raise for new commitments. */
  remaining: number;
  placedUnits: number;
  soldUnits: number;
  received: number;
  settlements: number;
};

export type StakeRow = { user_id: number | null; pct: number; invested_cents: number; name: string | null };

const num = (x: unknown) => Number(x ?? 0) || 0;

export async function listDeals(statuses: DealStatus[]): Promise<Deal[]> {
  if (statuses.length === 0) return [];
  const conn = await db();
  const marks = statuses.map(() => "?").join(",");
  return conn.all<Deal>(
    `SELECT * FROM deals WHERE status IN (${marks})
     ORDER BY CASE status WHEN 'open' THEN 0 WHEN 'draft' THEN 1 WHEN 'funded' THEN 2 WHEN 'selling' THEN 3 ELSE 4 END,
              created_at DESC`,
    statuses
  );
}

export async function dealBySlug(slug: string): Promise<Deal | undefined> {
  const conn = await db();
  return conn.get<Deal>("SELECT * FROM deals WHERE slug = ?", [slug]);
}

export async function dealById(id: number): Promise<Deal | undefined> {
  const conn = await db();
  return conn.get<Deal>("SELECT * FROM deals WHERE id = ?", [id]);
}

/** Raise, stock and money progress for several deals, in four queries whatever the count. */
export async function progressFor(deals: Deal[]): Promise<Map<number, Progress>> {
  const out = new Map<number, Progress>();
  if (deals.length === 0) return out;
  for (const d of deals) {
    out.set(d.id, {
      capital: capitalCents(d),
      pending: 0,
      funded: 0,
      remaining: 0,
      placedUnits: 0,
      soldUnits: 0,
      received: 0,
      settlements: 0,
    });
  }
  const ids = deals.map((d) => d.id);
  const marks = ids.map(() => "?").join(",");
  const conn = await db();

  const c = await conn.all<{ deal_id: number; status: string; total: number }>(
    `SELECT deal_id, status, SUM(amount_cents) AS total FROM commitments
     WHERE deal_id IN (${marks}) AND status IN ('pending','funded') GROUP BY deal_id, status`,
    ids
  );
  for (const r of c) {
    const p = out.get(num(r.deal_id))!;
    if (r.status === "pending") p.pending = num(r.total);
    else p.funded = num(r.total);
  }

  const pl = await conn.all<{ deal_id: number; units: number }>(
    `SELECT deal_id, SUM(units) AS units FROM placements WHERE deal_id IN (${marks}) GROUP BY deal_id`,
    ids
  );
  for (const r of pl) out.get(num(r.deal_id))!.placedUnits = num(r.units);

  const st = await conn.all<{ deal_id: number; units: number; received: number; n: number }>(
    `SELECT deal_id, SUM(units_sold) AS units, SUM(received_cents) AS received, COUNT(*) AS n
     FROM settlements WHERE deal_id IN (${marks}) GROUP BY deal_id`,
    ids
  );
  for (const r of st) {
    const p = out.get(num(r.deal_id))!;
    p.soldUnits = num(r.units);
    p.received = num(r.received);
    p.settlements = num(r.n);
  }

  for (const p of out.values()) p.remaining = Math.max(0, p.capital - p.pending - p.funded);
  return out;
}

/** The locked cap table, 92's row last. Empty until the raise closes. */
export async function stakesFor(dealId: number): Promise<StakeRow[]> {
  const conn = await db();
  const rows = await conn.all<StakeRow>(
    `SELECT s.user_id, s.pct, s.invested_cents, u.name
     FROM stakes s LEFT JOIN users u ON u.id = s.user_id
     WHERE s.deal_id = ? ORDER BY CASE WHEN s.user_id IS NULL THEN 1 ELSE 0 END, s.pct DESC, s.id`,
    [dealId]
  );
  return rows.map((r) => ({ ...r, pct: num(r.pct), invested_cents: num(r.invested_cents) }));
}

export type Ledger = {
  user_id: number | null;
  name: string | null;
  pct: number;
  invested: number;
  earned: number;
  paid: number;
  owed: number;
};

/**
 * Who has earned what from a deal, and what is still owed. Earned is the
 * money received so far divided by the locked stakes; paid is every
 * distribution recorded. 92's row is earned only, since 92 does not pay itself
 * through the app.
 */
export async function ledgerFor(dealId: number, received: number): Promise<Ledger[]> {
  const stakes = await stakesFor(dealId);
  if (stakes.length === 0) return [];
  const conn = await db();
  const paidRows = await conn.all<{ user_id: number; paid: number }>(
    "SELECT user_id, SUM(amount_cents) AS paid FROM distributions WHERE deal_id = ? GROUP BY user_id",
    [dealId]
  );
  const paid = new Map(paidRows.map((r) => [num(r.user_id), num(r.paid)]));
  const earned = shareOfPool(received, stakes);
  return stakes.map((s, i) => {
    const p = s.user_id === null ? 0 : paid.get(s.user_id) ?? 0;
    return {
      user_id: s.user_id,
      name: s.user_id === null ? "92" : s.name,
      pct: s.pct,
      invested: s.invested_cents,
      earned: earned[i],
      paid: p,
      owed: s.user_id === null ? 0 : Math.max(0, earned[i] - p),
    };
  });
}

export type Position = {
  deal: Deal;
  progress: Progress;
  /** Funded plus pending, by this investor. */
  committed: number;
  funded: number;
  pending: number;
  /** Locked stake when the raise has closed, otherwise what their funded money would buy. */
  pct: number;
  locked: boolean;
  earned: number;
  paid: number;
  owed: number;
  /** The whole cap table, for the pie. Empty before the raise closes. */
  stakes: StakeRow[];
};

/** Every deal an investor is in, with their slice of it. */
export async function positionsFor(userId: number): Promise<Position[]> {
  const conn = await db();
  const deals = await conn.all<Deal>(
    `SELECT d.* FROM deals d
     WHERE d.id IN (SELECT deal_id FROM commitments WHERE user_id = ? AND status IN ('pending','funded'))
        OR d.id IN (SELECT deal_id FROM stakes WHERE user_id = ?)
     ORDER BY d.created_at DESC`,
    [userId, userId]
  );
  const progress = await progressFor(deals);
  const mine = await conn.all<{ deal_id: number; status: string; total: number }>(
    `SELECT deal_id, status, SUM(amount_cents) AS total FROM commitments
     WHERE user_id = ? AND status IN ('pending','funded') GROUP BY deal_id, status`,
    [userId]
  );

  const out: Position[] = [];
  for (const d of deals) {
    const p = progress.get(d.id)!;
    const funded = num(mine.find((m) => num(m.deal_id) === d.id && m.status === "funded")?.total);
    const pending = num(mine.find((m) => num(m.deal_id) === d.id && m.status === "pending")?.total);
    const stakes = await stakesFor(d.id);
    const ledger = stakes.length ? await ledgerFor(d.id, p.received) : [];
    const row = ledger.find((l) => l.user_id === userId);
    out.push({
      deal: d,
      progress: p,
      committed: funded + pending,
      funded,
      pending,
      pct: row ? row.pct : stakeForInvestment(d, funded + pending),
      locked: stakes.length > 0,
      earned: row?.earned ?? 0,
      paid: row?.paid ?? 0,
      owed: row?.owed ?? 0,
      stakes,
    });
  }
  return out;
}

export type Distribution = {
  id: number;
  deal_id: number;
  deal_name: string;
  deal_slug: string;
  user_id: number;
  user_name: string;
  amount_cents: number;
  paid_on: string;
  reference: string | null;
};

export async function distributions(filter: { userId?: number; dealId?: number }): Promise<Distribution[]> {
  const conn = await db();
  const where: string[] = [];
  const params: unknown[] = [];
  if (filter.userId !== undefined) {
    where.push("x.user_id = ?");
    params.push(filter.userId);
  }
  if (filter.dealId !== undefined) {
    where.push("x.deal_id = ?");
    params.push(filter.dealId);
  }
  return conn.all<Distribution>(
    `SELECT x.id, x.deal_id, d.name AS deal_name, d.slug AS deal_slug, x.user_id, u.name AS user_name,
            x.amount_cents, x.paid_on, x.reference
     FROM distributions x JOIN deals d ON d.id = x.deal_id JOIN users u ON u.id = x.user_id
     ${where.length ? "WHERE " + where.join(" AND ") : ""}
     ORDER BY x.paid_on DESC, x.id DESC`,
    params
  );
}

export type CommitmentRow = {
  id: number;
  deal_id: number;
  user_id: number;
  user_name: string;
  user_email: string;
  amount_cents: number;
  status: "pending" | "funded" | "cancelled";
  created_at: string;
  funded_at: string | null;
  cancelled_at: string | null;
};

export async function commitmentsFor(filter: { dealId?: number; userId?: number; status?: string }): Promise<CommitmentRow[]> {
  const conn = await db();
  const where: string[] = [];
  const params: unknown[] = [];
  if (filter.dealId !== undefined) {
    where.push("c.deal_id = ?");
    params.push(filter.dealId);
  }
  if (filter.userId !== undefined) {
    where.push("c.user_id = ?");
    params.push(filter.userId);
  }
  if (filter.status) {
    where.push("c.status = ?");
    params.push(filter.status);
  }
  return conn.all<CommitmentRow>(
    `SELECT c.*, u.name AS user_name, u.email AS user_email
     FROM commitments c JOIN users u ON u.id = c.user_id
     ${where.length ? "WHERE " + where.join(" AND ") : ""}
     ORDER BY c.created_at DESC, c.id DESC`,
    params
  );
}

export async function placementsFor(dealId: number) {
  const conn = await db();
  return conn.all<{ id: number; units: number; placed_on: string; note: string | null }>(
    "SELECT id, units, placed_on, note FROM placements WHERE deal_id = ? ORDER BY placed_on DESC, id DESC",
    [dealId]
  );
}

export async function settlementsFor(dealId: number) {
  const conn = await db();
  return conn.all<{
    id: number;
    settled_on: string;
    units_sold: number;
    gross_sales_cents: number | null;
    received_cents: number;
    reference: string | null;
    note: string | null;
  }>("SELECT * FROM settlements WHERE deal_id = ? ORDER BY settled_on DESC, id DESC", [dealId]);
}

/** Money received per settlement date, oldest first, for the investor's timeline. */
export async function receiptsTimeline(dealId: number) {
  const conn = await db();
  return conn.all<{ settled_on: string; received: number; units: number }>(
    `SELECT settled_on, SUM(received_cents) AS received, SUM(units_sold) AS units
     FROM settlements WHERE deal_id = ? GROUP BY settled_on ORDER BY settled_on`,
    [dealId]
  );
}

// ------------------------------------------------------------------ admin --

export type InvestorRow = {
  id: number;
  name: string;
  email: string;
  created_at: string;
  investor_type: string | null;
  entity_name: string | null;
  basis: string | null;
  detail: string | null;
  submitted_at: string | null;
  decision: string | null;
  reviewed_at: string | null;
};

/** Every investor with their latest accreditation and latest review beside it. */
export async function investors(): Promise<InvestorRow[]> {
  const conn = await db();
  return conn.all<InvestorRow>(
    `SELECT u.id, u.name, u.email, u.created_at,
            a.investor_type, a.entity_name, a.basis, a.detail, a.submitted_at,
            r.decision, r.reviewed_at
     FROM users u
     LEFT JOIN accreditations a ON a.id = (SELECT MAX(id) FROM accreditations WHERE user_id = u.id)
     LEFT JOIN reviews r ON r.id = (SELECT MAX(id) FROM reviews WHERE user_id = u.id)
     WHERE u.role = 'investor'
     ORDER BY u.created_at DESC`
  );
}

export async function openInvites() {
  const conn = await db();
  return conn.all<{ id: number; code: string; email: string | null; note: string | null; created_at: string }>(
    "SELECT id, code, email, note, created_at FROM invites WHERE used_at IS NULL ORDER BY created_at DESC"
  );
}

export async function recentEvents(limit = 30) {
  const conn = await db();
  return conn.all<{
    id: number;
    kind: string;
    detail: string | null;
    created_at: string;
    actor: string | null;
    deal: string | null;
    subject: string | null;
  }>(
    `SELECT e.id, e.kind, e.detail, e.created_at, a.name AS actor, d.name AS deal, s.name AS subject
     FROM events e
     LEFT JOIN users a ON a.id = e.actor_id
     LEFT JOIN deals d ON d.id = e.deal_id
     LEFT JOIN users s ON s.id = e.subject_user_id
     ORDER BY e.id DESC LIMIT ?`,
    [limit]
  );
}

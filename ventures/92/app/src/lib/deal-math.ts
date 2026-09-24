/**
 * The arithmetic of a deal, with no database in it, because it is the part
 * that must be right and the part a test can hold still.
 *
 * **The split is a fixed percentage, from the first sale.** Owner, 24 Sep 2026:
 * *"Obviously fixed deal percentage. There is always risk."* Nobody is repaid
 * first. Every dollar the seller sends is divided by the stakes on the day it
 * arrives.
 *
 * Two kinds of figure live here and they are never mixed:
 *
 * - **Projections** come from the deal's stated assumptions (units, the price
 *   a unit is expected to sell for, the platform fee, the seller's split). They
 *   are what an investor looks at before committing. They are labelled as
 *   projections everywhere they appear.
 * - **Actuals** come from what the seller has actually sent, as stated on the
 *   settlement. The seller's split and the platform fee are *not* re-derived
 *   for actuals: the settlement says what arrived, and that is the number.
 */

import { allocate } from "./money.ts";

export type DealTerms = {
  units: number;
  unit_cost_cents: number;
  freight_cents: number;
  other_costs_cents: number;
  /** What one unit is expected to sell for, before any fee. */
  projected_unit_price_cents: number;
  /** Marketplace and payment fees, as a % of gross sales. */
  platform_fee_pct: number;
  /** The consignment seller's cut of what is left after fees. */
  seller_split_pct: number;
  /** Of the owners' pool, the share that goes to investors. 92 holds the rest. */
  investor_pool_pct: number;
};

const n = (x: unknown) => (Number.isFinite(Number(x)) ? Number(x) : 0);
const clampPct = (x: unknown) => Math.min(100, Math.max(0, n(x)));

/** Everything it costs to own the lot: the goods, the freight, anything else. */
export function capitalCents(t: DealTerms): number {
  return Math.round(n(t.units) * n(t.unit_cost_cents) + n(t.freight_cents) + n(t.other_costs_cents));
}

/** What the whole lot sells for if every unit sells at the projected price. */
export function projectedGrossCents(t: DealTerms): number {
  return Math.round(n(t.units) * n(t.projected_unit_price_cents));
}

/** What reaches the owners if every unit sells: gross, less fees, less the seller. */
export function projectedPoolCents(t: DealTerms): number {
  const afterFees = projectedGrossCents(t) * (1 - clampPct(t.platform_fee_pct) / 100);
  return Math.round(afterFees * (1 - clampPct(t.seller_split_pct) / 100));
}

/**
 * The share of the lot that has to sell for the owners' pool to equal the
 * capital. Returned as a percentage. Infinity when the projection returns
 * nothing, so it can never read as "break-even at 0%".
 */
export function dealBreakEvenPct(t: DealTerms): number {
  const pool = projectedPoolCents(t);
  return pool > 0 ? (capitalCents(t) / pool) * 100 : Infinity;
}

/**
 * The share of the lot that has to sell before *investors* have their money
 * back, when they fund the whole raise. Higher than the deal's own break-even,
 * because 92 holds its stake from the first sale.
 */
export function investorBreakEvenPct(t: DealTerms): number {
  const share = projectedPoolCents(t) * (clampPct(t.investor_pool_pct) / 100);
  return share > 0 ? (capitalCents(t) / share) * 100 : Infinity;
}

/**
 * The stake an investment buys, as a % of the owners' pool.
 *
 * Investors together hold `investor_pool_pct` of the pool when the raise is
 * full, divided by what each put in. A raise that is not full leaves the
 * unfunded part with 92, which put up that money itself.
 */
export function stakeForInvestment(t: DealTerms, investedCents: number): number {
  const cap = capitalCents(t);
  if (cap <= 0) return 0;
  return (Math.max(0, n(investedCents)) / cap) * clampPct(t.investor_pool_pct);
}

/**
 * What an investor gets back per dollar at a given sell-through, from the
 * projection. Independent of the size of the ticket, since every investor in
 * a deal buys at the same price.
 */
export function projectedMultiple(t: DealTerms, sellThroughPct: number): number {
  const cap = capitalCents(t);
  if (cap <= 0) return 0;
  const pool = projectedPoolCents(t) * (clampPct(sellThroughPct) / 100);
  return (pool * (clampPct(t.investor_pool_pct) / 100)) / cap;
}

export type ProjectionRow = {
  sellThroughPct: number;
  poolCents: number;
  sponsorCents: number;
  investorsCents: number;
  multiple: number;
};

/** The table an investor reads before committing. */
export function projectionTable(t: DealTerms, steps = [100, 60, 40, 20]): ProjectionRow[] {
  const full = projectedPoolCents(t);
  const inv = clampPct(t.investor_pool_pct) / 100;
  return steps.map((s) => {
    const poolCents = Math.round(full * (s / 100));
    const investorsCents = Math.round(poolCents * inv);
    return {
      sellThroughPct: s,
      poolCents,
      investorsCents,
      sponsorCents: poolCents - investorsCents,
      multiple: projectedMultiple(t, s),
    };
  });
}

// ------------------------------------------------------------ the cap table --

export type Holder = { user_id: number | null; invested_cents: number };
export type Stake = { user_id: number | null; pct: number; invested_cents: number };

/**
 * The cap table when a raise closes: one row per investor, sized by what they
 * funded, and one row for 92 (`user_id` null) holding everything else. The
 * stakes always add up to exactly 100.
 */
export function lockStakes(t: DealTerms, funded: Holder[]): Stake[] {
  const byUser = new Map<number, number>();
  for (const f of funded) {
    if (f.user_id === null) continue;
    byUser.set(f.user_id, (byUser.get(f.user_id) ?? 0) + Math.max(0, n(f.invested_cents)));
  }
  const investors: Stake[] = [...byUser.entries()]
    .filter(([, c]) => c > 0)
    .map(([user_id, c]) => ({ user_id, invested_cents: c, pct: stakeForInvestment(t, c) }));
  const taken = investors.reduce((a, s) => a + s.pct, 0);
  const investedByInvestors = investors.reduce((a, s) => a + s.invested_cents, 0);
  const sponsor: Stake = {
    user_id: null,
    pct: Math.max(0, 100 - taken),
    invested_cents: Math.max(0, capitalCents(t) - investedByInvestors),
  };
  return [...investors, sponsor];
}

/**
 * Divide what the seller has sent so far among the stakes. Returns cents per
 * stake, in the same order, adding up to the total exactly.
 */
export function shareOfPool(receivedCents: number, stakes: Pick<Stake, "pct">[]): number[] {
  return allocate(receivedCents, stakes.map((s) => s.pct));
}

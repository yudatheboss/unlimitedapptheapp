import { test } from "node:test";
import assert from "node:assert/strict";
import {
  capitalCents,
  projectedPoolCents,
  dealBreakEvenPct,
  investorBreakEvenPct,
  projectedMultiple,
  lockStakes,
  shareOfPool,
  stakeForInvestment,
  type DealTerms,
} from "../src/lib/deal-math.ts";
import { allocate, parseCents } from "../src/lib/money.ts";

/* FANATICS as filed: 254,831 pieces at $0.50, $4,800 freight, 3 for $21. The
   figures in ventures/92/PLAN.md §2 were worked from these, so the plan and the
   code have to agree. */
const fanatics: DealTerms = {
  units: 254_831,
  unit_cost_cents: 50,
  freight_cents: 480_000,
  other_costs_cents: 0,
  projected_unit_price_cents: 700,
  platform_fee_pct: 12,
  seller_split_pct: 50,
  investor_pool_pct: 80,
};

test("FANATICS matches the plan", () => {
  assert.equal(capitalCents(fanatics), 13_221_550);
  assert.equal(Math.round(projectedPoolCents(fanatics) / 100), 784_879);
  assert.equal(dealBreakEvenPct(fanatics).toFixed(1), "16.8");
  assert.equal(investorBreakEvenPct(fanatics).toFixed(1), "21.1");
  assert.equal(projectedMultiple(fanatics, 100).toFixed(2), "4.75");
  assert.equal(projectedMultiple(fanatics, 40).toFixed(2), "1.90");
});

test("a full raise gives investors exactly the investor pool", () => {
  const cap = capitalCents(fanatics);
  const stakes = lockStakes(fanatics, [
    { user_id: 1, invested_cents: cap / 2 },
    { user_id: 2, invested_cents: cap / 2 },
  ]);
  assert.equal(stakes.length, 3);
  assert.equal(stakes[0].pct, 40);
  assert.equal(stakes[1].pct, 40);
  assert.equal(stakes[2].user_id, null);
  assert.equal(stakes[2].pct, 20);
  assert.equal(stakes[2].invested_cents, 0);
});

test("an unfilled raise leaves the rest with 92, and stakes add to 100", () => {
  const cap = capitalCents(fanatics);
  const stakes = lockStakes(fanatics, [
    { user_id: 1, invested_cents: Math.round(cap * 0.25) },
    { user_id: 1, invested_cents: Math.round(cap * 0.05) },
  ]);
  assert.equal(stakes.length, 2, "two commitments by one investor are one stake");
  assert.ok(Math.abs(stakes[0].pct - 24) < 1e-4);
  const total = stakes.reduce((a, s) => a + s.pct, 0);
  assert.ok(Math.abs(total - 100) < 1e-9);
  assert.equal(stakes[1].invested_cents, cap - Math.round(cap * 0.25) - Math.round(cap * 0.05));
});

test("stake scales with ticket and never goes negative", () => {
  assert.equal(stakeForInvestment(fanatics, -5), 0);
  assert.ok(Math.abs(stakeForInvestment(fanatics, capitalCents(fanatics)) - 80) < 1e-9);
});

test("pool shares always add back to what arrived", () => {
  const stakes = [{ pct: 33.3333 }, { pct: 33.3333 }, { pct: 33.3334 }];
  for (const cents of [0, 1, 2, 100, 99_999, 12_345_678]) {
    const parts = shareOfPool(cents, stakes);
    assert.equal(parts.reduce((a, b) => a + b, 0), cents);
  }
});

test("allocate hands out nothing without a positive weight", () => {
  assert.deepEqual(allocate(500, [0, 0]), [0, 0]);
  assert.deepEqual(allocate(500, [-1, 1]), [0, 500]);
  assert.deepEqual(allocate(10, [1, 1, 1]), [4, 3, 3]);
});

test("parseCents accepts plain amounts and refuses guesses", () => {
  assert.equal(parseCents("$1,250"), 125_000);
  assert.equal(parseCents("1250.5"), 125_050);
  assert.equal(parseCents(" 0.07 "), 7);
  assert.equal(parseCents("-5"), null);
  assert.equal(parseCents("1.234"), null);
  assert.equal(parseCents("abc"), null);
  assert.equal(parseCents(""), null);
});

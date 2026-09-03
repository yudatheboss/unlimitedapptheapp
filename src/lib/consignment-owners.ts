/* Who owns a deal, what their slice earned, and what they are owed.
 *
 * A deal stopped being ours. Other people's product goes to VIP through us, and
 * each truck has its own funding — so a deal is a set of slices and this is
 * everything that follows from that. `CONSIGNMENT_SPLITS.md` is the design.
 *
 * **Three things live here and they are in order of how derived they are.**
 * Ownership is typed in by a person. Attribution is inferred from links a person
 * confirmed. The ledger is arithmetic over both. Nothing in the second or third
 * is stored: a figure that can be computed is not written down, so it cannot
 * drift from the rows it came from.
 *
 * scope-ok: every query filters its parent document with the
 * COALESCE(NULLIF(?,0), warehouse_id) form, from a scope the caller resolves
 * from the signed-in user.
 */

import { db, type Conn } from "./db";
import { droppedSql, podSql } from "./consignment-skus";
import {
  addSplit, apportionRefunds, distributePool, emptySplit, money, poolForPlacement,
  poolOf, splitLine, type Owner, type Terms,
} from "./consignment-math";

/* ------------------------------------------------------------ ownership ---- */

export type PlacementOwner = {
  id: number;
  placement_id: number;
  provider_id: number;
  provider_name: string;
  is_us: number;
  pct: number;
  /** v77 — what they actually put in. NULL when only a percentage was typed. */
  invested: number | null;
  note: string | null;
};

/** Every slice of one deal, biggest first so the pie reads top-down. */
export async function ownersFor(placementId: number): Promise<PlacementOwner[]> {
  const conn = await db();
  /* scope-ok: one deal by id, on a page the finance guard already covers. */
  return conn.all<PlacementOwner>(
    `SELECT o.id, o.placement_id, o.provider_id, o.pct, o.invested, o.note,
            p.name AS provider_name, p.is_us
       FROM consignment_placement_owners o
       JOIN consignment_providers p ON p.id = o.provider_id
      WHERE o.placement_id = ?
      ORDER BY o.pct DESC, p.is_us DESC, p.name`,
    [placementId]
  );
}

/** Every slice of every deal, for the ledger. One query, not one per deal. */
export async function allOwners(
  scope: number,
  sellerId: number
): Promise<Map<number, PlacementOwner[]>> {
  const conn = await db();
  const rows = await conn.all<PlacementOwner>(
    `SELECT o.id, o.placement_id, o.provider_id, o.pct, o.invested, o.note,
            pr.name AS provider_name, pr.is_us
       FROM consignment_placement_owners o
       JOIN consignment_providers pr ON pr.id = o.provider_id
       JOIN consignment_placements p ON p.id = o.placement_id
      WHERE p.seller_id = ?
        AND p.warehouse_id = COALESCE(NULLIF(?,0), p.warehouse_id)
      ORDER BY o.placement_id, o.pct DESC`,
    [sellerId, scope]
  );
  const by = new Map<number, PlacementOwner[]>();
  for (const r of rows) {
    const list = by.get(r.placement_id) ?? [];
    list.push(r);
    by.set(r.placement_id, list);
  }
  return by;
}

/**
 * Replace a deal's ownership in one transaction.
 *
 * **Replace, not merge.** Editing a pie is one decision about the whole pie: a
 * partner removed and another added has to land together or the deal spends a
 * moment adding up to 150%. So the rows are deleted and rewritten inside one
 * transaction and there is no window where the deal is half-edited.
 *
 * The caller enforces that the slices sum to 100. This does not, because a
 * a deal being typed passes through totals that do not.
 */
export async function replaceOwners(
  c: Conn,
  placementId: number,
  slices: { providerId: number; pct: number; invested: number | null; note: string | null }[],
  employeeId: number,
  now: string
): Promise<void> {
  await c.run("DELETE FROM consignment_placement_owners WHERE placement_id = ?", [placementId]);
  for (const s of slices) {
    /* A slice with money in it counts even at 0% typed: the percentage is
       derived from the money, and refusing the row would throw away the fact
       somebody actually paid. */
    if (!(s.pct > 0) && !((s.invested ?? 0) > 0)) continue;
    await c.run(
      `INSERT INTO consignment_placement_owners
         (placement_id, provider_id, pct, invested, note, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [placementId, s.providerId, s.pct, s.invested, s.note, employeeId, now]
    );
  }
}

/* ------------------------------------------------- money into percent ----
 * *"When we include the total deal cost and how much each person invested in a
 * deal, you automatically get the percentages, or vice versa."*
 *
 * Right, and the money is the better of the two to store. **$15,000 of a
 * $115,000 truck is a fact somebody can check against a bank transfer;
 * "13.04%" is a number that silently becomes wrong the day the truck's cost is
 * corrected.** So where a partner's contribution is known, the percentage is
 * derived from it and the typed percentage is not consulted at all.
 *
 * **What is not funded by a named partner is ours.** *"We might have a provider
 * that pays for 50% of the product but we might pay for a little of the
 * product."* So if the named contributions come to less than the deal cost, the
 * shortfall becomes the house's slice — we funded it, so we own it. No screen
 * has to remember to add that row, and it cannot be forgotten.
 * ------------------------------------------------------------------------ */

export type DealSlice = {
  providerId: number;
  name: string;
  isUs: number;
  /** Share of the pool, 0-100. Derived from money where money is known. */
  pct: number;
  /** What they put in, if that is how this deal is described. */
  invested: number | null;
  note: string | null;
  /** True when this row is the house's unfunded remainder, added by us. */
  implicit?: boolean;
};

/**
 * The effective pie for one deal, however it was described.
 *
 * Two regimes, and a deal is in exactly one of them:
 *
 * - **Somebody's contribution is recorded** → percentages come from the money.
 *   The denominator is the deal's cost, or the total contributed if that is
 *   larger, so an over-funded deal (a cost entered too low) still adds to 100
 *   rather than paying out more than exists.
 * - **Nothing is recorded** → the typed percentages stand, which is every deal
 *   entered before 3 Sep 2026.
 */
export function dealSlices(
  owners: PlacementOwner[],
  dealCost: number,
  houseProviderId: number,
  houseName = "us",
  houseIsUs = 1
): DealSlice[] {
  const base = owners.map((o) => ({
    providerId: o.provider_id,
    name: o.provider_name,
    isUs: o.is_us,
    pct: Number(o.pct),
    invested: o.invested === null || o.invested === undefined ? null : Number(o.invested),
    note: o.note,
  }));

  const funded = base.reduce((a, o) => a + (o.invested ?? 0), 0);
  if (funded <= 0) return base;

  const denominator = Math.max(funded, dealCost);
  const out: DealSlice[] = base.map((o) => ({
    ...o,
    /* A partner recorded with money but no contribution on a funded deal owns
       nothing: we are dividing the money that was put in, and they put none. */
    pct: ((o.invested ?? 0) / denominator) * 100,
  }));

  const unfunded = denominator - funded;
  if (unfunded > 0.005) {
    const existing = out.find((o) => o.providerId === houseProviderId);
    if (existing) {
      existing.pct += (unfunded / denominator) * 100;
      existing.invested = (existing.invested ?? 0) + unfunded;
    } else {
      out.push({
        providerId: houseProviderId,
        name: houseName,
        isUs: houseIsUs,
        pct: (unfunded / denominator) * 100,
        invested: unfunded,
        note: "the rest of the cost, funded by us",
        implicit: true,
      });
    }
  }
  return out.filter((o) => o.pct > 0);
}

/** What a deal cost us, from its own lines. The denominator for the pie. */
export async function dealCosts(
  scope: number,
  sellerId: number
): Promise<Map<number, number>> {
  const conn = await db();
  const rows = await conn.all<{ placementId: number; cost: number }>(
    `SELECT p.id AS "placementId",
            COALESCE(SUM(l.qty * COALESCE(l.cost, 0)), 0) AS cost
       FROM consignment_placements p
       LEFT JOIN consignment_placement_lines l ON l.placement_id = p.id
      WHERE p.seller_id = ?
        AND p.warehouse_id = COALESCE(NULLIF(?,0), p.warehouse_id)
      GROUP BY p.id`,
    [sellerId, scope]
  );
  return new Map(rows.map((r) => [Number(r.placementId), Number(r.cost)]));
}

/* ---------------------------------------------------------- attribution ----
 * Whose goods sold?
 *
 * A settlement says what sold. It does not say which deal it came from, and
 * therefore not whose pie the money belongs to.
 *
 * **Line-to-line matching was tried and retired**, correctly: VIP's settlements
 * carry no SKU and 0 of 199 lines ever matched. Do not rebuild it.
 *
 * **The bridge exists now and did not then.** Both sides link to the same master
 * model list, confirmed by a person for another purpose entirely. So a
 * settlement line confirmed as a Vertuo Pop can be traced to the deals that
 * placed Vertuo Pops — oldest first, which is the ordinary reading of
 * consignment stock and the same rule the wire allocator already uses.
 *
 * **This is an inference and every figure resting on it says so.** It is derived
 * on read rather than stored: an attribution written down would be a second
 * record of something the links already determine, and the day it disagreed
 * with them nobody could say which was right.
 * ------------------------------------------------------------------------ */

/** One deal's supply of one model, and what has been drawn from it. */
type Supply = {
  placementId: number;
  placedOn: string;
  skuId: number;
  qty: number;
  /** Filled as settlement lines are walked, oldest settlement first. */
  used: number;
};

export type Attribution = {
  reportLineId: number;
  placementId: number;
  qty: number;
  /** Money this chunk carries: the line's gross for these units. */
  gross: number;
};

/**
 * Trace every settlement line back to the deals that supplied it.
 *
 * Both sides are walked in date order, so the result is stable: the same book
 * always attributes the same way. A line whose model was never placed, or whose
 * placed quantity has run out, leaves a remainder that is reported rather than
 * forced onto a deal it may not belong to.
 */
export async function attribute(
  scope: number,
  sellerId: number
): Promise<{
  rows: Attribution[];
  unattributedGross: number;
  /** Units of sold goods no deal could account for. Reported, never forced. */
  unattributedQty: number;
}> {
  const conn = await db();

  const supply = await conn.all<Omit<Supply, "used">>(
    `SELECT p.id AS "placementId", p.placed_on AS "placedOn",
            ls.sku_id AS "skuId", SUM(ls.qty) AS qty
       FROM consignment_placement_lines l
       JOIN consignment_placements p ON p.id = l.placement_id
       JOIN consignment_line_sku ls ON ls.side = 'placed' AND ls.line_id = l.id
                                   AND ls.confirmed_at IS NOT NULL
      WHERE p.seller_id = ?
        AND p.warehouse_id = COALESCE(NULLIF(?,0), p.warehouse_id)
        AND ${droppedSql("l", "placed")}
      GROUP BY p.id, p.placed_on, ls.sku_id
      ORDER BY p.placed_on, p.id`,
    [sellerId, scope]
  );

  const sold = await conn.all<{
    lineId: number; reportId: number; periodStart: string; skuId: number;
    qty: number; gross: number; saidDeal: number | null;
  }>(
    `SELECT l.id AS "lineId", r.id AS "reportId", r.period_start AS "periodStart",
            ls.sku_id AS "skuId", ls.qty AS qty,
            l.placement_id AS "saidDeal",
            COALESCE(l.qty_sold * l.avg_price, 0) AS gross
       FROM consignment_report_lines l
       JOIN consignment_reports r ON r.id = l.report_id
       JOIN consignment_line_sku ls ON ls.side = 'sold' AND ls.line_id = l.id
                                   AND ls.confirmed_at IS NOT NULL
      WHERE r.seller_id = ?
        AND r.warehouse_id = COALESCE(NULLIF(?,0), r.warehouse_id)
        AND ${droppedSql("l", "sold")}
      ORDER BY r.period_start, r.id, l.id`,
    [sellerId, scope]
  );

  /* Supply per model, oldest deal first, with a running "used" figure. */
  const bySku = new Map<number, Supply[]>();
  for (const s of supply) {
    const list = bySku.get(Number(s.skuId)) ?? [];
    list.push({ ...s, skuId: Number(s.skuId), qty: Number(s.qty), used: 0 });
    bySku.set(Number(s.skuId), list);
  }

  const rows: Attribution[] = [];
  let unattributedGross = 0;
  let unattributedQty = 0;

  for (const line of sold) {
    const want = Number(line.qty);
    const gross = Number(line.gross);
    if (want <= 0) continue;
    /* Money follows units: a chunk of the line's units carries that fraction of
       the line's money, so a line split across two deals splits its gross the
       same way. */
    const perUnit = gross / want;

    /* **Somebody said which deal this came off, so that is the answer.**
       *"When I upload a statement from Kevin, I should be able to select which
       deal each line belongs to."* A person reading the two documents knows
       something the model list cannot work out, and the whole point of asking
       them is that their answer is not then second-guessed.

       The supply is still drawn down, so the next line the app does have to
       infer cannot hand out units this one already took. And it is drawn down
       even past zero: if the named deal has run out on paper, the paperwork is
       what is wrong, not the person. */
    if (line.saidDeal) {
      const named = (bySku.get(Number(line.skuId)) ?? []).find(
        (x) => x.placementId === Number(line.saidDeal)
      );
      if (named) named.used += want;
      rows.push({
        reportLineId: Number(line.lineId),
        placementId: Number(line.saidDeal),
        qty: want,
        gross: money(gross),
      });
      continue;
    }

    let left = want;
    for (const s of bySku.get(Number(line.skuId)) ?? []) {
      if (left <= 0) break;
      const free = s.qty - s.used;
      if (free <= 0) continue;
      const take = Math.min(free, left);
      s.used += take;
      left -= take;
      rows.push({
        reportLineId: Number(line.lineId),
        placementId: s.placementId,
        qty: take,
        gross: money(take * perUnit),
      });
    }
    if (left > 0) {
      unattributedGross += money(left * perUnit);
      unattributedQty += left;
    }
  }

  return { rows, unattributedGross: money(unattributedGross), unattributedQty };
}

/* --------------------------------------------------------------- ledger ---- */

export type OwnerLedgerRow = {
  providerId: number;
  name: string;
  isUs: number;
  /** Their slice of every attributed settlement, after the seller and freight. */
  earned: number;
  /** Wires we have sent them. */
  paid: number;
  /** earned − paid. Negative means we have overpaid them. */
  owed: number;
};

export type Ledger = {
  owners: OwnerLedgerRow[];
  /** Attributed gross across the book, and what could not be traced to a deal. */
  attributedGross: number;
  unattributedGross: number;
  /** Sold units no deal could account for, so a narrowed total can say so. */
  unattributedQty: number;
  /** The seller's own cut across everything attributed. */
  sellerShare: number;
  /** What every owner is collectively owed by the seller, less what arrived. */
  sellerOwesUs: number;
  receivedFromSeller: number;
};

/**
 * Earned, paid and owed for every owner in the book.
 *
 * The chain, per settlement line: the line's gross is split by
 * `splitLine` under **its own deal's terms** — which is why attribution has to
 * happen first, since two deals in one settlement may be on different terms.
 * What is left after the seller is the pool, freight comes off it when that deal
 * shares freight, and `distributePool` divides the rest by the deal's pie.
 *
 * Refunds are apportioned across a settlement's lines exactly as they are
 * everywhere else, so a refunded settlement reduces every owner's share
 * proportionally rather than only ours.
 */
export async function ledger(scope: number, sellerId: number): Promise<Ledger> {
  const conn = await db();
  const [{ rows: attributions, unattributedGross, unattributedQty }, owners] = [
    await attribute(scope, sellerId),
    await allOwners(scope, sellerId),
  ];
  /* The pie is derived, not read: where a deal records what each partner put
     in, the percentages come from the money and the unfunded rest is ours. */
  const costs = await dealCosts(scope, sellerId);
  const house = await conn.get<{ id: number; name: string; is_us: number }>(
    "SELECT id, name, is_us FROM consignment_providers WHERE is_us = 1 ORDER BY id LIMIT 1"
  );

  const deals = await conn.all<{
    id: number; terms: Terms; sellerSplitPct: number; platformFeePct: number;
    freight: number | null; freightFromPool: number;
  }>(
    `SELECT id, terms, seller_split_pct AS "sellerSplitPct",
            platform_fee_pct AS "platformFeePct", freight,
            freight_from_pool AS "freightFromPool"
       FROM consignment_placements
      WHERE seller_id = ? AND warehouse_id = COALESCE(NULLIF(?,0), warehouse_id)`,
    [sellerId, scope]
  );
  const dealById = new Map(deals.map((d) => [Number(d.id), d]));

  /* Refunds belong to a settlement and are spread across its lines by what each
     line sold, so a chunk's share of a refund follows its share of the gross. */
  const refunds = await conn.all<{ reportId: number; refunds: number; gross: number }>(
    `SELECT r.id AS "reportId", COALESCE(r.refunds, 0) AS refunds,
            COALESCE((SELECT SUM(l.qty_sold * l.avg_price)
                        FROM consignment_report_lines l
                       WHERE l.report_id = r.id), 0) AS gross
       FROM consignment_reports r
      WHERE r.seller_id = ? AND r.warehouse_id = COALESCE(NULLIF(?,0), r.warehouse_id)`,
    [sellerId, scope]
  );
  const lineToReport = new Map<number, number>();
  for (const l of await conn.all<{ id: number; report_id: number }>(
    `SELECT l.id, l.report_id FROM consignment_report_lines l
       JOIN consignment_reports r ON r.id = l.report_id
      WHERE r.seller_id = ? AND r.warehouse_id = COALESCE(NULLIF(?,0), r.warehouse_id)`,
    [sellerId, scope]
  )) lineToReport.set(Number(l.id), Number(l.report_id));
  const refundRate = new Map<number, number>();
  for (const r of refunds) {
    const g = Number(r.gross);
    refundRate.set(Number(r.reportId), g > 0 ? Number(r.refunds) / g : 0);
  }

  const earned = new Map<number, number>();
  const names = new Map<number, { name: string; isUs: number }>();
  let attributedGross = 0;
  let sellerShare = 0;

  /* Freight comes off a deal's pool once, not once per settlement line, so it is
     drawn down as chunks of that deal are paid out. */
  const freightLeft = new Map<number, number>();
  for (const d of deals) {
    freightLeft.set(
      Number(d.id),
      Number(d.freightFromPool) === 1 ? Number(d.freight ?? 0) : 0
    );
  }

  for (const a of attributions) {
    const deal = dealById.get(a.placementId);
    const slices = owners.get(a.placementId) ?? [];
    if (!deal) continue;
    attributedGross += a.gross;

    const rate = refundRate.get(lineToReport.get(a.reportLineId) ?? -1) ?? 0;
    const split = splitLine(
      { gross: a.gross, refund: a.gross * rate, baseCost: 0 },
      {
        terms: deal.terms,
        sellerSplitPct: Number(deal.sellerSplitPct),
        providerOfRemainderPct: 0,
        platformFeePct: Number(deal.platformFeePct),
      }
    );
    sellerShare += split.sellerShare;

    /* Freight is taken from this deal's pool until it is used up. */
    const raw = poolOf(split);
    const owe = freightLeft.get(a.placementId) ?? 0;
    const take = Math.min(owe, raw);
    freightLeft.set(a.placementId, owe - take);
    const pool = poolForPlacement(raw - take, 0, false);

    const effective = dealSlices(
      slices, costs.get(a.placementId) ?? 0,
      house?.id ?? 0, house?.name ?? "us", house?.is_us ?? 1
    );
    const pie: Owner[] = effective.map((s) => ({ providerId: s.providerId, pct: s.pct }));
    for (const s of effective) names.set(s.providerId, { name: s.name, isUs: s.isUs });
    for (const share of distributePool(pool, pie)) {
      earned.set(share.providerId, (earned.get(share.providerId) ?? 0) + share.amount);
    }
  }

  /* What has actually gone out to each of them. */
  const paidOut = await conn.all<{ providerId: number; amount: number }>(
    `SELECT provider_id AS "providerId", COALESCE(SUM(amount), 0) AS amount
       FROM consignment_wires
      WHERE direction = 'out' AND provider_id IS NOT NULL
        AND warehouse_id = COALESCE(NULLIF(?,0), warehouse_id)
      GROUP BY provider_id`,
    [scope]
  );
  const paid = new Map(paidOut.map((p) => [Number(p.providerId), Number(p.amount)]));

  const received = await conn.get<{ amount: number }>(
    `SELECT COALESCE(SUM(amount), 0) AS amount FROM consignment_wires
      WHERE direction = 'in' AND seller_id = ?
        AND warehouse_id = COALESCE(NULLIF(?,0), warehouse_id)`,
    [sellerId, scope]
  );

  /* Every provider that holds a slice anywhere, plus anybody we have wired. */
  for (const id of paid.keys()) {
    if (!names.has(id)) {
      const p = await conn.get<{ name: string; is_us: number }>(
        "SELECT name, is_us FROM consignment_providers WHERE id = ?",
        [id]
      );
      if (p) names.set(id, { name: p.name, isUs: p.is_us });
    }
  }

  const rows: OwnerLedgerRow[] = [...names.entries()]
    .map(([providerId, n]) => {
      const e = money(earned.get(providerId) ?? 0);
      const p = money(paid.get(providerId) ?? 0);
      return { providerId, name: n.name, isUs: n.isUs, earned: e, paid: p, owed: money(e - p) };
    })
    .sort((a, b) => b.earned - a.earned || a.name.localeCompare(b.name));

  const totalEarned = rows.reduce((a, r) => a + r.earned, 0);
  const gotIn = money(received?.amount ?? 0);

  return {
    owners: rows,
    attributedGross: money(attributedGross),
    unattributedGross,
    unattributedQty,
    sellerShare: money(sellerShare),
    /* **The seller owes the whole pool, not our slice of it.** When VIP pays
       late the money outstanding is partly other people's, and a tab that
       showed it as ours would be lying about whose it is. */
    sellerOwesUs: money(Math.max(0, totalEarned - gotIn)),
    receivedFromSeller: gotIn,
  };
}

/* ----------------------------------------------------- the deal's book ----
 * *"Each deal will get its own page: X amount placed in this deal, X amount
 * sold in this deal, X provided, X sold, X wired, X owed."*
 *
 * One function, because the deal page and every partner's page are asking the
 * same question about different subsets. Two functions would be two answers.
 * ------------------------------------------------------------------------ */

export type DealRow = {
  placementId: number;
  label: string;
  placedOn: string;
  /** What this deal cost, from its own lines: the pie's denominator. */
  cost: number;
  placedUnits: number;
  placedPods: number;
  soldUnits: number;
  soldPods: number;
  /** Gross of the settlement lines that came off this deal. */
  gross: number;
  /** The seller's cut of that gross, under this deal's own terms. */
  sellerCut: number;
  /** What is left for the owners after the seller and this deal's freight. */
  pool: number;
  /** The effective pie, money-derived where the deal records contributions. */
  slices: DealSlice[];
  /** Each owner's share of this deal's pool. */
  earned: { providerId: number; name: string; isUs: number; amount: number }[];
};

/** Every deal in the book with its own figures and its own pie. */
export async function dealBook(scope: number, sellerId: number): Promise<DealRow[]> {
  const conn = await db();
  const owners = await allOwners(scope, sellerId);
  const costs = await dealCosts(scope, sellerId);
  const house = await conn.get<{ id: number; name: string; is_us: number }>(
    "SELECT id, name, is_us FROM consignment_providers WHERE is_us = 1 ORDER BY id LIMIT 1"
  );

  const deals = await conn.all<{
    id: number; label: string; placedOn: string; terms: Terms;
    sellerSplitPct: number; platformFeePct: number;
    freight: number | null; freightFromPool: number;
  }>(
    `SELECT p.id, COALESCE(p.order_number, 'Deal ' || p.id) AS label,
            p.placed_on AS "placedOn", p.terms,
            p.seller_split_pct AS "sellerSplitPct",
            p.platform_fee_pct AS "platformFeePct", p.freight,
            p.freight_from_pool AS "freightFromPool"
       FROM consignment_placements p
      WHERE p.seller_id = ?
        AND p.warehouse_id = COALESCE(NULLIF(?,0), p.warehouse_id)
      ORDER BY p.placed_on DESC, p.id DESC`,
    [sellerId, scope]
  );

  /* Placed, split units from capsules the way the whole tab does. */
  const placed = await conn.all<{ placementId: number; units: number; pods: number }>(
    `SELECT l.placement_id AS "placementId",
            COALESCE(SUM(CASE WHEN ${podSql("sk")} THEN 0 ELSE ls.qty END), 0) AS units,
            COALESCE(SUM(CASE WHEN ${podSql("sk")} THEN ls.qty ELSE 0 END), 0) AS pods
       FROM consignment_placement_lines l
       JOIN consignment_line_sku ls ON ls.side = 'placed' AND ls.line_id = l.id
                                   AND ls.confirmed_at IS NOT NULL
       JOIN consignment_skus sk ON sk.id = ls.sku_id
      WHERE ${droppedSql("l", "placed")}
      GROUP BY l.placement_id`
  );
  const placedBy = new Map(
    placed.map((r) => [Number(r.placementId), { units: Number(r.units), pods: Number(r.pods) }])
  );

  /* Sold, from attribution, so a stated deal wins and the rest is inferred. */
  const { rows: attributions } = await attribute(scope, sellerId);
  const podLines = new Set<number>(
    (
      await conn.all<{ lineId: number }>(
        `SELECT ls.line_id AS "lineId"
           FROM consignment_line_sku ls
           JOIN consignment_skus sk ON sk.id = ls.sku_id
          WHERE ls.side = 'sold' AND ls.confirmed_at IS NOT NULL AND ${podSql("sk")}`
      )
    ).map((r) => Number(r.lineId))
  );

  /* Refunds come off the gross before anybody's split, apportioned across a
     settlement's lines in proportion to what each sold — the same rule the
     documents state and the rest of the app already follows. */
  const reportTotals = await conn.all<{ reportId: number; gross: number; refunds: number }>(
    `SELECT r.id AS "reportId",
            COALESCE(SUM(l.qty_sold * l.avg_price), 0) AS gross,
            r.refunds AS refunds
       FROM consignment_reports r
       LEFT JOIN consignment_report_lines l ON l.report_id = r.id
      WHERE r.seller_id = ?
        AND r.warehouse_id = COALESCE(NULLIF(?,0), r.warehouse_id)
      GROUP BY r.id, r.refunds`,
    [sellerId, scope]
  );
  const refundRate = new Map(
    reportTotals.map((r) => [
      Number(r.reportId),
      Number(r.gross) > 0 ? Number(r.refunds) / Number(r.gross) : 0,
    ])
  );
  const lineReport = new Map(
    (
      await conn.all<{ lineId: number; reportId: number }>(
        `SELECT l.id AS "lineId", l.report_id AS "reportId"
           FROM consignment_report_lines l
           JOIN consignment_reports r ON r.id = l.report_id
          WHERE r.seller_id = ?
            AND r.warehouse_id = COALESCE(NULLIF(?,0), r.warehouse_id)`,
        [sellerId, scope]
      )
    ).map((r) => [Number(r.lineId), Number(r.reportId)])
  );

  const out: DealRow[] = [];
  for (const d of deals) {
    const id = Number(d.id);
    const mine = attributions.filter((a) => a.placementId === id);

    let soldUnits = 0;
    let soldPods = 0;
    let gross = 0;
    let sellerCut = 0;
    let rawPool = 0;
    for (const a of mine) {
      if (podLines.has(a.reportLineId)) soldPods += a.qty;
      else soldUnits += a.qty;
      gross += a.gross;
      const rate = refundRate.get(lineReport.get(a.reportLineId) ?? -1) ?? 0;
      const split = splitLine(
        { gross: a.gross, refund: a.gross * rate, baseCost: 0 },
        {
          terms: d.terms,
          sellerSplitPct: Number(d.sellerSplitPct),
          providerOfRemainderPct: 0,
          platformFeePct: Number(d.platformFeePct),
        }
      );
      sellerCut += split.sellerShare;
      rawPool += poolOf(split);
    }

    const freight = Number(d.freightFromPool) === 1 ? Number(d.freight ?? 0) : 0;
    const pool = poolForPlacement(rawPool, freight, true);
    const slices = dealSlices(
      owners.get(id) ?? [], costs.get(id) ?? 0,
      house?.id ?? 0, house?.name ?? "us", house?.is_us ?? 1
    );
    const shares = distributePool(pool, slices.map((sl) => ({ providerId: sl.providerId, pct: sl.pct })));
    const p = placedBy.get(id) ?? { units: 0, pods: 0 };

    out.push({
      placementId: id,
      label: d.label,
      placedOn: d.placedOn,
      cost: costs.get(id) ?? 0,
      placedUnits: p.units,
      placedPods: p.pods,
      soldUnits, soldPods,
      gross: money(gross),
      sellerCut: money(sellerCut),
      pool: money(pool),
      slices,
      earned: shares.map((sh) => {
        const who = slices.find((sl) => sl.providerId === sh.providerId);
        return {
          providerId: sh.providerId,
          name: who?.name ?? "—",
          isUs: who?.isUs ?? 0,
          amount: sh.amount,
        };
      }),
    });
  }
  return out;
}

/* ------------------------------------------------- one provider's book ----
 * What narrowing the tab to a provider can honestly say.
 *
 * **This is the third attempt at the provider selector and the first that can
 * work.** The first two moved the deals figure and left the money and the sold
 * total untouched, because a settlement never says whose goods sold and a wire
 * never says whose goods it paid for: *"I selected a provider, everything stayed
 * the same."*
 *
 * Attribution is what changed. A settlement line traced back to the deals that
 * supplied it carries those deals' ownership, so a provider's share of what sold
 * is now derivable — from links a person confirmed, not from a guess. Every
 * figure below is theirs, and the one that cannot be theirs says so instead of
 * showing the whole book.
 * ------------------------------------------------------------------------ */

export type ProviderBook = {
  /** Units on deals they hold a slice of, weighted by that slice. */
  placedUnits: number;
  placedPods: number;
  /** Units sold that traced back to those deals, weighted the same way. */
  soldUnits: number;
  soldPods: number;
  /** Gross of the settlement lines that traced to their deals, their share. */
  attributedGross: number;
  earned: number;
  paid: number;
  owed: number;
  /** How many deals they are on, so a provider with none reads as none. */
  deals: number;
};

/**
 * One provider's slice of the whole book.
 *
 * **Weighted by ownership, not counted whole.** A partner on 40% of a truck did
 * not place all of it, so their placed figure is 40% of that deal's units.
 * Counting the whole deal for every owner would make the tab's totals add up to
 * more than exists the moment two people share a truck.
 */
export async function providerBook(
  scope: number,
  sellerId: number,
  providerId: number
): Promise<ProviderBook> {
  const conn = await db();
  const owners = await allOwners(scope, sellerId);

  /* Their share of each deal they are on. */
  const share = new Map<number, number>();
  for (const [placementId, slices] of owners) {
    const mine = slices.find((s) => s.provider_id === providerId);
    if (mine && Number(mine.pct) > 0) share.set(placementId, Number(mine.pct) / 100);
  }
  if (share.size === 0) {
    return {
      placedUnits: 0, placedPods: 0, soldUnits: 0, soldPods: 0,
      attributedGross: 0, earned: 0, paid: 0, owed: 0, deals: 0,
    };
  }

  /* What was placed on those deals, split units from pods the same way the tab
     does everywhere else. */
  const placed = await conn.all<{ placementId: number; units: number; pods: number }>(
    `SELECT p.id AS "placementId",
            COALESCE(SUM(CASE WHEN ${podSql("sk")} THEN 0 ELSE ls.qty END), 0) AS units,
            COALESCE(SUM(CASE WHEN ${podSql("sk")} THEN ls.qty ELSE 0 END), 0) AS pods
       FROM consignment_placements p
       JOIN consignment_placement_lines l ON l.placement_id = p.id
       JOIN consignment_line_sku ls ON ls.side = 'placed' AND ls.line_id = l.id
                                   AND ls.confirmed_at IS NOT NULL
       JOIN consignment_skus sk ON sk.id = ls.sku_id
      WHERE p.seller_id = ?
        AND p.warehouse_id = COALESCE(NULLIF(?,0), p.warehouse_id)
        AND ${droppedSql("l", "placed")}
      GROUP BY p.id`,
    [sellerId, scope]
  );

  let placedUnits = 0;
  let placedPods = 0;
  for (const row of placed) {
    const f = share.get(Number(row.placementId));
    if (!f) continue;
    placedUnits += Number(row.units) * f;
    placedPods += Number(row.pods) * f;
  }

  /* What sold off those deals, from attribution, and whether each chunk was a
     pod or a machine. */
  const { rows } = await attribute(scope, sellerId);
  const podLines = new Set<number>(
    (
      await conn.all<{ lineId: number }>(
        `SELECT ls.line_id AS "lineId"
           FROM consignment_line_sku ls
           JOIN consignment_skus sk ON sk.id = ls.sku_id
          WHERE ls.side = 'sold' AND ls.confirmed_at IS NOT NULL AND ${podSql("sk")}`
      )
    ).map((r) => Number(r.lineId))
  );

  let soldUnits = 0;
  let soldPods = 0;
  let attributedGross = 0;
  for (const a of rows) {
    const f = share.get(a.placementId);
    if (!f) continue;
    if (podLines.has(a.reportLineId)) soldPods += a.qty * f;
    else soldUnits += a.qty * f;
    attributedGross += a.gross * f;
  }

  const book = await ledger(scope, sellerId);
  const mine = book.owners.find((o) => o.providerId === providerId);

  return {
    placedUnits: Math.round(placedUnits),
    placedPods: Math.round(placedPods),
    soldUnits: Math.round(soldUnits),
    soldPods: Math.round(soldPods),
    attributedGross: money(attributedGross),
    earned: mine?.earned ?? 0,
    paid: mine?.paid ?? 0,
    owed: mine?.owed ?? 0,
    deals: share.size,
  };
}

/** Kept so the ledger and the smoke test agree on an empty book. */
export function emptyLedger(): Ledger {
  return {
    owners: [], attributedGross: 0, unattributedGross: 0, unattributedQty: 0, sellerShare: 0,
    sellerOwesUs: 0, receivedFromSeller: 0,
  };
}

export { addSplit, apportionRefunds, emptySplit };

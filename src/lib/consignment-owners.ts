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
  /** v78 — ownership belongs to the agreement, not to one invoice. */
  deal_id: number;
  provider_id: number;
  provider_name: string;
  is_us: number;
  pct: number;
  /** v77 — what they actually put in. NULL when only a percentage was typed. */
  invested: number | null;
  note: string | null;
};

/** Every slice of one deal, biggest first so the pie reads top-down. */
export async function ownersFor(dealId: number): Promise<PlacementOwner[]> {
  const conn = await db();
  /* scope-ok: one deal by id, on a page the finance guard already covers. */
  return conn.all<PlacementOwner>(
    `SELECT o.id, o.deal_id, o.provider_id, o.pct, o.invested, o.note,
            p.name AS provider_name, p.is_us
       FROM consignment_deal_owners o
       JOIN consignment_providers p ON p.id = o.provider_id
      WHERE o.deal_id = ?
      ORDER BY o.pct DESC, o.invested DESC, p.is_us DESC, p.name`,
    [dealId]
  );
}

/** Every slice of every deal, for the ledger. One query, not one per deal. */
export async function allOwners(
  scope: number,
  _sellerId?: number
): Promise<Map<number, PlacementOwner[]>> {
  const conn = await db();
  const rows = await conn.all<PlacementOwner>(
    `SELECT o.id, o.deal_id, o.provider_id, o.pct, o.invested, o.note,
            pr.name AS provider_name, pr.is_us
       FROM consignment_deal_owners o
       JOIN consignment_providers pr ON pr.id = o.provider_id
       JOIN consignment_deals d ON d.id = o.deal_id
      WHERE d.warehouse_id = COALESCE(NULLIF(?,0), d.warehouse_id)
      ORDER BY o.deal_id, o.pct DESC`,
    [scope]
  );
  const by = new Map<number, PlacementOwner[]>();
  for (const r of rows) {
    const list = by.get(r.deal_id) ?? [];
    list.push(r);
    by.set(r.deal_id, list);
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
  dealId: number,
  slices: { providerId: number; pct: number; invested: number | null; note: string | null }[],
  employeeId: number,
  now: string
): Promise<void> {
  await c.run("DELETE FROM consignment_deal_owners WHERE deal_id = ?", [dealId]);
  for (const s of slices) {
    /* A slice with money in it counts even at 0% typed: the percentage is
       derived from the money, and refusing the row would throw away the fact
       somebody actually paid. */
    if (!(s.pct > 0) && !((s.invested ?? 0) > 0)) continue;
    await c.run(
      `INSERT INTO consignment_deal_owners
         (deal_id, provider_id, pct, invested, note, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [dealId, s.providerId, s.pct, s.invested, s.note, employeeId, now]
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

/**
 * What each deal is worth: the denominator the percentages divide.
 *
 * **The typed size wins where somebody has typed one.** Adding up the invoices
 * is the better answer whenever it exists, but plenty of consignment invoices
 * carry no cost at all, and a partnership whose worth nobody can state is a
 * partnership whose split cannot be derived from money. So `deals.size` is an
 * override, and NULL means "add up the invoices".
 */
export async function dealCosts(
  scope: number,
  _sellerId?: number
): Promise<Map<number, number>> {
  const conn = await db();
  const rows = await conn.all<{ dealId: number; size: number | null; cost: number }>(
    `SELECT d.id AS "dealId", d.size,
            COALESCE(SUM(l.qty * COALESCE(l.cost, 0)), 0) AS cost
       FROM consignment_deals d
       LEFT JOIN consignment_placements p ON p.deal_id = d.id
       LEFT JOIN consignment_placement_lines l ON l.placement_id = p.id
      WHERE d.warehouse_id = COALESCE(NULLIF(?,0), d.warehouse_id)
      GROUP BY d.id, d.size`,
    [scope]
  );
  return new Map(
    rows.map((r) => [
      Number(r.dealId),
      r.size === null || r.size === undefined ? Number(r.cost) : Number(r.size),
    ])
  );
}

/** Which deal each invoice belongs to, so attribution can roll up to it. */
export async function dealOfPlacement(scope: number): Promise<Map<number, number>> {
  const conn = await db();
  const rows = await conn.all<{ id: number; dealId: number | null }>(
    `SELECT id, deal_id AS "dealId" FROM consignment_placements
      WHERE warehouse_id = COALESCE(NULLIF(?,0), warehouse_id)`,
    [scope]
  );
  const m = new Map<number, number>();
  for (const r of rows) if (r.dealId != null) m.set(Number(r.id), Number(r.dealId));
  return m;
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
            l.deal_id AS "saidDeal",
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

  /* Which agreement each invoice belongs to, and the earliest invoice of each
     agreement, so a named deal always has somewhere to land. */
  const dealOf = await dealOfPlacement(scope);
  /* Built from every invoice in the book, not only the ones with confirmed
     links. A deal whose invoices are all still unlinked is exactly the case
     where somebody has to state the deal by hand, so it is the one case that
     must not fall through. */
  const firstPlacementOfDeal = new Map<number, number>();
  for (const [placementId, dealId] of [...dealOf.entries()].sort((a, b) => a[0] - b[0])) {
    if (!firstPlacementOfDeal.has(dealId)) firstPlacementOfDeal.set(dealId, placementId);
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

       **A deal can hold many invoices**, so naming the deal does not name the
       invoice. Which shipment inside the agreement supplied these units is
       still worked out oldest-first — that part genuinely is an inference and
       it is only ever asked within the deal the person named. The money lands
       on the right agreement either way, which is the figure anybody is owed
       against. */
    const supply = bySku.get(Number(line.skuId)) ?? [];
    const pool = line.saidDeal
      ? supply.filter((x) => dealOf.get(x.placementId) === Number(line.saidDeal))
      : supply;

    let left = want;
    for (const s of pool) {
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
    /* The named deal has run out on paper but the person has still said it is
       theirs. Their answer stands: the remainder goes to that deal's earliest
       invoice, because the paperwork is what is incomplete, not the person.
       Only an unnamed line can end up traced to nothing. */
    if (left > 0 && line.saidDeal) {
      const fallback = pool[0] ?? supply.find((x) => dealOf.get(x.placementId) === Number(line.saidDeal));
      const onto = fallback?.placementId ?? firstPlacementOfDeal.get(Number(line.saidDeal));
      if (onto) {
        rows.push({
          reportLineId: Number(line.lineId),
          placementId: onto,
          qty: left,
          gross: money(left * perUnit),
        });
        left = 0;
      }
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
  /* Ownership lives on the agreement, so every attributed chunk is looked up
     through the invoice's deal rather than through the invoice. */
  const dealOf = await dealOfPlacement(scope);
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
    const dealId = dealOf.get(a.placementId) ?? 0;
    const slices = owners.get(dealId) ?? [];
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
      slices, costs.get(dealId) ?? 0,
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
  /** The agreement's id. Named `placementId` no longer; see `dealId`. */
  placementId: number;
  label: string;
  placedOn: string;
  /** The invoices assigned to this agreement, oldest first. */
  invoices: { id: number; label: string; placedOn: string }[];
  /** A typed total that overrides adding the invoices up, or NULL. */
  size: number | null;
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

  const deals = await conn.all<{ id: number; name: string; note: string | null; size: number | null }>(
    `SELECT id, name, note, size FROM consignment_deals
      WHERE warehouse_id = COALESCE(NULLIF(?,0), warehouse_id)
      ORDER BY id`,
    [scope]
  );

  /* **The terms stay on the invoice, and that is not a compromise.** A deal can
     run for months and the split VIP takes is agreed per shipment; rolling it
     up to the agreement would make one number stand for several that are
     genuinely allowed to differ. So each attributed chunk is split under the
     terms of the invoice it came off, and the deal is only where the result is
     divided between owners. */
  const invoices = await conn.all<{
    id: number; dealId: number | null; label: string; placedOn: string; terms: Terms;
    sellerSplitPct: number; platformFeePct: number;
    freight: number | null; freightFromPool: number;
  }>(
    `SELECT p.id, p.deal_id AS "dealId",
            COALESCE(p.order_number, 'Invoice ' || p.id) AS label,
            p.placed_on AS "placedOn", p.terms,
            p.seller_split_pct AS "sellerSplitPct",
            p.platform_fee_pct AS "platformFeePct", p.freight,
            p.freight_from_pool AS "freightFromPool"
       FROM consignment_placements p
      WHERE p.seller_id = ?
        AND p.warehouse_id = COALESCE(NULLIF(?,0), p.warehouse_id)
      ORDER BY p.placed_on, p.id`,
    [sellerId, scope]
  );
  const invoiceById = new Map(invoices.map((i) => [Number(i.id), i]));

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
    const mineInvoices = invoices.filter((i) => Number(i.dealId) === id);
    const mineIds = new Set(mineInvoices.map((i) => Number(i.id)));
    const mine = attributions.filter((a) => mineIds.has(a.placementId));

    let soldUnits = 0;
    let soldPods = 0;
    let gross = 0;
    let sellerCut = 0;
    let rawPool = 0;
    for (const a of mine) {
      if (podLines.has(a.reportLineId)) soldPods += a.qty;
      else soldUnits += a.qty;
      gross += a.gross;
      const inv = invoiceById.get(a.placementId);
      const rate = refundRate.get(lineReport.get(a.reportLineId) ?? -1) ?? 0;
      const split = splitLine(
        { gross: a.gross, refund: a.gross * rate, baseCost: 0 },
        {
          terms: inv?.terms ?? "straight",
          sellerSplitPct: Number(inv?.sellerSplitPct ?? 50),
          providerOfRemainderPct: 0,
          platformFeePct: Number(inv?.platformFeePct ?? 0),
        }
      );
      sellerCut += split.sellerShare;
      rawPool += poolOf(split);
    }

    /* Freight is per invoice, so a deal's freight is the sum of the ones that
       take it out of the pool. */
    const freight = mineInvoices.reduce(
      (a, i) => a + (Number(i.freightFromPool) === 1 ? Number(i.freight ?? 0) : 0), 0
    );
    const pool = poolForPlacement(rawPool, freight, true);
    const slices = dealSlices(
      owners.get(id) ?? [], costs.get(id) ?? 0,
      house?.id ?? 0, house?.name ?? "us", house?.is_us ?? 1
    );
    const shares = distributePool(pool, slices.map((sl) => ({ providerId: sl.providerId, pct: sl.pct })));
    let units = 0;
    let pods = 0;
    for (const i of mineInvoices) {
      const p = placedBy.get(Number(i.id));
      if (p) { units += p.units; pods += p.pods; }
    }

    out.push({
      placementId: id,
      label: d.name,
      placedOn: mineInvoices[0]?.placedOn ?? "",
      invoices: mineInvoices.map((i) => ({
        id: Number(i.id), label: i.label, placedOn: i.placedOn,
      })),
      size: d.size === null || d.size === undefined ? null : Number(d.size),
      cost: costs.get(id) ?? 0,
      placedUnits: units,
      placedPods: pods,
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
  /* Read straight off `dealBook`, which is the same thing every other screen
     reads. Working it out again here is how two screens come to disagree about
     one person. */
  const deals = await dealBook(scope, sellerId);
  const book = await ledger(scope, sellerId);
  const mine = book.owners.find((o) => o.providerId === providerId);

  let placedUnits = 0, placedPods = 0, soldUnits = 0, soldPods = 0;
  let attributedGross = 0, on = 0;
  for (const d of deals) {
    const slice = d.slices.find((s) => s.providerId === providerId);
    if (!slice || slice.pct <= 0) continue;
    on += 1;
    const f = slice.pct / 100;
    placedUnits += d.placedUnits * f;
    placedPods += d.placedPods * f;
    soldUnits += d.soldUnits * f;
    soldPods += d.soldPods * f;
    attributedGross += d.gross * f;
  }

  return {
    placedUnits: Math.round(placedUnits),
    placedPods: Math.round(placedPods),
    soldUnits: Math.round(soldUnits),
    soldPods: Math.round(soldPods),
    attributedGross: money(attributedGross),
    earned: mine?.earned ?? 0,
    paid: mine?.paid ?? 0,
    owed: mine?.owed ?? 0,
    deals: on,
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

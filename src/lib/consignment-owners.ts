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
  note: string | null;
};

/** Every slice of one deal, biggest first so the pie reads top-down. */
export async function ownersFor(placementId: number): Promise<PlacementOwner[]> {
  const conn = await db();
  /* scope-ok: one deal by id, on a page the finance guard already covers. */
  return conn.all<PlacementOwner>(
    `SELECT o.id, o.placement_id, o.provider_id, o.pct, o.note,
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
    `SELECT o.id, o.placement_id, o.provider_id, o.pct, o.note,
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
  slices: { providerId: number; pct: number; note: string | null }[],
  employeeId: number,
  now: string
): Promise<void> {
  await c.run("DELETE FROM consignment_placement_owners WHERE placement_id = ?", [placementId]);
  for (const s of slices) {
    if (!(s.pct > 0)) continue;
    await c.run(
      `INSERT INTO consignment_placement_owners
         (placement_id, provider_id, pct, note, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [placementId, s.providerId, s.pct, s.note, employeeId, now]
    );
  }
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
    qty: number; gross: number;
  }>(
    `SELECT l.id AS "lineId", r.id AS "reportId", r.period_start AS "periodStart",
            ls.sku_id AS "skuId", ls.qty AS qty,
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

    const pie: Owner[] = slices.map((s) => ({ providerId: s.provider_id, pct: Number(s.pct) }));
    for (const s of slices) names.set(s.provider_id, { name: s.provider_name, isUs: s.is_us });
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

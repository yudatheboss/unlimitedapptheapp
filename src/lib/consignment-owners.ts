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
import { droppedSql, isPodCategory, podSql } from "./consignment-skus";
import {
  addSplit, apportionRefunds, distributableOf, distributePool, emptySplit, money,
  poolForPlacement, splitLine, type Owner, type Terms,
} from "./consignment-math";

/* ------------------------------------------------------------ ownership ---- */

export type PlacementOwner = {
  id: number;
  /** v78 — ownership belongs to the agreement, not to one invoice. */
  deal_id: number;
  provider_id: number;
  provider_name: string;
  is_us: number;
  is_seller?: number;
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
            p.name AS provider_name, p.is_us, p.is_seller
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
            pr.name AS provider_name, pr.is_us, pr.is_seller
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

/* ----------------------------------------------------- stake and money ----
 * **A stake and a contribution are two different facts.** Owner, 3 Sep 2026:
 * *"Each one of the parties is gonna have an investment amount or whatever —
 * none of this amount is stake ownership."*
 *
 * They were the same thing here for a day: percentages were derived from what
 * each partner paid in, and whatever nobody funded became ours. It reads well
 * and it is wrong. People take a share for putting in work, for finding the
 * goods, for carrying the risk; the money on the table is one input to that
 * conversation and not the conclusion of it.
 *
 * So **`pct` is the stake and nothing computes it**. `invested` sits beside it
 * as a recorded fact — useful, checkable against a bank transfer, and never
 * silently turned into ownership.
 * ------------------------------------------------------------------------ */

export type DealSlice = {
  providerId: number;
  name: string;
  isUs: number;
  /** True for the party goods are consigned to. Just a party, with a label. */
  isSeller?: number;
  /** Share of everything the deal takes, 0-100. Typed by a person. */
  pct: number;
  /** What they put in, when that is known. Never turned into a percentage. */
  invested: number | null;
  note: string | null;
};

/**
 * The parties of one deal.
 *
 * Percentages are normalised rather than trusted: a deal saved at 99.99 divides
 * 99.99 into a whole rather than paying out 99.99% and losing the rest.
 */
export function dealSlices(owners: PlacementOwner[]): DealSlice[] {
  return owners
    .map((o) => ({
      providerId: o.provider_id,
      name: o.provider_name,
      isUs: o.is_us,
      isSeller: o.is_seller ?? 0,
      pct: Number(o.pct),
      invested: o.invested === null || o.invested === undefined ? null : Number(o.invested),
      note: o.note,
    }))
    .filter((o) => o.pct > 0);
}

/**
 * What each deal is worth: the base price of the goods in it.
 *
 * **The base price is a real recorded figure, and it is what we paid.** Owner,
 * 3 Sep 2026: *"We have to enable the ability for base price, and that should be
 * included in the deal size, because the first amount of invoices had a base
 * price."* Five of the eleven invoices carry one, $44,033 between them, and it
 * is the same number the split recovers before anything is divided.
 *
 * **A typed size still wins**, for a deal whose worth is known but whose
 * invoices do not say it. And a deal whose invoices carry no base price has no
 * cost, which is the ordinary case for our own product — nothing is invented to
 * fill the gap.
 */
export async function dealCosts(
  scope: number,
  _sellerId?: number
): Promise<Map<number, number | null>> {
  const conn = await db();
  const rows = await conn.all<{ dealId: number; size: number | null; base: number }>(
    /* **By the line's deal, not the invoice's.** A line of a mixed truck that
       names its own deal carries its base price there too; grouping by invoice
       put the whole truck's cost on whichever deal the invoice named. */
    `SELECT d.id AS "dealId", d.size,
            COALESCE((
              SELECT SUM(l.qty * COALESCE(l.cost, 0))
                FROM consignment_placement_lines l
                JOIN consignment_placements p ON p.id = l.placement_id
               WHERE COALESCE(l.deal_id, p.deal_id) = d.id
            ), 0) AS base
       FROM consignment_deals d
      WHERE d.warehouse_id = COALESCE(NULLIF(?,0), d.warehouse_id)`,
    [scope]
  );
  return new Map(
    rows.map((r) => {
      if (r.size !== null && r.size !== undefined) return [Number(r.dealId), Number(r.size)];
      const base = Number(r.base);
      return [Number(r.dealId), base > 0 ? base : null];
    })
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

/** One invoice's supply of one model, and what has been drawn from it. */
type Supply = {
  placementId: number;
  /** **The deal this supply belongs to, taken from the line.**
   *  A line may name its own deal, and only then does it differ from the
   *  invoice's. That is how a mixed truck works: *"every line item on an
   *  invoice belongs to a deal."* */
  dealId: number | null;
  placedOn: string;
  skuId: number;
  qty: number;
  /** Filled as settlement lines are walked, oldest settlement first. */
  used: number;
};

export type Attribution = {
  reportLineId: number;
  /** What the settlement says comes back to us for this chunk, when it says. */
  supplier: number | null;
  /** **NULL when the deal has no invoice yet.** A person can say a sale came
   *  off a deal before the paperwork for it exists, and their answer stands. */
  placementId: number | null;
  /** The deal this chunk belongs to, from the supplying line. */
  dealId: number | null;
  /** **Which model these units are.** Carried so a deal can be broken down by
   *  model without a second walk of the book: the chunk already knows, and
   *  anything recomputing it could disagree with the figure beside it. */
  skuId: number;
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

  /* Grouped by the deal the LINE belongs to, not the invoice's. A line that
     names its own deal is one line of a mixed truck, and its goods have to
     count towards that deal rather than towards whatever the rest of the
     invoice belongs to. */
  const supply = await conn.all<Omit<Supply, "used">>(
    `SELECT p.id AS "placementId", p.placed_on AS "placedOn",
            COALESCE(l.deal_id, p.deal_id) AS "dealId",
            ls.sku_id AS "skuId", SUM(ls.qty) AS qty
       FROM consignment_placement_lines l
       JOIN consignment_placements p ON p.id = l.placement_id
       JOIN consignment_line_sku ls ON ls.side = 'placed' AND ls.line_id = l.id
                                   AND ls.confirmed_at IS NOT NULL
      WHERE p.seller_id = ?
        AND p.warehouse_id = COALESCE(NULLIF(?,0), p.warehouse_id)
        AND ${droppedSql("l", "placed")}
      GROUP BY p.id, p.placed_on, COALESCE(l.deal_id, p.deal_id), ls.sku_id
      ORDER BY p.placed_on, p.id`,
    [sellerId, scope]
  );

  const sold = await conn.all<{
    lineId: number; reportId: number; periodStart: string; skuId: number;
    qty: number; gross: number; saidDeal: number | null; saidSupplier: number | null;
  }>(
    `SELECT l.id AS "lineId", r.id AS "reportId", r.period_start AS "periodStart",
            ls.sku_id AS "skuId", ls.qty AS qty,
            l.deal_id AS "saidDeal",
            l.supplier_amount AS "saidSupplier",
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
    list.push({
      ...s,
      skuId: Number(s.skuId),
      qty: Number(s.qty),
      dealId: s.dealId === null || s.dealId === undefined ? null : Number(s.dealId),
      used: 0,
    });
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
      ? supply.filter((x) => x.dealId === Number(line.saidDeal))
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
        dealId: s.dealId,
        skuId: Number(line.skuId),
        qty: take,
        gross: money(take * perUnit),
        supplier: line.saidSupplier === null || line.saidSupplier === undefined
          ? null
          : money((Number(line.saidSupplier) / want) * take),
      });
    }
    /* The named deal has run out on paper but the person has still said it is
       theirs. Their answer stands: the remainder goes to that deal's earliest
       invoice, because the paperwork is what is incomplete, not the person.
       Only an unnamed line can end up traced to nothing. */
    if (left > 0 && line.saidDeal) {
      /* **The deal takes it even with nothing to draw from.** A person can say
         a sale came off a deal before the invoice for it exists — that is the
         ordinary order of events when the settlement arrives first — and the
         old code silently dropped the line into "traced to nothing", which is
         the app overruling somebody who knows. $8,038 of shoes sat there.

         The invoice is only wanted for its terms, so a deal without one falls
         back to a straight split with no fee, which is what a deal with no
         paperwork can honestly be assumed to be. */
      const fallback = pool[0] ?? supply.find((x) => x.dealId === Number(line.saidDeal));
      rows.push({
        reportLineId: Number(line.lineId),
        placementId: fallback?.placementId ?? firstPlacementOfDeal.get(Number(line.saidDeal)) ?? null,
        dealId: Number(line.saidDeal),
        skuId: Number(line.skuId),
        qty: left,
        gross: money(left * perUnit),
        supplier: line.saidSupplier === null || line.saidSupplier === undefined
          ? null
          : money((Number(line.saidSupplier) / want) * left),
      });
      left = 0;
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
  /** The party goods are consigned to. Their share is kept, never owed. */
  isSeller: number;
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
  /* **Read off `dealBook`, never worked out again.** Both used to distribute
     the money independently — one settlement line at a time here, once per deal
     there — and the two roundings drifted thirteen cents apart on the real
     book. Two answers to "what is Avi owed" is one too many, so there is now
     one calculation and this reads its result. */
  const deals = await dealBook(scope, sellerId);
  const { unattributedGross, unattributedQty } = await attribute(scope, sellerId);

  const earned = new Map<number, number>();
  const names = new Map<number, { name: string; isUs: number; isSeller: number }>();
  let attributedGross = 0;
  let sellerShare = 0;
  for (const d of deals) {
    attributedGross += d.gross;
    sellerShare += d.sellerCut;
    for (const e of d.earned) {
      earned.set(e.providerId, (earned.get(e.providerId) ?? 0) + e.amount);
      names.set(e.providerId, {
        name: e.name,
        isUs: e.isUs,
        isSeller: d.slices.find((sl) => sl.providerId === e.providerId)?.isSeller ?? 0,
      });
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

  /* Somebody can have been paid without being on a deal — an advance, or a deal
     since edited — and a payment that vanishes from the ledger is worse than an
     odd-looking negative. */
  for (const id of paid.keys()) {
    if (!names.has(id)) {
      const p = await conn.get<{ name: string; is_us: number }>(
        "SELECT name, is_us FROM consignment_providers WHERE id = ?",
        [id]
      );
      if (p) names.set(id, { name: p.name, isUs: p.is_us, isSeller: 0 });
    }
  }

  const rows: OwnerLedgerRow[] = [...names.entries()]
    .map(([providerId, n]) => {
      const e = money(earned.get(providerId) ?? 0);
      const p = money(paid.get(providerId) ?? 0);
      /* **The seller's share is kept, not owed.** Their cut never reaches us —
         it comes off before the money is sent — so booking it as a debt said we
         owed VIP $56,856 that we will never pay and never held. Owner, 3 Sep
         2026: *"It's impossible that we both have $56,000. It's not true."* */
      return {
        providerId,
        name: n.name,
        isUs: n.isUs,
        isSeller: n.isSeller,
        earned: e,
        paid: p,
        owed: n.isSeller ? 0 : money(e - p),
      };
    })
    .sort((a, b) => b.earned - a.earned || a.name.localeCompare(b.name));

  /* What the seller still owes is what everybody EXCEPT the seller has earned:
     their own share never travels. */
  const totalEarned = rows.filter((r) => !r.isSeller).reduce((a, r) => a + r.earned, 0);
  const gotIn = money(received?.amount ?? 0);

  return {
    owners: rows,
    attributedGross: money(attributedGross),
    unattributedGross,
    unattributedQty,
    sellerShare: money(sellerShare),
    /* **The seller owes the whole of it, not our slice.** When VIP pays late the
       money outstanding is partly other people's, and a tab that showed it as
       ours would be lying about whose it is. */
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
  invoices: {
    id: number; label: string; placedOn: string;
    /** Shown and editable on the deal page: it comes off before every share. */
    freight: number | null;
    freightFromPool: boolean;
  }[];
  /** A typed total that overrides adding the invoices up, or NULL. */
  size: number | null;
  /** What somebody says the deal cost. NULL when nobody has said. */
  cost: number | null;
  placedUnits: number;
  placedPods: number;
  soldUnits: number;
  soldPods: number;
  /** Gross of the settlement lines that came off this deal. */
  gross: number;
  /** **Every deduction, named.** Owner, 4 Sep 2026: *"I don't know where these
   *  numbers are coming from."* $7,000 of freight was taking an $8,038 sale
   *  down to $413 and no screen said so. A figure nobody can trace back is
   *  worth less than no figure. */
  refunds: number;
  platformFee: number;
  /* v93 removed the `freight` deduction rather than leaving it at zero. A field
     nothing can set and nothing reads is a question somebody has to answer
     later. What a deal spent moving its goods is `shippingCost`. */
  /** The seller's cut of that gross, under this deal's own terms. */
  sellerCut: number;
  /** What the deal handed its parties: what sold, less what actually left it. */
  pool: number;
  /** Base cost handed back to the supply side before anything was divided. */
  recoveredCost: number;
  /** v93 — what the deal states it paid for the goods. NULL means nobody said. */
  productCost: number | null;
  /** v93 — what the deal states it paid to move them. NULL means nobody said.
   *  A tracked figure, never a deduction: it is part of the deal size that the
   *  parties own a percentage of, not something taken off what the sales
   *  divide. */
  shippingCost: number | null;
  /** The effective pie, money-derived where the deal records contributions. */
  slices: DealSlice[];
  /** Each owner's share of this deal's pool. */
  earned: { providerId: number; name: string; isUs: number; amount: number }[];
};

/** One line of the deal's money column. */
export type DealStep = { label: string; value: number; sign: 1 | -1 };

/**
 * What comes off a sale before the parties divide it, and what is left.
 *
 * **One function because three screens were each doing this arithmetic and each
 * getting it wrong in its own way.** The deal page subtracted the seller's cut
 * and added cost back; the deals list did the same in a grey line; the sales
 * sheet listed a freight deduction that no longer exists. Three renderings of
 * one equation is three chances to drift from it, and all three had.
 *
 * **What is a deduction and what is not.** Refunds and the platform's fee leave
 * the deal: nobody in it receives them. Everything else people wanted to put in
 * this column is money that stays and merely changes hands.
 *
 * - **The seller's cut is not a deduction.** The seller holds a stake and is
 *   paid out of the same pool as everybody else, so subtracting it here and
 *   listing them in the pie below shows the same money leaving and arriving.
 * - **Cost back is not an addition.** It is inside the sale already, handed to
 *   whoever paid for the goods before the rest is divided.
 * - **Shipping is neither**, since v93: it is part of what the deal cost to
 *   acquire, not a claim on what it earned.
 *
 * The contract is `total` equals what the parties are shown, and
 * `check:consignment` asserts it over every deal in the book.
 */
export function dealSteps(row: {
  gross: number; refunds: number; platformFee: number;
  pool: number; recoveredCost: number;
}): { steps: DealStep[]; total: number } {
  const steps: DealStep[] = [{ label: "Sold", value: row.gross, sign: 1 }];
  if (row.refunds > 0.005) steps.push({ label: "Refunds", value: -row.refunds, sign: -1 });
  if (row.platformFee > 0.005) steps.push({ label: "Platform fee", value: -row.platformFee, sign: -1 });
  return { steps, total: money(row.pool + row.recoveredCost) };
}

/** Every deal in the book with its own figures and its own pie. */
export async function dealBook(scope: number, sellerId: number): Promise<DealRow[]> {
  const conn = await db();
  const owners = await allOwners(scope, sellerId);
  const costs = await dealCosts(scope, sellerId);
  const deals = await conn.all<{
    id: number; name: string; note: string | null; size: number | null;
    productCost: number | null; shippingCost: number | null;
  }>(
    `SELECT id, name, note, size,
            product_cost AS "productCost",
            shipping_cost AS "shippingCost"
       FROM consignment_deals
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

  /* Placed, counted against **the deal each line belongs to**, which is the
     line's own if it names one and otherwise the invoice's. A mixed truck is
     lines of one invoice pointing at different deals, so grouping by invoice
     would put all of it on whichever deal the invoice happens to name. */
  const placed = await conn.all<{ dealId: number | null; units: number; pods: number }>(
    `SELECT COALESCE(l.deal_id, p.deal_id) AS "dealId",
            COALESCE(SUM(CASE WHEN ${podSql("sk")} THEN 0 ELSE ls.qty END), 0) AS units,
            COALESCE(SUM(CASE WHEN ${podSql("sk")} THEN ls.qty ELSE 0 END), 0) AS pods
       FROM consignment_placement_lines l
       JOIN consignment_placements p ON p.id = l.placement_id
       JOIN consignment_line_sku ls ON ls.side = 'placed' AND ls.line_id = l.id
                                   AND ls.confirmed_at IS NOT NULL
       JOIN consignment_skus sk ON sk.id = ls.sku_id
      WHERE ${droppedSql("l", "placed")}
        AND p.warehouse_id = COALESCE(NULLIF(?,0), p.warehouse_id)
      GROUP BY COALESCE(l.deal_id, p.deal_id)`,
    [scope]
  );
  const placedBy = new Map(
    placed
      .filter((r) => r.dealId != null)
      .map((r) => [Number(r.dealId), { units: Number(r.units), pods: Number(r.pods) }])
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

  /* **What we paid for the goods, per unit, per invoice and model.**
     Owner, 3 Sep 2026: *"We have to enable the ability for base price, and that
     should be included in the deal size, because the first amount of invoices
     had a base price."*

     Five of the eleven invoices are waterfall terms with $44,033 of base cost
     recorded on their lines, and the split was being run with `baseCost: 0` —
     so we were giving away our own cost recovery. That is the whole of the
     $56,856-versus-$77,528 gap he spotted: with recovery on, our side comes to
     $73,667 and the remaining $3,861 is the settlements nobody has linked yet.

     Per unit rather than per line, because a chunk of a settlement line is some
     number of units of a model, not a whole invoice line. */
  const baseCostPerUnit = new Map<string, number>();
  for (const r of await conn.all<{ pid: number; sku: number; qty: number; cost: number }>(
    `SELECT l.placement_id AS pid, ls.sku_id AS sku,
            SUM(ls.qty) AS qty, SUM(l.qty * COALESCE(l.cost, 0)) AS cost
       FROM consignment_placement_lines l
       JOIN consignment_placements p ON p.id = l.placement_id
       JOIN consignment_line_sku ls ON ls.side = 'placed' AND ls.line_id = l.id
                                   AND ls.confirmed_at IS NOT NULL
      WHERE p.seller_id = ?
        AND p.warehouse_id = COALESCE(NULLIF(?,0), p.warehouse_id)
        AND ${droppedSql("l", "placed")}
      GROUP BY l.placement_id, ls.sku_id`,
    [sellerId, scope]
  )) {
    if (Number(r.qty) > 0) {
      baseCostPerUnit.set(`${r.pid}:${r.sku}`, Number(r.cost) / Number(r.qty));
    }
  }
  const skuOfSoldLine = new Map<number, number>(
    (
      await conn.all<{ lineId: number; skuId: number }>(
        `SELECT line_id AS "lineId", sku_id AS "skuId" FROM consignment_line_sku
          WHERE side = 'sold' AND confirmed_at IS NOT NULL`
      )
    ).map((r) => [Number(r.lineId), Number(r.skuId)])
  );

  /* Refunds come off the gross before anybody's split, apportioned across a
     settlement's lines in proportion to what each sold — the same rule the
     documents state and the rest of the app already follows. */
  /* **Refunds spread only across the lines the settlement did not price.**
     Owner, 4 Sep 2026: *"How the fuck are you calculating refunds? Where are you
     getting refunds info on the PSUDO shoes?"*

     A settlement carries one refund total for the whole document, and the app
     was spreading it across every line in proportion to gross — including a
     shoe line that belongs to a different deal with different owners. That moves
     money between deals on a guess. A line the settlement has already priced
     needs no such guess, so it is left out of both the total and the share. */
  const reportTotals = await conn.all<{ reportId: number; gross: number; refunds: number }>(
    `SELECT r.id AS "reportId",
            COALESCE(SUM(CASE WHEN l.supplier_amount IS NULL
                              THEN l.qty_sold * l.avg_price ELSE 0 END), 0) AS gross,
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
  /* **A refund somebody typed beats a refund we apportioned.** Owner, 6 Sep
     2026: *"I should be able to add a line item that says refund in the
     settlement, and link the amount of refunds and the product."*

     Where a settlement carries stated refund lines they are the answer for that
     document, and its `refunds` total stops being spread across its lines. Two
     sources for one fact is how the shoe line came to absorb a refund raised
     against a different deal; running both at once would simply do it twice.
     The rate map below is emptied for any report that has stated lines. */
  const statedRefunds = await conn.all<{ reportId: number; dealId: number | null; amount: number }>(
    `SELECT rf.report_id AS "reportId", rf.deal_id AS "dealId", rf.amount AS amount
       FROM consignment_refund_lines rf
       JOIN consignment_reports r ON r.id = rf.report_id
      WHERE r.seller_id = ?
        AND r.warehouse_id = COALESCE(NULLIF(?,0), r.warehouse_id)`,
    [sellerId, scope]
  );
  const refundByDeal = new Map<number, number>();
  for (const r of statedRefunds) {
    if (r.dealId === null) continue;
    refundByDeal.set(Number(r.dealId), (refundByDeal.get(Number(r.dealId)) ?? 0) + Number(r.amount));
    refundRate.set(Number(r.reportId), 0);
  }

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
    /* Every chunk whose supplying LINE belongs to this deal, wherever the
       invoice around it was assigned. */
    const mine = attributions.filter((a) => a.dealId === id);

    let soldUnits = 0;
    let soldPods = 0;
    let gross = 0;
    let sellerCut = 0;
    let rawPool = 0;
    let recoveredCost = 0;
    let refunds = 0;
    let platformFee = 0;
    /* Lines whose settlement states the payout are divided among the supply
       side alone; the seller's share of those is read off the document. */
    let statedPool = 0;
    let statedSellerCut = 0;
    for (const a of mine) {
      if (podLines.has(a.reportLineId)) soldPods += a.qty;
      else soldUnits += a.qty;
      gross += a.gross;
      /* No invoice when the deal has none yet: straight terms, no fee, no cost
         to recover, which is all a deal with no paperwork can claim. */
      const inv = a.placementId === null ? undefined : invoiceById.get(a.placementId);
      const rate = refundRate.get(lineReport.get(a.reportLineId) ?? -1) ?? 0;
      /* What these units cost us, recovered before anything is divided. Only
         on waterfall terms — `splitLine` ignores it on a straight split, which
         is right: a straight deal is a share of the sale, not of the profit. */
      const baseCost =
        a.placementId === null
          ? 0
          : (baseCostPerUnit.get(`${a.placementId}:${skuOfSoldLine.get(a.reportLineId) ?? -1}`) ?? 0) *
            a.qty;
      /* **Where the settlement states what comes back to us, that is the
         answer.** No fee and no refund on top: the counterparty's figure is
         already final, and applying our model to it would be arguing with the
         document. The seller's cut is simply the difference from gross. */
      if (a.supplier !== null) {
        /* The seller has already taken theirs — the difference from gross is
           exactly what they kept — so this money is divided among the supply
           side only. Sharing it with the seller's stake as well would pay them
           twice for one sale. */
        statedSellerCut += Math.max(0, a.gross - a.supplier);
        /* **Cost comes back only on waterfall terms, here as everywhere.**
           `splitLine` returns `baseCostRecovered: 0` on a straight split,
           because a straight deal is a share of the sale and not of the profit.
           This branch skips `splitLine` and was recovering cost regardless — so
           the same goods were treated two different ways inside one deal
           depending on whether the seller happened to print a supplier figure
           against them. On the PSUDO deal, which is straight terms throughout,
           that put a $697.50 "Cost back" on the 465 shoes VIP priced and $0 on
           the 1,055 it did not. Owner, 8 Sep 2026: *"I don't know what that
           bullshit is on the PSUDO shoes, I don't know what cost back means."*
           It should not have been there to ask about. */
        const recover = inv?.terms === "waterfall" ? Math.min(baseCost, a.supplier) : 0;
        recoveredCost += recover;
        statedPool += Math.max(0, a.supplier - recover);
        continue;
      }
      const split = splitLine(
        { gross: a.gross, refund: a.gross * rate, baseCost },
        {
          terms: inv?.terms ?? "straight",
          sellerSplitPct: Number(inv?.sellerSplitPct ?? 50),
          providerOfRemainderPct: 0,
          platformFeePct: Number(inv?.platformFeePct ?? 0),
        }
      );
      rawPool += distributableOf(split);
      recoveredCost += split.baseCostRecovered;
      refunds += split.refund;
      platformFee += split.platformFee;
    }

    /* **Stated refunds come off this deal's pool, whole.** They are not
       apportioned and not rated: somebody named the product, the money and the
       deal, so the only thing left to do is subtract it. It reduces what there
       is to divide, which means every party carries their share of it in
       proportion to their stake — the same way they share the sale. */
    const statedRefund = refundByDeal.get(id) ?? 0;
    refunds += statedRefund;
    rawPool -= statedRefund;

    /* **Shipping is not a deduction from what the sales divide.**
       Owner, 10 Sep 2026: *"It doesn't really matter who paid for the shipping,
       because it's factored into the deal size. It's not about who paid for
       shipping. It's about who owns what percent of the deal size. The shipping
       is just a metric we have to track to understand the deal better."*

       That settles a model that had been wrong in two ways at once. Freight was
       coming off the pool when a per-invoice checkbox said so, and the checkbox
       was a default nobody had chosen — *"no one said we absorb it. I have yet
       to set who paid for it."* A deal's shipping is part of what the deal cost
       to acquire, and a party on 40 percent of the deal is on 40 percent of
       that cost already. Taking it off the sales as well charged them twice.

       **Measured before it was removed.** One invoice in the live book carries
       freight, PSUDO's 7,000, and its checkbox was off, so freight into the
       pool was already 0.00 on every deal. This changes no payout by a cent.

       `poolForPlacement` still clamps at zero, which is the whole of what it
       does now that nothing is subtracted here. */
    const pool = poolForPlacement(rawPool, 0, false);
    const slices = dealSlices(owners.get(id) ?? []);
    const shares = distributePool(pool, slices.map((sl) => ({ providerId: sl.providerId, pct: sl.pct })));
    /* The shop's take is its party's share, not a separate step. */
    for (const sh of shares) {
      if (slices.find((sl) => sl.providerId === sh.providerId)?.isSeller) sellerCut += sh.amount;
    }

    /* And the part the settlement already decided, divided among the supply
       side by their stakes relative to one another. */
    const supplyOnly = slices.filter((sl) => !sl.isSeller);
    const statedShares = distributePool(
      money(statedPool),
      supplyOnly.map((sl) => ({ providerId: sl.providerId, pct: sl.pct }))
    );
    const statedBy = new Map(statedShares.map((r) => [r.providerId, r.amount]));
    sellerCut += statedSellerCut;

    /* **Recovered cost goes back to whoever bought the goods, not to the shop.**
       It is repayment before profit, and the seller did not pay for anything —
       they took delivery. So it is divided among the parties on the supply side
       in proportion to their stakes, which on a deal with one supplier is all
       of it to that supplier. */
    const supplyShares = distributePool(
      money(recoveredCost),
      supplyOnly.map((sl) => ({ providerId: sl.providerId, pct: sl.pct }))
    );
    const recoveredBy = new Map(supplyShares.map((r) => [r.providerId, r.amount]));
    const placedHere = placedBy.get(id) ?? { units: 0, pods: 0 };
    const units = placedHere.units;
    const pods = placedHere.pods;

    out.push({
      placementId: id,
      label: d.name,
      placedOn: mineInvoices[0]?.placedOn ?? "",
      invoices: mineInvoices.map((i) => ({
        id: Number(i.id), label: i.label, placedOn: i.placedOn,
        freight: i.freight === null || i.freight === undefined ? null : Number(i.freight),
        freightFromPool: Number(i.freightFromPool) === 1,
      })),
      size: d.size === null || d.size === undefined ? null : Number(d.size),
      productCost: d.productCost === null || d.productCost === undefined ? null : Number(d.productCost),
      shippingCost: d.shippingCost === null || d.shippingCost === undefined ? null : Number(d.shippingCost),
      cost: costs.get(id) ?? null,
      placedUnits: units,
      placedPods: pods,
      soldUnits, soldPods,
      gross: money(gross),
      refunds: money(refunds),
      platformFee: money(platformFee),
      sellerCut: money(sellerCut),
      /* **The seller's stated cut is part of what the deal handed out.**
         Owner, 10 Sep 2026: *"PSUDO says $20,269 when it should be more."*
         It was, by exactly $4,484.15, and the deal's own party rows said so:
         they added to $24,753.31 against a headline of $20,269.16.

         `earned` gives the seller their share of the pool, their share of what
         the settlements stated, AND `statedSellerCut` — the part of a stated
         line the counterparty had already kept before the money reached us.
         This field added `statedPool` and stopped, so every deal with a
         supplier figure printed on any settlement had a headline short by the
         seller's half of that line.

         Coffee Appliances was $5,490.89 short, VIP PODS $487.00, PSUDO
         $4,484.15. The rule the deals page already learned the hard way is that
         a headline its own rows exceed reads as an error in the data when it is
         an error in the screen. The invariant is now asserted in
         `check:consignment`: what the parties are shown adds to what the deal
         says it handed out, on every deal in the book. */
      pool: money(pool + statedPool + statedSellerCut),
      slices,
      recoveredCost: money(recoveredCost),
      earned: shares.map((sh) => {
        const who = slices.find((sl) => sl.providerId === sh.providerId);
        return {
          providerId: sh.providerId,
          name: who?.name ?? "—",
          isUs: who?.isUs ?? 0,
          /* Their share of the profit, plus their share of the cost coming
             back. Both are money the deal owes them. */
          /* Their stake share of the unpriced lines, plus their share of the
             cost coming back, plus — for the seller only — what the settlement
             itself says they kept. */
          amount: money(
            sh.amount
            + (recoveredBy.get(sh.providerId) ?? 0)
            + (statedBy.get(sh.providerId) ?? 0)
            + (who?.isSeller ? statedSellerCut : 0)
          ),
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

/* ---------------------------------------------------- one deal's sales ---- */

export type DealSaleLine = {
  reportId: number;
  reportedOn: string;
  name: string;
  sku: string | null;
  product: string | null;
  qty: number;
  price: number;
  gross: number;
  /** What the settlement itself said comes back to us, where it said. */
  supplier: number | null;
};

export type DealSalesDay = {
  day: string;
  reportId: number;
  lines: DealSaleLine[];
  qty: number;
  gross: number;
};

/**
 * Every sale on one deal, newest settlement first.
 *
 * **It lives here now because it has to read the same book the deal page
 * reads.** Owner, 10 Sep 2026: *"When I click on the coffee appliances tab I
 * only see through invoice number 10. It should pull all the invoices, all the
 * items, from all the deals that involve the coffee deal. There's some sort of
 * syncing issue."*
 *
 * There was, and this was it. The sheet filtered `consignment_report_lines.deal_id`,
 * a column written only when a person states the deal by hand — per line on the
 * linking screen, or per document. The deal page's own Sold figure never read
 * that column directly: it reads `attribute()`, which takes a stated deal as
 * final and works the rest out by walking each model's supply oldest invoice
 * first. So a settlement nobody had annotated counted towards the deal on the
 * page and was invisible on the sheet, and the sheet stopped wherever the
 * hand-annotation had stopped.
 *
 * Two answers to "what sold on this deal" is one too many. There is now one,
 * and it is the page's.
 *
 * **The stated-but-unlinked lines are shown, not counted.** `attribute()` only
 * walks lines with a confirmed model link, so a line somebody put on this deal
 * before its SKU was matched would vanish from a sheet built on attribution
 * alone. It comes back under its own heading at the foot, at the quantity the
 * settlement states, and stays out of the total — because `dealBook` does not
 * carry it either, and a sheet that totals more than the ledger is a sheet that
 * promises a supplier money nobody has.
 *
 * scope-ok: attribution filters `consignment_reports.warehouse_id` in the
 * COALESCE form, and both queries here do the same.
 */
export async function dealSales(
  dealId: number,
  scope: number,
  sellerId: number | null
): Promise<{
  days: DealSalesDay[];
  qty: number;
  gross: number;
  documents: number;
  /** Gross over units. The price column has a name at last. */
  avgPrice: number;
  /** **Stated on this deal and traced to nothing.** Somebody put these lines on
   *  the deal by hand, but their model was never linked, so attribution never
   *  walked them and the deal page's Sold figure does not carry them either.
   *  They are shown and **not added in**, the same way `attribute()` reports
   *  what it could not trace rather than forcing it onto a deal. */
  unmatched: { lines: DealSaleLine[]; qty: number; gross: number };
}> {
  const conn = await db();

  /* What attribution traced to this deal, gathered back up per settlement line:
     one line can be drawn from two invoices of the same deal and that is two
     chunks of one row, not two rows. */
  const chunks = new Map<number, { qty: number; gross: number; supplier: number | null }>();
  if (sellerId) {
    const { rows } = await attribute(scope, sellerId);
    for (const r of rows) {
      if (r.dealId !== dealId) continue;
      const cur = chunks.get(r.reportLineId) ?? { qty: 0, gross: 0, supplier: null };
      cur.qty += r.qty;
      cur.gross += r.gross;
      if (r.supplier !== null) cur.supplier = (cur.supplier ?? 0) + r.supplier;
      chunks.set(r.reportLineId, cur);
    }
  }

  const stated = await conn.all<{ id: number }>(
    `SELECT l.id
       FROM consignment_report_lines l
       JOIN consignment_reports r ON r.id = l.report_id
      WHERE l.deal_id = ?
        AND r.warehouse_id = COALESCE(NULLIF(?,0), r.warehouse_id)
        AND ${droppedSql("l", "sold")}
        AND NOT EXISTS (
          SELECT 1 FROM consignment_line_sku ls
           WHERE ls.side = 'sold' AND ls.line_id = l.id AND ls.confirmed_at IS NOT NULL
        )`,
    [dealId, scope]
  );

  const ids = [...new Set([...chunks.keys(), ...stated.map((s) => Number(s.id))])];
  if (ids.length === 0) {
    return {
      days: [], qty: 0, gross: 0, documents: 0, avgPrice: 0,
      unmatched: { lines: [], qty: 0, gross: 0 },
    };
  }

  type DetailRow = {
    id: number; reportId: number; reportedOn: string; name: string;
    sku: string | null; product: string | null;
    fullQty: number; price: number; fullGross: number; supplier: number | null;
    sortOrder: number | null;
  };

  /* **Asked in batches, because a deal has no ceiling and a query does.** Every
     id is a bound parameter, and both drivers cap how many one statement may
     carry: 32,766 on current SQLite and 999 on older builds, 65,535 on
     Postgres. A deal accumulating settlement lines for a year would reach that,
     and the whole point of this rewrite is that the sheet stops running out
     partway through. Five hundred at a time is well under every limit.

     The batching costs the SQL its ORDER BY, since each batch only sorts
     itself, so the rows are put back in order here. Sorting the settlement by
     date and then the line by its position on the document is what makes the
     sheet read like the paper it came from. */
  const detail: DetailRow[] = [];
  for (let from = 0; from < ids.length; from += 500) {
    const batch = ids.slice(from, from + 500);
    const holes = batch.map(() => "?").join(",");
    detail.push(...await conn.all<DetailRow>(
      `SELECT l.id, r.id AS "reportId", r.reported_on AS "reportedOn",
              l.name, sk.sku, sk.product,
              COALESCE(l.qty_sold, 0) AS "fullQty",
              COALESCE(l.avg_price, 0) AS price,
              COALESCE(l.qty_sold * l.avg_price, 0) AS "fullGross",
              l.supplier_amount AS supplier, l.sort_order AS "sortOrder"
         FROM consignment_report_lines l
         JOIN consignment_reports r ON r.id = l.report_id
         LEFT JOIN consignment_line_sku ls
           ON ls.side = 'sold' AND ls.line_id = l.id AND ls.confirmed_at IS NOT NULL
         LEFT JOIN consignment_skus sk ON sk.id = ls.sku_id
        WHERE l.id IN (${holes})
          AND r.warehouse_id = COALESCE(NULLIF(?,0), r.warehouse_id)`,
      [...batch, scope]
    ));
  }

  const num = (v: unknown) => (v === null || v === undefined ? 0 : Number(v));
  detail.sort((a, b) =>
    String(b.reportedOn).localeCompare(String(a.reportedOn)) ||
    num(b.reportId) - num(a.reportId) ||
    num(a.sortOrder) - num(b.sortOrder) ||
    num(a.id) - num(b.id)
  );

  /* Keyed by settlement line. `consignment_line_sku_one` is UNIQUE on
     `(side, line_id)`, so the model join cannot fan a line out into two rows;
     this is addressing, not de-duplication. The second branch is a belt on top
     of that index rather than a fix for anything seen in the wild. */
  const byLine = new Map<number, DetailRow>();
  for (const d of detail) {
    const seen = byLine.get(Number(d.id));
    if (!seen) { byLine.set(Number(d.id), { ...d }); continue; }
    if (seen.sku !== d.sku) { seen.sku = null; seen.product = null; }
  }

  /* **The total is attribution's, and only attribution's.**

     The first version of this rewrite added the stated-but-unlinked lines into
     the same total, and that put the sheet *above* the deal page rather than
     level with it: `dealBook` builds Sold and Gross from `attribute()` alone,
     so anything attribution never walked is not in the page's figure and is not
     in what anybody is owed. A sheet is what gets sent to a supplier. It must
     not state a gross the ledger will not back.

     So they are still shown, under their own heading, and they are not added
     in. That is the same answer `attribute()` already gives for a line it
     cannot trace: report it, never force it. */
  const byDay = new Map<string, DealSalesDay>();
  const unmatchedLines: DealSaleLine[] = [];

  for (const d of byLine.values()) {
    const chunk = chunks.get(Number(d.id));
    const qty = chunk ? chunk.qty : Number(d.fullQty);
    const gross = chunk ? chunk.gross : Number(d.fullGross);
    if (qty <= 0 && Math.abs(gross) < 0.005) continue;

    /* **The three printed columns have to multiply out.** `price` used to be
       the settlement line's own `avg_price` while `qty` and `gross` were the
       chunk attributed to this deal, so on a line split across deals the sheet
       showed a quantity, a price and a total that did not agree. It is a page
       an admin checks by hand with the settlement beside it, and three numbers
       that fail that check cost the whole sheet its credibility. Derived from
       the two figures actually being printed. */
    const line: DealSaleLine = {
      reportId: Number(d.reportId),
      reportedOn: String(d.reportedOn).slice(0, 10),
      name: d.name,
      sku: d.sku,
      product: d.product,
      qty,
      price: qty > 0 ? money(money(gross) / qty) : Number(d.price),
      gross: money(gross),
      supplier: chunk
        ? chunk.supplier
        : d.supplier === null || d.supplier === undefined ? null : Number(d.supplier),
    };

    if (!chunk) { unmatchedLines.push(line); continue; }

    const key = `${line.reportedOn}|${d.reportId}`;
    const day = byDay.get(key) ?? {
      day: line.reportedOn,
      reportId: Number(d.reportId),
      lines: [],
      qty: 0,
      gross: 0,
    };
    day.lines.push(line);
    day.qty += line.qty;
    day.gross += line.gross;
    byDay.set(key, day);
  }

  const days = [...byDay.values()];
  const qty = days.reduce((a, d) => a + d.qty, 0);
  const gross = money(days.reduce((a, d) => a + d.gross, 0));

  /* **The average is taken over what sold, not over what sold minus what came
     back.** Refunds ride in as negative rows, so a deal whose returns nearly
     cancel its sales has a net quantity close to zero, and gross over that is
     an average price in the thousands. The headline figure stays honest by
     dividing the money that went out by the units that went out. */
  const sold = days.flatMap((d) => d.lines).filter((l) => l.qty > 0);
  const soldQty = sold.reduce((a, l) => a + l.qty, 0);
  const soldGross = money(sold.reduce((a, l) => a + l.gross, 0));

  return {
    days,
    qty,
    gross,
    documents: days.length,
    avgPrice: soldQty > 0 ? money(soldGross / soldQty) : 0,
    unmatched: {
      lines: unmatchedLines,
      qty: unmatchedLines.reduce((a, l) => a + l.qty, 0),
      gross: money(unmatchedLines.reduce((a, l) => a + l.gross, 0)),
    },
  };
}

/* --------------------------------------------- one deal, model by model ---- */

/** Drop the grouping key once a row has been placed, so `DealModel` stays the
 *  shape every caller sees whether it is one code or five. */
function stripFamily<T extends { family?: string | null }>(m: T): Omit<T, "family"> {
  const { family: _family, ...rest } = m;
  void _family;
  return rest;
}

export type DealModel = {
  skuId: number;
  sku: string;
  product: string;
  /** Capsules and pods, which are counted in a unit machines do not share. */
  isPod: boolean;
  /** v94 — the colours of one machine, collapsed. When a family is set the row
   *  IS the family and `members` names the codes inside it. */
  members: string[];
  /** Units this deal put out, from its invoices. */
  provided: number;
  /** Units of it the settlements sold, from the same attribution as every
   *  other sold figure on the deal. */
  sold: number;
  /** What those sales came to. */
  soldGross: number;
  /** provided − sold, floored at zero. What is still sitting with them. */
  out: number;
};

/**
 * A deal broken into models: what went out of each, and what came back as money.
 *
 * **This is the chart the owner asked for, and it is a lens rather than a new
 * number.** Owner, 10 Sep 2026: *"A horizontal bar chart of every model
 * provided and every model sold on that deal. I'm thinking pairs of two. DJI
 * Mini 3 provided, DJI Mini 3 sold."*
 *
 * And the reason he wants it, which is the more important half:
 *
 * > "I'm tired of the goofy progress bar that shows some items were sold
 * > inaccurate, because we can have one SKU that sold zero and one SKU that
 * > sold out and we wouldn't know — it would still say we're off by 100 for the
 * > total deal."
 *
 * A single percentage across a deal is an average of things that have nothing
 * to do with each other. One model cleared and another untouched averages to
 * "half done", which describes neither and hides both. Per model there is no
 * average left to mislead anybody.
 *
 * **Both sides come from where they already come from.** Provided is the
 * confirmed placed links under this deal, the same rule `dealBook` uses for its
 * placed count: the line's own deal if it names one, otherwise the invoice's.
 * Sold is `attribute()`, so a model's sold bar and the deal's Sold figure are
 * the same arithmetic on the same rows and cannot drift apart.
 *
 * **A model appears if either side knows about it.** A model provided and never
 * sold is the whole point of the chart; a model sold with no invoice behind it
 * is the state the code deliberately allows, since a settlement can arrive
 * before the paperwork does.
 *
 * scope-ok: both queries filter their parent document in the COALESCE form.
 */
export async function dealBySku(
  dealId: number,
  scope: number,
  sellerId: number | null
): Promise<{ models: DealModel[]; unlinkedProvided: number; unlinkedSold: number }> {
  const conn = await db();

  const placed = await conn.all<{ skuId: number; qty: number }>(
    `SELECT ls.sku_id AS "skuId", COALESCE(SUM(ls.qty), 0) AS qty
       FROM consignment_placement_lines l
       JOIN consignment_placements p ON p.id = l.placement_id
       JOIN consignment_line_sku ls ON ls.side = 'placed' AND ls.line_id = l.id
                                   AND ls.confirmed_at IS NOT NULL
      WHERE COALESCE(l.deal_id, p.deal_id) = ?
        AND p.warehouse_id = COALESCE(NULLIF(?,0), p.warehouse_id)
        AND ${droppedSql("l", "placed")}
      GROUP BY ls.sku_id`,
    [dealId, scope]
  );

  /* **What this deal's invoices hold that no model names yet.** More than half
     the book's placement lines have never been linked, so a chart drawn only
     from what is linked would quietly leave goods out. It is stated under the
     chart rather than drawn as a bar, because "we do not know what this is" is
     not a model and giving it a bar would put it in the sort order beside real
     ones. */
  const loose = await conn.get<{ qty: number }>(
    `SELECT COALESCE(SUM(l.qty), 0) AS qty
       FROM consignment_placement_lines l
       JOIN consignment_placements p ON p.id = l.placement_id
      WHERE COALESCE(l.deal_id, p.deal_id) = ?
        AND p.warehouse_id = COALESCE(NULLIF(?,0), p.warehouse_id)
        AND ${droppedSql("l", "placed")}
        AND NOT EXISTS (
          SELECT 1 FROM consignment_line_sku ls
           WHERE ls.side = 'placed' AND ls.line_id = l.id AND ls.confirmed_at IS NOT NULL
        )`,
    [dealId, scope]
  );

  const soldBySku = new Map<number, { qty: number; gross: number }>();
  if (sellerId) {
    const { rows } = await attribute(scope, sellerId);
    for (const r of rows) {
      if (r.dealId !== dealId) continue;
      const at = soldBySku.get(r.skuId) ?? { qty: 0, gross: 0 };
      at.qty += r.qty;
      at.gross += r.gross;
      soldBySku.set(r.skuId, at);
    }
  }

  const ids = [...new Set([...placed.map((p) => Number(p.skuId)), ...soldBySku.keys()])];
  if (ids.length === 0) {
    return { models: [], unlinkedProvided: Number(loose?.qty ?? 0), unlinkedSold: 0 };
  }
  const holes = ids.map(() => "?").join(",");
  const named = await conn.all<{
    id: number; sku: string; product: string; category: string | null; family: string | null;
  }>(
    `SELECT id, sku, product, category, family FROM consignment_skus WHERE id IN (${holes})`,
    ids
  );
  const byId = new Map(named.map((n) => [Number(n.id), n]));
  const providedBySku = new Map(placed.map((p) => [Number(p.skuId), Number(p.qty)]));

  const each: (DealModel & { family: string | null })[] = ids.map((id) => {
    const n = byId.get(id);
    const provided = providedBySku.get(id) ?? 0;
    const s = soldBySku.get(id) ?? { qty: 0, gross: 0 };
    return {
      skuId: id,
      sku: n?.sku ?? `#${id}`,
      product: n?.product ?? "",
      isPod: isPodCategory(n?.category ?? null),
      members: [n?.sku ?? `#${id}`],
      provided: Math.round(provided),
      sold: Math.round(s.qty),
      soldGross: money(s.gross),
      out: Math.max(0, Math.round(provided) - Math.round(s.qty)),
      family: n?.family ?? null,
    };
  });

  /* **Colours of one machine add up into one row.** Owner, 10 Sep 2026: *"we
     mixed a lot of colours in and they might have just sold whatever."* We
     shipped 108 Liquorice Black Vertuo Pops and they reported selling 9 Beige;
     by exact code that is a Beige row with nothing provided next to a Black row
     with fourteen still out, and neither is the truth. As a family it is 110
     sent, 104 sold, six still out.

     The `out` figure is taken on the family total rather than summed from the
     colours, or a colour that over-sold would be floored at zero on its own and
     hide the colour that under-sold beside it. */
  const families = new Map<string, DealModel>();
  const models: DealModel[] = [];
  for (const m of each) {
    if (!m.family) { models.push(stripFamily(m)); continue; }
    const at = families.get(m.family);
    if (!at) {
      families.set(m.family, {
        ...stripFamily(m),
        sku: m.family,
        product: "",
        members: [m.sku],
      });
      continue;
    }
    at.provided += m.provided;
    at.sold += m.sold;
    at.soldGross = money(at.soldGross + m.soldGross);
    at.members.push(m.sku);
    at.isPod = at.isPod || m.isPod;
  }
  for (const f of families.values()) {
    f.out = Math.max(0, f.provided - f.sold);
    f.members.sort();
    models.push(f);
  }

  return { models, unlinkedProvided: Number(loose?.qty ?? 0), unlinkedSold: 0 };
}

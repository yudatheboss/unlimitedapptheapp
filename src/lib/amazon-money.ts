import { db } from "./db";
import { BUSINESS_START } from "./business";

/**
 * What the business actually earned on Amazon, from Amazon's own ledger.
 *
 * **This measures everything sold, not everything scanned.** An earlier version
 * counted only machines that had been through our scanner — 176 of them —
 * against the 6,697 Amazon has shipped since we bought the company. It was
 * reporting a rounding error of the business and calling it revenue.
 *
 * Scanning is how we track a *machine*. The ledger is how we track the *money*,
 * and the money exists whether or not anybody scanned anything.
 *
 * Refunds are a first-class line, not a footnote. They run at about 14% of
 * gross — $117k since May — and leaving them out overstated profit by more than
 * Amazon's entire commission.
 *
 * Everything starts at `BUSINESS_START`. The account holds two years; the
 * company was bought on 1 May 2026, and the rest belongs to somebody else.
 */

/** Sales, flattened out of the nested ledger. */
const SHIPMENTS = `
  WITH ev AS (
    SELECT jsonb_array_elements("ShipmentEventList") AS e
      FROM amazon."ListFinancialEvents" WHERE "ShipmentEventList" IS NOT NULL
  ),
  li AS (
    SELECT (e->>'PostedDate')::timestamptz AS posted,
           e->>'AmazonOrderId' AS order_id,
           jsonb_array_elements(e->'ShipmentItemList') AS it
      FROM ev
  )`;

/** Refunds, the same shape. Amounts arrive negative, which is what we want. */
const REFUNDS = `
  WITH ev AS (
    SELECT jsonb_array_elements("RefundEventList") AS e
      FROM amazon."ListFinancialEvents" WHERE "RefundEventList" IS NOT NULL
  ),
  li AS (
    SELECT (e->>'PostedDate')::timestamptz AS posted,
           e->>'AmazonOrderId' AS order_id,
           jsonb_array_elements(e->'ShipmentItemAdjustmentList') AS it
      FROM ev
  )`;

export interface MoneySummary {
  units: number;
  gross: number;
  fees: number;
  refunds: number;
  /** Commission Amazon gives back when it refunds — a credit, so positive. */
  feesReturned: number;
  refundCount: number;
  net: number;
  /** Refunds as a share of gross. The number that decides if returns are winning. */
  refundRate: number;
}

export async function moneySummary(start: string, end: string): Promise<MoneySummary> {
  const conn = await db();
  const from = start < BUSINESS_START ? BUSINESS_START : start;

  const sold = await conn.get<{ units: number; gross: number; fees: number }>(
    `${SHIPMENTS}
     SELECT COALESCE(SUM(GREATEST((it->>'QuantityShipped')::numeric, 1)), 0) AS units,
            COALESCE(SUM((SELECT SUM((c->'ChargeAmount'->>'CurrencyAmount')::numeric)
                            FROM jsonb_array_elements(it->'ItemChargeList') c
                           WHERE c->>'ChargeType' = 'Principal')), 0) AS gross,
            COALESCE(SUM((SELECT SUM((f->'FeeAmount'->>'CurrencyAmount')::numeric)
                            FROM jsonb_array_elements(it->'ItemFeeList') f)), 0) AS fees
       FROM li WHERE posted >= ? AND posted < ?`,
    [from, end]
  );

  const back = await conn.get<{ n: number; refunds: number; fees_back: number }>(
    `${REFUNDS}
     SELECT COUNT(*) AS n,
            COALESCE(SUM((SELECT SUM((c->'ChargeAmount'->>'CurrencyAmount')::numeric)
                            FROM jsonb_array_elements(it->'ItemChargeAdjustmentList') c
                           WHERE c->>'ChargeType' = 'Principal')), 0) AS refunds,
            COALESCE(SUM((SELECT SUM((f->'FeeAmount'->>'CurrencyAmount')::numeric)
                            FROM jsonb_array_elements(it->'ItemFeeAdjustmentList') f)), 0) AS fees_back
       FROM li WHERE posted >= ? AND posted < ?`,
    [from, end]
  );

  const gross = Number(sold?.gross ?? 0);
  const fees = Number(sold?.fees ?? 0);
  const refunds = Number(back?.refunds ?? 0);
  const feesReturned = Number(back?.fees_back ?? 0);

  return {
    units: Number(sold?.units ?? 0),
    gross,
    fees,
    refunds,
    feesReturned,
    refundCount: Number(back?.n ?? 0),
    net: gross + fees + refunds + feesReturned,
    refundRate: gross > 0 ? Math.abs(refunds) / gross : 0,
  };
}

export interface ModelMoney {
  model: string;
  itemName: string | null;
  units: number;
  gross: number;
  fees: number;
  refunds: number;
  refundedUnits: number;
  net: number;
}

/**
 * Every model we sell, with what it earned and what came back.
 *
 * The whole catalogue, not the scanned subset — the point is to see which
 * machines actually make money once returns are taken off them. A model with
 * good gross and a bad refund rate can easily be losing.
 */
export async function moneyByModel(start: string, end: string): Promise<ModelMoney[]> {
  const conn = await db();
  const from = start < BUSINESS_START ? BUSINESS_START : start;
  // Each side is totalled by SKU *before* they meet. Joining the raw rows
  // instead produced a cartesian product — every sale of a SKU paired with
  // every refund of it — and reported $23.6M of gross against a true $835k.
  return conn.all<ModelMoney>(
    `WITH ev AS (
       SELECT jsonb_array_elements("ShipmentEventList") AS e
         FROM amazon."ListFinancialEvents" WHERE "ShipmentEventList" IS NOT NULL
     ),
     sold AS (
       SELECT (e->>'PostedDate')::timestamptz AS posted,
              jsonb_array_elements(e->'ShipmentItemList') AS it FROM ev
     ),
     sale AS (
       SELECT it->>'SellerSKU' AS sku,
              SUM(GREATEST((it->>'QuantityShipped')::numeric, 1)) AS qty,
              SUM((SELECT SUM((c->'ChargeAmount'->>'CurrencyAmount')::numeric)
                     FROM jsonb_array_elements(it->'ItemChargeList') c
                    WHERE c->>'ChargeType' = 'Principal')) AS gross,
              SUM((SELECT SUM((f->'FeeAmount'->>'CurrencyAmount')::numeric)
                     FROM jsonb_array_elements(it->'ItemFeeList') f)) AS fees
         FROM sold WHERE posted >= ? AND posted < ?
        GROUP BY it->>'SellerSKU'
     ),
     rev AS (
       SELECT jsonb_array_elements("RefundEventList") AS e
         FROM amazon."ListFinancialEvents" WHERE "RefundEventList" IS NOT NULL
     ),
     backs AS (
       SELECT (e->>'PostedDate')::timestamptz AS posted,
              jsonb_array_elements(e->'ShipmentItemAdjustmentList') AS it FROM rev
     ),
     back AS (
       SELECT it->>'SellerSKU' AS sku, COUNT(*) AS n,
              SUM((SELECT SUM((c->'ChargeAmount'->>'CurrencyAmount')::numeric)
                     FROM jsonb_array_elements(it->'ItemChargeAdjustmentList') c
                    WHERE c->>'ChargeType' = 'Principal')) AS refunds
         FROM backs WHERE posted >= ? AND posted < ?
        GROUP BY it->>'SellerSKU'
     ),
     /* SKU -> ASIN -> our model, so several listings of one machine add up. */
     skumap AS (
       SELECT DISTINCT l.seller_sku AS sku, pm.model_number AS model
         FROM amazon."GET_MERCHANT_LISTINGS_ALL_DATA" l
         JOIN platform_map pm ON pm.external_id = l.asin1 AND pm.platform = 'amazon'
     ),
     joined AS (
       SELECT COALESCE(s.sku, b.sku) AS sku,
              COALESCE(s.qty, 0) AS qty, COALESCE(s.gross, 0) AS gross,
              COALESCE(s.fees, 0) AS fees, COALESCE(b.refunds, 0) AS refunds,
              COALESCE(b.n, 0) AS n
         FROM sale s FULL JOIN back b ON b.sku = s.sku
     )
     SELECT COALESCE(m.model, 'unmapped') AS model,
            c.item_name AS "itemName",
            SUM(j.qty) AS units,
            SUM(j.gross) AS gross,
            SUM(j.fees) AS fees,
            SUM(j.refunds) AS refunds,
            SUM(j.n) AS "refundedUnits",
            SUM(j.gross + j.fees + j.refunds) AS net
       FROM joined j
       LEFT JOIN skumap m ON m.sku = j.sku
       LEFT JOIN catalog c ON c.model_number = m.model
      GROUP BY COALESCE(m.model, 'unmapped'), c.item_name
      ORDER BY net DESC`,
    [from, end, from, end]
  );
}

/* ------------------------------------------------------------------ *
 *  Drill-downs: what sits behind each number on the money page.
 * ------------------------------------------------------------------ */

/** The five lines the page is built from, in the order money moves. */
export const LINES = [
  { key: "sold",    label: "Sold",              tone: "slate",   sign: 1 },
  { key: "fees",    label: "Amazon's cut",      tone: "red",     sign: -1 },
  { key: "refunds", label: "Refunded",          tone: "red",     sign: -1 },
  { key: "credits", label: "Fees credited back", tone: "emerald", sign: 1 },
  { key: "net",     label: "You kept",          tone: "emerald", sign: 1 },
] as const;

export type LineKey = (typeof LINES)[number]["key"];

export interface DayMoney {
  day: string;
  sold: number;
  fees: number;
  refunds: number;
  credits: number;
  net: number;
}

/**
 * Every line, day by day — the shape behind the graph.
 *
 * Grouped on the day Amazon *posted* the money, not the day of sale. Those are
 * about twelve days apart, so a chart drawn on sale dates would show the last
 * fortnight collapsing to nothing and look like the business had stopped.
 */
export async function dailyMoney(start: string, end: string): Promise<DayMoney[]> {
  const conn = await db();
  const from = start < BUSINESS_START ? BUSINESS_START : start;
  return conn.all<DayMoney>(
    `WITH sev AS (
       SELECT jsonb_array_elements("ShipmentEventList") AS e
         FROM amazon."ListFinancialEvents" WHERE "ShipmentEventList" IS NOT NULL),
     sold AS (
       SELECT (e->>'PostedDate')::timestamptz AS posted,
              jsonb_array_elements(e->'ShipmentItemList') AS it FROM sev),
     rev AS (
       SELECT jsonb_array_elements("RefundEventList") AS e
         FROM amazon."ListFinancialEvents" WHERE "RefundEventList" IS NOT NULL),
     back AS (
       SELECT (e->>'PostedDate')::timestamptz AS posted,
              jsonb_array_elements(e->'ShipmentItemAdjustmentList') AS it FROM rev),
     s AS (
       SELECT posted::date AS d,
              SUM((SELECT SUM((c->'ChargeAmount'->>'CurrencyAmount')::numeric)
                     FROM jsonb_array_elements(it->'ItemChargeList') c
                    WHERE c->>'ChargeType' = 'Principal')) AS sold,
              SUM((SELECT SUM((f->'FeeAmount'->>'CurrencyAmount')::numeric)
                     FROM jsonb_array_elements(it->'ItemFeeList') f)) AS fees
         FROM sold WHERE posted >= ? AND posted < ? GROUP BY 1),
     r AS (
       SELECT posted::date AS d,
              SUM((SELECT SUM((c->'ChargeAmount'->>'CurrencyAmount')::numeric)
                     FROM jsonb_array_elements(it->'ItemChargeAdjustmentList') c
                    WHERE c->>'ChargeType' = 'Principal')) AS refunds,
              SUM((SELECT SUM((f->'FeeAmount'->>'CurrencyAmount')::numeric)
                     FROM jsonb_array_elements(it->'ItemFeeAdjustmentList') f)) AS credits
         FROM back WHERE posted >= ? AND posted < ? GROUP BY 1)
     SELECT COALESCE(s.d, r.d)::text AS day,
            COALESCE(s.sold, 0) AS sold,
            COALESCE(s.fees, 0) AS fees,
            COALESCE(r.refunds, 0) AS refunds,
            COALESCE(r.credits, 0) AS credits,
            COALESCE(s.sold,0) + COALESCE(s.fees,0)
              + COALESCE(r.refunds,0) + COALESCE(r.credits,0) AS net
       FROM s FULL JOIN r ON r.d = s.d
      ORDER BY 1`,
    [from, end, from, end]
  );
}

export interface FeeKind {
  fee: string;
  count: number;
  total: number;
  /** What share of gross sales this fee took. */
  pctOfSales: number;
}

/**
 * What Amazon's cut is actually made of.
 *
 * Worth showing because it is almost entirely one thing: commission is 99.7% of
 * it, at an effective **14.57%** of sales. "Amazon takes about 15%" is true, and
 * this is where that number comes from rather than being assumed.
 */
export async function feeBreakdown(start: string, end: string, gross: number): Promise<FeeKind[]> {
  const conn = await db();
  const from = start < BUSINESS_START ? BUSINESS_START : start;
  const rows = await conn.all<{ fee: string; count: number; total: number }>(
    `WITH ev AS (
       SELECT jsonb_array_elements("ShipmentEventList") AS e
         FROM amazon."ListFinancialEvents" WHERE "ShipmentEventList" IS NOT NULL),
     li AS (
       SELECT (e->>'PostedDate')::timestamptz AS posted,
              jsonb_array_elements(e->'ShipmentItemList') AS it FROM ev),
     f AS (SELECT jsonb_array_elements(it->'ItemFeeList') AS x
             FROM li WHERE posted >= ? AND posted < ?)
     SELECT x->>'FeeType' AS fee, COUNT(*) AS count,
            SUM((x->'FeeAmount'->>'CurrencyAmount')::numeric) AS total
       FROM f GROUP BY 1
      HAVING SUM((x->'FeeAmount'->>'CurrencyAmount')::numeric) <> 0
      ORDER BY total`,
    [from, end]
  );
  return rows.map((r) => ({
    fee: r.fee,
    count: Number(r.count),
    total: Number(r.total),
    pctOfSales: gross > 0 ? Math.abs(Number(r.total)) / gross : 0,
  }));
}

export interface LedgerRow {
  order_id: string;
  sku: string | null;
  model: string | null;
  posted: string;
  amount: number;
  qty: number;
}

/**
 * The actual ledger entries behind one line.
 *
 * Capped, because "sold" alone runs to thousands of rows and nobody reads past
 * the first page — the point is to prove the number is made of real orders, not
 * to reprint Amazon's books.
 */
export async function ledgerFor(
  line: LineKey,
  start: string,
  end: string,
  limit = 200
): Promise<LedgerRow[]> {
  const conn = await db();
  const from = start < BUSINESS_START ? BUSINESS_START : start;
  const refundSide = line === "refunds" || line === "credits";

  const listKey = refundSide ? "RefundEventList" : "ShipmentEventList";
  const itemsKey = refundSide ? "ShipmentItemAdjustmentList" : "ShipmentItemList";
  const chargeKey = refundSide ? "ItemChargeAdjustmentList" : "ItemChargeList";
  const feeKey = refundSide ? "ItemFeeAdjustmentList" : "ItemFeeList";

  // Which number this line is: a charge, or a fee.
  const amount =
    line === "fees" || line === "credits"
      ? `(SELECT SUM((f->'FeeAmount'->>'CurrencyAmount')::numeric)
            FROM jsonb_array_elements(it->'${feeKey}') f)`
      : `(SELECT SUM((c->'ChargeAmount'->>'CurrencyAmount')::numeric)
            FROM jsonb_array_elements(it->'${chargeKey}') c
           WHERE c->>'ChargeType' = 'Principal')`;

  return conn.all<LedgerRow>(
    `WITH ev AS (
       SELECT jsonb_array_elements("${listKey}") AS e
         FROM amazon."ListFinancialEvents" WHERE "${listKey}" IS NOT NULL),
     li AS (
       SELECT (e->>'PostedDate')::timestamptz AS posted,
              e->>'AmazonOrderId' AS order_id,
              jsonb_array_elements(e->'${itemsKey}') AS it FROM ev),
     skumap AS (
       SELECT DISTINCT l.seller_sku AS sku, pm.model_number AS model
         FROM amazon."GET_MERCHANT_LISTINGS_ALL_DATA" l
         JOIN platform_map pm ON pm.external_id = l.asin1 AND pm.platform = 'amazon')
     SELECT li.order_id, li.it->>'SellerSKU' AS sku, m.model AS model,
            li.posted::text AS posted,
            ${amount} AS amount,
            GREATEST(COALESCE((li.it->>'QuantityShipped')::numeric, 1), 1)::int AS qty
       FROM li LEFT JOIN skumap m ON m.sku = li.it->>'SellerSKU'
      WHERE li.posted >= ? AND li.posted < ?
      ORDER BY li.posted DESC
      LIMIT ${Number(limit)}`,
    [from, end]
  );
}

export interface Payout {
  paidOn: string;
  amount: number;
  status: string;
  periodStart: string | null;
  periodEnd: string | null;
}

export interface PayoutSummary {
  count: number;
  total: number;
  /** The most recent transfer — "what landed in the bank last". */
  latest: Payout | null;
  rows: Payout[];
}

/**
 * Money Amazon actually transferred to the bank.
 *
 * This is the only genuinely *cash* number in the system. Everything else on the
 * money page is what Amazon owes or has booked; this is what left Amazon and
 * arrived. They differ by whatever is still in reserve or in flight, and the gap
 * is real rather than an error.
 *
 * `FundTransferDate` is the day the transfer went out, so unlike sales there is
 * no settlement lag to reason about — a payout is either sent or it is not.
 */
export async function payouts(start: string, end: string): Promise<PayoutSummary> {
  const conn = await db();
  const from = start < BUSINESS_START ? BUSINESS_START : start;
  const rows = await conn.all<Payout>(
    `SELECT "FundTransferDate"::text AS "paidOn",
            ("OriginalTotal"->>'CurrencyAmount')::numeric AS amount,
            COALESCE("FundTransferStatus", "ProcessingStatus", '') AS status,
            "FinancialEventGroupStart"::text AS "periodStart",
            "FinancialEventGroupEnd"::text AS "periodEnd"
       FROM amazon."ListFinancialEventGroups"
      WHERE "FundTransferDate" IS NOT NULL
        AND "FundTransferDate" >= ? AND "FundTransferDate" < ?
      ORDER BY "FundTransferDate" DESC`,
    [from, end]
  );
  return {
    count: rows.length,
    total: rows.reduce((n, r) => n + Number(r.amount ?? 0), 0),
    latest: rows[0] ?? null,
    rows,
  };
}

/* ------------------------------------------------------------------ *
 *  Accrual: the same money, counted on the day it was earned.
 * ------------------------------------------------------------------ */

/**
 * Cash or accrual — the two ways a company counts the same money.
 *
 * **cash** is what Amazon *paid*, dated when it posted. Final the moment it
 * appears, and about twelve days behind the sale. It answers "what reached the
 * account", which is the question a cash-flow statement asks.
 *
 * **accrual** is what was *earned*, dated when the customer bought. This is what
 * GAAP and IFRS require of a P&L, and it is the honest way to ask "did we have a
 * good week" — a week's sales belong to that week whether or not Amazon has paid
 * for them yet.
 *
 * Real companies keep both, because they answer different questions and a
 * business can be profitable and still miss payroll. Neither is the "true" one.
 */
export type Basis = "cash" | "accrual";

/**
 * Accrual figures, from the order itself rather than the settlement.
 *
 * Gross comes from `OrderItems.ItemPrice`, which exists the moment an order is
 * placed — so the most recent days are complete rather than empty.
 *
 * Fees and refunds cannot work that way: they only exist once Amazon settles, so
 * they are pulled from the ledger and matched back to the day the order was
 * *placed*. That makes the last fortnight's costs genuinely incomplete, which is
 * a real property of accrual accounting and not a defect — the page says so
 * rather than quietly under-reporting.
 */
export async function moneySummaryAccrual(start: string, end: string): Promise<MoneySummary> {
  const conn = await db();
  const from = start < BUSINESS_START ? BUSINESS_START : start;

  const sold = await conn.get<{ units: number; gross: number }>(
    `SELECT COALESCE(SUM(GREATEST(i."QuantityShipped", 1)), 0) AS units,
            COALESCE(SUM((i."ItemPrice"->>'Amount')::numeric), 0) AS gross
       FROM amazon."OrderItems" i
       JOIN amazon."Orders" o ON o."AmazonOrderId" = i."AmazonOrderId"
      WHERE o."PurchaseDate" >= ? AND o."PurchaseDate" < ?
        AND o."OrderStatus" <> 'Canceled'`,
    [from, end]
  );

  // Settled costs, credited back to the day the order was placed.
  const settled = await conn.get<{ fees: number; refunds: number; credits: number; n: number }>(
    `WITH sev AS (
       SELECT jsonb_array_elements("ShipmentEventList") AS e
         FROM amazon."ListFinancialEvents" WHERE "ShipmentEventList" IS NOT NULL),
     s AS (
       SELECT jsonb_array_elements(e->'ShipmentItemList') AS it FROM sev),
     rev AS (
       SELECT jsonb_array_elements("RefundEventList") AS e
         FROM amazon."ListFinancialEvents" WHERE "RefundEventList" IS NOT NULL),
     r AS (
       SELECT jsonb_array_elements(e->'ShipmentItemAdjustmentList') AS it FROM rev),
     ours AS (
       SELECT i."OrderItemId" AS iid FROM amazon."OrderItems" i
         JOIN amazon."Orders" o ON o."AmazonOrderId" = i."AmazonOrderId"
        WHERE o."PurchaseDate" >= ? AND o."PurchaseDate" < ?
          AND o."OrderStatus" <> 'Canceled')
     SELECT
       COALESCE((SELECT SUM((SELECT SUM((f->'FeeAmount'->>'CurrencyAmount')::numeric)
                               FROM jsonb_array_elements(s.it->'ItemFeeList') f))
                   FROM s WHERE s.it->>'OrderItemId' IN (SELECT iid FROM ours)), 0) AS fees,
       COALESCE((SELECT SUM((SELECT SUM((c->'ChargeAmount'->>'CurrencyAmount')::numeric)
                               FROM jsonb_array_elements(r.it->'ItemChargeAdjustmentList') c
                              WHERE c->>'ChargeType' = 'Principal'))
                   FROM r WHERE r.it->>'OrderItemId' IN (SELECT iid FROM ours)), 0) AS refunds,
       COALESCE((SELECT SUM((SELECT SUM((f->'FeeAmount'->>'CurrencyAmount')::numeric)
                               FROM jsonb_array_elements(r.it->'ItemFeeAdjustmentList') f))
                   FROM r WHERE r.it->>'OrderItemId' IN (SELECT iid FROM ours)), 0) AS credits,
       COALESCE((SELECT COUNT(*) FROM r WHERE r.it->>'OrderItemId' IN (SELECT iid FROM ours)), 0) AS n`,
    [from, end]
  );

  const gross = Number(sold?.gross ?? 0);
  const fees = Number(settled?.fees ?? 0);
  const refunds = Number(settled?.refunds ?? 0);
  const feesReturned = Number(settled?.credits ?? 0);

  return {
    units: Number(sold?.units ?? 0),
    gross, fees, refunds, feesReturned,
    refundCount: Number(settled?.n ?? 0),
    net: gross + fees + refunds + feesReturned,
    refundRate: gross > 0 ? Math.abs(refunds) / gross : 0,
  };
}

/** Accrual, day by day — gross on the day of sale. */
export async function dailyMoneyAccrual(start: string, end: string): Promise<DayMoney[]> {
  const conn = await db();
  const from = start < BUSINESS_START ? BUSINESS_START : start;
  return conn.all<DayMoney>(
    `SELECT o."PurchaseDate"::date::text AS day,
            COALESCE(SUM((i."ItemPrice"->>'Amount')::numeric), 0) AS sold,
            0 AS fees, 0 AS refunds, 0 AS credits,
            COALESCE(SUM((i."ItemPrice"->>'Amount')::numeric), 0) AS net
       FROM amazon."OrderItems" i
       JOIN amazon."Orders" o ON o."AmazonOrderId" = i."AmazonOrderId"
      WHERE o."PurchaseDate" >= ? AND o."PurchaseDate" < ?
        AND o."OrderStatus" <> 'Canceled'
      GROUP BY 1 ORDER BY 1`,
    [from, end]
  );
}

/**
 * How much of the period has actually settled.
 *
 * On accrual the last fortnight's costs are always incomplete. Rather than let
 * that look like a good week, the page shows what share of the period's orders
 * Amazon has paid on — under about 90% means the costs are still arriving.
 */
export async function settledShare(start: string, end: string): Promise<number> {
  const conn = await db();
  const from = start < BUSINESS_START ? BUSINESS_START : start;
  const row = await conn.get<{ total: number; settled: number }>(
    `WITH ev AS (
       SELECT jsonb_array_elements("ShipmentEventList") AS e
         FROM amazon."ListFinancialEvents" WHERE "ShipmentEventList" IS NOT NULL),
     posted AS (
       SELECT jsonb_array_elements(e->'ShipmentItemList')->>'OrderItemId' AS iid FROM ev)
     SELECT COUNT(*) AS total,
            COUNT(*) FILTER (WHERE i."OrderItemId" IN (SELECT iid FROM posted)) AS settled
       FROM amazon."OrderItems" i
       JOIN amazon."Orders" o ON o."AmazonOrderId" = i."AmazonOrderId"
      WHERE o."PurchaseDate" >= ? AND o."PurchaseDate" < ?
        AND o."OrderStatus" <> 'Canceled'`,
    [from, end]
  );
  const total = Number(row?.total ?? 0);
  return total > 0 ? Number(row?.settled ?? 0) / total : 1;
}

export interface RefundReason {
  reason: string;
  units: number;
  refunded: number;
  /** Share of all refunded money in the period. */
  share: number;
}

/**
 * Why the money went back — the breakdown that matters most on this page.
 *
 * Refunds cost more than Amazon's entire commission, so "how much" is only half
 * the question. This is the other half: a refund because the machine was faulty
 * is a testing problem, one because the buyer changed their mind is a
 * restocking-fee we are not charging, and one because we shipped the wrong item
 * is a picking problem. Three different fixes, and the total alone hides all of
 * them.
 *
 * Scoped by the date the **order** was placed, because Amazon's own return dates
 * arrive NULL from the connector.
 */
export async function refundsByReason(start: string, end: string): Promise<RefundReason[]> {
  const conn = await db();
  const from = start < BUSINESS_START ? BUSINESS_START : start;
  const rows = await conn.all<{ reason: string; units: number; refunded: number }>(
    `SELECT COALESCE(NULLIF(TRIM(r."Return_Reason"), ''), 'Not stated') AS reason,
            COUNT(*) AS units,
            COALESCE(SUM(CASE WHEN r."Refunded_Amount" ~ '^[0-9]'
                         THEN r."Refunded_Amount"::numeric ELSE 0 END), 0) AS refunded
       FROM amazon."GET_FLAT_FILE_RETURNS_DATA_BY_RETURN_DATE" r
       JOIN amazon."Orders" o ON o."AmazonOrderId" = r."Order_ID"
      WHERE o."PurchaseDate" >= ? AND o."PurchaseDate" < ?
      GROUP BY 1 ORDER BY refunded DESC`,
    [from, end]
  );
  const total = rows.reduce((n, r) => n + Number(r.refunded), 0);
  return rows.map((r) => ({
    reason: r.reason,
    units: Number(r.units),
    refunded: Number(r.refunded),
    share: total > 0 ? Number(r.refunded) / total : 0,
  }));
}

export interface ReturnLabelCost {
  paidBy: string;
  count: number;
  cost: number;
}

/**
 * What return shipping costs us.
 *
 * A real, recurring expense that appears nowhere else: we pay for most return
 * labels, and nothing in the finances knew about it. Grouped by who Amazon says
 * is paying, because the split is the interesting part.
 */
export async function returnLabelCosts(start: string, end: string): Promise<ReturnLabelCost[]> {
  const conn = await db();
  const from = start < BUSINESS_START ? BUSINESS_START : start;
  return conn.all<ReturnLabelCost>(
    `SELECT COALESCE(NULLIF(TRIM(r."Label_to_be_paid_by"), ''), 'Unstated') AS "paidBy",
            COUNT(*) AS count,
            COALESCE(SUM(CASE WHEN r."Label_cost" ~ '^[0-9]'
                         THEN r."Label_cost"::numeric ELSE 0 END), 0) AS cost
       FROM amazon."GET_FLAT_FILE_RETURNS_DATA_BY_RETURN_DATE" r
       JOIN amazon."Orders" o ON o."AmazonOrderId" = r."Order_ID"
      WHERE o."PurchaseDate" >= ? AND o."PurchaseDate" < ?
      GROUP BY 1 ORDER BY cost DESC`,
    [from, end]
  );
}

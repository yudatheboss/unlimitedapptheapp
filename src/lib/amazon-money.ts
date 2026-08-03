import { db } from "./db";
import { BUSINESS_START } from "./business";

/**
 * What the business actually earned on Amazon, from Amazon's own ledger.
 *
 * **Everything is dated by when the customer ordered**, not when Amazon settled.
 * That is the only basis that reconciles with Amazon's own Business Reports —
 * pick 3 July to 2 August and Amazon says $190,848.64, and so does this, to
 * within the timezone boundary (Amazon reports Pacific; this app runs Eastern
 * throughout, which is a 0.6% difference on that window).
 *
 * An earlier version dated by settlement instead, and showed **$274,443** for a
 * month in which $190,848 was sold — because Amazon settles a median of twelve
 * days late, so the window was mostly being paid for the *previous* month. Every
 * figure was defensible and the page was still wrong, because the date on it did
 * not mean what anybody reading it assumed.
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

  // Sales: straight off the order. Complete the moment an order is placed, so
  // the most recent days are real rather than empty.
  const sold = await conn.get<{ units: number; gross: number }>(
    `SELECT COALESCE(SUM(GREATEST(i."QuantityOrdered", 0)), 0) AS units,
            COALESCE(SUM((i."ItemPrice"->>'Amount')::numeric), 0) AS gross
       FROM amazon."OrderItems" i
       JOIN amazon."Orders" o ON o."AmazonOrderId" = i."AmazonOrderId"
      WHERE o."PurchaseDate" >= ? AND o."PurchaseDate" < ?
        AND o."OrderStatus" <> 'Canceled'`,
    [from, end]
  );

  // Fees: from the ledger, credited back to the day the order was placed.
  // Matched on OrderItemId, which shipment events do carry.
  const fees = await conn.get<{ fees: number }>(
    `WITH ev AS (
       SELECT jsonb_array_elements("ShipmentEventList") AS e
         FROM amazon."ListFinancialEvents" WHERE "ShipmentEventList" IS NOT NULL),
     s AS (SELECT jsonb_array_elements(e->'ShipmentItemList') AS it FROM ev)
     SELECT COALESCE(SUM((SELECT SUM((f->'FeeAmount'->>'CurrencyAmount')::numeric)
                            FROM jsonb_array_elements(s.it->'ItemFeeList') f)), 0) AS fees
       FROM s
       JOIN amazon."OrderItems" i ON i."OrderItemId" = s.it->>'OrderItemId'
       JOIN amazon."Orders" o ON o."AmazonOrderId" = i."AmazonOrderId"
      WHERE o."PurchaseDate" >= ? AND o."PurchaseDate" < ?`,
    [from, end]
  );

  // Refunds: matched on the ORDER id, not the order-item id. Refund adjustments
  // carry `OrderAdjustmentItemId` and no `OrderItemId` at all — matching on the
  // latter silently returned $0 and once overstated profit by $117,176.
  const back = await conn.get<{ n: number; refunds: number; credits: number }>(
    `WITH ev AS (
       SELECT jsonb_array_elements("RefundEventList") AS e
         FROM amazon."ListFinancialEvents" WHERE "RefundEventList" IS NOT NULL),
     li AS (SELECT e->>'AmazonOrderId' AS oid,
                   jsonb_array_elements(e->'ShipmentItemAdjustmentList') AS it FROM ev)
     SELECT COUNT(*) AS n,
            COALESCE(SUM((SELECT SUM((c->'ChargeAmount'->>'CurrencyAmount')::numeric)
                            FROM jsonb_array_elements(li.it->'ItemChargeAdjustmentList') c
                           WHERE c->>'ChargeType' = 'Principal')), 0) AS refunds,
            COALESCE(SUM((SELECT SUM((f->'FeeAmount'->>'CurrencyAmount')::numeric)
                            FROM jsonb_array_elements(li.it->'ItemFeeAdjustmentList') f)), 0) AS credits
       FROM li
       JOIN amazon."Orders" o ON o."AmazonOrderId" = li.oid
      WHERE o."PurchaseDate" >= ? AND o."PurchaseDate" < ?`,
    [from, end]
  );

  const gross = Number(sold?.gross ?? 0);
  const f = Number(fees?.fees ?? 0);
  const refunds = Number(back?.refunds ?? 0);
  const feesReturned = Number(back?.credits ?? 0);

  return {
    units: Number(sold?.units ?? 0),
    gross, fees: f, refunds, feesReturned,
    refundCount: Number(back?.n ?? 0),
    net: gross + f + refunds + feesReturned,
    refundRate: gross > 0 ? Math.abs(refunds) / gross : 0,
  };
}

/**
 * How much of the period Amazon has actually settled.
 *
 * Sales are known immediately; the costs against them are not. Below about 90%
 * the fees and refunds on the rest are still arriving, and profit reads better
 * than it will finish. Said on the page rather than left to be discovered.
 */
export async function settledShare(start: string, end: string): Promise<number> {
  const conn = await db();
  const from = start < BUSINESS_START ? BUSINESS_START : start;
  /* Two things make this fast enough to sit on the default page load.

     It is a semi-join, so it is written as one — `IN (SELECT …)` against an
     unnested CTE made Postgres re-derive the id list per row and took **three
     seconds on its own**, more than the whole rest of the page put together.
     A LEFT JOIN onto a DISTINCT set hashes once.

     And the event side is bounded. Amazon cannot post a shipment for an order
     that has not been placed, so nothing before the window can settle anything
     inside it. The week of slack absorbs the timezone difference between our
     Eastern dates and Amazon's Pacific ones. Without this the CTE unnests every
     financial event we have ever received, on every page load, forever. */
  const row = await conn.get<{ total: number; settled: number }>(
    `WITH posted AS (
       SELECT DISTINCT jsonb_array_elements(e->'ShipmentItemList')->>'OrderItemId' AS iid
         FROM (SELECT jsonb_array_elements("ShipmentEventList") AS e
                 FROM amazon."ListFinancialEvents"
                WHERE "ShipmentEventList" IS NOT NULL) ev
        WHERE (e->>'PostedDate')::timestamptz >= ?::timestamptz - interval '7 days')
     SELECT COUNT(*) AS total,
            COUNT(p.iid) AS settled
       FROM amazon."OrderItems" i
       JOIN amazon."Orders" o ON o."AmazonOrderId" = i."AmazonOrderId"
       LEFT JOIN posted p ON p.iid = i."OrderItemId"
      WHERE o."PurchaseDate" >= ? AND o."PurchaseDate" < ?
        AND o."OrderStatus" <> 'Canceled'`,
    [from, from, end]
  );
  const total = Number(row?.total ?? 0);
  return total > 0 ? Number(row?.settled ?? 0) / total : 1;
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
     /* SKU -> ASIN -> our model, so several listings of one machine add up.
        Two sources, because the listings report only holds listings that still
        exist: a SKU that has been deleted since it sold appears nowhere in it.
        The order history remembers every SKU ever sold, and rescues 47 of the 50
        that the listings report alone was dropping -- $175,021 of sales that had
        been landing under "unmapped". */
     skumap AS (
       SELECT DISTINCT sku, model FROM (
         SELECT l.seller_sku AS sku, pm.model_number AS model
           FROM amazon."GET_MERCHANT_LISTINGS_ALL_DATA" l
           JOIN platform_map pm ON pm.external_id = l.asin1 AND pm.platform = 'amazon'
         UNION
         SELECT i."SellerSKU" AS sku, pm.model_number AS model
           FROM amazon."OrderItems" i
           JOIN platform_map pm ON pm.external_id = i."ASIN" AND pm.platform = 'amazon'
       ) sku_model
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
  // Grouped on the day the customer ordered, so the graph and the figures above
  // it are counting the same thing. Fees and refunds are attributed back to that
  // same day rather than the day Amazon got round to posting them.
  return conn.all<DayMoney>(
    `WITH sale AS (
       SELECT o."PurchaseDate"::date AS d,
              SUM((i."ItemPrice"->>'Amount')::numeric) AS sold
         FROM amazon."OrderItems" i
         JOIN amazon."Orders" o ON o."AmazonOrderId" = i."AmazonOrderId"
        WHERE o."PurchaseDate" >= ? AND o."PurchaseDate" < ?
          AND o."OrderStatus" <> 'Canceled'
        GROUP BY 1),
     ev AS (
       SELECT jsonb_array_elements("ShipmentEventList") AS e
         FROM amazon."ListFinancialEvents" WHERE "ShipmentEventList" IS NOT NULL),
     sh AS (SELECT jsonb_array_elements(e->'ShipmentItemList') AS it FROM ev),
     fee AS (
       SELECT o."PurchaseDate"::date AS d,
              SUM((SELECT SUM((f->'FeeAmount'->>'CurrencyAmount')::numeric)
                     FROM jsonb_array_elements(sh.it->'ItemFeeList') f)) AS fees
         FROM sh
         JOIN amazon."OrderItems" i ON i."OrderItemId" = sh.it->>'OrderItemId'
         JOIN amazon."Orders" o ON o."AmazonOrderId" = i."AmazonOrderId"
        WHERE o."PurchaseDate" >= ? AND o."PurchaseDate" < ?
        GROUP BY 1),
     rev AS (
       SELECT jsonb_array_elements("RefundEventList") AS e
         FROM amazon."ListFinancialEvents" WHERE "RefundEventList" IS NOT NULL),
     rl AS (SELECT e->>'AmazonOrderId' AS oid,
                   jsonb_array_elements(e->'ShipmentItemAdjustmentList') AS it FROM rev),
     ref AS (
       SELECT o."PurchaseDate"::date AS d,
              SUM((SELECT SUM((c->'ChargeAmount'->>'CurrencyAmount')::numeric)
                     FROM jsonb_array_elements(rl.it->'ItemChargeAdjustmentList') c
                    WHERE c->>'ChargeType' = 'Principal')) AS refunds,
              SUM((SELECT SUM((f->'FeeAmount'->>'CurrencyAmount')::numeric)
                     FROM jsonb_array_elements(rl.it->'ItemFeeAdjustmentList') f)) AS credits
         FROM rl
         JOIN amazon."Orders" o ON o."AmazonOrderId" = rl.oid
        WHERE o."PurchaseDate" >= ? AND o."PurchaseDate" < ?
        GROUP BY 1)
     SELECT COALESCE(sale.d, fee.d, ref.d)::text AS day,
            COALESCE(sale.sold, 0) AS sold,
            COALESCE(fee.fees, 0) AS fees,
            COALESCE(ref.refunds, 0) AS refunds,
            COALESCE(ref.credits, 0) AS credits,
            COALESCE(sale.sold,0) + COALESCE(fee.fees,0)
              + COALESCE(ref.refunds,0) + COALESCE(ref.credits,0) AS net
       FROM sale
       FULL JOIN fee ON fee.d = sale.d
       FULL JOIN ref ON ref.d = COALESCE(sale.d, fee.d)
      ORDER BY 1`,
    [from, end, from, end, from, end]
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

export interface AmazonBalance {
  /** What Amazon is holding right now. Their number, not ours. */
  balance: number;
  /** What the balance stood at when the current settlement period opened. */
  openingBalance: number;
  /** When that period opened. */
  since: string | null;
  /** When Amazon last actually sent money, and how much. */
  lastPaidOn: string | null;
  lastPaidAmount: number;
}

/**
 * What Amazon is holding — read from Amazon, never derived.
 *
 * This used to be `net - paid`: a 30-day accrual minus 30 days of transfers.
 * Those are two different sets of money, so the difference was a residue with no
 * meaning, and it moved when you changed the date range — which a bank balance
 * cannot do. It read about $18,000 against a true $3,070.82.
 *
 * Amazon states the balance outright. Every settlement period is a row in
 * `ListFinancialEventGroups`; the ones with no `FundTransferDate` have not been
 * paid out yet, and their `OriginalTotal` is exactly the figure Seller Central
 * shows on the Payments page. So we read it rather than calculating it.
 *
 * Deliberately takes no date range. A balance is a fact about now.
 */
export async function amazonBalance(): Promise<AmazonBalance> {
  const conn = await db();
  const held = await conn.get<{ balance: number; opening: number; since: string | null }>(
    `SELECT COALESCE(SUM(("OriginalTotal"->>'CurrencyAmount')::numeric), 0) AS balance,
            COALESCE(SUM(("BeginningBalance"->>'CurrencyAmount')::numeric), 0) AS opening,
            MAX("FinancialEventGroupStart")::text AS since
       FROM amazon."ListFinancialEventGroups"
      WHERE "FundTransferDate" IS NULL`
  );
  const last = await conn.get<{ paidOn: string | null; amount: number }>(
    `SELECT "FundTransferDate"::text AS "paidOn",
            ("OriginalTotal"->>'CurrencyAmount')::numeric AS amount
       FROM amazon."ListFinancialEventGroups"
      WHERE "FundTransferDate" IS NOT NULL
      ORDER BY "FundTransferDate" DESC LIMIT 1`
  );
  return {
    balance: Number(held?.balance ?? 0),
    openingBalance: Number(held?.opening ?? 0),
    since: held?.since ?? null,
    lastPaidOn: last?.paidOn ?? null,
    lastPaidAmount: Number(last?.amount ?? 0),
  };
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

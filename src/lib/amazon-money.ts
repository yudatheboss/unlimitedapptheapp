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

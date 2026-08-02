import { db } from "./db";

/**
 * What Amazon actually paid us, per machine.
 *
 * Every figure here comes from `ListFinancialEvents` — Amazon's own ledger,
 * carrying the real principal, the real tax, and the real commission for each
 * order line. Nothing is a percentage, an average, or a number somebody typed.
 *
 * Two things to understand before reading the output:
 *
 * **The ledger lags the orders.** Amazon posts financial events at settlement,
 * days to weeks after the sale. A machine shipped this week legitimately shows
 * no money yet, and fills in on its own. That is not a fault and must not be
 * displayed as one.
 *
 * **A machine with no link is not a machine with no value.** It means no Amazon
 * order could be matched to it — almost always an eBay sale. Those wait for the
 * eBay API rather than being priced with an Amazon figure that was never theirs.
 *
 * On tax: Amazon collects sales tax from the buyer and remits it itself, so it
 * was never our money. The ledger records it twice — once as a `Tax` charge and
 * again as a negative `MarketplaceFacilitatorTax` withholding — and across the
 * whole ledger the two cancel to within $82 of each other ($138,246.79 collected
 * against $138,328.07 withheld). Counting the charge without the withholding
 * would inflate every machine by its own sales tax, roughly $18 on a $299
 * machine, so `net` includes both.
 */

/** Flattens the nested ledger JSON down to one row per order line. */
const LEDGER = `
  WITH ev AS (
    SELECT jsonb_array_elements("ShipmentEventList") AS e
      FROM amazon."ListFinancialEvents"
     WHERE "ShipmentEventList" IS NOT NULL
  ),
  li AS (SELECT jsonb_array_elements(e->'ShipmentItemList') AS it FROM ev),
  ledger AS (
    SELECT li.it->>'OrderItemId' AS iid,
           GREATEST((li.it->>'QuantityShipped')::numeric, 1) AS qty,
           (SELECT SUM((c->'ChargeAmount'->>'CurrencyAmount')::numeric)
              FROM jsonb_array_elements(li.it->'ItemChargeList') c) AS charges,
           (SELECT SUM((f->'FeeAmount'->>'CurrencyAmount')::numeric)
              FROM jsonb_array_elements(li.it->'ItemFeeList') f) AS fees,
           (SELECT SUM((c->'ChargeAmount'->>'CurrencyAmount')::numeric)
              FROM jsonb_array_elements(li.it->'ItemChargeList') c
             WHERE c->>'ChargeType' = 'Principal') AS principal,
           (SELECT SUM((c->'ChargeAmount'->>'CurrencyAmount')::numeric)
              FROM jsonb_array_elements(li.it->'ItemChargeList') c
             WHERE c->>'ChargeType' = 'Tax') AS tax,
           /* Amazon remits the sales tax it collected. Negative, and it cancels
              the Tax charge above — without it every net is inflated by the
              buyer's sales tax. */
           COALESCE((SELECT SUM((w->'ChargeAmount'->>'CurrencyAmount')::numeric)
              FROM jsonb_array_elements(li.it->'ItemTaxWithheldList') twl,
                   jsonb_array_elements(twl->'TaxesWithheld') w), 0) AS tax_withheld
      FROM li
  )`;

export interface SoldMachine {
  serial: string;
  model: string;
  itemName: string | null;
  condition: string;
  shippedOn: string;
  orderId: string;
  confidence: string;
  principal: number | null;
  tax: number | null;
  fees: number | null;
  net: number | null;
}

/** Every machine we shipped in the period, with whatever Amazon has paid so far. */
export async function soldMachines(start: string, end: string): Promise<SoldMachine[]> {
  const conn = await db();
  return conn.all<SoldMachine>(
    `${LEDGER}
     SELECT u.serial AS serial,
            u.model_number AS model,
            c.item_name AS "itemName",
            u.condition AS condition,
            MIN(s.scanned_at)::text AS "shippedOn",
            COALESCE(l.order_id, '') AS "orderId",
            COALESCE(l.confidence, '') AS confidence,
            MAX(g.principal / g.qty) AS principal,
            MAX(g.tax / g.qty) AS tax,
            MAX(g.fees / g.qty) AS fees,
            MAX((g.charges + g.fees + g.tax_withheld) / g.qty) AS net
       FROM scans s
       JOIN units u ON u.serial = s.serial
       LEFT JOIN catalog c ON c.model_number = u.model_number
       LEFT JOIN unit_order_link l
         ON l.serial = u.serial AND l.superseded_at IS NULL
       LEFT JOIN ledger g ON g.iid = l.order_item_id
      WHERE s.to_state = 'FULFILLED' AND s.accepted = 1
        AND s.scanned_at >= ? AND s.scanned_at < ?
      GROUP BY u.serial, u.model_number, c.item_name, u.condition,
               l.order_id, l.confidence
      ORDER BY MIN(s.scanned_at) DESC`,
    [start, end]
  );
}

export interface MoneySummary {
  shipped: number;
  linked: number;
  withMoney: number;
  principal: number;
  tax: number;
  fees: number;
  net: number;
}

/** The same population, totalled — so the tiles and the table cannot disagree. */
export async function moneySummary(start: string, end: string): Promise<MoneySummary> {
  const rows = await soldMachines(start, end);
  const sum = (f: (r: SoldMachine) => number | null) =>
    rows.reduce((n, r) => n + Number(f(r) ?? 0), 0);
  return {
    shipped: rows.length,
    linked: rows.filter((r) => r.orderId).length,
    withMoney: rows.filter((r) => r.net !== null).length,
    principal: sum((r) => r.principal),
    tax: sum((r) => r.tax),
    fees: sum((r) => r.fees),
    net: sum((r) => r.net),
  };
}

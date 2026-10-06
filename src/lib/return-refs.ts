/* scope-ok: returns all arrive at Groveland by decision (WAREHOUSES.md §7),
   so every query in this file is already about one building. New York has no
   returns bench and no route by which a returned machine could land there. */
import { db } from "./db";

/**
 * Narrows a returns query to the machines that came off one truck.
 *
 * A return scanned back in on its own sticker keeps its batch, and so its truck.
 * One booked in through a returns batch gets a fresh sticker and belongs to no
 * truck, so a truck's returns are only ever the ones that can be traced to it.
 * Empty when no truck is chosen, which leaves every query exactly as it was.
 */
export function onTruck(shipmentId?: number, alias = "u"): string {
  return shipmentId && Number.isInteger(shipmentId) && shipmentId > 0
    ? ` AND ${alias}.source_id IN (SELECT id FROM sources WHERE shipment_id = ${shipmentId})`
    : "";
}

/**
 * The slip that came back in the box.
 *
 * A returned machine sometimes arrives with paperwork naming the Amazon order or
 * the RMA. Where it does, that one string turns "a machine came back" into "this
 * machine came back, for this reason, and we refunded exactly this much".
 *
 * **One box, not a dropdown.** Nobody at the returns bench should have to decide
 * which kind of number they are holding. The two are unmistakable by shape, and
 * that was checked against every return on file rather than assumed:
 *
 *   - all order ids match `111-7177914-7120243` — 3-7-7 digits
 *   - all RMAs are 12 alphanumerics ending "RMA" — `D5qxjSGMRRMA`
 *   - tracking numbers are 18-22 characters, 1,522 of 1,545 starting `1Z` (UPS)
 *   - **no pattern ever matches another.** Zero overlap across all three.
 *
 * **Tracking is the one to reach for.** It covers 97.9% of returns, it is
 * near-unique (1,536 distinct across 1,545), and unlike the other two it is
 * printed on the outside of the box, already barcoded. The RMA slip is inside —
 * you have to open the box to read it. The label can be scanned on the pallet.
 *
 * **Matching ignores case.** Amazon's RMA mixes upper and lower and whoever
 * types it will not reproduce that. Checked before relying on it: no two RMAs on
 * file differ only by case, so folding case loses nothing.
 */

export type RefType = "order" | "rma" | "tracking";

export interface ParsedRef {
  type: RefType;
  /** Exactly what was typed, kept so a mistake can be read back. */
  value: string;
  /** Upper-cased. The only thing ever matched against Amazon. */
  norm: string;
}

const ORDER_RE = /^\d{3}-\d{7}-\d{7}$/;
/** Exactly 12 alphanumerics ending "RMA" — every one of the 1,561 on file is. */
const RMA_RE = /^[A-Z0-9]{9}RMA$/;
/* 18-22 characters. UPS is `1Z` + 16; the rest are long digit strings from other
   carriers. An order id is 17 digits once its dashes are stripped, so the length
   floor of 18 keeps the two apart with a digit to spare. */
/* UPS, then the long USPS/FedEx forms, then FedEx's SHORT forms.
   The 12- and 15-digit cases were added for eBay: every eBay return label on
   this account so far is FedEx, and a 12-digit FedEx number was being rejected
   outright as "not recognised" — the bench could not even begin. There is no
   collision with the 17-digit bare Amazon order id handled above. */
const TRACKING_RE = /^(1Z[A-Z0-9]{16}|[0-9]{18,22}|[0-9]{12}|[0-9]{15})$/;

/** eBay order ids are 2-5-5 digits, where Amazon's are 3-7-7. */
const EBAY_ORDER_RE = /^\d{2}-\d{5}-\d{5}$/;

/**
 * Work out which kind of reference this is, or null if it is neither.
 *
 * **Case is folded before anything is tested, not after.** Amazon's RMA is mixed
 * case (`D5qxjSGMRRMA`) and nobody copying it off a slip reproduces that, so
 * `d5qxjsgmrrma` has to be accepted. Testing first and upper-casing afterwards
 * rejected exactly that input — the one the owner predicted would be typed.
 *
 * Separators are forgiven too. Spaces are never significant in either format,
 * and an order id typed with spaces instead of dashes is still an order id.
 */
export function parseRef(raw: string): ParsedRef | null {
  const cleaned = raw.replace(/\s+/g, "");
  if (!cleaned) return null;
  const v = cleaned.toUpperCase();

  if (ORDER_RE.test(v)) return { type: "order", value: cleaned, norm: v };
  // 17 bare digits is an order id whose dashes were dropped or typed as spaces.
  if (/^\d{17}$/.test(v)) {
    const dashed = `${v.slice(0, 3)}-${v.slice(3, 10)}-${v.slice(10)}`;
    return { type: "order", value: cleaned, norm: dashed };
  }
  if (RMA_RE.test(v)) return { type: "rma", value: cleaned, norm: v };
  /* Typed off an eBay packing slip. It is an "order" to us: the Amazon lookup
     will find nothing, and the eBay lookup matches on order id. */
  if (EBAY_ORDER_RE.test(v)) return { type: "order", value: cleaned, norm: v };
  if (TRACKING_RE.test(v)) return { type: "tracking", value: cleaned, norm: v };
  return null;
}

/** Said back to whoever typed it, so a typo is visible immediately. */
export function describeRef(raw: string): string {
  const p = parseRef(raw);
  if (!p) {
    return "Not recognised — an order id looks like 111-7177914-7120243 (Amazon) or 16-14848-57444 (eBay), an RMA like D5qxjSGMRRMA, tracking like 1ZF2C2469067883876 or 875523732570.";
  }
  return p.type === "order" ? "Amazon order"
       : p.type === "rma" ? "Amazon RMA"
       : "Return tracking number";
}

export interface ReturnFacts {
  reason: string | null;
  refunded: number;
  labelCost: number;
  labelPaidBy: string | null;
  sku: string | null;
  itemName: string | null;
  orderId: string | null;
  rmaId: string | null;
  /** Our model, resolved through the ASIN. 99.4% of returns reach one. */
  model: string | null;
  modelName: string | null;
  /** How many return lines this reference matched. >1 means it is ambiguous. */
  lines: number;
  /** What it was **sold** as — Amazon's condition on the order line. */
  soldAs: string | null;
}

/**
 * What Amazon says about this reference.
 *
 * An RMA names one return and is the precise choice. An order id is always on
 * the slip but is ambiguous on **3.8%** of orders, where the customer sent back
 * more than one machine — `lines` says so rather than hiding it, and the money
 * is summed across them so the total is still right.
 *
 * Reads the Airbyte copy of Amazon's returns report. Postgres only.
 */
export async function factsForRef(p: ParsedRef): Promise<ReturnFacts | null> {
  const conn = await db();
  const column =
    p.type === "order" ? `"Order_ID"`
    : p.type === "rma" ? `"Amazon_RMA_ID"`
    : `"Tracking_ID"`;
  const row = await conn.get<ReturnFacts>(
    `SELECT MIN(NULLIF(TRIM(r."Return_Reason"), '')) AS reason,
            COALESCE(SUM(CASE WHEN r."Refunded_Amount" ~ '^[0-9]'
                         THEN r."Refunded_Amount"::numeric ELSE 0 END), 0) AS refunded,
            COALESCE(SUM(CASE WHEN r."Label_cost" ~ '^[0-9]'
                         THEN r."Label_cost"::numeric ELSE 0 END), 0) AS "labelCost",
            MIN(NULLIF(TRIM(r."Label_to_be_paid_by"), '')) AS "labelPaidBy",
            MIN(NULLIF(TRIM(r."Merchant_SKU"), '')) AS sku,
            MIN(NULLIF(TRIM(r."Item_Name"), '')) AS "itemName",
            MIN(NULLIF(TRIM(r."Order_ID"), '')) AS "orderId",
            MIN(NULLIF(TRIM(r."Amazon_RMA_ID"), '')) AS "rmaId",
            /* Amazon states the ASIN on the return, and platform_map turns an
               ASIN into one of our models, so a scanned label identifies the
               machine as well as the reason. That is what lets the bench skip
               choosing a model at all: 99.4% of returns on file resolve.
               (No backticks in here -- inside a SQL template literal they end
               the string. LESSONS #13, and this is the third time.) */
            MIN(pm.model_number) AS model,
            MIN(c.item_name) AS "modelName",
            /* What the customer was sold, straight off the order line. Not what
               the machine is now — a sealed unit that comes back opened is not
               new any more — but it tells the bench whether the seals should
               still be on it before they open the box. */
            MIN(oi."ConditionId") AS "soldAs",
            COUNT(*) AS lines
       FROM amazon."GET_FLAT_FILE_RETURNS_DATA_BY_RETURN_DATE" r
       LEFT JOIN amazon."OrderItems" oi
         ON oi."AmazonOrderId" = TRIM(r."Order_ID") AND TRIM(oi."ASIN") = TRIM(r."ASIN")
       LEFT JOIN platform_map pm
         ON pm.external_id = TRIM(r."ASIN") AND pm.platform = 'amazon'
       LEFT JOIN catalog c ON c.model_number = pm.model_number
      WHERE UPPER(TRIM(r.${column})) = ?`,
    [p.norm]
  );
  if (!row || Number(row.lines) === 0) return null;
  return {
    ...row,
    refunded: Number(row.refunded),
    labelCost: Number(row.labelCost),
    lines: Number(row.lines),
  };
}

/**
 * Look a reference up before it is saved, so the bench sees what it bought.
 *
 * Returns the facts, or a reason it could not be used. Never throws on a bad
 * string — a typo is an ordinary event at a returns bench, not an error.
 */
export async function previewRef(
  raw: string
): Promise<{ ok: true; ref: ParsedRef; facts: ReturnFacts } | { ok: false; message: string }> {
  const ref = parseRef(raw);
  if (!ref) return { ok: false, message: describeRef(raw) };
  let facts: ReturnFacts | null = null;
  let amazonReachable = true;
  try {
    facts = await factsForRef(ref);
  } catch {
    // The `amazon` schema only exists on production; the sandbox has no copy.
    amazonReachable = false;
  }

  /* eBay is asked only when Amazon has no answer. Two marketplaces cannot both
     own one tracking number, so there is no contest to resolve — and asking
     Amazon first keeps the common case at one database read with no network
     call at all. */
  if (!facts) {
    const { ebayFactsForRef } = await import("./ebay-returns");
    facts = await ebayFactsForRef(ref);
  }

  if (!facts && !amazonReachable) {
    return { ok: false, message: "Returns data is not available here." };
  }
  if (!facts) {
    return {
      ok: false,
      message:
        ref.type === "order"
          ? "No return on file for that order. Check the number, or leave it blank."
          : ref.type === "rma"
            ? "No return on file for that RMA. Check the number, or leave it blank."
            : "No return on file for that tracking number, on Amazon or eBay. It may not have been booked yet.",
    };
  }
  return { ok: true, ref, facts };
}

export interface ReturnsMoney {
  /** Every returned machine still here, valued at what its model fetches. */
  onHand: number;
  onHandValue: number;
  /** Came back today, and went out again today. Eastern days. */
  inToday: number;
  outToday: number;
  /** Machines carrying a reference Amazon recognised. */
  linked: number;
  /** Returned machines in total, linked or not. */
  total: number;
  /** Refunded on the linked machines. Not the whole refund bill. */
  refunded: number;
  /** What linked machines earned when they sold again. */
  recovered: number;
}

/**
 * What returns cost and what came back, for the machines we can actually price.
 *
 * The tiles on the returns lens value stock at `catalog.avg_price` — an estimate
 * that was retired when Amazon's ledger arrived, and `units.sold_price` is no
 * longer stamped by the scanner at all. Those numbers are decoration. These are
 * not: **refunded** is Amazon's own figure for the returns somebody linked, and
 * **recovered** is what those same machines fetched the second time, read
 * through the order link the nightly matcher already makes.
 *
 * It deliberately covers only linked machines and says so. Half a real number
 * with its denominator visible beats a whole invented one — the honest reading
 * is "of the 12 we linked, $3,100 went out and $2,400 came back".
 *
 * Not the Finance page and not a rival to it: Finance answers what the business
 * earned, this answers whether the returns shelf is worth working.
 */
export async function returnsMoney(shipmentId?: number): Promise<ReturnsMoney> {
  const truck = onTruck(shipmentId);
  const conn = await db();
  const counts = await conn.get<{ linked: number; total: number }>(
    `SELECT COUNT(r.serial) AS linked, COUNT(*) AS total
       FROM units u
       LEFT JOIN unit_return_ref r ON r.serial = u.serial AND r.superseded_at IS NULL
      WHERE u.returned_at IS NOT NULL${truck}`
  );
  let refunded = 0;
  let recovered = 0;
  try {
    const m = await conn.get<{ refunded: number }>(
      `SELECT COALESCE(SUM(
                (SELECT COALESCE(SUM(CASE WHEN g."Refunded_Amount" ~ '^[0-9]'
                                     THEN g."Refunded_Amount"::numeric ELSE 0 END), 0)
                   FROM amazon."GET_FLAT_FILE_RETURNS_DATA_BY_RETURN_DATE" g
                  WHERE UPPER(TRIM(CASE WHEN r.ref_type = 'order'
                                        THEN g."Order_ID" ELSE g."Amazon_RMA_ID" END)) = r.ref_norm)
              ), 0) AS refunded
         FROM unit_return_ref r
         JOIN units u ON u.serial = r.serial
        WHERE r.superseded_at IS NULL AND u.returned_at IS NOT NULL${truck}`
    );
    refunded = Number(m?.refunded ?? 0);
    const rec = await conn.get<{ recovered: number }>(
      `SELECT COALESCE(SUM(
                (SELECT COALESCE(SUM((i."ItemPrice"->>'Amount')::numeric), 0)
                   FROM amazon."OrderItems" i WHERE i."OrderItemId" = l.order_item_id)
              ), 0) AS recovered
         FROM unit_order_link l
         JOIN units u ON u.serial = l.serial
        WHERE l.superseded_at IS NULL AND u.returned_at IS NOT NULL${truck}`
    );
    recovered = Number(rec?.recovered ?? 0);
  } catch {
    // No copy of Amazon's data here (the sandbox). Counts still stand.
  }
  /* What the returns shelf is worth, for **every** machine on it — not only the
     ones carrying a slip.
     A return with no RMA is still a real machine of a known model, and Amazon
     knows exactly what that model has been fetching. So each unit is valued at
     its own model's recent average sale price, which needs nothing typed and
     covers the whole shelf. The RMA is still worth having: it gives the exact
     refund that went out on that specific machine, which an average cannot.
     Ninety days, because a price from last year is not this machine's price. */
  let onHand = 0;
  let onHandValue = 0;
  try {
    const v = await conn.get<{ n: number; value: number }>(
      `WITH price AS (
         SELECT pm.model_number AS model,
                AVG((i."ItemPrice"->>'Amount')::numeric) AS avg_price
           FROM amazon."OrderItems" i
           JOIN amazon."Orders" o ON o."AmazonOrderId" = i."AmazonOrderId"
           JOIN platform_map pm ON pm.external_id = i."ASIN" AND pm.platform = 'amazon'
          WHERE o."OrderStatus" <> 'Canceled'
            AND o."PurchaseDate" >= now() - interval '90 days'
          GROUP BY 1)
       SELECT COUNT(*) AS n, COALESCE(SUM(p.avg_price), 0) AS value
         FROM units u
         LEFT JOIN price p ON p.model = u.model_number
        WHERE u.returned_at IS NOT NULL
          AND u.state NOT IN ('FULFILLED','TRASH','VOID')${truck}`
    );
    onHand = Number(v?.n ?? 0);
    onHandValue = Number(v?.value ?? 0);
  } catch {
    // no copy of Amazon's data here
  }

  /* Counted here rather than derived elsewhere, so the number beside a value
     and the value itself can never come from two different queries and
     disagree. Eastern, so "today" is the working day the floor is having. */
  /* Postgres only: FILTER, timestamptz and now() are all beyond SQLite, so on
     the sandbox this threw and took the whole Returns lens down with it — the
     one screen the returns desk lives in could not be opened locally at all.
     The Amazon block above has been guarded since it was written; this one was
     not, which was an oversight rather than a decision. Zeroes are the honest
     answer where the question cannot be asked. */
  let day: { inToday: number; outToday: number } | undefined;
  try {
    day = await conn.get<{ inToday: number; outToday: number }>(
      `SELECT
         COUNT(*) FILTER (
           WHERE (u.returned_at::timestamptz AT TIME ZONE 'America/New_York')::date
               = (now() AT TIME ZONE 'America/New_York')::date) AS "inToday",
         COUNT(*) FILTER (
           WHERE u.state = 'FULFILLED' AND EXISTS (
             SELECT 1 FROM scans s
              -- work-ok: FULFILLED only; no swap writes that state
              WHERE s.serial = u.serial AND s.accepted = 1 AND s.to_state = 'FULFILLED'
                AND (s.scanned_at::timestamptz AT TIME ZONE 'America/New_York')::date
                  = (now() AT TIME ZONE 'America/New_York')::date)) AS "outToday"
         FROM units u WHERE u.returned_at IS NOT NULL${truck}`
    );
  } catch {
    day = undefined;
  }

  return {
    linked: Number(counts?.linked ?? 0),
    total: Number(counts?.total ?? 0),
    inToday: Number(day?.inToday ?? 0),
    outToday: Number(day?.outToday ?? 0),
    onHand,
    onHandValue,
    refunded,
    recovered,
  };
}

/**
 * Has this reference already been used, and is there room for another?
 *
 * A label must be spendable once. Scanning the same tracking number twice and
 * getting two stickers means two machines in the system where one came back —
 * inventory that does not exist, and a refund counted twice against it.
 *
 * Not a flat "once", though: an order id covers **two or three** returns on 3.8%
 * of orders, and a tracking number occasionally covers a multi-item box. Amazon
 * says how many lines a reference has, so that is the allowance — one machine
 * per line it actually names, no more.
 */
export interface RefUsage {
  used: number;
  allowed: number;
  spent: boolean;
  /** The machines already logged against it, so the bench can go and look. */
  serials: string[];
}

export async function refUsage(norm: string, lines: number): Promise<RefUsage> {
  const conn = await db();
  const rows = await conn.all<{ serial: string }>(
    "SELECT serial FROM unit_return_ref WHERE ref_norm = ? AND superseded_at IS NULL",
    [norm]
  );
  const allowed = Math.max(1, lines);
  return { used: rows.length, allowed, spent: rows.length >= allowed, serials: rows.map((r) => r.serial) };
}

export interface ScrappedReturn {
  serial: string;
  model: string;
  itemName: string | null;
  /** Where it went: trash, salvage (sell for parts) or warranty. */
  disposition: string | null;
  scrappedAt: string | null;
  /** What the *customer* said, if the machine carries a reference. */
  customerReason: string | null;
  /** What the bench found — the reason given when it was thrown out. */
  ourReason: string | null;
  /** Who threw it out: a person, or the station that did. */
  scrappedBy: string | null;
  scrappedByStation: boolean;
  refunded: number;
}

/**
 * Returns that were scrapped, and the two separate facts about each.
 *
 * **What the customer said and what we found are different things.** A box can
 * arrive marked "defective" and work perfectly; another can arrive marked
 * "didn't want it" and be dead. The customer's reason comes from Amazon and is
 * theirs; the scrapping is the processor's verdict at the bench. Showing one as
 * though it explained the other would quietly turn a claim into a finding.
 *
 * So both are listed, side by side, and neither is inferred from the other. A
 * machine with no reference simply has no customer reason — that is honest, not
 * a gap to fill.
 */
export async function scrappedReturns(limit = 100, shipmentId?: number): Promise<ScrappedReturn[]> {
  const conn = await db();
  try {
    return await conn.all<ScrappedReturn>(
      `SELECT u.serial, u.model_number AS model, c.item_name AS "itemName",
              u.disposition, u.returned_at AS "scrappedAt",
              /* The scrapping scan, and the two things it knows: why, and who.
                 Newest first, because a machine can be re-scanned and the last
                 verdict is the one that stands. */
              (SELECT tr.label FROM scans sc
                 LEFT JOIN trash_reasons tr ON tr.id = sc.trash_reason_id
                -- work-ok: TRASH only; no swap writes that state
                WHERE sc.serial = u.serial AND sc.to_state = 'TRASH' AND sc.accepted = 1
                ORDER BY sc.scanned_at DESC LIMIT 1) AS "ourReason",
              (SELECT COALESCE(e.name, k.name) FROM scans sc
                 LEFT JOIN employees e ON e.id = sc.employee_id
                 LEFT JOIN kiosks k ON k.id = sc.kiosk_id
                -- work-ok: TRASH only; no swap writes that state
                WHERE sc.serial = u.serial AND sc.to_state = 'TRASH' AND sc.accepted = 1
                ORDER BY sc.scanned_at DESC LIMIT 1) AS "scrappedBy",
              (SELECT sc.kiosk_id IS NOT NULL FROM scans sc
                -- work-ok: TRASH only; no swap writes that state
                WHERE sc.serial = u.serial AND sc.to_state = 'TRASH' AND sc.accepted = 1
                ORDER BY sc.scanned_at DESC LIMIT 1) AS "scrappedByStation",
              (SELECT MIN(NULLIF(TRIM(g."Return_Reason"), ''))
                 FROM amazon."GET_FLAT_FILE_RETURNS_DATA_BY_RETURN_DATE" g
                WHERE UPPER(TRIM(CASE r.ref_type
                        WHEN 'order' THEN g."Order_ID"
                        WHEN 'rma' THEN g."Amazon_RMA_ID"
                        ELSE g."Tracking_ID" END)) = r.ref_norm) AS "customerReason",
              COALESCE((SELECT SUM(CASE WHEN g."Refunded_Amount" ~ '^[0-9]'
                                   THEN g."Refunded_Amount"::numeric ELSE 0 END)
                 FROM amazon."GET_FLAT_FILE_RETURNS_DATA_BY_RETURN_DATE" g
                WHERE UPPER(TRIM(CASE r.ref_type
                        WHEN 'order' THEN g."Order_ID"
                        WHEN 'rma' THEN g."Amazon_RMA_ID"
                        ELSE g."Tracking_ID" END)) = r.ref_norm), 0) AS refunded
         FROM units u
         LEFT JOIN catalog c ON c.model_number = u.model_number
         LEFT JOIN unit_return_ref r ON r.serial = u.serial AND r.superseded_at IS NULL
        WHERE u.returned_at IS NOT NULL AND u.state = 'TRASH'${onTruck(shipmentId)}
        ORDER BY u.returned_at DESC
        LIMIT ${Number(limit)}`
    );
  } catch {
    return [];
  }
}

export interface LedgerReturn {
  serial: string;
  model: string;
  itemName: string | null;
  /** Where the machine is now, and what condition it is in. */
  state: string;
  condition: string | null;
  returnedAt: string | null;
  processedBy: string | null;
  /** When someone actually did the work — not when the box turned up. */
  processedAt: string | null;
  shippedAt: string | null;
  /** Amazon's raw reason code, for `reasonInfo()` to turn into words. */
  reasonCode: string | null;
  /** What the customer was sold — Amazon's condition on the order line. */
  soldAs: string | null;
  refunded: number;
  labelCost: number;
  labelPaidBy: string | null;
  orderId: string | null;
  rmaId: string | null;
}

/**
 * The returns ledger, with the facts a manager actually needs on it.
 *
 * The ledger used to list serial, item, date, who processed it and where it is
 * now — six columns, none of which answer the questions the returns desk is
 * actually holding the machine to decide: **why did it come back, what was it
 * sold as, what condition is it in, and what has been refunded.**
 *
 * All of that already existed. `factsForRef` had been reading it since the
 * bench scanner was built, and the scrapped-on-arrival table has shown the
 * customer's reason and the refund for months. It simply was never joined onto
 * the ledger, so the one screen a manager opens to work through returns was the
 * one screen without the answers.
 *
 * Two things stay deliberately separate, as they are on the scrapped table:
 *
 * - **What the customer said is not what we found.** A box marked "defective"
 *   can work perfectly. The reason is theirs; the state is our verdict.
 * - **What it was sold as is not what it is now.** A sealed machine that comes
 *   back opened is not new any more — but knowing it went out sealed tells the
 *   bench whether the seals should still be on before they open the box.
 *
 * A machine with no reference simply has no reason and no refund. That is
 * honest; 99 of 105 carry one, and the six that do not are not a gap to fill in
 * with a guess.
 *
 * Postgres only — it reads the Amazon schema, which the local sandbox has no
 * copy of. Falls back to an empty list rather than taking the page down.
 */
export async function ledgerReturns(limit = 500, shipmentId?: number): Promise<LedgerReturn[]> {
  const conn = await db();
  /* **Aggregate once, join once.**
   *
   * This used to run seven correlated subqueries per row against the Amazon
   * returns export, plus an eighth into OrderItems. With 172 returns on the
   * book that is about 1,400 scans of a table that has no index usable here —
   * the match is `UPPER(TRIM(CASE ...))` across three different columns, so
   * there is nothing for an index to sit on. Measured on production it took
   * **5.8 seconds**, and it was the whole reason the Returns tab took seven
   * seconds to open. The same query written this way answers in **118ms**,
   * with byte-identical results: 172 rows, 165 reasons, $10,484.86 refunded.
   *
   * The shape is the fix. `amz` walks the export three times, once per key it
   * can legitimately be matched on, and groups as it goes; `ref_type` then
   * picks the right one at join time instead of a CASE inside a per-row scan.
   * `work` does the same for the scan history: one grouped pass rather than
   * three subqueries per serial. */
  try {
    return await conn.all<LedgerReturn>(
      `WITH ref AS (
         SELECT r.serial, r.ref_type, r.ref_norm
           FROM unit_return_ref r WHERE r.superseded_at IS NULL
       ),
       amz AS (
         SELECT UPPER(TRIM(g."Order_ID")) AS k, 'order'::text AS kind,
                MIN(NULLIF(TRIM(g."Return_Reason"), '')) AS reason,
                MIN(NULLIF(TRIM(g."Order_ID"), '')) AS order_id,
                MIN(NULLIF(TRIM(g."Amazon_RMA_ID"), '')) AS rma_id,
                MIN(NULLIF(TRIM(g."Label_to_be_paid_by"), '')) AS label_by,
                SUM(CASE WHEN g."Refunded_Amount" ~ '^[0-9]' THEN g."Refunded_Amount"::numeric ELSE 0 END) AS refunded,
                SUM(CASE WHEN g."Label_cost" ~ '^[0-9]' THEN g."Label_cost"::numeric ELSE 0 END) AS label_cost
           FROM amazon."GET_FLAT_FILE_RETURNS_DATA_BY_RETURN_DATE" g GROUP BY 1
         UNION ALL
         SELECT UPPER(TRIM(g."Amazon_RMA_ID")), 'rma',
                MIN(NULLIF(TRIM(g."Return_Reason"), '')), MIN(NULLIF(TRIM(g."Order_ID"), '')),
                MIN(NULLIF(TRIM(g."Amazon_RMA_ID"), '')), MIN(NULLIF(TRIM(g."Label_to_be_paid_by"), '')),
                SUM(CASE WHEN g."Refunded_Amount" ~ '^[0-9]' THEN g."Refunded_Amount"::numeric ELSE 0 END),
                SUM(CASE WHEN g."Label_cost" ~ '^[0-9]' THEN g."Label_cost"::numeric ELSE 0 END)
           FROM amazon."GET_FLAT_FILE_RETURNS_DATA_BY_RETURN_DATE" g GROUP BY 1
         UNION ALL
         SELECT UPPER(TRIM(g."Tracking_ID")), 'tracking',
                MIN(NULLIF(TRIM(g."Return_Reason"), '')), MIN(NULLIF(TRIM(g."Order_ID"), '')),
                MIN(NULLIF(TRIM(g."Amazon_RMA_ID"), '')), MIN(NULLIF(TRIM(g."Label_to_be_paid_by"), '')),
                SUM(CASE WHEN g."Refunded_Amount" ~ '^[0-9]' THEN g."Refunded_Amount"::numeric ELSE 0 END),
                SUM(CASE WHEN g."Label_cost" ~ '^[0-9]' THEN g."Label_cost"::numeric ELSE 0 END)
           FROM amazon."GET_FLAT_FILE_RETURNS_DATA_BY_RETURN_DATE" g GROUP BY 1
       ),
       /* What it went out as, reached through the return's own ASIN so it is
          the line the customer actually bought rather than a guess from the
          model. Same three keys, same reason. */
       sold AS (
         SELECT UPPER(TRIM(g2."Order_ID")) AS k, 'order'::text AS kind, MIN(oi."ConditionId") AS sold_as
           FROM amazon."GET_FLAT_FILE_RETURNS_DATA_BY_RETURN_DATE" g2
           JOIN amazon."OrderItems" oi ON oi."AmazonOrderId" = TRIM(g2."Order_ID")
                                      AND TRIM(oi."ASIN") = TRIM(g2."ASIN")
          GROUP BY 1
         UNION ALL
         SELECT UPPER(TRIM(g2."Amazon_RMA_ID")), 'rma', MIN(oi."ConditionId")
           FROM amazon."GET_FLAT_FILE_RETURNS_DATA_BY_RETURN_DATE" g2
           JOIN amazon."OrderItems" oi ON oi."AmazonOrderId" = TRIM(g2."Order_ID")
                                      AND TRIM(oi."ASIN") = TRIM(g2."ASIN")
          GROUP BY 1
         UNION ALL
         SELECT UPPER(TRIM(g2."Tracking_ID")), 'tracking', MIN(oi."ConditionId")
           FROM amazon."GET_FLAT_FILE_RETURNS_DATA_BY_RETURN_DATE" g2
           JOIN amazon."OrderItems" oi ON oi."AmazonOrderId" = TRIM(g2."Order_ID")
                                      AND TRIM(oi."ASIN") = TRIM(g2."ASIN")
          GROUP BY 1
       ),
       /* One pass over the scans of returned machines.
          Greater-or-equal, not greater: booking a return in and shelving it
          happen in one transaction off a single nowIso(), so returned_at and
          the assessment scan are equal to the millisecond and a strict > drops
          the very scan that did the work. TRASH counts as assessed, because
          deciding a returned machine is scrap IS the assessment.
          work-ok: the FULFILLED half is a shipment, not a credited stage, and
          the assessment half filters bookkeeping = 0. */
       work AS (
         SELECT s.serial,
                MIN(s.scanned_at) FILTER (
                  WHERE s.bookkeeping = 0
                    AND s.to_state IN ('REPAIRED','CLEANED','NEW','TRASH')) AS processed_at,
                MAX(s.scanned_at) FILTER (WHERE s.to_state = 'FULFILLED') AS shipped_at,
                /* A station is a worker too: the returns bench IS a kiosk, and
                   46 returns were assessed with only a kiosk_id. Take the
                   earliest assessment that carries either name — not simply the
                   earliest assessment, which may carry neither. */
                (ARRAY_AGG(COALESCE(e.name, k.name) ORDER BY s.scanned_at)
                   FILTER (
                     WHERE s.bookkeeping = 0
                       AND s.to_state IN ('REPAIRED','CLEANED','NEW','TRASH')
                       AND COALESCE(e.name, k.name) IS NOT NULL))[1] AS processed_by
           FROM scans s
           JOIN units u2 ON u2.serial = s.serial
           LEFT JOIN employees e ON e.id = s.employee_id
           LEFT JOIN kiosks k ON k.id = s.kiosk_id
          WHERE s.accepted = 1 -- work-ok: one machine's own history; the two
                               -- credited facts filter bookkeeping = 0 in their
                               -- own FILTER clauses above, and the third is a
                               -- shipment rather than a stage anyone is paid for
            AND u2.returned_at IS NOT NULL
            AND s.scanned_at >= u2.returned_at
          GROUP BY s.serial
       )
       SELECT u.serial, u.model_number AS model, c.item_name AS "itemName",
              u.state, u.condition, u.returned_at AS "returnedAt",
              w.processed_by AS "processedBy",
              w.processed_at AS "processedAt",
              w.shipped_at AS "shippedAt",
              a.reason AS "reasonCode",
              a.order_id AS "orderId",
              a.rma_id AS "rmaId",
              a.label_by AS "labelPaidBy",
              COALESCE(a.refunded, 0) AS refunded,
              COALESCE(a.label_cost, 0) AS "labelCost",
              sd.sold_as AS "soldAs"
         FROM units u
         LEFT JOIN catalog c ON c.model_number = u.model_number
         LEFT JOIN ref r ON r.serial = u.serial
         LEFT JOIN amz a ON a.k = r.ref_norm AND a.kind = r.ref_type
         LEFT JOIN sold sd ON sd.k = r.ref_norm AND sd.kind = r.ref_type
         LEFT JOIN work w ON w.serial = u.serial
        WHERE u.returned_at IS NOT NULL${onTruck(shipmentId)}
        ORDER BY u.returned_at DESC
        LIMIT ${Math.max(1, Math.floor(limit))}`
    );
  } catch {
    return [];
  }
}

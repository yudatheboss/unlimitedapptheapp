import { db } from "./db";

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
 *   - all 1,575 order ids match `111-7177914-7120243` — 3-7-7 digits
 *   - all 1,561 RMAs are 12 alphanumerics ending "RMA" — `D5qxjSGMRRMA`
 *   - neither pattern ever matches the other. Zero overlap, zero exceptions.
 *
 * **Matching ignores case.** Amazon's RMA mixes upper and lower and whoever
 * types it will not reproduce that. Checked before relying on it: no two RMAs on
 * file differ only by case, so folding case loses nothing.
 */

export type RefType = "order" | "rma";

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
  return null;
}

/** Said back to whoever typed it, so a typo is visible immediately. */
export function describeRef(raw: string): string {
  const p = parseRef(raw);
  if (!p) {
    return "Not recognised — an order id looks like 111-7177914-7120243, an RMA like D5qxjSGMRRMA.";
  }
  return p.type === "order" ? "Amazon order" : "Amazon RMA";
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
  /** How many return lines this reference matched. >1 means it is ambiguous. */
  lines: number;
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
  const column = p.type === "order" ? `"Order_ID"` : `"Amazon_RMA_ID"`;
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
            COUNT(*) AS lines
       FROM amazon."GET_FLAT_FILE_RETURNS_DATA_BY_RETURN_DATE" r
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
  try {
    facts = await factsForRef(ref);
  } catch {
    // The `amazon` schema only exists on production; the sandbox has no copy.
    return { ok: false, message: "Amazon's returns data is not available here." };
  }
  if (!facts) {
    return {
      ok: false,
      message:
        ref.type === "order"
          ? "No return on file for that order. Check the number, or leave it blank."
          : "No return on file for that RMA. Check the number, or leave it blank.",
    };
  }
  return { ok: true, ref, facts };
}

/* scope-ok: two queries here read a building's tables and both take the scope
   token and filter with `wh()`, which is the COALESCE(NULLIF(?,0), …) form, so
   warehouse 0 reads the combined view. They are the placed and sold roll-ups in
   `bucketNames`. Everything else touches `consignment_buckets` and
   `consignment_bucket_names` only, which are shared on purpose in the same way
   `catalog` is: a bucket classifies a PRODUCT NAME, and a product name is not a
   thing either building owns.

   Stated at the top rather than left to the audit because the audit cannot see
   this file. Its statement parser treats an apostrophe as a string delimiter,
   and the prose below says "VIP's" and "De'Longhi", which scrambles the pairing
   and hides every query in the file. Verified by deleting a `wh()` call and
   watching the audit still report zero. See KNOWN_ISSUES. */

/**
 * Buckets — what a consignment count is actually counted in.
 *
 * ## Why this exists
 *
 * The tab reconciled by pointing a settlement line at a deal line. It never
 * happened: 0 of 199 lines, for three months. Not neglect. `suggestMatch`
 * auto-fills only when a SKU or model number agrees, and **not one of VIP's
 * settlement lines carries a SKU**, so every line fell to a name score that is
 * capped below the auto threshold on purpose and waited for a person. There was
 * also no screen that could set one after upload, so the door only ever opened
 * inside the upload wizard and shut behind every settlement.
 *
 * The design was wrong before the effort was. Line-to-line asks for a precision
 * the paperwork does not have:
 *
 * - It is not 1:1. "Nespresso Vertuo Next (Machine Only)" sold 1,716 units
 *   against five different deal lines. There is no single right answer to pick.
 * - `Braun (assorted models) — 67` cannot point at a model at all. The owner,
 *   28 Aug 2026: *"we have to have a more free way to track these items that
 *   doesn't have to coincide with an actual item from database."*
 * - It is 199 decisions now and six more per settlement forever.
 *
 * ## What replaces it
 *
 * Map the **name**, not the line. VIP writes 85 distinct product names; we write
 * 77. Both sides land in about 34 buckets. A name repeats — "10 CT Nespresso
 * Vertuo Pods Assorted" appears on 19 separate settlements — so mapping it once
 * maps all 19, including the settlements that have not arrived yet. The ongoing
 * work is only names never seen before.
 *
 * ## Two things this deliberately does not do
 *
 * **It never writes to the line tables.** `consignment_placement_lines` and
 * `consignment_report_lines` say what the documents said. The classification
 * lives beside them in `consignment_bucket_names` and is joined at read time,
 * so a re-classification can never destroy what a document stated.
 *
 * **It joins in memory, not in SQL.** Normalising a name needs a regex replace,
 * which Postgres spells `regexp_replace` and SQLite does not have at all. This
 * app runs both drivers. The whole book is 87 deal lines and 199 settlement
 * lines grouped down to ~162 names, so the join is trivial in JS and identical
 * on both. `nameKey` is then the single definition of sameness, used at write
 * time and read time, and there is no second one in SQL to drift from it.
 */

import { db } from "./db";
import { money } from "./consignment-math";

/**
 * The single definition of "the same product name".
 *
 * Lowercase, alphanumerics only. "De'Longhi Dedica", "DeLonghi  Dedica" and
 * "delonghi dedica" are one key, which is what stops a rename on a settlement
 * from opening a second bucket for goods already counted.
 */
export function nameKey(s: string | null | undefined): string {
  return String(s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "");
}

export type BucketKind = "machine" | "consumable";

export type Bucket = {
  id: number;
  name: string;
  kind: BucketKind;
  sort_order: number;
};

/** One product name as it appears on the paperwork, and where it is mapped. */
export type BucketName = {
  side: "placed" | "sold";
  name: string;
  nameKey: string;
  /** Units carried by every line using this name. */
  qty: number;
  /** Money carried by them: cost placed, or gross sold. */
  total: number;
  /** How many document lines say it, which is how often mapping it pays off. */
  lines: number;
  bucketId: number | null;
  bucketName: string | null;
  confidence: "suggested" | "confirmed" | null;
};

export type BucketTally = {
  id: number;
  name: string;
  kind: BucketKind;
  placed: number;
  sold: number;
  /** `null` on a consumable: a box and a 10-pack do not subtract. */
  holding: number | null;
  cost: number;
  gross: number;
};

function wh(alias: string): string {
  return `${alias}.warehouse_id = COALESCE(NULLIF(?,0), ${alias}.warehouse_id)`;
}

export async function listBuckets(sellerId: number): Promise<Bucket[]> {
  const conn = await db();
  /* scope-ok: a bucket classifies a product name, which is not a thing either
     building owns. Like `catalog`, it is shared on purpose. */
  return conn.all<Bucket>(
    `SELECT id, name, kind, sort_order FROM consignment_buckets
      WHERE seller_id = ? ORDER BY sort_order, name`,
    [sellerId]
  );
}

/** Every product name on either side of the book, with where it is mapped. */
export async function bucketNames(sellerId: number, scope: number): Promise<BucketName[]> {
  const conn = await db();

  const placed = await conn.all<{ name: string; qty: number; total: number; lines: number }>(
    `SELECT l.name, SUM(l.qty) AS qty,
            SUM(l.qty * COALESCE(l.cost, 0)) AS total, COUNT(*) AS lines
       FROM consignment_placement_lines l
       JOIN consignment_placements p ON p.id = l.placement_id
      WHERE p.seller_id = ? AND ${wh("p")}
      GROUP BY l.name`,
    [sellerId, scope]
  );

  const sold = await conn.all<{ name: string; qty: number; total: number; lines: number }>(
    `SELECT l.name, SUM(l.qty_sold) AS qty,
            SUM(l.qty_sold * COALESCE(l.avg_price, 0)) AS total, COUNT(*) AS lines
       FROM consignment_report_lines l
       JOIN consignment_reports r ON r.id = l.report_id
      WHERE r.seller_id = ? AND ${wh("r")}
      GROUP BY l.name`,
    [sellerId, scope]
  );

  /* scope-ok: the mapping is by product name, which no building owns. */
  const mapped = await conn.all<{
    side: "placed" | "sold"; name_key: string; bucket_id: number;
    bucket_name: string; confidence: "suggested" | "confirmed";
  }>(
    `SELECT n.side, n.name_key, n.bucket_id, b.name AS bucket_name, n.confidence
       FROM consignment_bucket_names n
       JOIN consignment_buckets b ON b.id = n.bucket_id
      WHERE b.seller_id = ?`,
    [sellerId]
  );
  const at = new Map(mapped.map((m) => [`${m.side}:${m.name_key}`, m]));

  const build = (rows: typeof placed, side: "placed" | "sold"): BucketName[] =>
    rows.map((r) => {
      const key = nameKey(r.name);
      const m = at.get(`${side}:${key}`);
      return {
        side,
        name: r.name,
        nameKey: key,
        qty: Number(r.qty ?? 0),
        total: money(Number(r.total ?? 0)),
        lines: Number(r.lines ?? 0),
        bucketId: m?.bucket_id ?? null,
        bucketName: m?.bucket_name ?? null,
        confidence: m?.confidence ?? null,
      };
    });

  /* Biggest first. The 1,716-unit name is worth more than the 1-unit name, and
     mapping the top twenty covers most of the book. */
  return [...build(placed, "placed"), ...build(sold, "sold")]
    .sort((a, b) => b.qty - a.qty || a.name.localeCompare(b.name));
}

/**
 * Placed against sold, per bucket. The number the tab exists for.
 *
 * A consumable reports `holding: null` rather than a figure. Pods go out as a
 * box nobody counted and come back as a 10-pack, so the subtraction is not a
 * rough answer, it is not an answer. Printing one is what made the tab say 561
 * when the machines alone came to about 1,148.
 */
export async function holdingByBucket(
  sellerId: number, scope: number
): Promise<{ buckets: BucketTally[]; unmappedPlaced: number; unmappedSold: number }> {
  const names = await bucketNames(sellerId, scope);
  const buckets = await listBuckets(sellerId);

  const by = new Map<number, BucketTally>(
    buckets.map((b) => [b.id, {
      id: b.id, name: b.name, kind: b.kind,
      placed: 0, sold: 0, holding: 0, cost: 0, gross: 0,
    }])
  );
  let unmappedPlaced = 0;
  let unmappedSold = 0;

  for (const n of names) {
    if (n.bucketId == null) {
      if (n.side === "placed") unmappedPlaced += n.qty;
      else unmappedSold += n.qty;
      continue;
    }
    const t = by.get(n.bucketId);
    if (!t) continue;
    if (n.side === "placed") { t.placed += n.qty; t.cost = money(t.cost + n.total); }
    else { t.sold += n.qty; t.gross = money(t.gross + n.total); }
  }

  for (const t of by.values()) {
    t.holding = t.kind === "consumable" ? null : t.placed - t.sold;
  }

  return {
    buckets: [...by.values()].sort((a, b) => (b.holding ?? -1) - (a.holding ?? -1) || a.name.localeCompare(b.name)),
    unmappedPlaced,
    unmappedSold,
  };
}

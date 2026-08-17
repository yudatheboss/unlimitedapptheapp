/* scope-ok: a whole-database health check. It is meant to look everywhere —
   narrowing it to one building would hide exactly the rows it exists to find. */
import { db } from "./db";

/**
 * Is the Amazon data still arriving, and is it still complete?
 *
 * Everything financial now rests on data Airbyte pushes into the `amazon`
 * schema. If that stops, no page breaks and no error appears — the numbers
 * simply stop moving, and a stale figure reads exactly like a true one. That is
 * the worst kind of failure: silent, and trusted.
 *
 * These checks exist so a sync that quietly died shows up as a banner rather
 * than as a slow drift nobody noticed for a fortnight.
 */

/** Sync runs every 6 hours; past this we say so. Two missed runs, plus slack. */
const STALE_AFTER_HOURS = 14;

export interface DataHealth {
  /** Hours since Airbyte last wrote anything. Null if it never has. */
  hoursSinceSync: number | null;
  stale: boolean;
  /** Listings selling on Amazon that we cannot resolve to one of our models. */
  unmappedListings: number;
  /** Order lines behind those listings — the size of the blind spot. */
  unmappedOrderLines: number;
  /** Machines whose `condition` the matcher does not understand. */
  unknownConditions: string[];
}

export async function dataHealth(): Promise<DataHealth> {
  const conn = await db();

  const sync = await conn.get<{ hours: number | null }>(
    `SELECT ROUND(EXTRACT(EPOCH FROM (NOW() - MAX("_airbyte_extracted_at")))/3600, 1) AS hours
       FROM amazon."Orders"`
  );
  const hoursSinceSync = sync?.hours === null || sync?.hours === undefined ? null : Number(sync.hours);

  // A listing Amazon is selling that we have never mapped. Machines of that
  // model can never link, and nothing else would ever say so. Scoped to recent
  // orders — the long tail of dead listings is not a live problem.
  const unmapped = await conn.get<{ listings: number; lines: number }>(
    `SELECT COUNT(DISTINCT i."ASIN") AS listings, COUNT(*) AS lines
       FROM amazon."OrderItems" i
       JOIN amazon."Orders" o ON o."AmazonOrderId" = i."AmazonOrderId"
       LEFT JOIN platform_map pm
         ON pm.external_id = i."ASIN" AND pm.platform = 'amazon'
      WHERE pm.external_id IS NULL
        AND o."PurchaseDate" > NOW() - INTERVAL '60 days'`
  );

  // The matcher buckets on 'NEW' and 'REFURBISHED'. A third value would match
  // nothing and link nothing, silently, so it is worth naming out loud.
  const conditions = await conn.all<{ condition: string }>(
    `SELECT DISTINCT condition FROM units
      WHERE condition IS NOT NULL AND condition NOT IN ('NEW','REFURBISHED')`
  );

  return {
    hoursSinceSync,
    stale: hoursSinceSync === null || hoursSinceSync > STALE_AFTER_HOURS,
    unmappedListings: Number(unmapped?.listings ?? 0),
    unmappedOrderLines: Number(unmapped?.lines ?? 0),
    unknownConditions: conditions.map((c) => c.condition),
  };
}

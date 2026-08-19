import { db, localDay } from "./db";
import { notQrCoded } from "./work";
import type { Station } from "./types";

/**
 * The dashboard's figures, counted by the database.
 *
 * The page used to pull every accepted scan in the range — eight thousand rows
 * for thirty days — and add them up in JavaScript. The database answers in three
 * milliseconds; the second you waited was the rows travelling. These return
 * about forty rows between them and say exactly the same thing.
 *
 * **Each function here mirrors one in `metrics.ts` and must keep agreeing with
 * it.** The originals are still used by other pages and are the reference: if the
 * two ever disagree, the one here is wrong. `scripts/verify-dashboard.mjs` runs
 * both over a finished window and compares them figure by figure.
 */

const BREAK_MS = 60 * 60 * 1000;

/**
 * Counts by stage — the tiles across the top.
 *
 * **QR coding is excluded from every stage and counted on its own.** A machine
 * QR coded as already-repaired lands on REPAIRED exactly like a tester's scan,
 * so "Units tested" was counting label-printing as bench work. `from_state` is
 * what separates them: only QR coding writes an origin there.
 */
export async function stageCounts(warehouseId: number, start: string, end: string) {
  const conn = await db();
  const rows = await conn.all<{ to_state: string; n: number }>(
    `SELECT s.to_state, COUNT(*) AS n
       FROM scans s JOIN units u ON u.serial = s.serial
      WHERE s.scanned_at >= ? AND s.scanned_at < ? AND s.accepted = 1 AND s.bookkeeping = 0
        AND u.warehouse_id = COALESCE(NULLIF(?,0), u.warehouse_id)
        AND ${notQrCoded("s")}
        AND s.to_state IN ('REPAIRED','CLEANED','NEW','FULFILLED','TRASH')
      GROUP BY s.to_state`,
    [start, end, warehouseId]
  );
  const byStage: Record<string, number> = { REPAIRED: 0, CLEANED: 0, NEW: 0, FULFILLED: 0, TRASH: 0, QR_CODED: 0 };
  for (const r of rows) byStage[r.to_state] = Number(r.n);
  const ci = await conn.all<{ n: number }>(
    `SELECT COUNT(*) AS n
       FROM scans s JOIN units u ON u.serial = s.serial
      WHERE s.scanned_at >= ? AND s.scanned_at < ? AND s.accepted = 1 AND s.bookkeeping = 0
        AND u.warehouse_id = COALESCE(NULLIF(?,0), u.warehouse_id)
        AND NOT (${notQrCoded("s")})`,
    [start, end, warehouseId]
  );
  byStage.QR_CODED = Number(ci[0]?.n ?? 0);
  return byStage;
}

/**
 * How long between one machine and the next, per stage.
 *
 * The gap is measured within **one worker, one stage, one day** — the same
 * grouping the JavaScript uses — and anything over an hour is a break rather
 * than work, so it is left out. `LAG` walks each worker's day in order, which is
 * what the sort-and-subtract loop was doing by hand.
 */
export async function paceByStage(warehouseId: number, start: string, end: string) {
  const conn = await db();
  const rows = await conn.all<{ to_state: string; avg_ms: number; n: number }>(
    `WITH ordered AS (
       SELECT s.to_state, s.employee_id, ${localDay("s.scanned_at")} AS day,
              s.scanned_at,
              LAG(s.scanned_at) OVER (
                PARTITION BY s.to_state, s.employee_id, ${localDay("s.scanned_at")}
                ORDER BY s.scanned_at
              ) AS prev
         FROM scans s JOIN units u ON u.serial = s.serial
        WHERE s.scanned_at >= ? AND s.scanned_at < ? AND s.accepted = 1 AND s.bookkeeping = 0
          AND u.warehouse_id = COALESCE(NULLIF(?,0), u.warehouse_id)
          AND ${notQrCoded("s")}
          AND s.to_state IN ('REPAIRED','CLEANED','NEW','FULFILLED')
     )
     SELECT to_state,
            AVG(EXTRACT(EPOCH FROM (scanned_at::timestamptz - prev::timestamptz)) * 1000) AS avg_ms,
            COUNT(*) AS n
       FROM ordered
      WHERE prev IS NOT NULL
        AND EXTRACT(EPOCH FROM (scanned_at::timestamptz - prev::timestamptz)) * 1000 > 0
        AND EXTRACT(EPOCH FROM (scanned_at::timestamptz - prev::timestamptz)) * 1000 <= ${BREAK_MS}
      GROUP BY to_state`,
    [start, end, warehouseId]
  );
  const get = (s: string) => rows.find((r) => r.to_state === s);
  const repair = get("REPAIRED"), clean = get("CLEANED"), ship = get("FULFILLED");
  return {
    repairMs: repair ? Number(repair.avg_ms) : NaN,
    cleanMs: clean ? Number(clean.avg_ms) : NaN,
    shipMs: ship ? Number(ship.avg_ms) : NaN,
    samples: {
      repair: repair ? Number(repair.n) : 0,
      clean: clean ? Number(clean.n) : 0,
      ship: ship ? Number(ship.n) : 0,
    },
  };
}

export type ScanGroup = {
  employee_id: number;
  name: string;
  employee_station: Station | null;
  /** Needed so the station rules can tell QR coding from bench work. */
  from_state: string | null;
  to_state: string;
  units: number;
};

/**
 * Scans grouped by worker and move — the leaderboard's raw material.
 *
 * **The station rules stay in `metrics.ts` and are NOT rewritten here.** They are
 * subtle and were each bought with a bug: a scrapped machine counts for nobody,
 * because cleaners scrap things too and mapping TRASH to "tester" made a
 * cleaner's losses read as repair work. "New in box" credits the worker's own
 * station rather than a fixed one, because a cleaner separating forty sealed
 * boxes appeared as forty units of repair. Re-stating that in SQL would mean
 * two copies of a rule that has already been got wrong twice.
 *
 * `from_state` rides along for the same reason: only QR coding ever writes an
 * origin there, and it is the one thing that separates "QR coded this machine"
 * from "tested this machine". Grouping by it costs a handful more rows.
 *
 * So the database only counts. It returns about twenty rows — one per worker per
 * move — and the same code that has always decided which station a scan belongs
 * to runs over those instead of over eight thousand rows.
 */
export async function scanGroups(warehouseId: number, start: string, end: string): Promise<ScanGroup[]> {
  const conn = await db();
  return conn.all<ScanGroup>(
    `SELECT s.employee_id, e.name, e.station AS employee_station, s.from_state, s.to_state, COUNT(*) AS units
       FROM scans s
       JOIN units u ON u.serial = s.serial
       JOIN employees e ON e.id = s.employee_id AND e.role = 'worker'
      WHERE s.scanned_at >= ? AND s.scanned_at < ? AND s.accepted = 1 AND s.bookkeeping = 0
        AND u.warehouse_id = COALESCE(NULLIF(?,0), u.warehouse_id)
        AND s.to_state IS NOT NULL AND s.to_state <> 'BUYER'
      GROUP BY s.employee_id, e.name, e.station, s.from_state, s.to_state`,
    [start, end, warehouseId]
  );
}

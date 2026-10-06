import { db, localDay } from "./db";
import { clockedHoursByDay } from "./timeclock";
import { dayKey, etDayStart, etDayStartOf, etMinutesOfDay, etToday, shiftYmd, etHourOfDay } from "./format";
import type { Employee, Scan, Station } from "./types";
import { isQrCoded } from "./work";
import { onTruck } from "./return-refs";

/* Every function here that reads a building's data takes `warehouseId` as its
   FIRST argument, and it is required, not optional.

   It used to be optional and trailing. That meant a page could call it without a
   building and get both warehouses back, which is exactly what happened: New York
   showed Florida's trucks, Florida's scrapped machines and Florida's scan log,
   while an audit that only read the SQL reported everything scoped. A parameter
   nobody has to pass is a parameter somebody will not pass.

   Required and first, the compiler refuses to build until every caller says which
   building it means. */

/** Everything on the dashboard is a view over the scans table. */

/* `message` is deliberately absent. It is the long free-text column and nothing
   built on these rows has ever read it, so it is not fetched — and the type says
   so, rather than handing back a null that looks like an empty note. Anything
   that needs it should ask for it by serial. */
export interface ScanJoined extends Omit<Scan, "message"> {
  employee_name: string | null;
  /** Set when a station did it instead of a person. */
  kiosk_name: string | null;
  employee_station: Station | null;
  employee_role: string | null;
  item_name: string | null;
  avg_price: number | null;
  source_id: number | null;
  source_name: string | null;
  track: string | null;
  trash_reason: string | null;
}

export async function scansInRange(warehouseId: number, start: string, end: string, acceptedOnly = true): Promise<ScanJoined[]> {
  const conn = await db();

  /* The joined text is fetched once, not once per row.

     This used to be a six-way join returning every scan with its worker's name,
     the model's item name, the batch name and the scrap reason written out in
     full — the same few hundred strings repeated across eight thousand rows.
     There are 8 workers, 1 station, ~264 models, ~600 batches and 7 scrap
     reasons, so they are read as five small lists and attached here. The shape
     handed back is the one every caller already expects.

     **These run one after another, deliberately.** Running them alongside the
     scan query put six queries on a connection pool of five — and the dashboard
     then wrapped the whole thing in a `Promise.all` of its own, so the outer
     queries sat holding connections while waiting for inner ones that could
     never get one. The page hung forever instead of being slow, which is what a
     deadlock looks like from the outside. Sequential costs about eighty
     milliseconds and cannot deadlock. */
  const rows = await conn.all<{
    id: number; serial: string; model_number: string | null; employee_id: number | null;
    kiosk_id: number | null; scanned_at: string; from_state: string | null; to_state: string | null;
    accepted: number; trash_reason_id: number | null;
    sold_price: number | null; source_id: number | null; track: string | null;
  }>(
    /* LEFT JOIN on units. An inner join here hid every scan a station made from
       the whole dashboard — a station has no employee id — so machines the kiosk
       checked in were simply not counted as handled. LESSONS #23. */
    `SELECT s.id, s.serial, s.model_number, s.employee_id, s.kiosk_id, s.scanned_at,
            s.from_state, s.to_state, s.accepted, s.trash_reason_id,
            u.sold_price, u.source_id, u.track
       FROM scans s
       LEFT JOIN units u ON u.serial = s.serial
      WHERE s.scanned_at >= ? AND s.scanned_at < ? ${acceptedOnly ? "AND s.accepted = 1 AND s.bookkeeping = 0" : ""}
        AND u.warehouse_id = COALESCE(NULLIF(?,0), u.warehouse_id)
      ORDER BY s.scanned_at DESC`,
    [start, end, warehouseId]
  );

  const people = await conn.all<{ id: number; name: string; station: Station | null; role: string }>(
    "SELECT id, name, station, role FROM employees"
  );
  const kiosks = await conn.all<{ id: number; name: string }>("SELECT id, name FROM kiosks");
  const models = await conn.all<{ model_number: string; item_name: string | null; avg_price: number | null }>(
    "SELECT model_number, item_name, avg_price FROM catalog"
  );
  const sources = await conn.all<{ id: number; name: string }>("SELECT id, name FROM sources");
  const reasons = await conn.all<{ id: number; label: string }>("SELECT id, label FROM trash_reasons");

  const person = new Map(people.map((e) => [e.id, e]));
  const station = new Map(kiosks.map((k) => [k.id, k.name]));
  const model = new Map(models.map((m) => [m.model_number, m]));
  const batch = new Map(sources.map((x) => [x.id, x.name]));
  const reason = new Map(reasons.map((r) => [r.id, r.label]));

  return rows.map((r) => {
    const e = r.employee_id != null ? person.get(r.employee_id) : undefined;
    const m = r.model_number != null ? model.get(r.model_number) : undefined;
    return {
      ...r,
      employee_name: e?.name ?? null,
      employee_station: e?.station ?? null,
      /* Null for a station, which is how the per-person figures know to skip it. */
      employee_role: e?.role ?? null,
      kiosk_name: r.kiosk_id != null ? station.get(r.kiosk_id) ?? null : null,
      item_name: m?.item_name ?? null,
      /* What the machine actually sold for, falling back to the model's average —
         the same COALESCE the join did. */
      avg_price: r.sold_price ?? m?.avg_price ?? null,
      source_name: r.source_id != null ? batch.get(r.source_id) ?? null : null,
      trash_reason: r.trash_reason_id != null ? reason.get(r.trash_reason_id) ?? null : null,
    } as ScanJoined;
  });
}

/** Items processed: counts of accepted scans by stage, total and per model name. */
export function itemsProcessed(scans: ScanJoined[]) {
  const stages = ["REPAIRED", "CLEANED", "NEW", "FULFILLED", "TRASH"] as const;
  const byStage: Record<string, number> = { REPAIRED: 0, CLEANED: 0, NEW: 0, FULFILLED: 0, TRASH: 0, QR_CODED: 0 };
  const perModel = new Map<string, { itemName: string; model: string; REPAIRED: number; CLEANED: number; NEW: number; FULFILLED: number; TRASH: number }>();
  for (const s of scans) {
    /* Mirrors `stageCounts`. Both sides must agree or `verify-dashboard` fails,
       which is the point of having two implementations. */
    if (isQrCoded(s.from_state)) { byStage.QR_CODED += 1; continue; }
    if (!s.to_state || !stages.includes(s.to_state as (typeof stages)[number])) continue;
    byStage[s.to_state] += 1;
    const key = s.model_number ?? "?";
    if (!perModel.has(key)) {
      perModel.set(key, { itemName: s.item_name ?? key, model: key, REPAIRED: 0, CLEANED: 0, NEW: 0, FULFILLED: 0, TRASH: 0 });
    }
    const row = perModel.get(key)! as unknown as Record<string, number>;
    row[s.to_state] = (row[s.to_state] ?? 0) + 1;
  }
  return { byStage, perModel: [...perModel.values()].sort((a, b) => b.FULFILLED - a.FULFILLED) };
}

/**
 * How fast the floor is actually moving: the average gap between one unit and
 * the next at each station.
 *
 * "Ships fifteen products" → the average time between those fifteen shipments.
 * Gaps are measured within one employee's own day, so two people working at
 * once don't make each other look fast, and last night's close doesn't count
 * as this morning's gap.
 *
 * Anything longer than BREAK_MS is a break, not work, and is left out —
 * otherwise one lunch would swamp the average.
 */
const BREAK_MS = 60 * 60 * 1000;

/**
 * The same pace maths as stageAverages, but kept per person as well as for the
 * team — so "average time to clean" can be opened and actually answered:
 * who is fast, who is slow, and how many machines each figure rests on.
 *
 * An average over three gaps is noise, so the sample count travels with every
 * number rather than being hidden.
 */
export interface PaceRow {
  employeeId: number;
  name: string;
  /** Average gap in ms, or NaN when there aren't two scans to measure between. */
  repairMs: number;
  cleanMs: number;
  shipMs: number;
  repairN: number;
  cleanN: number;
  shipN: number;
  /** Units moved at each stage in the window — the volume behind the pace. */
  repairUnits: number;
  cleanUnits: number;
  shipUnits: number;
}

export function paceByPerson(scans: ScanJoined[]): PaceRow[] {
  const STAGES = { REPAIRED: "repair", CLEANED: "clean", FULFILLED: "ship" } as const;
  type Key = keyof typeof STAGES;

  // employee → stage → day → scan times
  const runs = new Map<string, number[]>();
  const names = new Map<number, string>();
  const units = new Map<string, number>();

  for (const s of scans) {
    /* Workers only, and a worker has a name. A station reaches this loop now
       that the join is a LEFT one; it is not a person and has no pace. */
    if (s.employee_role !== "worker" || !s.employee_name || !s.employee_id) continue;
    const st = s.to_state as Key;
    if (!s.to_state || !(st in STAGES)) continue;
    names.set(s.employee_id, s.employee_name);
    const key = `${s.employee_id}|${st}|${dayKey(s.scanned_at)}`;
    if (!runs.has(key)) runs.set(key, []);
    runs.get(key)!.push(+new Date(s.scanned_at));
    const uk = `${s.employee_id}|${st}`;
    units.set(uk, (units.get(uk) ?? 0) + 1);
  }

  const gaps = new Map<string, number[]>();
  for (const [key, times] of runs) {
    const [emp, st] = key.split("|");
    const k = `${emp}|${st}`;
    if (!gaps.has(k)) gaps.set(k, []);
    times.sort((a, b) => a - b);
    for (let i = 1; i < times.length; i++) {
      const gap = times[i] - times[i - 1];
      // A gap longer than BREAK_MS is lunch, not work — same rule as the team
      // average, so the two can be compared without explanation.
      if (gap > 0 && gap <= BREAK_MS) gaps.get(k)!.push(gap);
    }
  }

  const avg = (a: number[] | undefined) =>
    a && a.length ? a.reduce((x, y) => x + y, 0) / a.length : NaN;

  return [...names.entries()]
    .map(([id, name]) => ({
      employeeId: id,
      name,
      repairMs: avg(gaps.get(`${id}|REPAIRED`)),
      cleanMs: avg(gaps.get(`${id}|CLEANED`)),
      shipMs: avg(gaps.get(`${id}|FULFILLED`)),
      repairN: gaps.get(`${id}|REPAIRED`)?.length ?? 0,
      cleanN: gaps.get(`${id}|CLEANED`)?.length ?? 0,
      shipN: gaps.get(`${id}|FULFILLED`)?.length ?? 0,
      repairUnits: units.get(`${id}|REPAIRED`) ?? 0,
      cleanUnits: units.get(`${id}|CLEANED`) ?? 0,
      shipUnits: units.get(`${id}|FULFILLED`) ?? 0,
    }))
    .filter((r) => r.repairUnits + r.cleanUnits + r.shipUnits > 0)
    .sort((a, b) => b.repairUnits + b.cleanUnits + b.shipUnits - (a.repairUnits + a.cleanUnits + a.shipUnits));
}

export function stageAverages(scans: ScanJoined[]) {
  const stages = ["REPAIRED", "CLEANED", "NEW", "FULFILLED"] as const;
  type Stage = (typeof stages)[number];

  // stage → employee → day → the times they scanned
  const runs = new Map<string, number[]>();
  for (const s of scans) {
    /* QR coding is fast and rhythmic; leaving it in made the tester bench look
       twice as quick as it is. Mirrors `paceByStage`. */
    if (isQrCoded(s.from_state)) continue;
    if (!s.to_state || !stages.includes(s.to_state as Stage)) continue;
    const key = `${s.to_state}|${s.employee_id}|${dayKey(s.scanned_at)}`;
    if (!runs.has(key)) runs.set(key, []);
    runs.get(key)!.push(+new Date(s.scanned_at));
  }

  const gaps: Record<Stage, number[]> = { REPAIRED: [], CLEANED: [], NEW: [], FULFILLED: [] };
  for (const [key, times] of runs) {
    const stage = key.split("|")[0] as Stage;
    times.sort((a, b) => a - b);
    for (let i = 1; i < times.length; i++) {
      const gap = times[i] - times[i - 1];
      if (gap > 0 && gap <= BREAK_MS) gaps[stage].push(gap);
    }
  }

  const avg = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : NaN);
  // Repair pace is repair only. Checking sealed boxes in used to be pooled in
  // here, but it is a different activity done at a different speed — and mostly
  // by cleaners — so a burst of mark-new scans seconds apart dragged a
  // technician's real repair pace down to under a minute.
  const repair = gaps.REPAIRED;
  return {
    repairMs: avg(repair),
    cleanMs: avg(gaps.CLEANED),
    shipMs: avg(gaps.FULFILLED),
    samples: {
      repair: repair.length,
      clean: gaps.CLEANED.length,
      ship: gaps.FULFILLED.length,
    },
  };
}

/** Average time from entering Untested to the fulfillment scan. */
export async function avgTimeToShip(scans: ScanJoined[]): Promise<{ ms: number; samples: number }> {
  const conn = await db();
  const diffs: number[] = [];
  for (const s of scans) {
    if (s.to_state !== "FULFILLED") continue;
    const u = await conn.get<{ untested_at: string | null }>(
      "SELECT untested_at FROM units WHERE serial = ?",
      [s.serial]
    );
    if (u?.untested_at) diffs.push(+new Date(s.scanned_at) - +new Date(u.untested_at));
  }
  return { ms: diffs.length ? diffs.reduce((a, b) => a + b, 0) / diffs.length : NaN, samples: diffs.length };
}

export interface LeaderboardRow {
  employeeId: number;
  name: string;
  station: Station;
  units: number;
}

/**
 * Which station a scan was: the move itself says so, not the person's job title.
 *
 * **Trash is deliberately absent, and that is the rule, not an oversight.**
 * Scrapping a machine is a loss, not an accomplishment — it does not belong on a
 * leaderboard and must never be added to one. It is also not a
 * station's production — and cleaners and returns workers trash things too, not
 * only testers. Mapping TRASH to "tester" made a cleaner's trashed units show
 * up as repair work on the leaderboard. Unmapped states are skipped below, so
 * trashes now count toward no station's ranking; they live on the Losses page.
 */
const STATION_OF_MOVE: Record<string, Station> = {
  REPAIRED: "tester",
  CLEANED: "cleaner",
  FULFILLED: "fulfiller",
};

/**
 * Which station a scan counted for.
 *
 * NEW is not in the table above because it is ambiguous: a technician checking
 * in a sealed box and a cleaner marking one new-in-box both produce it, and
 * mark-new is a cleaner-only action. Fixing it to "tester" meant a cleaner who
 * separated 40 sealed boxes out of a batch appeared as 40 units of *repair*
 * work — the same defect the note above says was fixed for TRASH. It is
 * credited to the worker's own station instead.
 *
 * The returns desk is likewise identified by the worker, not by the unit. This
 * used to read the unit's CURRENT track, so logging one return retroactively
 * moved that machine's whole history — the technician's, the cleaner's and the
 * packer's units — out of their columns and into Returns, months after the fact.
 */
function stationOfScan(s: ScanJoined): Station | null {
  /* **QR coding ranks nobody.** It is real work, but it is not the tester's
     bench, and crediting it there is how somebody who spent the morning printing
     labels ended up on the technicians board. */
  if (isQrCoded(s.from_state)) return null;
  if (s.employee_station === "returns") return "returns";
  if (s.to_state === "NEW") return s.employee_station === "cleaner" ? "cleaner" : "tester";
  return STATION_OF_MOVE[s.to_state ?? ""] ?? null;
}

/**
 * Workers ranked within each station by accepted units scanned.
 *
 * Ranked by the work done rather than the person's assigned station, so someone
 * who cleans in the morning and packs in the afternoon appears under both,
 * counted correctly in each.
 */
/**
 * The same ranking, from counts the database has already grouped.
 *
 * `stationOfScan` decides which station a move belongs to, and it is called here
 * exactly as it is below — on one row per worker per move instead of on every
 * scan. The rules live in one place and neither copy can drift from the other,
 * because there is only one copy.
 */
export function leaderboardFromGroups(
  groups: { employee_id: number; name: string; employee_station: Station | null; from_state?: string | null; to_state: string; units: number }[]
): Map<Station, LeaderboardRow[]> {
  const per = new Map<string, LeaderboardRow>();
  for (const g of groups) {
    const station = stationOfScan({
      employee_station: g.employee_station,
      from_state: g.from_state ?? null,
      to_state: g.to_state,
    } as ScanJoined);
    if (!station) continue;
    const key = `${station}|${g.employee_id}`;
    const row = per.get(key) ?? { employeeId: g.employee_id, name: g.name, station, units: 0 };
    row.units += Number(g.units);
    per.set(key, row);
  }
  const out = new Map<Station, LeaderboardRow[]>();
  for (const row of per.values()) {
    if (!out.has(row.station)) out.set(row.station, []);
    out.get(row.station)!.push(row);
  }
  for (const list of out.values()) list.sort((a, b) => b.units - a.units);
  return out;
}

/**
 * What each person did, for the week's hours sheet.
 *
 * Owner, 11 Sep 2026: *"Show the count of how many machines Domingo
 * successfully repaired, not the ones he threw out. Next to everyone's name,
 * what they did: how many each person cleaned and shipped, technicians how
 * many they fixed."*
 *
 * **The same board, read the other way.** `leaderboardFromGroups` ranks people
 * within a station; this lists stations within a person. It is built from that
 * board rather than from the scans again so there is exactly one rule for what
 * a scan counts as, and the sheet cannot say a number the dashboard would not.
 * A scrapped machine is not in STATION_OF_MOVE, so it was never anybody's
 * credit here and needs no special case to keep it out of "fixed".
 */
export function workByEmployee(
  groups: Parameters<typeof leaderboardFromGroups>[0]
): Map<number, Partial<Record<Station, number>>> {
  const out = new Map<number, Partial<Record<Station, number>>>();
  for (const [station, rows] of leaderboardFromGroups(groups)) {
    for (const r of rows) {
      const did = out.get(r.employeeId) ?? {};
      did[station] = (did[station] ?? 0) + r.units;
      out.set(r.employeeId, did);
    }
  }
  return out;
}

/** The verb a station's count reads with on paper. */
export const STATION_DID: Record<Station, string> = {
  tester: "fixed",
  cleaner: "cleaned",
  fulfiller: "shipped",
  returns: "returns handled",
  /* Verify moves nothing, so it never has a count. Named so the map is whole. */
  verify: "verified",
};

export function leaderboard(scans: ScanJoined[]): Map<Station, LeaderboardRow[]> {
  const per = new Map<string, LeaderboardRow>();
  for (const s of scans) {
    /* People only — the leaderboard ranks workers against each other, and a
       station is not competing with them. */
    if (s.employee_role !== "worker" || !s.employee_name || !s.employee_id) continue;
    if (!s.to_state || s.to_state === "BUYER") continue;
    /* `stationOfScan` refuses these too; skipping here keeps this path and the
       grouped one returning the same board. */
    if (isQrCoded(s.from_state)) continue;
    const station = stationOfScan(s);
    if (!station) continue;
    const key = `${s.employee_id}|${station}`;
    const row = per.get(key) ?? {
      employeeId: s.employee_id,
      name: s.employee_name,
      station,
      units: 0,
    };
    row.units += 1;
    per.set(key, row);
  }
  const grouped = new Map<Station, LeaderboardRow[]>();
  for (const row of per.values()) {
    if (!grouped.has(row.station)) grouped.set(row.station, []);
    grouped.get(row.station)!.push(row);
  }
  for (const rows of grouped.values()) rows.sort((a, b) => b.units - a.units);
  return grouped;
}

/** Sales: fulfillment scans x that model's average sale price. */
export function moneyMade(scans: ScanJoined[]): { total: number; units: number } {
  let total = 0;
  let units = 0;
  for (const s of scans) {
    if (s.to_state !== "FULFILLED") continue;
    units += 1;
    total += s.avg_price ?? 0;
  }
  return { total, units };
}

/**
 * Loss per truck: per source, trashed units x model value, with reason
 * breakdown. All-time. Only real trash counts — a machine set aside for parts,
 * the bulk buyer or a warranty claim is held goods, not a write-off, so those
 * dispositions are excluded here (they live in the disposition piles instead).
 */
export async function lossPerSource(warehouseId: number) {
  const conn = await db();
  const rows = await conn.all<{
    source_id: number; source_name: string; model_number: string;
    item_name: string | null; avg_price: number | null; reason: string | null; n: number;
  }>(
    `SELECT src.id AS source_id, src.name AS source_name, u.model_number,
            c.item_name, c.avg_price, tr.label AS reason, COUNT(*) AS n
     FROM units u
     JOIN sources src ON src.id = u.source_id
     LEFT JOIN catalog c ON c.model_number = u.model_number
     /* Only the **latest** removal scan. A machine can now be re-classified —
        put on the buyer's pallet, then pulled back to be stripped for parts —
        and each of those is its own row. Joining them all would count one
        machine once per row it has ever carried, and the loss figure is the
        supplier-negotiation number, so it has to be exact. */
     LEFT JOIN LATERAL (
       SELECT sc.trash_reason_id FROM scans sc
        -- work-ok: TRASH only; no swap writes that state
        WHERE sc.serial = u.serial AND sc.accepted = 1 AND sc.to_state = 'TRASH'
        ORDER BY sc.scanned_at DESC, sc.id DESC LIMIT 1
     ) s ON TRUE
     LEFT JOIN trash_reasons tr ON tr.id = s.trash_reason_id
     WHERE u.state = 'TRASH' AND (u.disposition IS NULL OR u.disposition = 'trash')
       ${warehouseId ? "AND u.warehouse_id = COALESCE(NULLIF(?,0), u.warehouse_id)" : ""}
     GROUP BY src.id, src.name, u.model_number, c.item_name, c.avg_price, tr.label`,
    warehouseId ? [warehouseId] : []
  );
  const perSource = new Map<number, { name: string; units: number; loss: number; reasons: Map<string, number> }>();
  for (const r of rows) {
    if (!perSource.has(r.source_id)) {
      perSource.set(r.source_id, { name: r.source_name, units: 0, loss: 0, reasons: new Map() });
    }
    const s = perSource.get(r.source_id)!;
    s.units += Number(r.n);
    s.loss += Number(r.n) * (r.avg_price ?? 0);
    const reason = r.reason ?? "(no reason logged)";
    s.reasons.set(reason, (s.reasons.get(reason) ?? 0) + Number(r.n));
  }
  return perSource;
}

/**
 * The four piles a scrapped machine can land in — trash, parts, salvage,
 * warranty — as counts and value, filtered the same way the inventory page is
 * (track + shipment) so the tiles always sum to that page's trash total.
 * A NULL disposition (scrapped before this existed) counts as plain trash.
 */
/**
 * Machines pulled off the resale line.
 *
 * `start`/`end` narrow it to when the machine was actually scrapped, read from
 * its removal scan rather than from the unit — a unit only records that it IS
 * scrapped, never when. Omitting them means all time, which is what the
 * Inventory page shows.
 */
export async function dispositionCounts(warehouseId: number, track?: string, shipmentId?: number, start?: string, end?: string) {
  const where: string[] = ["u.state = 'TRASH'"];
  const params: (string | number)[] = [];
  if (warehouseId) { where.push("u.warehouse_id = COALESCE(NULLIF(?,0), u.warehouse_id)"); params.push(warehouseId); }
  if (track) { where.push("u.track = ?"); params.push(track); }
  if (shipmentId) {
    where.push("u.source_id IN (SELECT id FROM sources WHERE shipment_id = ?)");
    params.push(shipmentId);
  }
  if (start && end) {
    // work-ok: TRASH only; no swap writes that state
    where.push(`EXISTS (SELECT 1 FROM scans sc WHERE sc.serial = u.serial AND sc.accepted = 1
                          AND sc.to_state = 'TRASH' AND sc.scanned_at >= ? AND sc.scanned_at < ?)`);
    params.push(start, end);
  }
  const conn = await db();
  const rows = await conn.all<{ disposition: string | null; avg_price: number | null; n: number }>(
    `SELECT u.disposition, c.avg_price, COUNT(*) AS n
     FROM units u LEFT JOIN catalog c ON c.model_number = u.model_number
     WHERE ${where.join(" AND ")}
     GROUP BY u.disposition, c.avg_price`,
    params
  );
  const out: Record<string, { units: number; value: number }> = {
    trash: { units: 0, value: 0 },
    parts: { units: 0, value: 0 },
    salvage: { units: 0, value: 0 },
    warranty: { units: 0, value: 0 },
  };
  for (const r of rows) {
    const key = r.disposition ?? "trash";
    const bucket = out[key] ?? out.trash;
    bucket.units += Number(r.n);
    bucket.value += Number(r.n) * (r.avg_price ?? 0);
  }
  return out;
}

/**
 * One disposition pile broken down by model — "what do I have to sell for
 * parts", by machine. Count and value per model, biggest first. Same trash +
 * track + shipment filter as the pile list so the two always agree.
 */
export async function dispositionByModel(warehouseId: number, disp: string, track?: string, shipmentId?: number) {
  const where: string[] = ["u.state = 'TRASH'"];
  const params: (string | number)[] = [];
  if (warehouseId) { where.push("u.warehouse_id = COALESCE(NULLIF(?,0), u.warehouse_id)"); params.push(warehouseId); }
  if (disp === "trash") where.push("(u.disposition IS NULL OR u.disposition = 'trash')");
  else { where.push("u.disposition = ?"); params.push(disp); }
  if (track) { where.push("u.track = ?"); params.push(track); }
  if (shipmentId) {
    where.push("u.source_id IN (SELECT id FROM sources WHERE shipment_id = ?)");
    params.push(shipmentId);
  }
  const conn = await db();
  const rows = await conn.all<{ model_number: string; item_name: string | null; avg_price: number | null; n: number }>(
    `SELECT u.model_number, c.item_name, c.avg_price, COUNT(*) AS n
     FROM units u LEFT JOIN catalog c ON c.model_number = u.model_number
     WHERE ${where.join(" AND ")}
     GROUP BY u.model_number, c.item_name, c.avg_price`,
    params
  );
  return rows
    .map((r) => ({
      model: r.model_number,
      itemName: r.item_name ?? r.model_number,
      units: Number(r.n),
      value: Number(r.n) * (r.avg_price ?? 0),
    }))
    .sort((a, b) => b.units - a.units);
}

/** Serial-level list of scrapped machines in one disposition pile, newest first. */
export async function unitsByDisposition(warehouseId: number, disp: string, limit = 300, track?: string, shipmentId?: number) {
  const where: string[] = ["u.state = 'TRASH'"];
  const params: (string | number)[] = [];
  if (warehouseId) { where.push("u.warehouse_id = COALESCE(NULLIF(?,0), u.warehouse_id)"); params.push(warehouseId); }
  // NULL disposition is plain trash, so the trash pile must also catch the old rows.
  if (disp === "trash") where.push("(u.disposition IS NULL OR u.disposition = 'trash')");
  else { where.push("u.disposition = ?"); params.push(disp); }
  if (track) { where.push("u.track = ?"); params.push(track); }
  if (shipmentId) {
    where.push("u.source_id IN (SELECT id FROM sources WHERE shipment_id = ?)");
    params.push(shipmentId);
  }
  const conn = await db();
  return conn.all<{
    serial: string; model_number: string; item_name: string | null;
    avg_price: number | null; source_name: string | null; reason: string | null; scrapped_at: string | null;
  }>(
    `SELECT u.serial, u.model_number, c.item_name, c.avg_price, src.name AS source_name,
            tr.label AS reason, s.scanned_at AS scrapped_at
     FROM units u
     LEFT JOIN catalog c ON c.model_number = u.model_number
     LEFT JOIN sources src ON src.id = u.source_id
     /* Latest removal only — a re-classified machine has more than one, and
        listing it once per row would show the same serial twice. */
     LEFT JOIN LATERAL (
       SELECT sc.trash_reason_id, sc.scanned_at FROM scans sc
        -- work-ok: TRASH only; no swap writes that state
        WHERE sc.serial = u.serial AND sc.accepted = 1 AND sc.to_state = 'TRASH'
        ORDER BY sc.scanned_at DESC, sc.id DESC LIMIT 1
     ) s ON TRUE
     LEFT JOIN trash_reasons tr ON tr.id = s.trash_reason_id
     WHERE ${where.join(" AND ")}
     ORDER BY s.scanned_at DESC`,
    params
  ).then((rows) => rows.slice(0, limit));
}

/**
 * Money handed back for machines that came home, in a date range.
 *
 * A return is not a deleted sale — the sale happened. It is money off, booked
 * on the day the machine came back, the same way a refund works on real books.
 */
export async function returnsInRange(start: string, end: string) {
  const conn = await db();
  const row = await conn.get<{ refund: number; units: number }>(
    `SELECT COALESCE(SUM(refund), 0) AS refund, COUNT(*) AS units
       FROM returns WHERE returned_at >= ? AND returned_at < ?`,
    [start, end]
  );
  return { refund: Number(row?.refund ?? 0), units: Number(row?.units ?? 0) };
}

/**
 * Returns laid against the people who handled the machine.
 *
 * If a cleaner's machines keep coming back, that is the number that says so.
 */
export interface ReturnBlameRow {
  employee_id: number;
  name: string;
  station: string;
  returns: number;
  refund: number;
}

export async function returnsByPerson(start: string, end: string, warehouseId?: number): Promise<ReturnBlameRow[]> {
  const conn = await db();
  const rows: ReturnBlameRow[] = [];
  for (const [col, station] of [
    ["cleaned_by", "cleaner"],
    ["tested_by", "tester"],
    ["packed_by", "fulfiller"],
  ] as const) {
    const found = await conn.all<{ employee_id: number; name: string; returns: number; refund: number }>(
      `SELECT r.${col} AS employee_id, e.name,
              COUNT(*) AS returns, COALESCE(SUM(r.refund), 0) AS refund
         FROM returns r JOIN employees e ON e.id = r.${col}
        WHERE r.${col} IS NOT NULL AND r.returned_at >= ? AND r.returned_at < ?
        GROUP BY r.${col}, e.name`,
      [start, end]
    );
    for (const f of found) {
      rows.push({ ...f, station, returns: Number(f.returns), refund: Number(f.refund) });
    }
  }
  return rows.sort((a, b) => b.returns - a.returns);
}

/**
 * How often a person's work comes back, as a share of what they handled.
 * A raw count punishes whoever does the most; this does not.
 */
export async function returnRateByPerson(start: string, end: string, warehouseId?: number) {
  const conn = await db();
  const blame = await returnsByPerson(start, end);
  const out: (ReturnBlameRow & { handled: number; rate: number })[] = [];
  const stateFor: Record<string, string> = {
    cleaner: "CLEANED",
    tester: "REPAIRED",
    fulfiller: "FULFILLED",
  };
  for (const b of blame) {
    const h = await conn.get<{ n: number }>(
      `SELECT COUNT(*) AS n FROM scans
        WHERE employee_id = ? AND accepted = 1 AND bookkeeping = 0 AND to_state = ?
          AND scanned_at >= ? AND scanned_at < ?`,
      [b.employee_id, stateFor[b.station], start, end]
    );
    const handled = Number(h?.n ?? 0);
    out.push({ ...b, handled, rate: handled > 0 ? b.returns / handled : 0 });
  }
  return out.sort((a, b) => b.rate - a.rate);
}

/**
 * Everyone's pay for a period, read from the CURRENT wage and piece rate.
 *
 * The wage is a single value on the employee, not a history — so setting a wage
 * today values every hour they have ever worked at that rate. That is the point:
 * add someone's pay after the fact and their past work is costed in immediately.
 */
export interface PayrollRow {
  employeeId: number;
  name: string;
  hourlyWage: number;
  perMachine: number;
  hours: number;
  machines: number;
  hourlyPay: number;
  piecePay: number;
  total: number;
}

export async function payrollInRange(warehouseId: number, start: string, end: string): Promise<PayrollRow[]> {
  const conn = await db();
  /* **Managers are paid by the hour too.** This was `role = 'worker'`, which
     left a manager on $17/hr out of the payroll entirely — he ran the floor for
     months and his wages never reached the books. Owners and admins stay out:
     they are not paid for time. */
  const workers = await conn.all<Employee>(
    `SELECT * FROM employees WHERE role IN ('worker','manager')
       ${warehouseId ? "AND warehouse_id = COALESCE(NULLIF(?,0), warehouse_id)" : ""}
      ORDER BY name`,
    warehouseId ? [warehouseId] : []
  );
  /* **Hours from the reader, machines from the scan log.** The two halves of a
     worker's pay come from two different records because they are two different
     facts: a shift is time on the clock, and a piece rate is machines moved.
     Hours used to be the gap between the day's first and last scan, which
     counted lunch and missed the hour before the first machine.

     Still a sequential loop, not `Promise.all`: `machinesMoved` runs a join over
     `scans`, and firing one per worker at once turned a queue into a stampede —
     with a pool of five it starved every other query on the page. */
  const clocked = await clockedHoursByDay(warehouseId, start, end);
  const rows: PayrollRow[] = [];
  for (const w of workers) {
    const pin = w.device_pin?.trim() || null;
    let hours = 0;
    if (pin) {
      for (const [k, h] of clocked) if (k.startsWith(`${pin}|`)) hours += h;
    }
    const machines = await machinesMoved(w.id, start, end, warehouseId);
    if (hours === 0 && machines === 0) continue; // nobody who did nothing
    const hourlyPay = hours * Number(w.hourly_wage ?? 0);
    const piecePay = machines * Number(w.per_machine ?? 0);
    rows.push({
      employeeId: w.id,
      name: w.name,
      hourlyWage: w.hourly_wage,
      perMachine: w.per_machine ?? 0,
      hours,
      machines,
      hourlyPay,
      piecePay,
      total: hourlyPay + piecePay,
    });
  }
  return rows.sort((a, b) => b.total - a.total);
}

/** Revenue from priced client sales in a date range.

    Consignment outstanding from `/admin/consignment` is not in this figure.
    Those lots keep `bulk_moves.sale_price` at 0 and their report prices live
    on `consignment_report_lines` until the owner says otherwise. */
export async function clientRevenueInRange(start: string, end: string, warehouseId?: number) {
  const conn = await db();
  const row = await conn.get<{ revenue: number; units: number }>(
    `SELECT COALESCE(SUM(quantity * sale_price), 0) AS revenue,
            COALESCE(SUM(quantity), 0) AS units
     FROM bulk_moves WHERE performed_at >= ? AND performed_at < ?`,
    [start, end]
  );
  return { revenue: Number(row?.revenue ?? 0), units: Number(row?.units ?? 0) };
}

/** Expenses in a range, grouped by category (largest first). */
export async function expensesByCategory(warehouseId: number, startDay: string, endDay: string) {
  const conn = await db();
  const rows = await conn.all<{ category: string; total: number; n: number }>(
    `SELECT category, SUM(amount) AS total, COUNT(*) AS n
     FROM expenses WHERE date >= ? AND date <= ?
       ${warehouseId ? "AND warehouse_id = COALESCE(NULLIF(?,0), warehouse_id)" : ""}
     GROUP BY category ORDER BY total DESC`,
    warehouseId ? [startDay, endDay, warehouseId] : [startDay, endDay]
  );
  return rows.map((r) => ({ category: r.category, total: Number(r.total), count: Number(r.n) }));
}

/** Daily money series: revenue (fulfilled + client moves) vs expenses. */
export async function moneySeries(nDays: number, warehouseId: number) {
  // ET day boundaries throughout.
  const now = new Date();
  const start = etDayStart(now, nDays - 1);
  const startIso = start.toISOString();
  const endIso = now.toISOString();

  const days: { day: string; label: string; revenue: number; expenses: number }[] = [];
  const index = new Map<string, number>();
  for (let i = 0; i < nDays; i++) {
    const d = etDayStart(now, nDays - 1 - i);
    const k = dayKey(d.toISOString());
    index.set(k, days.length);
    days.push({
      day: k,
      label: d.toLocaleDateString("en-US", { month: "numeric", day: "numeric", timeZone: "America/New_York" }),
      revenue: 0,
      expenses: 0,
    });
  }

  // Fulfillment revenue
  for (const s of await scansInRange(warehouseId, startIso, endIso)) {
    if (s.to_state !== "FULFILLED") continue;
    const i = index.get(dayKey(s.scanned_at));
    if (i !== undefined) days[i].revenue += s.avg_price ?? 0;
  }

  // Client bulk-move revenue
  const conn = await db();
  /* scope-ok: the money chart on the finance page is the owner's whole-business
     view and sums both buildings on purpose. The dashboard's own revenue line is
     built from `clientMovesByDay`, which is scoped. */
  const moves = await conn.all<{ performed_at: string; quantity: number; sale_price: number }>(
    "SELECT performed_at, quantity, sale_price FROM bulk_moves WHERE performed_at >= ? AND performed_at < ?",
    [startIso, endIso]
  );
  for (const m of moves) {
    const i = index.get(dayKey(m.performed_at));
    if (i !== undefined) days[i].revenue += Number(m.quantity) * Number(m.sale_price);
  }

  // Expenses (stored as YYYY-MM-DD)
  const exp = await conn.all<{ date: string; amount: number }>(
    /* scope-ok: the finance page is the owner's whole-business view; each
       building's own costs are read through expensesByCategory, which is scoped. */
    "SELECT date, amount FROM expenses WHERE date >= ? AND date <= ?",
    [dayKey(startIso), dayKey(endIso)]
  );
  for (const e of exp) {
    const i = index.get(e.date);
    if (i !== undefined) days[i].expenses += Number(e.amount);
  }

  return days;
}

/** Client totals: units + revenue moved to each client profile, running totals. */
/**
 * Clients, for a window.
 *
 * `start`/`end` are optional and omitting them means all time, which is what the
 * Clients page wants. The dashboard always passes the range it is showing — a
 * tile under a date picker reading "today" while quoting an all-time figure is
 * simply a wrong number on the screen.
 */
export async function clientTotals(warehouseId: number, start?: string, end?: string) {
  const conn = await db();
  /* **A client is not a building's client. A SALE belongs to a building.**
     This used to filter `b.warehouse_id`, so a client added in Florida did not
     exist in New York at all — the list was empty there and you could not sell
     to somebody you already deal with. The same company buys from both docks;
     what belongs to a building is the pallet that left it.

     So every client is listed everywhere, and the SALES joined to them are the
     ones this building made. New York shows New York's numbers against the same
     names, and a client with nothing here shows zeroes rather than vanishing —
     which is why the filter sits on the JOIN, like the date window. */
  /* scope-ok: every `bulk_moves` reference below — the join and both freight
     subqueries — is filtered on its own `warehouse_id`, so nothing reaches
     another building's sales. `buyers` is deliberately unfiltered. */
  const win = start && end ? "AND m.performed_at >= ? AND m.performed_at < ?" : "";
  /* 0 means every building, via COALESCE(NULLIF(?,0), …). */
  const wh = warehouseId ?? 0;
  /* Revenue is what they paid; `freight` is what shipping to them cost us, and
     `net` is the difference — the only one of the three that is money kept.
     Showing revenue alone reads as profit and is not: the Heisler sale grossed
     $900 and netted $774. Freight the *client* paid is deliberately absent —
     it was never our cost, so subtracting it would understate the sale. */
  return conn.all<{
    id: number; name: string; units: number; revenue: number;
    consigned_units: number; freight: number; net: number; last_move: string | null;
  }>(
    `SELECT b.id, b.name,
            COALESCE(SUM(m.quantity), 0) AS units,
            /* Consignment is NOT revenue. The machines have gone to the client
               but nothing has been earned: they sell it first, and our share is
               settled afterwards. Counting the list price as revenue books money
               we have not been paid and might never be. The units still count —
               they really did leave — and the consigned quantity is reported
               separately so the page can say so instead of staying silent. */
            COALESCE(SUM(CASE WHEN m.deal_kind = 'consignment' THEN 0
                              ELSE m.quantity * m.sale_price END), 0) AS revenue,
            COALESCE(SUM(CASE WHEN m.deal_kind = 'consignment' THEN m.quantity
                              ELSE 0 END), 0) AS consigned_units,
            -- scope-ok: filtered on m2.warehouse_id, so this client's freight
            -- in another building cannot leak into this building's figure.
            COALESCE((SELECT SUM(x.amount) FROM expenses x
                       JOIN bulk_moves m2 ON m2.id = x.bulk_move_id
                      WHERE m2.buyer_id = b.id
                        AND m2.warehouse_id = COALESCE(NULLIF(?,0), m2.warehouse_id)), 0) AS freight,
            COALESCE(SUM(CASE WHEN m.deal_kind = 'consignment' THEN 0
                              ELSE m.quantity * m.sale_price END), 0)
              - COALESCE((SELECT SUM(x.amount) FROM expenses x
                           JOIN bulk_moves m3 ON m3.id = x.bulk_move_id
                          WHERE m3.buyer_id = b.id
                            AND m3.warehouse_id = COALESCE(NULLIF(?,0), m3.warehouse_id)), 0) AS net,
            MAX(m.performed_at) AS last_move
     FROM buyers b
     LEFT JOIN bulk_moves m
            ON m.buyer_id = b.id
           AND m.warehouse_id = COALESCE(NULLIF(?,0), m.warehouse_id) ${win}
     GROUP BY b.id, b.name ORDER BY revenue DESC, units DESC`,
    /* Order follows the SQL text: the two freight subqueries are in the SELECT
       list, so they bind before the join and the date window. */
    [wh, wh, wh, ...(start && end ? [start, end] : [])]
  );
}

/** Hours worked per day: first accepted scan -> last accepted scan. The scans ARE the timesheet. */
export async function hoursWorkedByDay(employeeId: number, start: string, end: string) {
  const conn = await db();
  const rows = await conn.all<{ scanned_at: string }>(
    `SELECT scanned_at FROM scans WHERE employee_id = ? AND accepted = 1 AND bookkeeping = 0
     AND scanned_at >= ? AND scanned_at < ? ORDER BY scanned_at`,
    [employeeId, start, end]
  );
  const days = new Map<string, { first: string; last: string; scans: number }>();
  for (const r of rows) {
    const k = dayKey(r.scanned_at);
    const d = days.get(k);
    if (!d) days.set(k, { first: r.scanned_at, last: r.scanned_at, scans: 1 });
    else {
      d.last = r.scanned_at;
      d.scans += 1;
    }
  }
  const result = [...days.entries()].map(([day, d]) => ({
    day,
    first: d.first,
    last: d.last,
    scans: d.scans,
    hours: (+new Date(d.last) - +new Date(d.first)) / 3_600_000,
  }));
  result.sort((a, b) => (a.day < b.day ? 1 : -1));
  return result;
}

/**
 * How many machines one person moved forward in a window.
 *
 * **This is what is left of `employeeProfit`.** That function also priced a
 * person's week — the retail value of everything they cleaned or repaired,
 * minus their wages, reported as their "net". Owner, 4 Sep 2026: *"Our finance
 * metrics per item are not set in stone, so that entire metric is bullshit.
 * Strip it from everywhere."* A figure built on catalog prices nobody has
 * agreed to is worse than none, because it looks like a fact.
 *
 * A count of machines is not that. It is a count of things that happened, and
 * it stands on its own beside the hours the reader records.
 */
export async function machinesMoved(
  employeeId: number,
  start: string,
  end: string,
  warehouseId: number
): Promise<number> {
  const conn = await db();
  const rows = await conn.all<{ to_state: string | null }>(
    `SELECT s.to_state
       FROM scans s
       LEFT JOIN units u ON u.serial = s.serial
      WHERE s.employee_id = ? AND s.accepted = 1 AND s.bookkeeping = 0
        AND s.scanned_at >= ? AND s.scanned_at < ?
        ${warehouseId ? "AND u.warehouse_id = COALESCE(NULLIF(?,0), u.warehouse_id)" : ""}`,
    warehouseId ? [employeeId, start, end, warehouseId] : [employeeId, start, end]
  );
  return rows.filter(
    (s) =>
      s.to_state === "REPAIRED" || s.to_state === "CLEANED" ||
      s.to_state === "NEW" || s.to_state === "FULFILLED"
  ).length;
}

/**
 * Hours and piece count for payroll, from the scan log.
 *
 * **Superseded for hours by the fingerprint reader** (`lib/timeclock.ts`), and
 * kept only because the Finance page's payroll series still estimates from
 * scans. Its hours are the gap between a person's first and last scan of the
 * day, which counts lunch as work and misses the hour before the first machine.
 * No longer used by anything that reports a person's own hours.
 */
export async function employeeProfit(employee: Employee, start: string, end: string, warehouseId: number) {
  const conn = await db();
  const scans = await conn.all<{ scanned_at: string; to_state: string | null; avg_price: number | null }>(
    `SELECT s.scanned_at, s.to_state, COALESCE(u.sold_price, c.avg_price) AS avg_price
     FROM scans s
     LEFT JOIN catalog c ON c.model_number = s.model_number
     LEFT JOIN units u ON u.serial = s.serial
     WHERE s.employee_id = ? AND s.accepted = 1 AND s.bookkeeping = 0 AND s.scanned_at >= ? AND s.scanned_at < ?
       ${warehouseId ? "AND u.warehouse_id = COALESCE(NULLIF(?,0), u.warehouse_id)" : ""}
     ORDER BY s.scanned_at`,
    warehouseId ? [employee.id, start, end, warehouseId] : [employee.id, start, end]
  );
  let units = 0;
  const days = new Map<string, { first: string; last: string }>();
  for (const s of scans) {
    if (s.to_state && s.to_state !== "BUYER" && s.to_state !== "TRASH") {
      units += 1;
    }
    const k = dayKey(s.scanned_at);
    const d = days.get(k);
    if (!d) days.set(k, { first: s.scanned_at, last: s.scanned_at });
    else d.last = s.scanned_at;
  }
  let hours = 0;
  for (const d of days.values()) hours += (+new Date(d.last) - +new Date(d.first)) / 3_600_000;
  // Machines this person moved forward — the thing a piece-rate worker is paid
  // for. Trash and client moves are not productive output, so they don't count.
  const machines = scans.filter(
    (s) => s.to_state === "REPAIRED" || s.to_state === "CLEANED" || s.to_state === "NEW" || s.to_state === "FULFILLED"
  ).length;
  const hourlyPay = hours * employee.hourly_wage;
  const piecePay = machines * (employee.per_machine ?? 0);
  const cost = hourlyPay + piecePay;
  return { units, machines, hours, hourlyPay, piecePay, cost };
}

/** Daily series for charts (last n days): sales + processed counts per day. */
/**
 * Bulk moves to clients, bucketed by day. Priced at the per-client sale price
 * agreed on the move — never the catalog price a walk-up customer would pay.
 */
async function clientMovesByDay(startIso: string, endIso: string, warehouseId?: number) {
  const conn = await db();
  const moves = await conn.all<{ performed_at: string; quantity: number; sale_price: number }>(
    `SELECT performed_at, quantity, sale_price FROM bulk_moves
      WHERE performed_at >= ? AND performed_at < ?
        ${warehouseId ? "AND warehouse_id = COALESCE(NULLIF(?,0), warehouse_id)" : ""}`,
    warehouseId ? [startIso, endIso, warehouseId] : [startIso, endIso]
  );
  const byDay = new Map<string, { revenue: number; units: number }>();
  for (const m of moves) {
    const k = dayKey(m.performed_at);
    const cur = byDay.get(k) ?? { revenue: 0, units: 0 };
    cur.revenue += Number(m.quantity) * Number(m.sale_price);
    cur.units += Number(m.quantity);
    byDay.set(k, cur);
  }
  return byDay;
}

export interface SeriesPoint {
  day?: string;
  label: string;
  money: number;
  /** Machines QR coded. Never folded into `tested`. */
  qrCoded: number;
  tested: number;
  cleaned: number;
  packed: number;
  trashed: number;
}

/** Add one scan into whichever bucket it belongs to. */
function tallyScan(row: SeriesPoint, s: ScanJoined) {
  /* **First, and before anything looks at `to_state`.** A machine QR coded as
     already-repaired or new-in-box lands on REPAIRED or NEW exactly like a
     tester's scan does, so reading the destination alone cannot tell the two
     apart. `from_state` can: only QR coding writes an origin there. */
  if (isQrCoded(s.from_state)) row.qrCoded += 1;
  else if (s.to_state === "REPAIRED" || s.to_state === "NEW") row.tested += 1;
  else if (s.to_state === "CLEANED") row.cleaned += 1;
  else if (s.to_state === "FULFILLED") {
    row.packed += 1;
    row.money += s.avg_price ?? 0;
  } else if (s.to_state === "TRASH") row.trashed += 1;
}

/**
 * The chart behind any chosen date range.
 *
 * One day is drawn hour by hour — that is a shift, and you want to see the
 * rhythm of it. More than one day is drawn day by day. Either way the buckets
 * are East Coast days/hours, so they line up with the tiles beside them.
 */
/**
 * The chart under the dashboard.
 *
 * `scans` is the page's own copy, passed in. The dashboard already holds every
 * scan in the range to build its tiles, and fetching them a second time here cost
 * a second and a half of staring at an unchanged screen — the query itself runs
 * in 3ms, but eight thousand rows have to cross the network to get here. Reading
 * the same rows twice was the whole delay.
 */
export async function seriesForRange(r: {
  from: string; to: string; start: string; end: string;
}, warehouseId: number, scans?: ScanJoined[]): Promise<SeriesPoint[]> {
  return r.from === r.to ? hourlySeriesForDay(r, warehouseId, scans) : dailySeriesBetween(r, warehouseId, scans);
}

/** One day, hour by hour. */
async function hourlySeriesForDay(r: { from: string; start: string; end: string }, warehouseId: number, given?: ScanJoined[]): Promise<SeriesPoint[]> {
  const scans = given ?? await scansInRange(warehouseId, r.start, r.end, true);
  const client = await clientMovesByDay(r.start, r.end, warehouseId);
  const etHour = (iso: string) =>
    Number(new Intl.DateTimeFormat("en-US", { hour: "numeric", hour12: false, timeZone: "America/New_York" }).format(new Date(iso))) % 24;
  const fmt = (h: number) => `${h % 12 === 0 ? 12 : h % 12}${h >= 12 ? "PM" : "AM"}`;

  // Today stops at the current hour so the line doesn't read as "day over".
  // A past day runs to its last activity, or the end of a normal shift.
  const isToday = r.from === etToday();
  let minH = 6;
  let maxH = isToday ? etHour(new Date().toISOString()) : 18;
  for (const s of scans) {
    const h = etHour(s.scanned_at);
    if (h < minH) minH = h;
    if (!isToday && h > maxH) maxH = h;
  }
  if (minH > maxH) minH = maxH;

  const hours: SeriesPoint[] = [];
  for (let h = minH; h <= maxH; h++) {
    hours.push({ label: fmt(h), money: 0, qrCoded: 0, tested: 0, cleaned: 0, packed: 0, trashed: 0 });
  }
  for (const s of scans) {
    const row = hours[etHour(s.scanned_at) - minH];
    if (row) tallyScan(row, s);
  }
  // Bulk moves carry no clock time, so they land on the last bar of the day.
  const bulk = [...client.values()].reduce((a, v) => a + v.revenue, 0);
  if (bulk && hours.length) hours[hours.length - 1].money += bulk;
  return hours;
}

/** Several days, one bucket each. */
async function dailySeriesBetween(r: { from: string; to: string; start: string; end: string }, warehouseId: number, given?: ScanJoined[]): Promise<SeriesPoint[]> {
  const scans = given ?? await scansInRange(warehouseId, r.start, r.end, true);
  const client = await clientMovesByDay(r.start, r.end, warehouseId);

  // "All time" reaches back to 2000, which would draw thousands of empty bars.
  // Start at the first day that actually has something in it instead.
  let from = r.from;
  const earliest = scans.length
    ? scans.reduce((a, s) => (s.scanned_at < a ? s.scanned_at : a), scans[0].scanned_at)
    : null;
  if (earliest) {
    const firstDay = dayKey(earliest);
    if (firstDay > from) from = firstDay;
  }

  const days: SeriesPoint[] = [];
  const index = new Map<string, number>();
  // The cap is a safety rail, not a window. It used to count forward from the
  // oldest day, so past day 400 the chart silently showed only the *earliest*
  // 400 days and dropped everything recent — including today. Clamping the
  // start instead keeps the most recent stretch, which is the useful end.
  const MAX_DAYS = 400;
  const span =
    Math.round((etDayStartOf(r.to).getTime() - etDayStartOf(from).getTime()) / 86_400_000) + 1;
  if (span > MAX_DAYS) from = shiftYmd(r.to, -(MAX_DAYS - 1));
  for (let d = from, guard = 0; d <= r.to && guard < MAX_DAYS; d = shiftYmd(d, 1), guard++) {
    index.set(d, days.length);
    days.push({
      day: d,
      label: etDayStartOf(d).toLocaleDateString("en-US", { month: "numeric", day: "numeric", timeZone: "America/New_York" }),
      money: 0, qrCoded: 0, tested: 0, cleaned: 0, packed: 0, trashed: 0,
    });
  }
  for (const s of scans) {
    const i = index.get(dayKey(s.scanned_at));
    if (i !== undefined) tallyScan(days[i], s);
  }
  for (const [k, v] of client) {
    const i = index.get(k);
    if (i !== undefined) days[i].money += v.revenue;
  }
  return days;
}

/** Inventory counts: state x model, optionally filtered. */
export async function inventoryCounts(
  warehouseId: number, track?: string, sourceId?: number, shipmentId?: number,
  /* Returns only. The owner, 1 Sep 2026, on the Returns lens: *"the returns tab
     is not a separate product tab. It's with every other product, but it's just
     a separate filter."* He is right, and this is the filter. A return is an
     ordinary unit carrying a came-back date, so the stage tiles and the
     model bars both work unchanged the moment the rows are narrowed here
     rather than a second counting path being written beside them. */
  returnsOnly?: boolean
) {
  const where: string[] = [];
  const params: (string | number)[] = [];
  /* Stock is always a question about a building. Passing no warehouse means
     "everywhere", which is only ever the owner's combined view. */
  if (warehouseId) { where.push("u.warehouse_id = COALESCE(NULLIF(?,0), u.warehouse_id)"); params.push(warehouseId); }
  if (track) { where.push("u.track = ?"); params.push(track); }
  if (sourceId) { where.push("u.source_id = ?"); params.push(sourceId); }
  // A shipment is a group of batches, so filtering by one means "every unit
  // that came in under any of its batches".
  if (shipmentId) {
    where.push("u.source_id IN (SELECT id FROM sources WHERE shipment_id = ?)");
    params.push(shipmentId);
  }
  if (returnsOnly) where.push("u.returned_at IS NOT NULL");
  const conn = await db();
  // One row per model. New-in-box isn't split onto its own line — the New
  // state is already a column, and a unit's condition is fully determined by
  // whether it is in that state, so splitting by condition just duplicated the
  // column and fractured each model across two rows.
  const rows = await conn.all<{ model_number: string; item_name: string | null; upc: string | null; avg_price: number | null; state: string; n: number }>(
    `SELECT u.model_number, c.item_name, c.upc, c.avg_price, u.state, COUNT(*) AS n
     FROM units u LEFT JOIN catalog c ON c.model_number = u.model_number
     ${where.length ? "WHERE " + where.join(" AND ") : ""}
     GROUP BY u.model_number, c.item_name, c.upc, c.avg_price, u.state`,
    params
  );
  const perModel = new Map<string, { itemName: string; model: string; upc: string | null; avgPrice: number; counts: Record<string, number>; total: number }>();
  for (const r of rows) {
    const key = r.model_number;
    if (!perModel.has(key)) {
      perModel.set(key, {
        itemName: r.item_name ?? r.model_number,
        model: r.model_number,
        upc: r.upc ?? null,
        avgPrice: Number(r.avg_price ?? 0),
        counts: {},
        total: 0,
      });
    }
    const m = perModel.get(key)!;
    m.counts[r.state] = (m.counts[r.state] ?? 0) + Number(r.n);
    m.total += Number(r.n);
  }
  return [...perModel.values()].sort((a, b) => b.total - a.total);
}


/* --------------------------------------------------------- intake today --- */

export interface AddedTodayBatch {
  sourceId: number;
  name: string;
  kind: string;
  units: number;
  creator: string | null;
}

/**
 * Machines entered into the system today, and which batches they came in on.
 *
 * A quiet line on the stock page rather than a headline: "what did we take in
 * today" is worth a glance, but it is not the number the page is about.
 */
export async function addedToday(warehouseId: number): Promise<{ total: number; batches: AddedTodayBatch[] }> {
  const conn = await db();
  const start = etDayStart(new Date(), 0).toISOString();
  const batches = await conn.all<AddedTodayBatch>(
    `SELECT u.source_id AS "sourceId", src.name, src.kind,
            COUNT(*) AS units, e.name AS creator
       FROM units u
       JOIN sources src ON src.id = u.source_id
       LEFT JOIN employees e ON e.id = src.created_by
      WHERE u.created_at >= ? ${warehouseId ? "AND u.warehouse_id = COALESCE(NULLIF(?,0), u.warehouse_id)" : ""}
      GROUP BY u.source_id, src.name, src.kind, e.name
      ORDER BY COUNT(*) DESC`,
    warehouseId ? [start, warehouseId] : [start]
  );
  const clean = batches.map((b) => ({ ...b, units: Number(b.units) }));
  return { total: clean.reduce((a, b) => a + b.units, 0), batches: clean };
}

/* ----------------------------------------------------------- returns --- */

export interface ReturnedUnit {
  serial: string;
  model_number: string;
  item_name: string | null;
  state: string;
  condition: string;
  returned_at: string;
  processed_by: string | null;
  processed_at: string | null;
  shipped_at: string | null;
  avg_price: number | null;
  /** What it actually fetched when it went out again, if it did. */
  sold_price: number | null;
}

/**
 * The returns ledger: every machine that has come back, newest first.
 *
 * A return is not a separate kind of stock — it is an ordinary unit carrying
 * the date it came home. So this is a plain read over `units`, joined to the
 * scans that say who moved it on afterwards and whether it went out again.
 */
/* Returns happen in both buildings now — New York books in what it sold. */
/* Returns exist in both buildings now, so this takes one. */
export async function returnedUnits(limit = 500, warehouseId?: number, shipmentId?: number): Promise<ReturnedUnit[]> {
  const conn = await db();
  return conn.all<ReturnedUnit>(
    `SELECT u.serial, u.model_number, c.item_name, u.state, u.condition,
            u.returned_at, c.avg_price, u.sold_price,
            (SELECT e.name FROM scans s JOIN employees e ON e.id = s.employee_id
              WHERE s.serial = u.serial AND s.accepted = 1 AND s.bookkeeping = 0
                AND s.scanned_at > u.returned_at
                AND s.to_state IN ('REPAIRED','CLEANED','NEW')
              ORDER BY s.scanned_at LIMIT 1) AS processed_by,
            (SELECT MIN(s.scanned_at) FROM scans s
              WHERE s.serial = u.serial AND s.accepted = 1 AND s.bookkeeping = 0
                AND s.scanned_at > u.returned_at
                AND s.to_state IN ('REPAIRED','CLEANED','NEW')) AS processed_at,
            (SELECT MAX(s.scanned_at) FROM scans s
              WHERE s.serial = u.serial AND s.accepted = 1
                AND s.scanned_at > u.returned_at AND s.to_state = 'FULFILLED') AS shipped_at
       FROM units u
       LEFT JOIN catalog c ON c.model_number = u.model_number
      WHERE u.returned_at IS NOT NULL${onTruck(shipmentId)}
      ORDER BY u.returned_at DESC
      LIMIT ${Math.max(1, Math.floor(limit))}`
  );
}

export interface ReturnsSummary {
  receivedToday: number;
  /** Returned machines a person moved forward today — not what arrived today. */
  processedToday: number;
  /** Retail worth of what came back today — the value now sitting on the bench. */
  receivedTodayValue: number;
  inStock: number;
  inStockValue: number;
  soldToday: number;
  /** What today's resold returns actually fetched — money recovered. */
  soldTodayValue: number;
  resoldAllTime: number;
  /** Money recovered from returns, all time. */
  resoldValue: number;
  totalReturned: number;
  /** Units received per hour today, for the arrival graph. */
  byHourToday: { label: string; units: number }[];
}

/** The numbers behind the returns view — all derived from `returned_at`. */
/* Returns happen in both buildings — New York books in what it sold. */
export async function returnsSummary(shipmentId?: number): Promise<ReturnsSummary> {
  const rows = await returnedUnits(5000, undefined, shipmentId);
  const dayStart = etDayStart(new Date(), 0).getTime();
  const isToday = (iso: string | null) => !!iso && new Date(iso).getTime() >= dayStart;

  const inBuilding = (s: string) => s === "UNPROCESSED" || s === "REPAIRED" || s === "CLEANED" || s === "NEW";
  // Stock on the bench is worth its catalog price; a resold return is worth
  // what it actually fetched, falling back to catalog when nothing was stamped.
  const worth = (r: ReturnedUnit) => Number(r.avg_price ?? 0);
  const fetched = (r: ReturnedUnit) => Number(r.sold_price ?? r.avg_price ?? 0);
  const cameInToday = rows.filter((r) => isToday(r.returned_at));
  const onHand = rows.filter((r) => inBuilding(r.state));
  const soldToday = rows.filter((r) => isToday(r.shipped_at));
  const resold = rows.filter((r) => r.shipped_at);
  const processedToday = rows.filter((r) => isToday(r.processed_at));
  const summary: ReturnsSummary = {
    receivedToday: cameInToday.length,
    processedToday: processedToday.length,
    receivedTodayValue: cameInToday.reduce((a, r) => a + worth(r), 0),
    inStock: onHand.length,
    inStockValue: onHand.reduce((a, r) => a + worth(r), 0),
    soldToday: soldToday.length,
    soldTodayValue: soldToday.reduce((a, r) => a + fetched(r), 0),
    resoldAllTime: resold.length,
    resoldValue: resold.reduce((a, r) => a + fetched(r), 0),
    totalReturned: rows.length,
    byHourToday: [],
  };

  // Arrivals by hour, East Coast — "ten came in over three hours".
  const hours = new Map<number, number>();
  for (const r of rows) {
    if (!isToday(r.returned_at)) continue;
    const h = Math.floor(etMinutesOfDay(r.returned_at) / 60);
    hours.set(h, (hours.get(h) ?? 0) + 1);
  }
  if (hours.size) {
    const lo = Math.min(...hours.keys());
    const hi = Math.max(...hours.keys());
    for (let h = lo; h <= hi; h++) {
      const ampm = h >= 12 ? "PM" : "AM";
      const h12 = h % 12 === 0 ? 12 : h % 12;
      summary.byHourToday.push({ label: `${h12}${ampm}`, units: hours.get(h) ?? 0 });
    }
  }

  return summary;
}

/* ------------------------------------------------- platform costs (net) --- */

export interface PlatformFees {
  /** Percent the platform keeps, e.g. 12 means 12%. */
  amazonPct: number;
  ebayPct: number;
}

const FEE_KEYS = { amazonPct: "fee_pct_amazon", ebayPct: "fee_pct_ebay" } as const;

/** The platform fee percentages, as set in Finance. Missing = 0%. */
/**
 * @deprecated Estimate machinery, retired 2026-08-02.
 *
 * These three functions computed revenue, fees and shipping from numbers a
 * person typed: a per-model sale price, a platform-fee percentage, and an
 * average shipping cost. Amazon's ledger now supplies the real principal,
 * commission and refund per order line, so nothing reads them.
 *
 * Left in place rather than deleted because `setPlatformFees` still writes the
 * settings rows and the columns still hold historical values. See
 * ~/UnlimitedAppBackups/retired-code/README.md.
 */
export async function getPlatformFees(): Promise<PlatformFees> {
  const conn = await db();
  const rows = await conn.all<{ key: string; value: string }>(
    "SELECT key, value FROM settings WHERE key IN (?, ?)",
    [FEE_KEYS.amazonPct, FEE_KEYS.ebayPct]
  );
  const get = (k: string) => {
    const n = Number(rows.find((r) => r.key === k)?.value ?? 0);
    return Number.isFinite(n) && n >= 0 ? n : 0;
  };
  return { amazonPct: get(FEE_KEYS.amazonPct), ebayPct: get(FEE_KEYS.ebayPct) };
}

export async function setPlatformFees(fees: PlatformFees): Promise<void> {
  const conn = await db();
  for (const [prop, key] of Object.entries(FEE_KEYS) as [keyof PlatformFees, string][]) {
    await conn.run(
      `INSERT INTO settings (key, value) VALUES (?, ?)
       ON CONFLICT (key) DO UPDATE SET value = excluded.value`,
      [key, String(fees[prop])]
    );
  }
}

export interface PlatformCosts {
  gross: number;
  fees: number;
  shipping: number;
  net: number;
  units: number;
}

/**
 * What the platforms take out of the units shipped to customers in a range.
 *
 * Reporting math only — nothing stored on the sale. The fee percent follows
 * each model's channel switch (Amazon % or eBay %; single-price models carry
 * no platform fee), and shipping is the model's flat per-unit average. Both
 * read backwards: change a percentage or a shipping average and every past
 * period recomputes. Client bulk sales are direct deals — no platform, no fee.
 */
/* scope-ok: platform fees are charged to the business, not to a building, and
   the finance page sums both sites on purpose. */
/* scope-ok: a selling fee is charged to the business, not to a building. eBay
   and Amazon bill one account; splitting their fees per warehouse would invent a
   number nobody is invoiced for. Same reasoning as the rest of Finance. */
export async function platformCostsInRange(start: string, end: string): Promise<PlatformCosts> {
  const { amazonPct, ebayPct } = await getPlatformFees();
  const conn = await db();
  // Same price fallback as moneyMade (the revenue tile): a sale with no
  // stamped price counts at the model's live price, so gross here always
  // agrees with "Shipped to customers" above it.
  const row = await conn.get<{ gross: number; fees: number; shipping: number; units: number }>(
    `SELECT COALESCE(SUM(COALESCE(u.sold_price, c.avg_price, 0)), 0) AS gross,
     -- scope-ok: Finance is the whole business. One eBay account and one
     -- Amazon account are billed; there is no per-building invoice to split.
            COALESCE(SUM(COALESCE(u.sold_price, c.avg_price, 0) *
              /* CAST both fee params: with bare placeholders Postgres locks the
                 CASE's type to the first value's — an integer Amazon 0 made a
                 decimal eBay 19.4 throw "invalid input syntax for type
                 integer" and 500 the whole finance tab. */
              CASE c.price_channel
                WHEN 'amazon' THEN CAST(? AS DOUBLE PRECISION)
                WHEN 'ebay' THEN CAST(? AS DOUBLE PRECISION)
                ELSE 0 END / 100.0), 0) AS fees,
            COALESCE(SUM(COALESCE(c.ship_avg, 0)), 0) AS shipping,
            COUNT(*) AS units
       FROM units u
       JOIN (SELECT serial, MAX(scanned_at) AS at FROM scans
              -- work-ok: FULFILLED only; no swap writes that state
              WHERE accepted = 1 AND to_state = 'FULFILLED' GROUP BY serial) f
         ON f.serial = u.serial
       LEFT JOIN catalog c ON c.model_number = u.model_number
      /* Deliberately NOT filtered on u.state. The sale is established by the
         fulfilment scan joined above, and the scan log is immutable — so a sale
         stays in the month it happened even after the machine comes back. When
         this filtered on the unit's CURRENT state, returning a $650 machine
         erased its sale from the month it shipped AND the refund was subtracted
         again on the return day: one $650 return cost $1,300 on the books. */
      WHERE f.at >= ? AND f.at < ?`,
    [amazonPct, ebayPct, start, end]
  );
  const gross = Number(row?.gross ?? 0);
  const fees = Number(row?.fees ?? 0);
  const shipping = Number(row?.shipping ?? 0);
  return { gross, fees, shipping, net: gross - fees - shipping, units: Number(row?.units ?? 0) };
}

/* ---------------------------------------------- finance chart (one graph) --- */

export interface FinanceDayRow {
  day: string;
  label: string;
  revenue: number;
  fees: number;
  shipping: number;
  payroll: number;
  expenses: number;
  profit: number;
}

/**
 * The finance page's one graph: every ledger line, per East Coast day, from
 * the same definitions the ledger itself uses — shipped gross/fees/shipping
 * from the platform-costs query, client sales from bulk moves, refunds from
 * returns, payroll mirroring employeeProfit (hours × wage + machines × bonus),
 * expenses by their entered date. The chart can therefore never disagree with
 * the ledger above it.
 */
/* scope-ok: the owner's daily money line, deliberately whole-business. */
/* scope-ok: Finance is the whole business. Revenue, fees, wages and expenses
   are what the company took and spent, and the owner reads them as one set of
   books — a per-building P&L is a different feature, not a missing filter. */
export async function financeDailySeries(r: {
  from: string; to: string; start: string; end: string;
}): Promise<FinanceDayRow[]> {
  const { amazonPct, ebayPct } = await getPlatformFees();
  const conn = await db();
  const startIso = r.start;
  const endIso = r.end;

  // "All time" reaches back to 2000. Start at the first day the business
  // actually recorded something rather than drawing decades of empty bars.
  let from = r.from;
  const first = await conn.get<{ at: string | null }>("SELECT MIN(scanned_at) AS at FROM scans");
  if (first?.at) {
    const firstDay = dayKey(first.at);
    if (firstDay > from) from = firstDay;
  }

  const rows: FinanceDayRow[] = [];
  const index = new Map<string, number>();
  // The cap is a safety rail, not a window. It used to count forward from the
  // oldest day, so past day 400 the chart silently showed only the *earliest*
  // 400 days and dropped everything recent — including today. Clamping the
  // start instead keeps the most recent stretch, which is the useful end.
  const MAX_DAYS = 400;
  const span =
    Math.round((etDayStartOf(r.to).getTime() - etDayStartOf(from).getTime()) / 86_400_000) + 1;
  if (span > MAX_DAYS) from = shiftYmd(r.to, -(MAX_DAYS - 1));
  for (let d = from, guard = 0; d <= r.to && guard < MAX_DAYS; d = shiftYmd(d, 1), guard++) {
    index.set(d, rows.length);
    rows.push({
      day: d,
      label: etDayStartOf(d).toLocaleDateString("en-US", { month: "numeric", day: "numeric", timeZone: "America/New_York" }),
      revenue: 0, fees: 0, shipping: 0, payroll: 0, expenses: 0, profit: 0,
    });
  }
  const at = (k: string) => {
    const i = index.get(k);
    return i === undefined ? null : rows[i];
  };

  // Shipped gross, fees and shipping — one query, grouped by ET sale day. The
  // day is a plain column in the inner query (see salesByDay for why).
  const shipped = await conn.all<{ day: string; gross: number; fees: number; shipping: number }>(
    // scope-ok: Finance is the whole business — one set of books, not a
    // per-building P&L. Fees are billed to one eBay and one Amazon account.
    `SELECT f.day AS day,
     -- scope-ok: Finance is the whole business. One eBay account and one
     -- Amazon account are billed; there is no per-building invoice to split.
            COALESCE(SUM(COALESCE(u.sold_price, c.avg_price, 0)), 0) AS gross,
            COALESCE(SUM(COALESCE(u.sold_price, c.avg_price, 0) *
              CASE c.price_channel
                WHEN 'amazon' THEN CAST(? AS DOUBLE PRECISION)
                WHEN 'ebay' THEN CAST(? AS DOUBLE PRECISION)
                ELSE 0 END / 100.0), 0) AS fees,
            COALESCE(SUM(COALESCE(c.ship_avg, 0)), 0) AS shipping
       FROM units u
       JOIN (SELECT serial, MAX(scanned_at) AS at, ${localDay("MAX(scanned_at)")} AS day
               -- work-ok: FULFILLED only; no swap writes that state
               FROM scans WHERE accepted = 1 AND to_state = 'FULFILLED' GROUP BY serial) f
         ON f.serial = u.serial
       LEFT JOIN catalog c ON c.model_number = u.model_number
      /* Deliberately NOT filtered on u.state. The sale is established by the
         fulfilment scan joined above, and the scan log is immutable — so a sale
         stays in the month it happened even after the machine comes back. When
         this filtered on the unit's CURRENT state, returning a $650 machine
         erased its sale from the month it shipped AND the refund was subtracted
         again on the return day: one $650 return cost $1,300 on the books. */
      WHERE f.at >= ? AND f.at < ?
      GROUP BY f.day`,
    [amazonPct, ebayPct, startIso, endIso]
  );
  for (const s of shipped) {
    const r = at(s.day);
    if (!r) continue;
    r.revenue += Number(s.gross);
    r.fees += Number(s.fees);
    r.shipping += Number(s.shipping);
  }

  // Client bulk sales add to revenue on the day of the deal.
  for (const [k, v] of await clientMovesByDay(startIso, endIso)) {
    const r = at(k);
    if (r) r.revenue += v.revenue;
  }

  // Returns take their refund back off the day the machine came back.
  const refunds = await conn.all<{ returned_at: string; refund: number }>(
    "SELECT returned_at, refund FROM returns WHERE returned_at >= ? AND returned_at < ?",
    [startIso, endIso]
  );
  for (const ret of refunds) {
    const r = at(dayKey(ret.returned_at));
    if (r) r.revenue -= Number(ret.refund ?? 0);
  }

  /* Payroll per day: **piece pay from the scans, hours from the reader.** The
     hourly half was first-to-last scan within each ET day, which counts lunch
     and misses the hour before the first machine. `clockedHoursByDay` is now
     the single source both this and the Team page read, because two pages
     reporting different wages for one week is one number too many. */
  const workScans = await conn.all<{
    employee_id: number; scanned_at: string; to_state: string | null;
    hourly_wage: number; per_machine: number | null;
  }>(
    `SELECT s.employee_id, s.scanned_at, s.to_state, e.hourly_wage, e.per_machine
       FROM scans s JOIN employees e ON e.id = s.employee_id
      WHERE e.role IN ('worker','manager') AND s.accepted = 1 AND s.bookkeeping = 0 AND s.scanned_at >= ? AND s.scanned_at < ?
      ORDER BY s.scanned_at`,
    [startIso, endIso]
  );
  const perWorkerDay = new Map<string, { first: string; last: string; machines: number; wage: number; bonus: number }>();
  for (const s of workScans) {
    const k = `${s.employee_id}|${dayKey(s.scanned_at)}`;
    const d = perWorkerDay.get(k);
    const productive =
      s.to_state === "REPAIRED" || s.to_state === "CLEANED" || s.to_state === "NEW" || s.to_state === "FULFILLED";
    if (!d) {
      perWorkerDay.set(k, {
        first: s.scanned_at, last: s.scanned_at, machines: productive ? 1 : 0,
        wage: Number(s.hourly_wage ?? 0), bonus: Number(s.per_machine ?? 0),
      });
    } else {
      d.last = s.scanned_at;
      if (productive) d.machines += 1;
    }
  }
  for (const [k, d] of perWorkerDay) {
    const r = at(k.split("|")[1]);
    if (!r) continue;
    r.payroll += d.machines * d.bonus;
  }

  /* Hours on the clock, priced at each person's wage. A worker with no PIN
     contributes nothing rather than an estimate: mixing a measured figure with
     an invented one under one heading leaves no way to tell which is which. */
  const wageByPin = new Map<string, number>(
    (
      await conn.all<{ device_pin: string; hourly_wage: number }>(
        `SELECT device_pin, hourly_wage FROM employees
          WHERE device_pin IS NOT NULL AND role IN ('worker','manager')`
      )
    ).map((x) => [String(x.device_pin), Number(x.hourly_wage ?? 0)])
  );
  for (const [key, hours] of await clockedHoursByDay(0, startIso, endIso)) {
    const [pin, day] = key.split("|");
    const r = at(day);
    if (r) r.payroll += hours * (wageByPin.get(pin) ?? 0);
  }

  // Expenses land on their entered date (already a YYYY-MM-DD business day).
  const startDay = dayKey(startIso);
  const exp = await conn.all<{ date: string; total: number }>(
    // scope-ok: Finance is the whole business — one set of books, not a
    // per-building P&L. Fees are billed to one eBay and one Amazon account.
    "SELECT date, COALESCE(SUM(amount), 0) AS total FROM expenses WHERE date >= ? GROUP BY date",
    [startDay]
  );
  for (const e of exp) {
    const r = at(e.date);
    if (r) r.expenses += Number(e.total);
  }

  for (const r of rows) r.profit = r.revenue - r.fees - r.shipping - r.payroll - r.expenses;
  return rows;
}


/**
 * How fast machines are being QR-coded.
 *
 * A label is the moment a machine enters the system, which is the origin scan —
 * the row reading SHIPMENT/EXISTING/RETURNS/DELIVERY → its starting stage. That
 * is one row per sticker printed, so counting them counts labels exactly.
 *
 * **The span is first sticker to last, not the whole day.** Dividing by hours
 * elapsed since midnight would report a collapsing rate over lunch and a
 * near-zero one first thing in the morning, which says nothing about how fast
 * the bench actually works. First-to-last is the stretch they were labelling,
 * so the figure means "while labelling, this many an hour" — and it does not
 * drift downwards overnight once everyone has gone home.
 *
 * A single label has no span and therefore no rate; that reads as "—" rather
 * than as infinity.
 */
const ORIGIN_STATES = new Set(["SHIPMENT", "DELIVERY", "EXISTING", "RETURNS"]);

export interface LabellingRate {
  labels: number;
  /** Clock hours in which any labelling happened. */
  activeHours: number;
  /** NaN when nothing was labelled at all. */
  perHour: number;
  byStation: { name: string; labels: number; activeHours: number; perHour: number }[];
}

/**
 * Labels per **active hour** — clock hours in which any labelling happened.
 *
 * The obvious measure, first sticker to last, is right for a full day and
 * nonsense for a short one: 81 labels between 8:32 and 8:37 is a five-minute
 * span, which divides out to **973 an hour**. Arithmetically correct, and it
 * told the owner nothing except that the metric was broken. The measure only
 * worked once the day was long enough to hide the problem.
 *
 * Counting the hours that had work in them fixes it at both ends. A morning
 * that has produced one burst reads as that burst's size — honest, and stable
 * as the day grows. A full day averages across the hours actually worked, so
 * lunch and the gaps between pallets do not drag it down the way wall-clock
 * elapsed time does.
 *
 * A day with one label is one active hour, which reads as one an hour. That is
 * the truth about that day.
 */
export function labellingRate(scans: ScanJoined[]): LabellingRate {
  /* Bucketed to the hour in East Coast time, because that is the clock the
     warehouse works to. */
  const hourKey = (iso: string) => `${dayKey(iso)}T${etHourOfDay(iso)}`;

  const hours = new Set<string>();
  const perStationHours = new Map<string, Set<string>>();
  const perStation = new Map<string, number>();
  let labels = 0;

  for (const s of scans) {
    if (!s.from_state || !ORIGIN_STATES.has(s.from_state)) continue;
    labels += 1;
    hours.add(hourKey(s.scanned_at));
    /* Only a station's own work is attributed to it. Labels made from the admin
       intake page are still labels and still count in the total. */
    if (s.kiosk_name) {
      perStation.set(s.kiosk_name, (perStation.get(s.kiosk_name) ?? 0) + 1);
      if (!perStationHours.has(s.kiosk_name)) perStationHours.set(s.kiosk_name, new Set());
      perStationHours.get(s.kiosk_name)!.add(hourKey(s.scanned_at));
    }
  }

  return {
    labels,
    activeHours: hours.size,
    perHour: hours.size > 0 ? labels / hours.size : NaN,
    byStation: [...perStation.entries()]
      .map(([name, n]) => ({
        name,
        labels: n,
        activeHours: perStationHours.get(name)?.size ?? 0,
        perHour: (perStationHours.get(name)?.size ?? 0) > 0 ? n / perStationHours.get(name)!.size : NaN,
      }))
      .sort((a, b) => b.labels - a.labels),
  };
}

export interface LabellingHour {
  hour: string;   // "07"
  labels: number;
}
export interface LabellingDetail {
  labels: number;
  activeHours: number;
  perHour: number;
  busiest: { hour: string; labels: number } | null;
  byHour: LabellingHour[];
  byWho: { name: string; station: boolean; labels: number; activeHours: number; perHour: number }[];
  byKind: { kind: string; labels: number }[];
  byDay: { day: string; labels: number; activeHours: number; perHour: number }[];
  /** Which machines, by model. Owner, 18 Sep 2026: *"I want it to show which
      models were QR coded with all the necessary info. Now it only shows what
      time."* One row per model: how many, what they were labelled as, where
      they came from, which batch, who did it, first and last sticker. */
  byModel: LabellingModel[];
}

export interface LabellingModel {
  model_number: string;
  item_name: string | null;
  labels: number;
  /** to_state at labelling, e.g. UNPROCESSED 40 · CLEANED 3. */
  labelledAs: { state: string; n: number }[];
  /** from_state origins: SHIPMENT, EXISTING, RETURNS, DELIVERY. */
  from: { kind: string; n: number }[];
  /** Batch names, with the id of the one batch when there is only one. */
  batches: { id: number | null; name: string; n: number }[];
  who: { name: string; n: number }[];
  first: string;
  last: string;
}

/**
 * Everything behind the QR-codes-per-hour tile.
 *
 * The tile is one number; this is the page that has to answer "why". Same
 * definition throughout — labels over the clock hours that had labelling in
 * them — so the headline here always ties out to the tile that led here.
 */
export function labellingDetail(scans: ScanJoined[]): LabellingDetail {
  const origin = scans.filter((s) => s.from_state && ORIGIN_STATES.has(s.from_state));

  const hours = new Set<string>();
  const byHour = new Map<string, number>();
  const byDay = new Map<string, { labels: number; hours: Set<string> }>();
  const byWho = new Map<string, { station: boolean; labels: number; hours: Set<string> }>();
  const byKind = new Map<string, number>();
  const byModel = new Map<string, {
    item_name: string | null; labels: number;
    as: Map<string, number>; from: Map<string, number>;
    batches: Map<string, { id: number | null; n: number }>; who: Map<string, number>;
    first: string; last: string;
  }>();

  for (const s of origin) {
    /* Per model, everything a person asks about a sticker after the fact. */
    const mk = s.model_number ?? "—";
    if (!byModel.has(mk)) {
      byModel.set(mk, {
        item_name: s.item_name, labels: 0, as: new Map(), from: new Map(),
        batches: new Map(), who: new Map(), first: s.scanned_at, last: s.scanned_at,
      });
    }
    const m = byModel.get(mk)!;
    m.labels += 1;
    m.as.set(s.to_state ?? "—", (m.as.get(s.to_state ?? "—") ?? 0) + 1);
    m.from.set(s.from_state!, (m.from.get(s.from_state!) ?? 0) + 1);
    const bn = s.source_name ?? "—";
    const b = m.batches.get(bn) ?? { id: s.source_id ?? null, n: 0 };
    b.n += 1; m.batches.set(bn, b);
    const wn = s.kiosk_name ?? s.employee_name ?? "—";
    m.who.set(wn, (m.who.get(wn) ?? 0) + 1);
    if (s.scanned_at < m.first) m.first = s.scanned_at;
    if (s.scanned_at > m.last) m.last = s.scanned_at;

    const day = dayKey(s.scanned_at);
    const hh = etHourOfDay(s.scanned_at);
    const key = `${day}T${hh}`;
    hours.add(key);
    byHour.set(hh, (byHour.get(hh) ?? 0) + 1);

    if (!byDay.has(day)) byDay.set(day, { labels: 0, hours: new Set() });
    const d = byDay.get(day)!;
    d.labels += 1;
    d.hours.add(key);

    /* A station is an actor like a person — same column, same weight. */
    const who = s.kiosk_name ?? s.employee_name ?? "—";
    if (!byWho.has(who)) byWho.set(who, { station: Boolean(s.kiosk_name), labels: 0, hours: new Set() });
    const w = byWho.get(who)!;
    w.labels += 1;
    w.hours.add(key);

    /* Where the machine came from — a truck, the shelf, a return. */
    byKind.set(s.from_state!, (byKind.get(s.from_state!) ?? 0) + 1);
  }

  /* Every hour of the working day, so a quiet hour reads as a gap rather than
     vanishing and making the day look busier than it was. */
  const present = [...byHour.keys()].map(Number);
  const lo = present.length ? Math.min(...present) : 7;
  const hi = present.length ? Math.max(...present) : 16;
  const hourRows: LabellingHour[] = [];
  for (let h = lo; h <= hi; h++) {
    const k = String(h).padStart(2, "0");
    hourRows.push({ hour: k, labels: byHour.get(k) ?? 0 });
  }
  const busiest = hourRows.reduce<LabellingHour | null>(
    (best, r) => (r.labels > 0 && (!best || r.labels > best.labels) ? r : best),
    null
  );

  return {
    labels: origin.length,
    activeHours: hours.size,
    perHour: hours.size > 0 ? origin.length / hours.size : NaN,
    busiest,
    byHour: hourRows,
    byWho: [...byWho.entries()]
      .map(([name, v]) => ({
        name, station: v.station, labels: v.labels, activeHours: v.hours.size,
        perHour: v.hours.size > 0 ? v.labels / v.hours.size : NaN,
      }))
      .sort((a, b) => b.labels - a.labels),
    byKind: [...byKind.entries()]
      .map(([kind, labels]) => ({ kind, labels }))
      .sort((a, b) => b.labels - a.labels),
    byDay: [...byDay.entries()]
      .map(([day, v]) => ({
        day, labels: v.labels, activeHours: v.hours.size,
        perHour: v.hours.size > 0 ? v.labels / v.hours.size : NaN,
      }))
      .sort((a, b) => a.day.localeCompare(b.day)),
    byModel: [...byModel.entries()]
      .map(([model_number, v]) => ({
        model_number,
        item_name: v.item_name,
        labels: v.labels,
        labelledAs: [...v.as.entries()].map(([state, n]) => ({ state, n })).sort((a, b) => b.n - a.n),
        from: [...v.from.entries()].map(([kind, n]) => ({ kind, n })).sort((a, b) => b.n - a.n),
        batches: [...v.batches.entries()].map(([name, b]) => ({ id: b.id, name, n: b.n })).sort((a, b) => b.n - a.n),
        who: [...v.who.entries()].map(([name, n]) => ({ name, n })).sort((a, b) => b.n - a.n),
        first: v.first,
        last: v.last,
      }))
      .sort((a, b) => b.labels - a.labels),
  };
}

export interface StageFlow {
  /** Machines that arrived in this stage today. */
  in: number;
  /** Machines that left it today. */
  out: number;
}

/**
 * Today's movement through each stage — what came in, what went out.
 *
 * The stage tiles show a standing count, which answers "how much is there" and
 * says nothing about whether the floor is moving. Ten machines going from
 * unprocessed to tested is the same tile reading 3,641 before and after unless
 * you happen to remember yesterday's number.
 *
 * A scan carries both ends of the move, so this is one pass over today's
 * accepted scans: every `to_state` is an arrival, every `from_state` a
 * departure. A machine tested and then cleaned on the same day counts in both
 * places, which is correct — it really did pass through.
 *
 * Origins (`RETURNS`, `SHIPMENT`, `EXISTING`) appear only as a `from_state`, so
 * intake shows as arrivals into UNPROCESSED with nothing leaving anywhere.
 */
export async function stageFlowToday(warehouseId: number): Promise<Record<string, StageFlow>> {
  const conn = await db();
  const rows = await conn.all<{ from_state: string | null; to_state: string; n: number }>(
    `SELECT s.from_state, s.to_state, COUNT(*) AS n
       FROM scans s JOIN units u ON u.serial = s.serial
      WHERE s.accepted = 1 AND s.bookkeeping = 0
        AND u.warehouse_id = COALESCE(NULLIF(?,0), u.warehouse_id)
        AND s.scanned_at >= ?
      GROUP BY s.from_state, s.to_state`,
    [warehouseId, etDayStart(new Date(), 0).toISOString()]
  );
  const flow: Record<string, StageFlow> = {};
  const touch = (k: string) => (flow[k] ??= { in: 0, out: 0 });
  for (const r of rows) {
    const n = Number(r.n);
    touch(r.to_state).in += n;
    if (r.from_state) touch(r.from_state).out += n;
  }
  return flow;
}

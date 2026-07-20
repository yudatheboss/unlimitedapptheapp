import { db, nowIso, type Conn } from "./db";
import type {
  CatalogModel,
  Employee,
  ScanResult,
  Station,
  Unit,
  UnitState,
} from "./types";

/**
 * The one-way flowchart. Every scan is validated here, inside a transaction.
 * UNTESTED -> REPAIRED   (tester)
 * UNTESTED -> CLEANED    (cleaner, only for models flagged skip_testing)
 * REPAIRED -> CLEANED    (cleaner)
 * CLEANED  -> FULFILLED  (fulfiller)
 * UNTESTED/REPAIRED -> TRASH (tester or returns staff, reason required)
 * CLEANED  -> BUYER      (admin bulk move only — not via scanner)
 * Returns units run the identical chart, worked only by the returns station.
 */

const STATE_ORDER: Record<UnitState, number> = {
  LABELED: 0,
  UNTESTED: 1,
  REPAIRED: 2,
  CLEANED: 3,
  TRASH: 4,
  FULFILLED: 4,
  BUYER: 4,
};

export interface ProcessScanOptions {
  trashMode?: boolean;
  trashReasonId?: number | null;
  /** Admins (Test Lab / testing on their own account) act as a station. */
  stationOverride?: Station | null;
}

async function logScan(
  c: Conn,
  serial: string,
  model: string | null,
  employeeId: number,
  from: string | null,
  to: string | null,
  accepted: boolean,
  message: string,
  trashReasonId: number | null = null
) {
  await c.run(
    `INSERT INTO scans (serial, model_number, employee_id, scanned_at, from_state, to_state, trash_reason_id, accepted, message)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [serial, model, employeeId, nowIso(), from, to, trashReasonId, accepted ? 1 : 0, message]
  );
}

export async function processScan(
  rawSerial: string,
  employee: Employee,
  opts: ProcessScanOptions = {}
): Promise<ScanResult> {
  const serial = rawSerial.trim().toUpperCase();
  const conn = await db();

  return conn.tx(async (c): Promise<ScanResult> => {
    const unit = await c.get<Unit>("SELECT * FROM units WHERE serial = ?", [serial]);

    const station: Station | null =
      employee.role === "admin" ? opts.stationOverride ?? null : employee.station;

    if (!unit) {
      const msg = "Unknown code — not in the system.";
      await logScan(c, serial, null, employee.id, null, null, false, msg);
      return { accepted: false, code: "UNKNOWN_CODE", serial, message: msg };
    }

    const model = await c.get<CatalogModel>("SELECT * FROM catalog WHERE model_number = ?", [
      unit.model_number,
    ]);
    const itemName = model?.item_name ?? unit.model_number;

    const reject = async (code: ScanResult["code"], message: string): Promise<ScanResult> => {
      await logScan(c, serial, unit.model_number, employee.id, unit.state, null, false, message);
      return {
        accepted: false,
        code,
        serial,
        itemName,
        modelNumber: unit.model_number,
        state: unit.state,
        message,
      };
    };

    if (!station) {
      return reject("NO_STATION", "No station assigned to this account.");
    }

    // Returns is a separate copy of the flowchart with dedicated people.
    if (unit.track === "returns" && station !== "returns") {
      return reject("WRONG_TRACK", `This unit is in the RETURNS flow. (${itemName})`);
    }
    if (unit.track === "main" && station === "returns") {
      return reject("WRONG_TRACK", `This unit is in the MAIN flow, not returns. (${itemName})`);
    }

    if (unit.state === "LABELED") {
      return reject("NOT_ADDED", `${itemName} is labeled but not yet added to Untested Inventory.`);
    }

    // Trash: reason mandatory, only from repair-side states, before cleaning.
    if (opts.trashMode) {
      if (station !== "tester" && station !== "returns") {
        return reject("TRASH_NOT_ALLOWED", "Only repair / returns staff can trash units.");
      }
      if (unit.state !== "UNTESTED" && unit.state !== "REPAIRED") {
        return reject(
          "ALREADY_PAST",
          `This item is already ${unit.state}. It cannot be trashed from there.`
        );
      }
      if (!opts.trashReasonId) {
        return reject("TRASH_REASON_REQUIRED", "A trash reason is required. No reason, no trash.");
      }
      const from = unit.state;
      await c.run("UPDATE units SET state = 'TRASH' WHERE serial = ?", [serial]);
      const msg = `${itemName} trashed (from ${from}).`;
      await logScan(c, serial, unit.model_number, employee.id, from, "TRASH", true, msg, opts.trashReasonId);
      return {
        accepted: true,
        code: "TRASHED",
        serial,
        itemName,
        modelNumber: unit.model_number,
        fromState: from,
        toState: "TRASH",
        message: msg,
      };
    }

    // Determine this station's target transition.
    let target: UnitState | null = null;
    if (station === "tester") {
      if (unit.state === "UNTESTED") target = "REPAIRED";
    } else if (station === "cleaner") {
      if (unit.state === "REPAIRED") target = "CLEANED";
      else if (unit.state === "UNTESTED") {
        if (model?.skip_testing) target = "CLEANED";
        else {
          return reject(
            "NEEDS_TESTING",
            `${itemName} must be tested first — send it to repair.`
          );
        }
      }
    } else if (station === "fulfiller") {
      if (unit.state === "CLEANED") target = "FULFILLED";
    } else if (station === "returns") {
      if (unit.state === "UNTESTED") target = model?.skip_testing ? "CLEANED" : "REPAIRED";
      else if (unit.state === "REPAIRED") target = "CLEANED";
      else if (unit.state === "CLEANED") target = "FULFILLED";
    }

    if (!target) {
      // Distinguish "already past your stage" from "not there yet".
      const stageOf: Record<Station, UnitState> = {
        tester: "REPAIRED",
        cleaner: "CLEANED",
        fulfiller: "FULFILLED",
        returns: "FULFILLED",
      };
      const myStage = stageOf[station];
      if (STATE_ORDER[unit.state] >= STATE_ORDER[myStage]) {
        const sectionHint: Partial<Record<UnitState, string>> = {
          REPAIRED: "Move it to the clean section.",
          CLEANED: "Move it to the clean section.",
          FULFILLED: "It already shipped.",
          TRASH: "It is in the trash.",
          BUYER: "It was sold to a client.",
        };
        return reject(
          "ALREADY_PAST",
          `This item is already ${unit.state}. ${sectionHint[unit.state] ?? ""}`.trim()
        );
      }
      return reject(
        "NOT_READY",
        `This item is ${unit.state} — not ready for your station yet.`
      );
    }

    const from = unit.state;
    await c.run("UPDATE units SET state = ? WHERE serial = ?", [target, serial]);
    const msg = `${itemName}: ${from} → ${target}`;
    await logScan(c, serial, unit.model_number, employee.id, from, target, true, msg);
    return {
      accepted: true,
      code: "MOVED",
      serial,
      itemName,
      modelNumber: unit.model_number,
      fromState: from,
      toState: target,
      message: msg,
    };
  });
}

// ---------- Admin operations (also transactional) ----------

const SERIAL_CHARS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
function randomSuffix(len = 4): string {
  let s = "";
  for (let i = 0; i < len; i++) s += SERIAL_CHARS[Math.floor(Math.random() * SERIAL_CHARS.length)];
  return s;
}

/** Create N labeled units for a model under a source. Returns the serials. */
export async function createUnits(
  sourceId: number,
  modelNumber: string,
  quantity: number
): Promise<string[]> {
  const conn = await db();
  const source = await conn.get<{ id: number; track: string }>(
    "SELECT id, track FROM sources WHERE id = ?",
    [sourceId]
  );
  if (!source) throw new Error("Source not found");
  const serials: string[] = [];
  await conn.tx(async (c) => {
    const countRow = await c.get<{ n: number }>(
      "SELECT COUNT(*) AS n FROM units WHERE source_id = ? AND model_number = ?",
      [sourceId, modelNumber]
    );
    let seq = Number(countRow?.n ?? 0);
    for (let i = 0; i < quantity; i++) {
      seq += 1;
      let serial = "";
      // regenerate on the (astronomically unlikely) suffix collision
      for (;;) {
        serial = `S${sourceId}-${modelNumber}-${String(seq).padStart(4, "0")}-${randomSuffix()}`.toUpperCase();
        const exists = await c.get("SELECT 1 AS x FROM units WHERE serial = ?", [serial]);
        if (!exists) break;
      }
      await c.run(
        `INSERT INTO units (serial, model_number, source_id, track, state, created_at) VALUES (?, ?, ?, ?, 'LABELED', ?)`,
        [serial, modelNumber, sourceId, source.track, nowIso()]
      );
      serials.push(serial);
    }
  });
  return serials;
}

/** "Add to Untested Inventory" — flips every LABELED unit of a source in at once. */
export async function addSourceToUntested(sourceId: number): Promise<number> {
  const conn = await db();
  const res = await conn.run(
    `UPDATE units SET state = 'UNTESTED', untested_at = ? WHERE source_id = ? AND state = 'LABELED'`,
    [nowIso(), sourceId]
  );
  return res.changes;
}

/** Admin bulk move: N cleaned units of a model -> a client, at a per-move sale price. */
export async function bulkMoveToBuyer(
  buyerId: number,
  modelNumber: string,
  quantity: number,
  admin: Employee,
  salePrice = 0
): Promise<{ moved: number }> {
  const conn = await db();
  let moved = 0;
  await conn.tx(async (c) => {
    const units = await c.all<{ serial: string }>(
      `SELECT serial FROM units WHERE state = 'CLEANED' AND model_number = ? AND track = 'main'
       ORDER BY created_at LIMIT ?`,
      [modelNumber, quantity]
    );
    for (const u of units) {
      await c.run("UPDATE units SET state = 'BUYER', buyer_id = ? WHERE serial = ?", [buyerId, u.serial]);
      await logScan(c, u.serial, modelNumber, admin.id, "CLEANED", "BUYER", true, `Bulk move to client #${buyerId}`);
      moved++;
    }
    if (moved > 0) {
      await c.run(
        `INSERT INTO bulk_moves (buyer_id, model_number, quantity, sale_price, performed_by, performed_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [buyerId, modelNumber, moved, isFinite(salePrice) ? salePrice : 0, admin.id, nowIso()]
      );
    }
  });
  return { moved };
}

/** A customer return arrives: the unit re-enters the RETURNS track at Untested. */
export async function intakeReturn(rawSerial: string, admin: Employee): Promise<ScanResult> {
  const serial = rawSerial.trim().toUpperCase();
  const conn = await db();
  const unit = await conn.get<Unit>("SELECT * FROM units WHERE serial = ?", [serial]);
  if (!unit) {
    return { accepted: false, code: "UNKNOWN_CODE", serial, message: "Unknown serial — not in the system." };
  }
  const model = await conn.get<{ item_name: string }>(
    "SELECT item_name FROM catalog WHERE model_number = ?",
    [unit.model_number]
  );
  const itemName = model?.item_name ?? unit.model_number;
  const from = unit.state;
  await conn.tx(async (c) => {
    await c.run(
      `UPDATE units SET track = 'returns', state = 'UNTESTED', untested_at = ?, buyer_id = NULL WHERE serial = ?`,
      [nowIso(), serial]
    );
    await logScan(c, serial, unit.model_number, admin.id, from, "UNTESTED", true, `Return intake: ${itemName}`);
  });
  return {
    accepted: true,
    code: "MOVED",
    serial,
    itemName,
    modelNumber: unit.model_number,
    fromState: from,
    toState: "UNTESTED",
    message: `${itemName} added to Returns → Untested.`,
  };
}

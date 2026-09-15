import { db, nowIso, type Conn } from "./db";
import { notReserved } from "./reserved";
import { duration } from "./format";
import { STOCK_POOLS, STRIP_REASON_ID, reasonVisibleTo } from "./types";
import type {
  CatalogModel,
  Employee,
  ScanResult,
  Station,
  StockPool,
  Unit,
  UnitState,
  UnitCondition,
} from "./types";

/**
 * The one-way flowchart. Every scan is validated here, inside a transaction.
 * Refurbished. Cleaning is the only step every machine must pass; repair is a
 * detour for the ones that need it. A coffee mug goes straight to a cleaner,
 * who plugs it in, looks it over and cleans it. A machine with a broken pump
 * goes to the technician first. Both leave through the same door.
 *   UNPROCESSED -> REPAIRED   (technician — only if it needs work)
 *   UNPROCESSED -> CLEANED    (cleaner — the simple items, straight through)
 *   REPAIRED    -> CLEANED    (cleaner)
 *   CLEANED     -> FULFILLED  (packer)
 *
 * New in box — its own two-step track. It is never repaired and never cleaned,
 * so it never enters those buckets and nobody is credited for that work.
 * Either the technician or a cleaner can check it in; a sealed box does not
 * care which of them opens the shelf:
 *   UNPROCESSED -> NEW        (technician or cleaner)
 *   NEW -> FULFILLED          (packer)
 *
 * Either track:
 *   UNPROCESSED/REPAIRED/NEW -> TRASH  (technician, cleaner or returns; reason required)
 *   CLEANED/NEW -> BUYER               (admin bulk move only — not via scanner)
 *   BUYER -> CLEANED/NEW/TRASH         (the sold-swap: a machine marked sold
 *                                       turns up here, so the sale moves to
 *                                       another of the same model. Always
 *                                       paired — one out, one in, never alone)
 * Returns units run the identical chart, worked only by the returns station.
 */

/** How far along a unit is. NEW sits where CLEANED does: ready to leave. */
const STATE_ORDER: Record<UnitState, number> = {
  UNPROCESSED: 1,
  REPAIRED: 2,
  CLEANED: 3,
  NEW: 3,
  TRASH: 4,
  FULFILLED: 4,
  BUYER: 4,
  /* A cancelled label is not further along the flow — it is off it entirely. It
     is refused before this map is ever consulted; the value exists so the type
     stays exhaustive and a future state cannot be forgotten here silently. */
  VOID: 4,
};

/**
 * The station that would accept this machine right now — what needs to happen
 * next, not what the person just tried. Returned on every rejection so the
 * scanner can say exactly which mode to be in, and offer to switch to it.
 */
function stationThatWants(state: UnitState, track: string, isNew: boolean): Station | null {
  if (track === "returns") {
    return state === "UNPROCESSED" || state === "REPAIRED" || state === "CLEANED" || state === "NEW"
      ? "returns"
      : null;
  }
  switch (state) {
    case "UNPROCESSED":
      // Every machine must be cleaned; only some need the technician. So the
      // step it definitely still needs is the cleaner.
      return isNew ? "tester" : "cleaner";
    case "REPAIRED":
      return isNew ? null : "cleaner";
    case "CLEANED":
    case "NEW":
      return "fulfiller";
    default:
      return null; // trashed, shipped or sold — nobody scans it again
  }
}

export interface ProcessScanOptions {
  trashMode?: boolean;
  trashReasonId?: number | null;
  /** Admins (Test Lab / testing on their own account) act as a station. */
  stationOverride?: Station | null;
  /** Cleaner flags an unprocessed unit as new-in-box: → NEW, condition NEW. */
  markNew?: boolean;
  /** The tap that answers the mark-new prompt. Without it the scan only asks. */
  confirmMarkNew?: boolean;
  /** Fulfiller confirmed a NEW unit really is new-in-box → allow the ship. */
  confirmNew?: boolean;
}

/**
 * A cleaner who means to trash a machine but forgets to arm trash mode instead
 * *cleans* it — a cleaner's default move on an unprocessed unit — and cleaning
 * can't normally be undone by scan. This window lets that exact mistake be
 * caught: within it, the worker who just cleaned a unit may still scrap it.
 * After it passes, the clean is locked in — the machine can no longer be
 * trashed by scan (only an admin editing the database could change it).
 */
const SELF_CLEAN_UNDO_MS = 15 * 60 * 1000;

/**
 * The shortest believable round trip. A machine has to reach the customer, be
 * unwanted, and travel back — that cannot happen in an afternoon. Anything
 * scanned back sooner is a mistake (usually a mis-scanned fulfilment), so the
 * scanner refuses it rather than inventing a return that never happened.
 */
const RETURN_MIN_MS = 2 * 24 * 60 * 60 * 1000;

/**
 * True when THIS worker set THIS unit to CLEANED within the undo window and it
 * has not moved since. The unit still being CLEANED means their clean is the
 * last accepted move, so a fresh timestamp on their CLEANED scan is enough.
 */
async function cleanedThisRecently(c: Conn, serial: string, employeeId: number): Promise<boolean> {
  const row = await c.get<{ scanned_at: string }>(
    `SELECT scanned_at FROM scans
      WHERE serial = ? AND employee_id = ? AND accepted = 1 AND bookkeeping = 0 AND to_state = 'CLEANED'
      ORDER BY scanned_at DESC LIMIT 1`,
    [serial, employeeId]
  );
  if (!row) return false;
  return Date.now() - new Date(row.scanned_at).getTime() <= SELF_CLEAN_UNDO_MS;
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
  trashReasonId: number | null = null,
  at: string = nowIso(),
  /* **A note the system wrote about itself, not a job somebody did.**
     Defaulted off, so every existing call keeps its meaning and only the swap
     paths have to opt in. See `src/lib/work.ts`. */
  bookkeeping = false
) {
  await c.run(
    `INSERT INTO scans (serial, model_number, employee_id, scanned_at, from_state, to_state, trash_reason_id, accepted, message, bookkeeping)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [serial, model, employeeId, at, from, to, trashReasonId, accepted ? 1 : 0, message, bookkeeping ? 1 : 0]
  );
}

/* scope-ok: every query below works on one serial or one model within a scan
   that has already passed the cross-building refusal above, so a scan can never
   read or move a machine in another building. The stock picks in
   `bulkMoveToBuyer` are the exception and take the client's building. */
export async function processScan(
  rawSerial: string,
  employee: Employee,
  opts: ProcessScanOptions = {}
): Promise<ScanResult> {
  const serial = rawSerial.trim().toUpperCase();
  const conn = await db();

  return conn.tx(async (c): Promise<ScanResult> => {
    const unit = await c.get<Unit>("SELECT * FROM units WHERE serial = ?", [serial]);

    // Admins pick a station explicitly; workers who cover several pick theirs
    // on the scanner. The route has already checked they are allowed it.
    // Everyone works the station they hold. The route has already checked the
    // requested one is theirs, so this is either that choice or their default.
    const station: Station | null = opts.stationOverride ?? employee.station;

    if (!unit) {
      const msg = "Unknown code — not in the system.";
      await logScan(c, serial, null, employee.id, null, null, false, msg);
      return { accepted: false, code: "UNKNOWN_CODE", serial, message: msg };
    }

    const model = await c.get<CatalogModel>("SELECT * FROM catalog WHERE model_number = ?", [
      unit.model_number,
    ]);
    const itemName = model?.item_name ?? unit.model_number;

    /* The machine has to be in the same building as the person scanning it.
       Without this a mis-typed or duplicated sticker in New York could move a
       machine sitting on a shelf in Florida, and nothing would ever surface it —
       the count would simply be wrong in two places at once.

       **Fail-safe on purpose:** it refuses only when both buildings are known
       and they differ. Anything unknown is allowed through, because every
       existing machine and every existing account is Groveland's and the last
       thing this should do is start refusing scans that worked yesterday. */
    const mine = (employee as Employee & { warehouse_id?: number | null }).warehouse_id ?? null;
    const its = (unit as Unit & { warehouse_id?: number | null }).warehouse_id ?? null;
    if (mine != null && its != null && mine !== its) {
      /* **The building swap: the same rule as the sold-swap, for the same
         reason.** Owner, 15 Sep 2026: *"If someone in Florida scans an Airwrap
         and it is in Florida, obviously it is not in New York. Apply the
         swapping logic to New York and Florida also."*

         He is right, and it is the rule this file already lives by: the machine
         in the worker's hand is the fact, and the record moves to match it. A
         pallet went south and 168 records were re-tagged by script, but a
         script cannot know which 168 serials were on the truck. So when a
         building scans a machine the records put in the other one, and there
         is an identical machine here on the same shelf to trade places with,
         the two swap buildings. Both buildings keep exactly the count they had
         for that model on that shelf; only which serial is where changes, and
         that is the thing the scan just proved.

         **It trades; it never moves.** With no identical machine here to send
         the other way, the scan is refused exactly as before, because a swap
         that only goes one way is a machine moved between warehouses by
         bookkeeping alone, which is the thing the refusal exists to prevent.
         Stock shelves only: a machine that is sold, reserved or scrapped is
         somebody's, and its building is not the scanner's to change. */
      const STOCK: UnitState[] = ["UNPROCESSED", "REPAIRED", "CLEANED", "NEW"];
      const standIn = STOCK.includes(unit.state as UnitState)
        ? await c.get<{ serial: string }>(
            `SELECT serial FROM units
              WHERE model_number = ? AND state = ? AND track = 'main' AND serial <> ?
                AND warehouse_id = ? AND buyer_id IS NULL
                AND ${notReserved("units")}
              ORDER BY created_at LIMIT 1`,
            [unit.model_number, unit.state, serial, mine]
          )
        : undefined;
      const where = await c.get<{ name: string }>("SELECT name FROM warehouses WHERE id = ?", [its]);
      if (!standIn) {
        const msg = `${itemName} is in ${where?.name ?? "another warehouse"}, not this one.`;
        await logScan(c, serial, unit.model_number, employee.id, unit.state, null, false, msg);
        return { accepted: false, code: "WRONG_TRACK", serial, itemName, modelNumber: unit.model_number, state: unit.state, message: msg };
      }
      const here = await c.get<{ name: string }>("SELECT name FROM warehouses WHERE id = ?", [mine]);

      const shelfCount = async (wh: number) =>
        Number((await c.get<{ n: number }>(
          "SELECT COUNT(*) AS n FROM units WHERE model_number = ? AND state = ? AND warehouse_id = ?",
          [unit.model_number, unit.state, wh]
        ))?.n ?? -1);
      const hereBefore = await shelfCount(mine);
      const thereBefore = await shelfCount(its);

      // Both re-assert the building they read, so two scanners racing on the
      // same pair cannot trade the same machine twice.
      const came = await c.run(
        "UPDATE units SET warehouse_id = ? WHERE serial = ? AND warehouse_id = ?",
        [mine, serial, its]
      );
      const went = await c.run(
        "UPDATE units SET warehouse_id = ? WHERE serial = ? AND warehouse_id = ?",
        [its, standIn.serial, mine]
      );
      if (came.changes !== 1 || went.changes !== 1) {
        throw new Error(
          `building swap moved ${came.changes} in and ${went.changes} out; exactly 1 each was required`
        );
      }
      /* The invariant, checked rather than trusted: each building holds
         exactly as many of this model on this shelf as it did a moment ago. */
      if ((await shelfCount(mine)) !== hereBefore || (await shelfCount(its)) !== thereBefore) {
        throw new Error(`building swap changed a shelf count for ${unit.model_number}`);
      }

      const hereName = here?.name ?? "this building";
      const thereName = where?.name ?? "the other building";
      await logScan(
        c, serial, unit.model_number, employee.id, unit.state, unit.state, true,
        `Scanned in ${hereName} while booked in ${thereName}. Traded places with ${standIn.serial}.`,
        null, nowIso(), true
      );
      await logScan(
        c, standIn.serial, unit.model_number, employee.id, unit.state, unit.state, true,
        `Booked to ${thereName} in place of ${serial}, which was scanned in ${hereName}.`,
        null, nowIso(), true
      );
      /* And the scan carries straight on: the machine is here, which is what
         the worker already knew. The correction lives in the log. */
      (unit as Unit & { warehouse_id?: number | null }).warehouse_id = mine;
    }

    /* A cancelled label. Refused by name rather than as an unknown code: if this
       sticker is on a real machine, the person holding it needs to know which
       one it claims to be and that it was cancelled — "unknown code" would send
       them looking for a printer fault that is not there. */
    if (unit.state === "VOID") {
      const who = unit.voided_by
        ? await c.get<{ name: string }>("SELECT name FROM employees WHERE id = ?", [unit.voided_by])
        : null;
      const es = employee.language === "es";
      const msg = es
        ? `Etiqueta cancelada — ${itemName}. No la use.`
        : `This label was cancelled${who ? ` by ${who.name}` : ""} — ${itemName}. Do not use it.`;
      await logScan(c, serial, unit.model_number, employee.id, "VOID", null, false, msg);
      return { accepted: false, code: "VOIDED", serial, itemName,
               modelNumber: unit.model_number, state: "VOID", message: msg };
    }

    const reject = async (
      code: ScanResult["code"],
      message: string,
      extra?: Partial<ScanResult>
    ): Promise<ScanResult> => {
      await logScan(c, serial, unit.model_number, employee.id, unit.state, null, false, message);
      return {
        accepted: false,
        code,
        serial,
        itemName,
        modelNumber: unit.model_number,
        state: unit.state,
        nextStation: stationThatWants(unit.state, unit.track, unit.condition === "NEW"),
        message,
        ...extra,
      };
    };

    if (!station) {
      return reject("NO_STATION", "No station assigned to this account.");
    }

    /* **Verify only is a station, and it moves nothing.**
       It used to be the *absence* of a station, which meant the rule lived in
       the UI: hide the controls and hope. Now it is held deliberately, so it is
       enforced here — where it belongs, because the phone is not the only way
       in. Somebody holding it reads a machine's position and writes nothing;
       `/api/verify` is the path for that. */
    if (station === "verify") {
      return reject(
        "VERIFY_ONLY",
        `${itemName} is ${unit.state}. Verify only — this account does not move machines.`
      );
    }

    /* ------------------------------------------------------------------- *
     * A machine sold to a client that is still standing in our building.
     *
     * `bulkMoveToBuyer` sells by **model and quantity** — `bulk_moves` holds no
     * serial at all, so the deal is a count and the money is a count. It tags
     * the oldest N units BUYER, which is a *guess* about which machines
     * physically left on the pallet. Scanning one of them is proof this one did
     * not: it is in somebody's hand, here.
     *
     * So the tag moves. This unit goes back on the shelf and a machine still on
     * the shelf takes its place in the sale. The guess corrects itself as the
     * shelf is worked, and once a model runs out the assignment is exact —
     * every remaining one is genuinely sold. Same shape as `unit_order_link`:
     * an inference that a later observation supersedes.
     *
     * **THE COUNT NEVER MOVES.** One unit out of BUYER, one in, in the same
     * transaction, asserted below and rolled back if it ever fails to hold.
     * Sell 50 of 100 and 50 remain, whichever serials wear the tag.
     *
     * If nothing can take its place, **nothing happens at all** — releasing
     * this unit on its own would add one to stock and take one off the sale,
     * which is the single outcome that must never occur. That case means the
     * sale quantity itself is wrong, and it says so instead of papering over it.
     *
     * The returns station is excluded: a client machine coming back is a real
     * return and belongs to `intakeReturn`, not here.
     * ------------------------------------------------------------------- */
    if (unit.state === "BUYER" && station !== "returns") {
      /* What it was before the sale, and when the sale happened — both read off
         the unit's own BUYER scan. The date has to be inherited: a refund
         prices against the deal at-or-before it, so stamping the replacement
         with *today* would refund a machine from a cheap deal at an expensive
         deal's price. That exact bug is documented in `intakeReturn`. */
      const sold = await c.get<{ from_state: string | null; scanned_at: string }>(
        `SELECT from_state, scanned_at FROM scans
          -- work-ok: the client-sale note IS this machine's sale record and must be found
          WHERE serial = ? AND accepted = 1 AND to_state = 'BUYER'
          ORDER BY scanned_at DESC LIMIT 1`,
        [serial]
      );
      const wasState = (sold?.from_state ??
        (unit.condition === "NEW" ? "NEW" : "CLEANED")) as UnitState;
      const soldAt = sold?.scanned_at ?? nowIso();

      /* The replacement comes off the same shelf this was sold from. A
         refurbished machine and a sealed one are different products at
         different prices, so a refurb sale must never quietly become a
         new-in-box one — and a salvage sale stays within its own pile. */
      const shelf: (string | number)[] = [];
      let shelfWhere: string;
      if (wasState === "TRASH") {
        shelfWhere = "state = 'TRASH' AND disposition = ?";
        shelf.push(unit.disposition ?? "salvage");
      } else {
        shelfWhere = "state = ?";
        shelf.push(wasState);
      }

      /* The stand-in must be genuinely free. Two things it must not be:
         already on an eBay auction — which would promise one machine to a client
         and a bidder at once — or standing in a different building, which would
         move a machine between warehouses by bookkeeping alone. */
      const replacement = await c.get<{ serial: string }>(
        `SELECT serial FROM units
          WHERE ${shelfWhere} AND model_number = ? AND track = 'main' AND serial <> ?
            AND warehouse_id = ?
            AND ${notReserved("units")}
          ORDER BY created_at LIMIT 1`,
        [...shelf, unit.model_number, serial, (unit as Unit & { warehouse_id?: number | null }).warehouse_id ?? 1]
      );

      if (!replacement) {
        const msg =
          `${itemName} is booked as sold to a client and the stock says none are ` +
          `left. Put it aside and tell the office — nothing has been changed.`;
        await logScan(c, serial, unit.model_number, employee.id, "BUYER", null, false, msg);
        return {
          accepted: false,
          code: "SOLD_NO_SWAP",
          serial,
          itemName,
          modelNumber: unit.model_number,
          state: "BUYER",
          message: msg,
        };
      }

      const buyerId = unit.buyer_id;
      const before = await c.get<{ n: number }>(
        "SELECT COUNT(*) AS n FROM units WHERE model_number = ? AND state = 'BUYER'",
        [unit.model_number]
      );

      // Both updates re-assert the state they read, so two scanners racing on
      // the same shelf cannot promote the same machine twice.
      const released = await c.run(
        "UPDATE units SET state = ?, buyer_id = NULL WHERE serial = ? AND state = 'BUYER'",
        [wasState, serial]
      );
      const took = await c.run(
        "UPDATE units SET state = 'BUYER', buyer_id = ? WHERE serial = ? AND state = ?",
        [buyerId, replacement.serial, wasState]
      );
      if (released.changes !== 1 || took.changes !== 1) {
        // Throwing rolls the whole transaction back — including the release.
        throw new Error(
          `sold-swap moved ${released.changes} out and ${took.changes} in; exactly 1 each was required`
        );
      }

      /* The invariant, checked rather than trusted. If this ever fails the
         whole scan rolls back and the shelf is exactly as it was. */
      const after = await c.get<{ n: number }>(
        "SELECT COUNT(*) AS n FROM units WHERE model_number = ? AND state = 'BUYER'",
        [unit.model_number]
      );
      if (Number(after?.n ?? -1) !== Number(before?.n ?? -2)) {
        throw new Error(
          `sold-swap changed the sold count for ${unit.model_number}: ${before?.n} -> ${after?.n}`
        );
      }

      await logScan(
        c, serial, unit.model_number, employee.id, "BUYER", wasState, true,
        `Still in stock — the client sale moved to ${replacement.serial}.`,
        null, nowIso(), true
      );
      // Stamped with the ORIGINAL sale date, not today, so a later return
      // prices against the deal this machine is standing in for.
      await logScan(
        c, replacement.serial, unit.model_number, employee.id, wasState, "BUYER", true,
        `Sold to client #${buyerId} in place of ${serial}.`, null, soldAt, true
      );

      /* **The worker is told nothing, and does not scan twice.** Which serial
         is attached to a client's invoice is bookkeeping; the person holding
         the machine is cleaning or packing it and has no action to take. So the
         unit is put back where it was and the scan carries straight on as if it
         had never been mis-tagged — which is exactly what should have happened.
         The correction lives in the scan log, where the office reads it. */
      unit.state = wasState;
      unit.buyer_id = null;
    }

    /* ---------------------------------------------------------------------
     * RESERVED FOR AN AUCTION — the same swap, for the same reason.
     *
     * A machine on eBay is spoken for. If somebody scans it for anything else —
     * packing an Amazon order, most likely — then that machine is leaving, and
     * the auction behind it has nothing to sell.
     *
     * Which machine is on the auction does not matter. **One serial is one
     * machine of that model and they are interchangeable**, so the reservation
     * simply moves to another identical machine and the scan carries on. The
     * count of reserved machines never changes; that is asserted below and the
     * whole scan rolls back if it ever would.
     *
     * The packer is told nothing, because there is nothing for him to do. He is
     * holding a machine and shipping it, which is correct. The bookkeeping
     * catches up behind him.
     *
     * Not applied when the machine is being scanned FULFILLED against its own
     * auction — that is the sale completing, and the reservation should end with
     * it rather than hop to an innocent machine.
     * ------------------------------------------------------------------- */
    const heldBy = await c.get<{ id: number; status: string }>(
      "SELECT id, status FROM auction_listings WHERE serial = ? AND status IN ('live','sold')",
      [serial]
    );
    if (heldBy) {
      /* A sold auction being packed is the normal, correct end of the story:
         the machine ships against the auction it was won on. Leave it alone. */
      const packingItsOwnSale = heldBy.status === "sold" && station === "fulfiller";
      if (!packingItsOwnSale) {
        /* **A finished machine first, every time.** Moving the reservation onto
           something nobody has tested is how this went wrong: the auction ends
           up on a machine the floor is about to pick up, and the hop happens all
           over again. Cleaned and new-in-box sort ahead of everything else, so
           the reservation lands somewhere it can sit still.

           It falls back to any machine rather than refusing, because refusing
           stops a worker mid-job over bookkeeping — and a reservation on an
           unfinished machine is untidy, not dangerous. */
        const swapTo = await c.get<{ serial: string }>(
          `SELECT u.serial FROM units u
            WHERE u.model_number = ? AND u.track = 'main' AND u.serial <> ?
              AND u.warehouse_id = ?
              AND u.state IN ('UNPROCESSED','REPAIRED','CLEANED','NEW')
              AND NOT EXISTS (
                SELECT 1 FROM auction_listings a
                 WHERE a.serial = u.serial AND a.status IN ('live','sold'))
            ORDER BY (CASE WHEN u.state IN ('CLEANED','NEW') THEN 0 ELSE 1 END),
                     u.created_at LIMIT 1`,
          [unit.model_number, serial, (unit as Unit & { warehouse_id?: number | null }).warehouse_id ?? 1]
        );

        if (!swapTo) {
          /* Nothing to stand in for it. Refusing is the only safe answer: let
             this one go and the auction is left with no machine at all, which
             is a sale that cannot be honoured. */
          const msg =
            `${itemName} is on a live eBay auction and there is no other one to put ` +
            `in its place. Leave it and tell the office — nothing has been changed.`;
          await logScan(c, serial, unit.model_number, employee.id, unit.state, null, false, msg);
          return {
            accepted: false,
            code: "SOLD_NO_SWAP",
            serial,
            itemName,
            modelNumber: unit.model_number,
            state: unit.state,
            message: msg,
          };
        }

        const before = await c.get<{ n: number }>(
          `SELECT COUNT(*) AS n FROM auction_listings a JOIN units u ON u.serial = a.serial
            WHERE u.model_number = ? AND a.status IN ('live','sold')`,
          [unit.model_number]
        );

        /* Re-asserts the serial it read, so two scanners racing cannot move the
           same reservation twice. */
        const moved = await c.run(
          "UPDATE auction_listings SET serial = ? WHERE id = ? AND serial = ?",
          [swapTo.serial, heldBy.id, serial]
        );
        if (moved.changes !== 1) {
          throw new Error(`reservation swap moved ${moved.changes} rows; exactly 1 was required`);
        }

        const after = await c.get<{ n: number }>(
          `SELECT COUNT(*) AS n FROM auction_listings a JOIN units u ON u.serial = a.serial
            WHERE u.model_number = ? AND a.status IN ('live','sold')`,
          [unit.model_number]
        );
        if (Number(after?.n ?? -1) !== Number(before?.n ?? -2)) {
          throw new Error(
            `reservation swap changed the reserved count for ${unit.model_number}: ${before?.n} -> ${after?.n}`
          );
        }

        await logScan(
          c, serial, unit.model_number, employee.id, unit.state, unit.state, true,
          `Was reserved for an eBay auction — the reservation moved to ${swapTo.serial}.`,
          null, nowIso(), true
        );
      }
    }

    // Returns are NOT a separate flow. A returned machine re-enters normal
    // stock and anyone may work it; the returns worker simply has a station
    // that covers the whole journey, so he never switches modes.
    if (unit.track === "returns" && station !== "returns") {
      return reject("WRONG_TRACK", `This unit is in the RETURNS flow. (${itemName})`);
    }

    // Receiving a return: the machine shipped, and now it is back in our hands.
    // Only the returns station can do this, and only after a plausible gap —
    // a unit cannot ship and come home the same afternoon, so a too-recent
    // scan is a mistake (or a mis-scanned fulfilment), never a real return.
    if (unit.state === "FULFILLED" && station === "returns" && !opts.trashMode) {
      const shipped = await c.get<{ at: string }>(
        `SELECT MAX(scanned_at) AS at FROM scans
          -- work-ok: FULFILLED only; no swap writes that state
          WHERE serial = ? AND accepted = 1 AND to_state = 'FULFILLED'`,
        [serial]
      );
      const shippedAt = shipped?.at ? new Date(shipped.at).getTime() : null;
      if (shippedAt && Date.now() - shippedAt < RETURN_MIN_MS) {
        return reject(
          "TOO_SOON",
          `${itemName} shipped ${duration(Date.now() - shippedAt)} ago — too soon to be a return.`
        );
      }
      const now = nowIso();
      const back = await c.run(
        "UPDATE units SET state = 'UNPROCESSED', returned_at = ? WHERE serial = ? AND state = 'FULFILLED'",
        [now, serial]
      );
      if (back.changes === 0) {
        return reject("ALREADY_PAST", `${itemName} was just booked back in by someone else.`);
      }
      /* The `returns` table this used to write to was dropped in v35, when a
         return stopped being a record of its own and became ordinary stock
         carrying `returned_at`. The INSERT was left behind, so every scan down
         this path threw and rolled back: a machine coming home still wearing our
         sticker could not be booked in at all. Nothing has come through here
         since. The facts it wrote — who tested, cleaned and packed it, what it
         sold for — were never lost; they are on `units` and in the scan history,
         which is why one row could go. */
      const msg = `${itemName}: came back — added to unprocessed stock.`;
      await logScan(c, serial, unit.model_number, employee.id, "FULFILLED", "UNPROCESSED", true, msg);
      return {
        accepted: true, code: "MOVED", serial, itemName, modelNumber: unit.model_number,
        fromState: "FULFILLED", toState: "UNPROCESSED", message: msg,
      };
    }

    // Trash: reason mandatory, only from repair-side states, before cleaning.
    if (opts.trashMode) {
      // Cleaners plug every machine in, so they are often the ones who find a
      // dead or filthy unit. Packers never trash — by then it has passed twice.
      if (station !== "tester" && station !== "cleaner" && station !== "returns") {
        return reject("TRASH_NOT_ALLOWED", "Packers can't throw machines out.");
      }
      // Advanced machines — anything with a real scrap route (Magnifica,
      // Specialista) — are the technician's alone to scrap. Cleaners never test
      // these; they only clean, and only ever deal with the cheap machines. So a
      // cleaner (or returns worker) has no right to throw one out: it goes back
      // to the technician, who is the one who judges it dead or worth saving.
      const protectedModel = model?.scrap_route === "salvage" || model?.scrap_route === "warranty";
      if (protectedModel && station !== "tester") {
        return reject(
          "TRASH_NOT_ALLOWED",
          `Only the technician can scrap ${itemName}. Leave it for the technician.`
        );
      }
      // Normally a machine can only be trashed before it is cleaned. The one
      // exception: the worker who *just* cleaned it can still scrap it, to undo
      // a clean that was meant to be a trash (see SELF_CLEAN_UNDO_MS).
      const undoOwnClean =
        unit.state === "CLEANED" && (await cleanedThisRecently(c, serial, employee.id));
      /* A machine already pulled from stock may be **re-classified**, and that
         is not the same as trashing it twice. Domingo puts a broken Magnifica on
         the buyer's pallet, then later decides to strip it for parts — the
         machine has physically moved from one pile to another, and the app has
         to be able to follow it. Re-scanning it in remove mode and choosing a
         different reason is how.

         It is bounded by the station rules above, which is the whole point: a
         cleaner cannot re-classify a Magnifica, because a cleaner could not have
         scrapped it in the first place. Everyone may revise a decision their own
         station is entitled to make, and nobody may reach past that. */
      const reclassify = unit.state === "TRASH";
      if (
        unit.state !== "UNPROCESSED" &&
        unit.state !== "REPAIRED" &&
        unit.state !== "NEW" &&
        !undoOwnClean &&
        !reclassify
      ) {
        return reject(
          "ALREADY_PAST",
          `This item is already ${unit.state}. It cannot be trashed from there.`
        );
      }
      /* No reason yet? Then this scan is the *question*, not a failure.
         Everything above has already run — station, protected model, how far
         along it is — so by the time the worker is asked anything, the machine
         is known to be one they may remove. Nothing is written: this is not a
         rejected scan and must not litter the log with one.

         The options depend on the machine, which is exactly why they are
         computed here rather than fixed on the phone. A machine worth money
         whole gets one more: stripping it takes it off the buyer's pallet,
         because a machine with its lid gone cannot be sold. A cheap machine
         gets no such option — stripping something already bound for the bin
         changes nothing, so recording it would be noise. */
      if (!opts.trashReasonId) {
        const offered = await c.all<{ id: number; label: string; label_es: string | null;
          station: string | null; employee_ids: string | null; disposition: string | null;
          requires_disposition: string | null }>(
          "SELECT id, label, label_es, station, employee_ids, disposition, requires_disposition FROM trash_reasons WHERE active = 1 ORDER BY id"
        );
        /* A reason carrying `requires_disposition` is the way *off* a shelf, not
           onto one: "I took parts off it, now I'm throwing it out" only makes
           sense on a machine already in the strip pile. Offering it anywhere
           else would let a working machine be filed as stripped.

           Every ordinary reason leaves the column NULL and is unaffected. */
        /* Where a reason would actually send *this* machine, worked out the same
           way the write below does it. Used to hide options that cannot do
           anything, so the list only ever contains real moves. */
        const wouldSend = (r: { disposition: string | null }) =>
          station === "tester"
            ? r.disposition ?? model?.scrap_route ?? "trash"
            : "trash";

        const mine = offered.filter(
          (r) =>
            reasonVisibleTo(r, employee) &&
            // a shelf-exit reason belongs only on a machine already on that shelf
            (!r.requires_disposition ||
              (unit.state === "TRASH" && unit.disposition === r.requires_disposition)) &&
            /* ...nothing is offered that would land the machine where it
               already is. The guardrail below refuses those anyway, but an
               option whose only outcome is an error should never be drawn. */
            !(unit.state === "TRASH" && wouldSend(r) === (unit.disposition ?? "trash")) &&
            /* ...and a stripped machine can only go in the bin. It has parts
               missing, so it cannot go back on the buyer's pallet or into a
               warranty claim — the value it had whole is gone. Without this,
               "broken beyond repair" on a stripped Magnifica would file it as
               sellable again, because that reason defers to the model and the
               model still thinks it is worth money. */
            !(unit.disposition === "parts" && wouldSend(r) !== "trash") &&
            /* ...and the bin is the end of the line. A machine marked thrown out
               has left the building; nothing routes it back onto a pallet
               because a reason happens to defer to a model that still thinks it
               is worth money.

               The one way past this is a reason explicitly marked as belonging
               to the bin (`requires_disposition = 'trash'`), which is how an
               escape hatch would be built if one is ever wanted — from the admin
               page, without touching this file. */
            !(
              unit.state === "TRASH" &&
              (unit.disposition ?? "trash") === "trash" &&
              r.requires_disposition !== "trash"
            )
        );
        /* In the worker's own language. The list is data, not copy, so it cannot
           come from the phrasebook on the phone — the server has to send the
           right words. Reading `label_es` and then returning `label` is exactly
           the bug this replaced: every Spanish-speaking technician got an
           English list on a screen that was otherwise Spanish. A reason with no
           Spanish wording falls back to English rather than coming out blank. */
        const es = employee.language === "es";
        const say = (r: { label: string; label_es: string | null }) =>
          (es && r.label_es) || r.label;
        const seen = new Set<string>();
        const choices = mine
          .filter((r) => {
            const k = say(r).trim().toLowerCase();
            if (seen.has(k)) return false;
            seen.add(k);
            return true;
          })
          .map((r) => ({ id: r.id, label: say(r) }));
        /* The strip reason is appended by hand because its rule is about the
           *model* — only a machine worth money whole is worth stripping — which
           no column expresses. `seen` above only de-duplicates within the
           ordinary list, so if this reason is also switched on in the admin page
           it would arrive twice and read as two identical buttons. */
        /* The same rules for the hand-appended strip reason, which does not go
           through the filter above. Stripping is still valid on the buyer's
           pallet — taking it off the pallet is the entire point — but not on a
           machine already stripped, and not on one already binned. */
        const spent =
          unit.state === "TRASH" && ["parts", "trash"].includes(unit.disposition ?? "trash");
        if (
          protectedModel &&
          station === "tester" &&
          !spent &&
          !choices.some((ch) => ch.id === STRIP_REASON_ID)
        ) {
          const strip = await c.get<{ id: number; label: string; label_es: string | null }>(
            "SELECT id, label, label_es FROM trash_reasons WHERE id = ?",
            [STRIP_REASON_ID]
          );
          if (strip) {
            choices.push({
              id: strip.id,
              label: say(strip),
              note: es
                ? model?.scrap_route === "warranty"
                  ? "sale de la pila de garantía"
                  : "sale del palé del comprador"
                : model?.scrap_route === "warranty"
                  ? "comes off the warranty pile"
                  : "comes off the buyer's pallet",
            } as { id: number; label: string; note?: string });
          }
        }
        /* A machine with nowhere left to go. A binned one is the ordinary case:
           it is the end of the track and there is nothing to ask. Returning an
           empty question would draw a panel with no buttons and no way out. */
        if (choices.length === 0) {
          const shelf = DISPO_SHELF[unit.disposition ?? "trash"];
          return reject(
            "ALREADY_PAST",
            es
              ? `${itemName} ya está ${shelf?.es ?? "retirada"}. No queda nada por hacer.`
              : `${itemName} is already ${shelf?.en ?? "pulled from stock"}. There is nothing left to do with it.`
          );
        }
        return {
          accepted: false,
          code: "CHOOSE_REASON",
          serial,
          itemName,
          modelNumber: unit.model_number,
          state: unit.state as UnitState,
          choices,
          message: es
            ? reclassify
              ? `${itemName} — ya retirada. Elige a dónde va ahora.`
              : `${itemName} — ¿por qué se retira?`
            : reclassify
              ? `${itemName} — already pulled. Choose where it goes now.`
              : `${itemName} — why is it being removed?`,
        };
      }
      /* Stripping is the technician's call on a machine worth saving, and only
         that. Re-checked here because the phone is not the only way in. */
      if (opts.trashReasonId === STRIP_REASON_ID && !(protectedModel && station === "tester")) {
        return reject("TRASH_NOT_ALLOWED", `${itemName} is not one to strip for parts.`);
      }
      const from = unit.state;
      /* Where the machine goes: the **model decides, unless the reason names a
         destination**.

         The model is the default and the ordinary case — a Magnifica sells for
         parts, a Specialista or Maestro is worth a warranty claim, everything
         else is thrown out — and it is right regardless of who is holding the
         machine or what they say about it.

         The single exception is stripping. A machine is only worth selling
         whole; the moment a technician takes a lid off it, it is not sellable
         and must leave the pallet. That is a fact about the machine, not an
         opinion about it, which is why it overrides the model. It is also the
         only reason that carries a `disposition`, and it is offered only where
         it can be true.

         A cleaner or returns worker still produces plain trash: they handle the
         cheap stock nothing was ever going to be recovered from. */
      const reasonRow = await c.get<{ disposition: string | null }>(
        "SELECT disposition FROM trash_reasons WHERE id = ?",
        [opts.trashReasonId]
      );
      const disposition =
        station === "tester"
          ? reasonRow?.disposition ?? model?.scrap_route ?? "trash"
          : "trash";

      /* **A shelf is not a destination you can arrive at twice.**
         Re-classifying is for a machine that has physically moved from one pile
         to another. Picking the pile it is already on describes no movement, so
         it writes nothing and says so — the same answer the scanner already
         gives someone marking a NEW machine new.

         Without this, a second scan logged an identical move and the machine
         looked like it had been handled again, which is how a count of work
         done stops meaning anything. */
      if (reclassify && disposition === (unit.disposition ?? "trash")) {
        const shelf = DISPO_SHELF[disposition];
        return reject(
          "ALREADY_PAST",
          employee.language === "es"
            ? `${itemName} ya está ${shelf?.es ?? "en esa pila"}.`
            : `${itemName} is already ${shelf?.en ?? "on that pile"}.`
        );
      }

      // Same re-assertion as the ordinary move: two scans of one sticker must
      // not both succeed.
      const pulled = await c.run(
        "UPDATE units SET state = 'TRASH', disposition = ? WHERE serial = ? AND state = ?",
        [disposition, serial, from]
      );
      if (pulled.changes === 0) {
        return reject("ALREADY_PAST", `${itemName} was just moved by someone else.`);
      }
      // The confirmation names where it actually went, so the worker sees the
      // machine was saved (parts/warranty/bulk buyer), not just "trashed".
      const DISPO_MSG: Record<string, string> = {
        parts: "kept for parts",
        salvage: "set aside to sell for parts",
        warranty: "set aside for a warranty claim",
        trash: "thrown out",
      };
      const msg = reclassify
        ? `${itemName} moved to: ${DISPO_MSG[disposition] ?? "pulled from stock"}.`
        : `${itemName} ${DISPO_MSG[disposition] ?? "pulled from stock"} (from ${from}).`;

      /* **A worker may correct his own stop, until the machine moves on.**

         A tester marks a machine tested and only then finds it is scrap — which
         is ordinary, because the fault shows up while he is working on it.
         Logging REPAIRED and then TRASH made one decision look like two, and
         the history read as though the machine had been passed as good and
         condemned afterwards by somebody else.

         So if the stop the machine is standing at is **his own**, and nobody
         has touched it since, trashing it **replaces** that stop instead of
         adding another. The row that said REPAIRED becomes the row that says
         TRASH, and the history reads UNPROCESSED → TRASH: what actually
         happened at his bench.

         Two conditions, both required:
           - the last accepted scan is *his*, and
           - it is the one that put the machine where it is now.
         The moment the next station touches it, that stop is no longer his to
         change — his own row is not editable retroactively, only while the
         machine is still in front of him. This is the same permission a worker
         already has going forward: he can set his stop, so he can correct it.

         Expected to be rare. It is a fix for a mis-scan, not a workflow.
         Reviewable with the query in ROADMAP ("Watch the self-correction
         rate") — if it is being used often, something else is wrong. */
      /* A re-classification is a **new event**, not a correction: the machine
         genuinely moved from one pile to another, and both facts are true of
         their moment. So it is added beside the original rather than replacing
         it, and the piles read from the most recent one. The self-correction
         below is a different thing — a scan that should never have happened. */
      const lastScan = reclassify
        ? null
        : await c.get<{ id: number; employee_id: number | null; to_state: string | null }>(
        `SELECT id, employee_id, to_state FROM scans
          WHERE serial = ? AND accepted = 1 AND bookkeeping = 0 AND to_state IS NOT NULL
          ORDER BY scanned_at DESC, id DESC LIMIT 1`,
        [serial]
      );
      const correctingOwnStop =
        lastScan?.employee_id === employee.id && lastScan?.to_state === from;
      if (correctingOwnStop && lastScan) {
        await c.run(
          `UPDATE scans SET to_state = 'TRASH', trash_reason_id = ?, message = ?, scanned_at = ?
            WHERE id = ?`,
          [opts.trashReasonId, msg, nowIso(), lastScan.id]
        );
      } else {
        await logScan(c, serial, unit.model_number, employee.id, from, "TRASH", true, msg, opts.trashReasonId);
      }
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

    /* Cleaner reclassifies a machine as new-in-box: it skips cleaning and
       becomes ready to ship, priced as new.

       Allowed from **unprocessed or repaired**. It used to be unprocessed only,
       which assumed the cleaner is always the first person to look properly. In
       practice the tester sometimes passes a sealed machine straight through as
       repaired without opening it, and the cleaner is the one who notices it was
       never used. Refusing them then left no way to correct it without an admin,
       for a mistake the cleaner had just caught.

       Still cleaners only, and still never from CLEANED, NEW, FULFILLED or
       TRASH: those are either already there or already gone, and reopening them
       would be rewriting history rather than classifying a machine. */
    if (opts.markNew) {
      /* The technician sees sealed boxes on the same pallets the cleaner does —
         he is usually the first to open one — so he marks them too. Packers and
         returns workers still cannot: by their point the machine has been
         handled, and "new in box" would be a claim about a box somebody else
         already opened. */
      if (station !== "cleaner" && station !== "tester") {
        return reject(
          "MARK_NEW_BAD",
          "Only the technician or a cleaner can mark an item new in box."
        );
      }
      const from = unit.state;
      /* **Cleaned counts too.** A cleaner opens the box, finds the machine
         untouched inside, and says so — but if they have already scanned it
         clean, the old rule refused them and the machine shipped as refurbished
         at a refurbished price. It happened repeatedly: one Maestro was refused
         three times across ten days by two different people, who each knew it
         was new and could not record it.

         Still not from FULFILLED, TRASH or BUYER — those have left, and calling
         one of them new would be rewriting where it went rather than saying
         what it is. */
      if (from !== "UNPROCESSED" && from !== "REPAIRED" && from !== "CLEANED") {
        return reject("MARK_NEW_BAD", `A machine that is ${from} cannot be marked new.`);
      }
      /* Armed, machine read, nothing written — the scan is the question. Same
         shape as removing a machine: everything above has already run, so by
         the time anybody is asked anything the move is known to be allowed.
         Marking new skips cleaning and prices the machine as sealed, so it is
         worth one deliberate tap rather than a scan that cannot be taken back. */
      if (!opts.confirmMarkNew) {
        return {
          accepted: false,
          code: "CONFIRM_MARK_NEW",
          serial,
          itemName,
          modelNumber: unit.model_number,
          state: from,
          message: `${itemName} — ${employee.language === "es" ? "¿está nueva en su caja?" : "is this new in the box?"}`,
        };
      }
      /* Guarded on the state we actually read, so two people scanning the same
         machine at once cannot both win. */
      const marked = await c.run(
        "UPDATE units SET state = 'NEW', condition = 'NEW' WHERE serial = ? AND state = ?",
        [serial, from]
      );
      if (marked.changes === 0) {
        return reject("MARK_NEW_BAD", `${itemName} was just moved by someone else.`);
      }
      const msg = `${itemName}: marked NEW IN BOX — ready to ship.`;
      await logScan(c, serial, unit.model_number, employee.id, from, "NEW", true, msg);
      return {
        accepted: true, code: "MOVED", serial, itemName, modelNumber: unit.model_number,
        fromState: from, toState: "NEW", message: msg,
      };
    }

    // New-in-box stock runs the short track and never gets repaired or cleaned.
    const isNew = unit.condition === "NEW";

    // Determine this station's target transition.
    let target: UnitState | null = null;
    if (station === "tester") {
      if (unit.state === "UNPROCESSED") target = isNew ? "NEW" : "REPAIRED";
    } else if (station === "cleaner") {
      // Straight through, or after the technician — either way the cleaner is
      // the step every refurbished machine has to pass.
      if (unit.state === "UNPROCESSED") {
        // Advanced machines (a real scrap route — Magnifica, Specialista) must be
        // tested by the technician before anyone cleans them. A cleaner never
        // tests these, so an untested one is sent back rather than cleaned
        // straight through. New-in-box skips testing entirely and is never held.
        const advanced = model?.scrap_route === "salvage" || model?.scrap_route === "warranty";
        if (advanced && !isNew) {
          return reject(
            "NEEDS_TESTING",
            `${itemName} must be tested first — leave it for the technician.`
          );
        }
        target = isNew ? "NEW" : "CLEANED";
      } else if (unit.state === "REPAIRED") target = "CLEANED";
    } else if (station === "fulfiller") {
      if (unit.state === "CLEANED" || unit.state === "NEW") target = "FULFILLED";
      /* **A machine set aside is still stock, and still ships.**
         Pulled from the resale line does not mean gone: a Magnifica held for the
         broken-machine buyer, one Domingo has stripped, or a Specialista going
         back on a warranty claim all leave the building like anything else, and
         the packer should not be stopped at the door for it. It sold — as
         parts, as scrap, as a claim — and that is a shipment.

         Only plain `trash` is refused, because that one really was thrown out;
         scanning it means the sticker came off something in the bin. */
      else if (unit.state === "TRASH" && HELD_DISPOSITIONS.has(unit.disposition ?? "")) {
        target = "FULFILLED";
      }
    } else if (station === "returns") {
      // The returns worker tests AND cleans the same machine, so one scan takes
      // it all the way to Cleaned rather than stopping at Repaired — otherwise
      // he would scan the same unit twice for one continuous piece of work.
      if (unit.state === "UNPROCESSED") target = isNew ? "NEW" : "CLEANED";
      else if (unit.state === "REPAIRED") target = "CLEANED";
      else if (unit.state === "CLEANED" || unit.state === "NEW") target = "FULFILLED";
    }

    if (!target) {
      // Distinguish "already past your stage" from "not there yet".
      const stageOf: Record<Station, UnitState> = {
        tester: isNew ? "NEW" : "REPAIRED",
        cleaner: "CLEANED",
        fulfiller: "FULFILLED",
        returns: "FULFILLED",
        /* Unreachable — verify is refused far above — but the map has to be
           total, and "wherever it already is" is the honest answer. */
        verify: unit.state,
      };
      const myStage = stageOf[station];
      if (STATE_ORDER[unit.state] >= STATE_ORDER[myStage]) {
        const doneHint: Partial<Record<UnitState, string>> = {
          REPAIRED: "It's tested already — it needs cleaning next.",
          CLEANED: "It's cleaned already — it needs shipping next.",
          NEW: "It's new in box — it needs shipping next.",
          FULFILLED: "It already shipped.",
          TRASH: "It's in the trash.",
          BUYER: "It was sold to a client.",
        };
        // If this worker just cleaned it, they may have meant to trash it. Offer
        // the fix instead of a dead end, so a misclick doesn't need an admin.
        const canScrap =
          unit.state === "CLEANED" &&
          (station === "cleaner" || station === "returns") &&
          (await cleanedThisRecently(c, serial, employee.id));
        return reject(
          "ALREADY_PAST",
          `Already done: ${itemName}. ${doneHint[unit.state] ?? ""}`.trim(),
          canScrap ? { canScrap: true } : undefined
        );
      }
      const todoHint: Partial<Record<UnitState, string>> = {
        UNPROCESSED: "Nobody has worked on it yet — it needs cleaning first.",
        REPAIRED: "It hasn't been cleaned yet — it goes to the cleaners first.",
      };
      return reject(
        "NOT_READY",
        `Not ready: ${itemName}. ${todoHint[unit.state] ?? ""}`.trim()
      );
    }

    // Before a NEW unit ships, the packer confirms it really is new-in-box, so
    // a mislabelled machine is never sent to a customer as new. The scanner
    // shows a "ship as new?" prompt and re-sends with confirmNew on yes; on no
    // it just dismisses. Not logged — it is a prompt, not a rejection.
    if (target === "FULFILLED" && unit.state === "NEW" && station === "fulfiller" && !opts.confirmNew) {
      return {
        accepted: false,
        code: "CONFIRM_NEW",
        serial,
        itemName,
        modelNumber: unit.model_number,
        state: unit.state,
        message: `Is ${itemName} new in the box?`,
      };
    }

    const from = unit.state;
    // Every move re-asserts the state it was validated against. Two phones can
    // read the same sticker in the same instant — common on a pallet of
    // identical machines — and without this both transactions wrote the move
    // and both logged an accepted scan, so one machine counted twice on the
    // leaderboard and paid a piece-rate worker twice. The second writer now
    // updates zero rows and is refused.
    let moved;
    if (target === "FULFILLED") {
      // A scan records that a machine shipped. It does not decide what the
      // machine sold for, and no longer pretends to.
      //
      // Until 2026-08-02 this line also copied `catalog.avg_price` onto the
      // unit. That was written when nothing else knew the price. Two things
      // then made it wrong: Amazon's ledger now carries the real figure per
      // order line, and `avg_price` was relabelled as the **client** price —
      // what a bulk buyer pays. So every Amazon shipment was being stamped with
      // a bulk-buyer figure it never sold for. 168 machines carried one,
      // sometimes $100 out; they are exported to
      // `sold-price-stamps-*.json` and left in place as a record of what the
      // old system believed.
      //
      // `sold_price` itself stays, and is still written by `bulkMoveToBuyer` —
      // where a person types the price actually negotiated for a client
      // shipment. That is a real number about a real sale. This was not.
      moved = await c.run("UPDATE units SET state = ? WHERE serial = ? AND state = ?", [
        target,
        serial,
        from,
      ]);
    } else {
      moved = await c.run("UPDATE units SET state = ? WHERE serial = ? AND state = ?", [
        target,
        serial,
        from,
      ]);
    }
    if (moved.changes === 0) {
      return reject("ALREADY_PAST", `${itemName} was just moved by someone else.`);
    }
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

/**
 * Create N units for a model under a shipment, entering at `startStage`.
 * Fresh trucks use UNPROCESSED; the other stages exist for stock that was
 * already tested or cleaned before this system was in place.
 */
/**
 * Where a machine came from, named for the log.
 *
 * These are not states a unit can be in — they are the doorway it came through,
 * and a machine passes through exactly one of them, once. Writing the origin as
 * the `from_state` of a first scan means the history of every machine starts
 * somewhere real instead of starting mid-sentence.
 */


/**
 * Piles that are **held goods, not write-offs**.
 *
 * A machine on one of these was pulled off the resale line but kept: sold whole
 * to the broken-machine buyer, stripped for parts, or held for a warranty
 * claim. It still leaves the building, so the packer may ship it. Plain `trash`
 * is the only real write-off and is not shippable — a sticker scanned off
 * something in the bin is a mistake, not an order.
 */
/** Where each shelf is, in the words a worker would use for it — in both
    languages, because this is spoken to whoever is holding the scanner. */
const DISPO_SHELF: Record<string, { en: string; es: string }> = {
  parts: { en: "in the strip pile", es: "en la pila de piezas" },
  salvage: { en: "on the buyer's pallet", es: "en el palé del comprador" },
  warranty: { en: "on the warranty pile", es: "en la pila de garantía" },
  trash: { en: "thrown out", es: "tirada" },
};

const HELD_DISPOSITIONS = new Set(["salvage", "parts", "warranty"]);

const ORIGIN_OF: Record<string, string> = {
  shipment: "SHIPMENT",
  delivery: "DELIVERY",
  existing: "EXISTING",
  returns: "RETURNS",
};

export async function createUnits(
  sourceId: number,
  modelNumber: string,
  quantity: number,
  startStage: UnitState = "UNPROCESSED",
  condition: UnitCondition = "REFURBISHED",
  /**
   * Who logged it, and — when the machine is scrap on arrival — why.
   *
   * A machine that starts in TRASH is thrown out by this very row, so the
   * reason belongs on it. Without one the unit reads as scrapped with no
   * verdict, which is the one thing the Losses page cannot explain.
   */
  author: {
    employeeId?: number | null;
    kioskId?: number | null;
    trashReasonId?: number | null;
    /**
     * Which scrap pile, when the machine lands in TRASH. Ignored otherwise.
     *
     * **Without this a machine scrapped on arrival was unsellable.** A client
     * sale of broken goods drains `state = 'TRASH' AND disposition = ?`, so a
     * TRASH unit with a NULL disposition sits on no shelf at all: not working
     * stock, not salvage, not parts. It also reads as thrown out, which puts it
     * on the Losses page as money gone — the exact opposite of stock bought to
     * be sold on.
     *
     * Set explicitly rather than inferred from the model's `scrap_route`,
     * because the two answer different questions. `scrap_route` is where a
     * machine goes when a technician condemns it at the bench, and it is NULL
     * for most models — which would quietly land a bought-to-resell pallet in
     * the loss bucket with no reason attached.
     */
    disposition?: string | null;
  } = {}
): Promise<string[]> {
  const conn = await db();
  const source = await conn.get<{ id: number; track: string; kind: string; warehouse_id: number | null }>(
    "SELECT id, track, kind, warehouse_id FROM sources WHERE id = ?",
    [sourceId]
  );
  if (!source) throw new Error("Source not found");
  // Everything logged under a returns batch is a return: it goes into normal
  // stock like any other machine, carrying the date it came back.
  const returnedAt = source.kind === "returns" ? nowIso() : null;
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
      // Units are in inventory the moment they're created — no separate
      // "add to inventory" step. untested_at anchors the time-to-ship clock.
      await c.run(
        /* The machine is in the building its batch arrived at — inherited, never
           asked for, so a unit cannot end up somewhere its own batch is not. */
        `INSERT INTO units (serial, model_number, source_id, track, state, condition, untested_at, returned_at, warehouse_id, disposition, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          serial, modelNumber, sourceId, source.track, startStage, condition,
          nowIso(), returnedAt, source.warehouse_id ?? 1,
          /* Only a scrapped machine sits on a scrap pile. Anything else has no
             disposition to record, and writing one would be a claim about a
             machine that is still on the ordinary shelf. */
          startStage === "TRASH" ? author.disposition ?? null : null,
          nowIso(),
        ]
      );
      /* Every machine gets a first row saying where it came from.
         Before this a unit simply appeared in a state, and `scans` only knew
         about it once somebody moved it — so a machine scrapped on arrival was
         indistinguishable from one that had always been scrap, and nothing
         recorded that it had ever been on a truck.
         The origin is the batch's own kind, so the log reads as a sentence:
         SHIPMENT -> UNPROCESSED, RETURNS -> TRASH, EXISTING -> CLEANED. Purely
         additive: it takes nothing away and changes no state. */
      await c.run(
        `INSERT INTO scans (serial, model_number, employee_id, kiosk_id, scanned_at,
                            from_state, to_state, trash_reason_id, accepted, message)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
        [
          serial,
          modelNumber,
          author.kioskId ? null : author.employeeId ?? null,
          author.kioskId ?? null,
          nowIso(),
          ORIGIN_OF[source.kind] ?? "EXISTING",
          startStage,
          /* Only meaningful when the machine lands in TRASH; anything else has
             nothing to explain. */
          startStage === "TRASH" ? author.trashReasonId ?? null : null,
          `Logged in from ${(ORIGIN_OF[source.kind] ?? "EXISTING").toLowerCase()}.`,
        ]
      );
      serials.push(serial);
    }
  });
  return serials;
}

/** Admin bulk move: N cleaned units of a model -> a client, at a per-move sale price. */
export async function bulkMoveToBuyer(
  buyerId: number,
  modelNumber: string,
  quantity: number,
  admin: Employee,
  salePrice = 0,
  /** When the client actually took them. Defaults to now; backdate to log past deals. */
  movedAt: string = nowIso(),
  /** Which shelf to sell off. Working stock unless a scrap pool is named. */
  pool: StockPool = "stock",
  /**
   * Narrows working stock to one condition. A refurbished machine and a sealed
   * new-in-box one are different products at very different prices, so they are
   * sold as separate lines. Omitted = either, which is how this behaved before
   * conditions were split out.
   */
  kind?: "refurb" | "new",
  /**
   * **Which building the pallet leaves — the one the sale is being made in.**
   *
   * This used to be read off `buyers.warehouse_id`, on the reasoning that a
   * client belonged to a building. They do not: the same company buys from both
   * docks, and once the client list is shared a New York admin selling to a
   * client first added in Florida would have silently loaded FLORIDA machines
   * and marked them sold. Paper moves, shelves do not.
   *
   * The caller passes `currentWarehouse(admin).id`, never a combined-view scope
   * — "which building did this pallet leave" has no answer across two of them.
   * Defaults to Groveland so an old call cannot silently sell from nowhere.
   */
  warehouseId: number = 1
): Promise<{ moved: number; heldByAuction: number }> {
  const conn = await db();
  let moved = 0;
  /** How many were passed over because an auction has them. */
  let shortByAuction = 0;
  await conn.tx(async (c) => {
    // Working stock is anything ready to leave: CLEANED is a finished refurb,
    // NEW is a sealed box. The scrap pool sells a machine that was pulled from
    // resale — it is still sitting in TRASH carrying its disposition, and
    // selling it whole to a client is exactly why it was set aside instead of
    // thrown out. Taking it out of TRASH is what deducts it from that pile.
    const stockWhere =
      kind === "refurb" ? "state = 'CLEANED'"
      : kind === "new" ? "state = 'NEW'"
      : "state IN ('CLEANED','NEW')";
    const where = pool === "stock" ? stockWhere : "state = 'TRASH' AND disposition = ?";
    const poolParams: (string | number)[] = pool === "stock" ? [] : [pool];
    /* A machine on a live or won eBay auction is NOT available to a client, and
       until this clause existed nothing stopped a bulk sale taking one. The
       relister and every stock screen already subtract reservations; this was
       the one path that did not, and it is the path that hands machines to a
       client by the pallet. Selling one out from under a running auction means
       an auction that cannot be honoured. */
    /* The pallet leaves the building the sale is being made in. Reading it off
       the client instead meant a sale could load another building's shelves —
       stock moving between warehouses on paper while nothing on either floor
       changed. */
    const clientWarehouse = warehouseId;

    const units = await c.all<{ serial: string; state: string }>(
      `SELECT serial, state FROM units
        WHERE ${where} AND model_number = ? AND track = 'main'
          AND warehouse_id = ?
          AND ${notReserved("units")}
        ORDER BY created_at LIMIT ?`,
      [...poolParams, modelNumber, clientWarehouse, quantity]
    );

    /* Only asked when the sale came up short, and only to explain why. Silently
       moving 48 of 50 is how somebody loads a pallet two machines light and
       finds out at the client's dock. */
    let heldByAuction = 0;
    if (units.length < quantity) {
      const held = await c.get<{ n: number }>(
        `SELECT COUNT(*) AS n FROM units
          WHERE ${where} AND model_number = ? AND track = 'main'
            AND warehouse_id = ?
            AND NOT (${notReserved("units")})`,
        [...poolParams, modelNumber, clientWarehouse]
      );
      heldByAuction = Number(held?.n ?? 0);
    }
    shortByAuction = heldByAuction;
    // The disposition is deliberately left on the unit: it stays the record of
    // what condition this machine was in when it went out the door.
    // The update re-asserts the state the unit was read in, so two admins
    // selling the same model at the same moment cannot both take the same
    // machines. Previously both SELECTs returned the same serials and both
    // UPDATEs succeeded: two client sales were booked, the units all pointed at
    // whoever wrote last, and stock went to zero having "sold" them twice.
    for (const u of units) {
      const taken = await c.run(
        "UPDATE units SET state = 'BUYER', buyer_id = ? WHERE serial = ? AND state = ?",
        [buyerId, u.serial, u.state]
      );
      if (taken.changes === 0) continue; // someone else got this one first
      // Only a non-ordinary sale is annotated; a plain refurb move reads exactly
      // as it always has, so the scan log stays comparable across the change.
      const tag =
        pool !== "stock"
          ? STOCK_POOLS.find((p) => p.value === pool)?.label ?? pool
          : kind === "new"
            ? "New in box"
            : null;
      const note = `Bulk move to client #${buyerId}${tag ? ` (${tag})` : ""}`;
      await logScan(c, u.serial, modelNumber, admin.id, u.state, "BUYER", true, note, null, movedAt);
      moved++;
    }
    if (moved > 0) {
      await c.run(
        /* The sale belongs to the building the pallet left, taken from the
           client rather than from whoever is signed in. */
        `INSERT INTO bulk_moves (buyer_id, model_number, quantity, sale_price, pool, performed_by, performed_at, warehouse_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [buyerId, modelNumber, moved, isFinite(salePrice) ? salePrice : 0, pool, admin.id, movedAt, clientWarehouse]
      );
    }
  });
  return { moved, heldByAuction: shortByAuction };
}

/** A customer return arrives: the unit re-enters the RETURNS track at Untested. */
export async function intakeReturn(
  rawSerial: string,
  admin: Employee,
  reason: string | null = null
): Promise<ScanResult> {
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

  // A return is something that left. Anything still in the building, already
  // trashed, or already sitting in returns has not been sold and cannot come
  // back — accepting those was how a unit could be booked as a loss twice.
  if (unit.state !== "FULFILLED" && unit.state !== "BUYER") {
    return {
      accepted: false,
      code: "NOT_READY",
      serial,
      itemName,
      modelNumber: unit.model_number,
      state: unit.state,
      message:
        unit.track === "returns"
          ? `${itemName} is already in returns.`
          : `${itemName} never left — it is ${unit.state}. Only shipped or sold machines can be returned.`,
    };
  }

  // What this machine was sold for, so the same amount comes back off.
  let refund = 0;
  let soldAs: "customer" | "client" | "unsold" = "unsold";
  if (unit.state === "FULFILLED") {
    refund = Number(unit.sold_price ?? 0);
    soldAs = "customer";
  } else if (unit.state === "BUYER" && unit.buyer_id) {
    // The deal this unit actually belonged to — the latest move to that client
    // for that model at or before the day it went out. Taking simply the most
    // recent move refunded a May machine at July's price: a client who paid $80
    // in May and $130 in July got $130 back for a May unit, so $50 more came off
    // revenue than the machine ever earned.
    const soldAt = await conn.get<{ scanned_at: string }>(
      `SELECT scanned_at FROM scans
        -- work-ok: the client-sale note IS this machine's sale record and must be found
        WHERE serial = ? AND accepted = 1 AND to_state = 'BUYER'
        ORDER BY scanned_at DESC LIMIT 1`,
      [serial]
    );
    const move =
      (soldAt
        ? await conn.get<{ sale_price: number }>(
            `SELECT sale_price FROM bulk_moves
              WHERE buyer_id = ? AND model_number = ? AND performed_at <= ?
              ORDER BY performed_at DESC LIMIT 1`,
            [unit.buyer_id, unit.model_number, soldAt.scanned_at]
          )
        : undefined) ??
      // No BUYER scan to date it by (or the move predates the log) — fall back
      // to the earliest deal, which is the closest thing to "the original price".
      (await conn.get<{ sale_price: number }>(
        `SELECT sale_price FROM bulk_moves
          WHERE buyer_id = ? AND model_number = ?
          ORDER BY performed_at ASC LIMIT 1`,
        [unit.buyer_id, unit.model_number]
      ));
    refund = Number(move?.sale_price ?? 0);
    soldAs = "client";
  }

  // Who actually worked on it. A machine coming back is the clearest signal
  // there is about the person who passed it, so name them.
  const lastBy = async (state: string) =>
    (
      await conn.get<{ employee_id: number }>(
        `SELECT employee_id FROM scans
          -- work-ok: one machine's own history, where the note belongs
          WHERE serial = ? AND accepted = 1 AND to_state = ?
          ORDER BY scanned_at DESC LIMIT 1`,
        [serial, state]
      )
    )?.employee_id ?? null;
  const testedBy = (await lastBy("REPAIRED")) ?? (await lastBy("NEW"));
  const cleanedBy = await lastBy("CLEANED");
  const packedBy = await lastBy("FULFILLED");

  const from = unit.state;
  const buyerId = unit.buyer_id;
  const returnedAt = nowIso();
  let alreadyDone = false;
  await conn.tx(async (c) => {
    // Guarded on the state we validated against, so a double-submitted form
    // cannot book the same machine back twice. The second attempt updates zero
    // rows and bails out before writing a second refund.
    //
    // `returned_at` is what the whole Returns view keys on; without it a machine
    // logged here appeared in no view at all. The unit deliberately stays on the
    // MAIN track: a returned machine sits in normal stock and anyone may work
    // it. Moving it to the returns track hid it from inventory counts and from
    // the on-hand value, and made it unsellable.
    const res = await c.run(
      // `sold_price` is deliberately kept: it is what this machine sold for, and
      // the finance queries read it for the month the sale happened. Clearing it
      // made that period fall back to the catalog price. `buyer_id` is cleared
      // because the client no longer holds the machine.
      `UPDATE units SET state = 'UNPROCESSED', untested_at = ?, returned_at = ?,
              buyer_id = NULL
        WHERE serial = ? AND state = ?`,
      [returnedAt, returnedAt, serial, from]
    );
    if (res.changes === 0) {
      alreadyDone = true;
      return;
    }
    await c.run(
      `INSERT INTO returns
         (serial, model_number, returned_at, logged_by, refund, sold_as, buyer_id,
          tested_by, cleaned_by, packed_by, reason)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [serial, unit.model_number, returnedAt, admin.id, refund, soldAs, buyerId,
       testedBy, cleanedBy, packedBy, reason]
    );
    await logScan(c, serial, unit.model_number, admin.id, from, "UNPROCESSED", true, `Return intake: ${itemName}`);
  });

  if (alreadyDone) {
    return {
      accepted: false,
      code: "NOT_READY",
      serial,
      itemName,
      modelNumber: unit.model_number,
      message: `${itemName} was already booked back in.`,
    };
  }

  return {
    accepted: true,
    code: "MOVED",
    serial,
    itemName,
    modelNumber: unit.model_number,
    fromState: from,
    toState: "UNPROCESSED",
    message:
      refund > 0
        ? `${itemName} returned. $${refund.toFixed(2)} taken back off sales.`
        : `${itemName} returned.`,
  };
}

"use server";

import { redirect } from "next/navigation";
import { db, nowIso } from "@/lib/db";
import { createUnits } from "@/lib/scan";
import { previewRef, refUsage } from "@/lib/return-refs";
import { confirmFromReturn } from "@/lib/order-linking";
import { requireKiosk, currentKiosk, signOutKiosk, type Capability } from "@/lib/kiosk";
import type { UnitCondition, UnitState } from "@/lib/types";

export async function kioskSignOutAction() {
  await signOutKiosk();
  redirect("/login");
}

/**
 * The kiosk's jobs, each one round trip.
 *
 * There are ~6,000 machines to label, so every extra click is 6,000 clicks and
 * every extra page load is 6,000 page loads. Both of these do the whole job in a
 * single call and hand back the URL of the sticker sheet.
 *
 * Every one checks the kiosk's own capability. Hiding a mode on screen is not a
 * rule — an admin who takes Returns away from a station means it from that
 * moment, not from whenever the station is next restarted.
 */
async function batchFor(kind: string, label: string, kioskId: number) {
  const conn = await db();
  for (let attempt = 1; attempt <= 50; attempt++) {
    const name = attempt === 1 ? label : `${label} (${attempt})`;
    try {
      const row = await conn.get<{ id: number }>(
        `INSERT INTO sources (name, track, kind, created_at, kiosk_id)
         VALUES (?, 'main', ?, ?, ?) RETURNING id`,
        [name, kind, nowIso(), kioskId]
      );
      if (row) return Number(row.id);
    } catch {
      // name taken — next suffix
    }
  }
  throw new Error("Could not create the batch.");
}

export interface KioskResult {
  ok: boolean;
  message: string;
  printUrl?: string;
  detail?: string;
}

const denied = (c: Capability): KioskResult => ({
  ok: false,
  message: `This station is not set up for ${c === "returns" ? "returns" : "stock"}.`,
});

async function nameOf(model: string): Promise<string | null> {
  const conn = await db();
  const row = await conn.get<{ item_name: string | null }>(
    "SELECT item_name FROM catalog WHERE model_number = ?",
    [model]
  );
  if (!row) return null;
  return (row.item_name ?? "").trim() || model;
}

/**
 * A return: scan, condition, labels.
 *
 * The reference is looked up first, so a mistyped barcode cannot become a link
 * to a return that does not exist — but the machine is labelled either way. The
 * box is in front of them; refusing to print because Amazon has not caught up
 * would stop the line over a fact nobody needs yet.
 */
export type ReturnGrade = "unprocessed" | "used" | "new" | "trash";

/* The three states a box can be in when it is opened at the bench.
   **Used** is the one that saves the most work: a machine that came back
   working, is plainly clean, and needs neither testing nor cleaning. Without it
   a perfectly good return walks the whole cycle again for nothing. */
const GRADE: Record<ReturnGrade, { state: UnitState; condition: UnitCondition; label: string }> = {
  unprocessed: { state: "UNPROCESSED", condition: "REFURBISHED", label: "Unprocessed" },
  used: { state: "CLEANED", condition: "REFURBISHED", label: "Used — ready to sell" },
  new: { state: "NEW", condition: "NEW", label: "New in box" },
  /* Came back dead and was confirmed dead. It is still labelled and still
     counted as a return — the refund went out either way, and a machine that
     cannot be resold is exactly what the returns figures need to show. It just
     never enters the work queue. */
  trash: { state: "TRASH", condition: "REFURBISHED", label: "Scrapped" },
};

export async function kioskReturnAction(
  model: string,
  grade: ReturnGrade,
  reference: string,
  /** Why it is being thrown out. Required when the grade is trash. */
  trashReasonId?: number | null
): Promise<KioskResult> {
  const kiosk = await requireKiosk("returns");
  if (!kiosk) return denied("returns");
  if (!model) return { ok: false, message: "Pick a model first." };
  /* No reason, no trash — the same rule the scanner holds every other station
     to. A machine thrown out with no verdict is a hole in the Losses page that
     nobody can fill afterwards, because the box is already gone. */
  if (grade === "trash" && !trashReasonId) {
    return { ok: false, message: "Say why it is being thrown out." };
  }
  const label = await nameOf(model);
  if (!label) return { ok: false, message: `${model} is not in the catalog.` };
  const conn = await db();

  /* The label is checked before a machine exists. Creating the unit first and
     refusing afterwards would leave stock in the system for a box that was
     already counted. */
  const typedRef = reference.trim();
  if (typedRef) {
    try {
      const pre = await previewRef(typedRef);
      if (pre.ok) {
        const use = await refUsage(pre.ref.norm, pre.facts.lines);
        if (use.spent) {
          return {
            ok: false,
            message: `Already scanned — ${use.serials.join(", ")}. Nothing was printed.`,
          };
        }
      }
    } catch {
      // Amazon unreachable: the machine is still in front of them, so carry on.
    }
  }

  const g = GRADE[grade] ?? GRADE.unprocessed;
  const since = nowIso();
  const sourceId = await batchFor("returns", `Returns — ${label}`, kiosk.id);
  const [serial] = await createUnits(sourceId, model, 1, g.state, g.condition, {
    kioskId: kiosk.id,
    trashReasonId: trashReasonId ?? null,
  });

  /* Where a scrapped machine goes is decided by the **model**, not by the
     reason and not by who is holding it — the same rule the tester's bench
     follows. A Magnifica is sold for parts, a Specialista or Maestro goes to a
     warranty claim, everything else is thrown out. The reason says why it is
     dead, nothing more. */
  if (g.state === "TRASH") {
    const route = await conn.get<{ scrap_route: string | null }>(
      "SELECT scrap_route FROM catalog WHERE model_number = ?",
      [model]
    );
    await conn.run("UPDATE units SET disposition = ? WHERE serial = ?", [
      route?.scrap_route ?? "trash",
      serial,
    ]);
  }

  let detail = "No reference — priced from this model's recent sales.";
  const typed = reference.trim();
  if (typed) {
    try {
      const seen = await previewRef(typed);
      if (seen.ok) {
        const conn = await db();
        await conn.run(
          `INSERT INTO unit_return_ref (serial, ref_type, ref_value, ref_norm, entered_at)
           VALUES (?, ?, ?, ?, ?)`,
          [serial, seen.ref.type, seen.ref.value, seen.ref.norm, nowIso()]
        );
        const f = seen.facts;
        detail = `Linked · ${f.reason ?? "no reason given"}${
          f.refunded > 0 ? ` · $${f.refunded.toFixed(2)} refunded` : ""
        }`;
      } else {
        detail = `Not linked — ${seen.message}`;
      }
    } catch {
      detail = "Not linked — the marketplace could not be reached.";
    }
  }

  return {
    ok: true,
    message: `${label} · ${g.label}`,
    detail,
    printUrl: `/kiosk/print/${sourceId}?since=${encodeURIComponent(since)}`,
  };
}

/**
 * How a batch comes off the truck.
 *
 * Not the same thing as a `UnitCondition`: **broken** is not a condition a
 * machine is stocked in, it is a machine that never joins stock at all. A pallet
 * routinely carries a few that are visibly dead on arrival, and they still have
 * to be counted against the load — that is the number the truck is judged on —
 * so they get a label like everything else and are written off in the same
 * motion.
 */
export type StockGrade = "REFURBISHED" | "NEW" | "CLEANED" | "BROKEN";

/** The reason a machine written off at intake is given. */
async function brokenReasonId(): Promise<number | null> {
  const conn = await db();
  const r = await conn.get<{ id: number }>(
    `SELECT id FROM trash_reasons
      WHERE LOWER(TRIM(label)) = 'broken beyond repair' ORDER BY id LIMIT 1`
  );
  return r?.id ?? null;
}

export interface StockLine {
  model: string;
  qty: number;
  /** Per line, not per batch — a mixed pallet is the normal case. */
  grade?: StockGrade;
}

/**
 * Existing stock: several models, one batch, one sheet.
 *
 * A pallet is mixed. Forcing one model per batch meant one print run per model
 * and a stack of sheets for a single pallet — so lines are collected first and
 * the whole batch prints once.
 */
async function addLines(
  kind: string,
  lines: StockLine[],
  /** What a line comes in as when it does not say — the picker's setting. */
  fallback: StockGrade,
  kiosk: { id: number },
  batchLabel: (first: string, total: number, models: number, broken: number) => string
): Promise<KioskResult> {
  const clean = lines
    .map((l) => ({ model: l.model, qty: Math.floor(l.qty), grade: l.grade ?? fallback }))
    .filter((l) => l.model && Number.isFinite(l.qty) && l.qty > 0);
  if (clean.length === 0) return { ok: false, message: "Add at least one model." };
  const total = clean.reduce((n, l) => n + l.qty, 0);
  if (total > 500) return { ok: false, message: "500 at a time — the sheet has to render." };

  const names: string[] = [];
  for (const l of clean) {
    const n = await nameOf(l.model);
    if (!n) return { ok: false, message: `${l.model} is not in the catalog.` };
    names.push(n);
  }

  const since = nowIso();
  const brokenCount = clean.filter((l) => l.grade === "BROKEN").reduce((n, l) => n + l.qty, 0);
  const sourceId = await batchFor(
    kind,
    batchLabel(names[0], total, clean.length, brokenCount),
    kiosk.id
  );
  /* Broken machines are labelled and written off in one motion. They still
     count against the load — a truck is judged on what arrived, not on what
     survived — so they exist, carry a serial, and are scrapped from the moment
     they are logged rather than passing through stock first.

     Decided **per line**. One dead machine on a mixed pallet is a fact about
     that machine, not about the other four lines beside it. */
  const anyBroken = clean.some((l) => l.grade === "BROKEN");
  const reasonId = anyBroken ? await brokenReasonId() : null;
  const conn2 = await db();

  for (const l of clean) {
    const broken = l.grade === "BROKEN";
    const serials = await createUnits(
      sourceId,
      l.model,
      l.qty,
      /* Where the machine joins the flow. **Cleaned** is for stock already
         worked — a shelf of finished machines being labelled after the fact
         should not walk back through testing and cleaning to reach the state it
         is already in, because that would credit work nobody did today and put
         finished goods back in the queue. */
      broken ? "TRASH"
        : l.grade === "NEW" ? "NEW"
        : l.grade === "CLEANED" ? "CLEANED"
        : "UNPROCESSED",
      l.grade === "NEW" ? "NEW" : "REFURBISHED",
      { kioskId: kiosk.id, trashReasonId: broken ? reasonId : null }
    );
    if (broken) {
      /* Where it goes is the model's call, exactly as at the tester's bench —
         a Magnifica off a truck is still worth selling for parts. */
      const route = await conn2.get<{ scrap_route: string | null }>(
        "SELECT scrap_route FROM catalog WHERE model_number = ?",
        [l.model]
      );
      for (const serial of serials) {
        await conn2.run("UPDATE units SET disposition = ? WHERE serial = ?", [
          route?.scrap_route ?? "trash",
          serial,
        ]);
      }
    }
  }

  return {
    ok: true,
    message:
      clean.length === 1
        ? `${total} × ${names[0]}`
        : `${total} machines across ${clean.length} models`,
    printUrl: `/kiosk/print/${sourceId}?since=${encodeURIComponent(since)}`,
  };
}

export async function kioskStockAction(
  lines: StockLine[],
  grade: StockGrade
): Promise<KioskResult> {
  const kiosk = await requireKiosk("existing");
  if (!kiosk) return denied("existing");
  /* Say how many were written off, the same as the truck does — a batch of
     five with one dead is not a broken batch. */
  return addLines("existing", lines, grade, kiosk, (first, total, models, broken) => {
    const tag = broken === 0 ? "" : broken === total ? " — BROKEN" : ` — ${broken} broken`;
    return models === 1
      ? `${first} x${total}${tag}`
      : `${first} +${models - 1} more, ${total} machines${tag}`;
  });
}

/**
 * A delivery: bought-in stock that arrived by courier rather than on a truck.
 *
 * Identical to existing stock at the bench — type a model, a count, a condition,
 * print — and identical in the data but for `sources.kind`. It is not a second
 * way to log stock; it is the same way, filed under where it came from, which is
 * the distinction Intake and the Batches drawers have always drawn and the kiosk
 * simply could not.
 */
export async function kioskDeliveryAction(
  lines: StockLine[],
  grade: StockGrade
): Promise<KioskResult> {
  const kiosk = await requireKiosk("delivery");
  if (!kiosk) return denied("delivery");
  /* Named like a truck load rather than like a shelf: batch names are unique
     across every kind, so a delivery of the same model logged the same day as
     existing stock would otherwise be told apart only by a "(2)" suffix. */
  return addLines("delivery", lines, grade, kiosk, (first, total, models, broken) => {
    const tag = broken === 0 ? "" : broken === total ? " — BROKEN" : ` — ${broken} broken`;
    return models === 1
      ? `Delivery — ${first} x${total}${tag}`
      : `Delivery — ${first} +${models - 1} more, ${total} machines${tag}`;
  });
}

/** Truck stock: the same, tagged to a shipment. */
export async function kioskShipmentAction(
  shipmentId: number,
  lines: StockLine[],
  grade: StockGrade
): Promise<KioskResult> {
  const kiosk = await requireKiosk("shipment");
  if (!kiosk) return denied("shipment");

  const conn = await db();
  const truck = await conn.get<{ name: string; closed_at: string | null }>(
    "SELECT name, closed_at FROM shipments WHERE id = ?",
    [shipmentId]
  );
  if (!truck) return { ok: false, message: "Pick a truck." };
  if (truck.closed_at) return { ok: false, message: `${truck.name} is closed.` };

  /* Say how many were written off, not that the whole sheet was. A batch of
     five with one dead is not a broken batch. */
  const res = await addLines("shipment", lines, grade, kiosk, (first, total, models, broken) => {
    const tag = broken === 0 ? "" : broken === total ? " — BROKEN" : ` — ${broken} broken`;
    return models === 1
      ? `${truck.name} — ${first} x${total}${tag}`
      : `${truck.name} — ${models} models, ${total} machines${tag}`;
  });
  if (res.ok && res.printUrl) {
    /* Tag the batch to the truck. A mixed pallet is one batch on one sheet, and
       every machine on it belongs to the same load. */
    const id = Number(res.printUrl.split("/")[3].split("?")[0]);
    await conn.run("UPDATE sources SET shipment_id = ? WHERE id = ?", [shipmentId, id]);
    res.message = `${res.message} → ${truck.name}`;
  }
  return res;
}



export interface ScannedReturn {
  ok: boolean;
  message: string;
  model?: string;
  modelName?: string;
  reason?: string | null;
  refunded?: number;
  /* Set when the code scanned was **our own sticker**, still on the machine
     from when we shipped it. Then there is nothing to create: the machine
     already exists, and so does the order it was sold against. */
  serial?: string;
  orderId?: string | null;
  soldOn?: string | null;
  /** The order the *return label* names, for comparison with the sticker's. */
  labelOrderId?: string | null;
  /** null when only one of the two boxes was filled in — nothing to compare. */
  matched?: boolean | null;
  matchNote?: string;
  /** Whatever went wrong with the serial box alone, so it can be shown there. */
  serialNote?: string;
  /** What it was sold as. Read at lookup, before anything is re-graded. */
  soldNew?: boolean;
}

/**
 * What a scanned label is.
 *
 * The bench used to pick the model from a list and *then* scan. That is
 * backwards: the label already says which machine it is. Amazon states the ASIN
 * on the return and `platform_map` turns that into one of our models, so the
 * scan identifies the machine, the reason and the refund in one read — 99.4% of
 * returns on file resolve. All that is left for a person to decide is the
 * condition, which is the one thing only they can see.
 */
/**
 * How many single-character edits separate two strings.
 *
 * Bounded: anything past `max` stops early and returns max + 1, because a serial
 * five edits away is not a typo and there is no reason to finish counting.
 */
function editDistance(a: string, b: string, max = 3): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + cost);
      if (row[j] < best) best = row[j];
    }
    if (best > max) return max + 1;
    prev = row;
  }
  return prev[b.length];
}

/**
 * The serial somebody *meant*, when what they typed does not exist.
 *
 * Typed off a sticker, the hard part is not the dashes — it is knowing where the
 * groups end. `S53-EN127S-0004-3Z6B` is read aloud as "…zero zero four three z
 * six b", and written down as `0043-Z6B`: one character adrift, in the right
 * order, and no amount of ignoring punctuation will find it.
 *
 * So when nothing matches exactly, the batch is used to narrow the field — the
 * leading `S53` is short and rarely wrong — and the closest serial *within that
 * batch* is found by edit distance. One clear winner is returned as the answer.
 * A tie is returned as a list, because guessing between two machines is how the
 * wrong one gets booked in.
 */
async function nearestSerials(loose: string, warehouseId: number): Promise<string[]> {
  const conn = await db();
  const batch = loose.match(/^S(\d+)/)?.[1];
  const rows = await conn.all<{ serial: string }>(
    batch
      ? "SELECT serial FROM units WHERE serial LIKE ? AND warehouse_id = ?"
      : "SELECT serial FROM units WHERE UPPER(REPLACE(serial, '-', '')) LIKE ? AND warehouse_id = ?",
    [batch ? `S${batch}-%` : `${loose.slice(0, 4)}%`, warehouseId]
  );
  if (rows.length === 0 || rows.length > 4000) return [];
  const scored = rows
    .map((r) => ({
      serial: r.serial,
      d: editDistance(loose, r.serial.replace(/[^A-Za-z0-9]/g, "").toUpperCase()),
    }))
    .filter((x) => x.d <= 2)
    .sort((a, b) => a.d - b.d);
  if (scored.length === 0) return [];
  const best = scored[0].d;
  return scored.filter((x) => x.d === best).map((x) => x.serial);
}

/** Narrow helper so the usage check can read `lines` before `facts` is aliased. */
function f0(seen: { facts: { lines: number } }) {
  return seen.facts;
}

/**
 * Is this one of our own serials, and can it come back in?
 *
 * Returns null when the code is not ours at all, so the caller carries on and
 * tries the carrier formats. Everything else is an answer — including a refusal,
 * because "this machine never left" is more useful at a bench than silence.
 */
async function ourSticker(code: string): Promise<ScannedReturn | null> {
  const conn = await db();
  /* Typed by hand as often as it is scanned, so the serial is met where it is
     written rather than where it is stored. A scanner sends it exactly; a person
     reading a sticker across a bench drops the dashes, uses lower case, or adds
     a space. None of those is a different machine, and refusing them teaches the
     bench that the box does not work.

     Everything that is not a letter or a digit comes out, and the comparison is
     upper case on both sides. `REPLACE` rather than a regex because it has to
     mean the same thing on Postgres and on the SQLite sandbox. The exact match
     is tried first so the common path still uses the index. */
  const typed = code.trim();
  const loose = typed.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
  if (!loose) return null;
  /* `u.condition` is what it shipped as. Read here, before the bench grades it —
     receiving a return overwrites the condition, so this is the only moment the
     original is still on the row. */
  const SELECT = `SELECT u.serial, u.model_number, u.state, u.condition, c.item_name
       FROM units u LEFT JOIN catalog c ON c.model_number = u.model_number`;
  type Row = {
    serial: string; model_number: string; state: string;
    condition: string | null; item_name: string | null;
  };
  let unit = await conn.get<Row>(`${SELECT} WHERE u.serial = ?`, [typed.toUpperCase()]);
  if (!unit) {
    unit = await conn.get<Row>(
      `${SELECT} WHERE UPPER(REPLACE(REPLACE(u.serial, '-', ''), ' ', '')) = ?`,
      [loose]
    );
  }
  if (!unit) return null;

  const name = unit.item_name ?? unit.model_number;
  /* Only a machine that actually left can come back. Anything else is a sticker
     scanned off a machine on the shelf. */
  if (unit.state !== "FULFILLED") {
    return {
      ok: false,
      message:
        unit.state === "TRASH"
          ? `${name} was scrapped — it cannot come back in.`
          : `${name} never shipped (it is ${unit.state.toLowerCase()}), so it is not a return.`,
    };
  }

  /* The order is already known: it was linked the day the machine sold. This
     reads it, it does not create it. */
  const link = await conn.get<{ order_id: string; sold_on: string | null }>(
    `SELECT l.order_id,
            (SELECT MAX(s.scanned_at) FROM scans s
              WHERE s.serial = u.serial AND s.accepted = 1 AND s.to_state = 'FULFILLED') AS sold_on
       FROM units u LEFT JOIN unit_order_link l
         ON l.serial = u.serial AND l.superseded_at IS NULL
      WHERE u.serial = ?`,
    /* The stored serial, not what was typed — the lookup above may have found
       it through the loose form. */
    [unit.serial]
  );

  return {
    ok: true,
    message: name,
    model: unit.model_number,
    modelName: name,
    serial: unit.serial,
    orderId: link?.order_id ?? null,
    soldOn: link?.sold_on ?? null,
    soldNew: unit.condition === "NEW",
    reason: null,
    refunded: 0,
  };
}

export interface KioskBatch {
  id: number;
  name: string;
  kind: string;
  units: number;
  createdAt: string;
}

/**
 * What this station has printed, newest first.
 *
 * A sheet gets jammed, a label peels, somebody closes the tab — and without this
 * the run is unreachable, because the only link to it was the tab that opened
 * when it printed. Every batch this station made stays one click from being
 * reprinted.
 *
 * Only this station's own batches, for the same reason its print page is: a
 * kiosk is signed in all day on a shared PC and must not be a key to the whole
 * warehouse.
 */
export async function kioskBatchesAction(kind: string): Promise<KioskBatch[]> {
  const kiosk = await currentKiosk();
  if (!kiosk) return [];
  const conn = await db();
  return conn.all<KioskBatch>(
    `SELECT s.id, s.name, s.kind, s.created_at AS "createdAt",
            (SELECT COUNT(*) FROM units u WHERE u.source_id = s.id) AS units
       FROM sources s
      WHERE s.kiosk_id = ? AND s.kind = ?
      ORDER BY s.id DESC
      LIMIT 200`,
    [kiosk.id, kind]
  );
}

/**
 * Returns this station has taken in, newest first — **machines, not batches.**
 *
 * The batch list cannot answer this. A return that arrives still wearing our
 * sticker creates no batch at all: the machine already exists, so it stays in
 * whichever batch it was first labelled under, and a history built from
 * `sources` simply never sees it. One Pixie went in and vanished from the
 * screen that exists to show what went in.
 *
 * So returns are listed by the thing that actually happened — a machine
 * carrying `returned_at` — which covers both routes: the ones given a fresh
 * label, and the ones booked back in on the label they left with.
 */
export interface KioskReturn {
  serial: string;
  itemName: string | null;
  state: string;
  returnedAt: string;
  /** Null when it came back on its own sticker: there is no sheet to reprint. */
  batchId: number | null;
  orderId: string | null;
  reference: string | null;
}

export async function kioskReturnsAction(): Promise<KioskReturn[]> {
  const kiosk = await currentKiosk();
  if (!kiosk) return [];
  const conn = await db();
  return conn.all<KioskReturn>(
    `SELECT u.serial, c.item_name AS "itemName", u.state, u.returned_at AS "returnedAt",
            CASE WHEN src.kind = 'returns' AND src.kiosk_id = ? THEN src.id ELSE NULL END AS "batchId",
            (SELECT l.order_id FROM unit_order_link l
              WHERE l.serial = u.serial AND l.superseded_at IS NULL LIMIT 1) AS "orderId",
            (SELECT r.ref_value FROM unit_return_ref r
              WHERE r.serial = u.serial AND r.superseded_at IS NULL LIMIT 1) AS reference
       FROM units u
       LEFT JOIN catalog c ON c.model_number = u.model_number
       LEFT JOIN sources src ON src.id = u.source_id
      WHERE u.returned_at IS NOT NULL
      ORDER BY u.returned_at DESC
      LIMIT 200`,
    [kiosk.id]
  );
}


/**
 * Book a machine back in on the sticker it already carries.
 *
 * The counterpart to `kioskReturnAction`, and deliberately a different function:
 * that one *creates* a machine and prints a label, this one creates nothing. One
 * physical machine is one record, so a return that still has our QR on it moves
 * the record it already has rather than growing a second one.
 *
 * What it does not have to do is find the order. That link was made the day the
 * machine sold; coming back does not reveal it, it confirms it — so the link is
 * upgraded from inferred to confirmed and the guess stays visible beneath it.
 */
export async function kioskReceiveReturnAction(
  serial: string,
  grade: ReturnGrade,
  trashReasonId?: number | null,
  /** The carrier label that came with it, if the bench had one. */
  reference = ""
): Promise<KioskResult> {
  const kiosk = await requireKiosk("returns");
  if (!kiosk) return denied("returns");
  if (grade === "trash" && !trashReasonId) {
    return { ok: false, message: "Say why it is being thrown out." };
  }

  const conn = await db();
  /* Same tolerance as the lookup — otherwise a serial typed loosely could be
     found on screen and then refused on the button press. */
  const loose = String(serial).replace(/[^A-Za-z0-9]/g, "").toUpperCase();
  const unit = await conn.get<{ serial: string; model_number: string; item_name: string | null }>(
    `SELECT u.serial, u.model_number, c.item_name
       FROM units u LEFT JOIN catalog c ON c.model_number = u.model_number
      WHERE UPPER(REPLACE(REPLACE(u.serial, '-', ''), ' ', '')) = ? AND u.state = 'FULFILLED'`,
    [loose]
  );
  if (!unit) return { ok: false, message: "That machine is not out with a customer." };
  const name = unit.item_name ?? unit.model_number;
  const g = GRADE[grade] ?? GRADE.unprocessed;
  const now = nowIso();

  /* Re-asserted on FULFILLED so two benches scanning one box cannot both book
     it in. */
  const back = await conn.run(
    "UPDATE units SET state = ?, condition = ?, returned_at = ? WHERE serial = ? AND state = 'FULFILLED'",
    [g.state, g.condition, now, unit.serial]
  );
  if (back.changes === 0) return { ok: false, message: `${name} was just booked in by someone else.` };

  if (g.state === "TRASH") {
    const route = await conn.get<{ scrap_route: string | null }>(
      "SELECT scrap_route FROM catalog WHERE model_number = ?",
      [unit.model_number]
    );
    await conn.run("UPDATE units SET disposition = ? WHERE serial = ?", [
      route?.scrap_route ?? "trash",
      unit.serial,
    ]);
  }

  await conn.run(
    `INSERT INTO scans (serial, model_number, employee_id, kiosk_id, scanned_at,
                        from_state, to_state, trash_reason_id, accepted, message)
     VALUES (?, ?, NULL, ?, ?, 'FULFILLED', ?, ?, 1, ?)`,
    [
      unit.serial,
      unit.model_number,
      kiosk.id,
      now,
      g.state,
      g.state === "TRASH" ? trashReasonId ?? null : null,
      `${name}: came back on its own sticker.`,
    ]
  );

  /* Tie the carrier label to the machine as well. Both boxes were filled in,
     so the pairing is known — and recording it is what lets the same return be
     found later by either number. */
  const typed = reference.trim();
  if (typed) {
    try {
      const seen = await previewRef(typed);
      if (seen.ok) {
        const already = await conn.get<{ id: number }>(
          `SELECT id FROM unit_return_ref
            WHERE serial = ? AND ref_norm = ? AND superseded_at IS NULL`,
          [unit.serial, seen.ref.norm]
        );
        if (!already) {
          await conn.run(
            `INSERT INTO unit_return_ref (serial, ref_type, ref_value, ref_norm, entered_at)
             VALUES (?, ?, ?, ?, ?)`,
            [unit.serial, seen.ref.type, seen.ref.value, seen.ref.norm, now]
          );
        }
      }
    } catch {
      // Amazon unreachable. The machine is booked in either way; the label can
      // be attached later, and losing it is not worth failing the scan over.
    }
  }

  const link = await conn.get<{ order_id: string; order_item_id: string | null; confidence: string }>(
    `SELECT order_id, order_item_id, confidence FROM unit_order_link
      WHERE serial = ? AND platform = 'amazon' AND superseded_at IS NULL`,
    [unit.serial]
  );
  let linkedTo = link?.order_id ?? null;

  if (link?.order_id) {
    /* The machine in our hands is proof of which order it came from, so the
       link stops being a guess. */
    await confirmFromReturn(unit.serial, link.order_id, link.order_item_id);
  } else if (typed) {
    /* No link was ever made — the nightly matcher had nothing to go on, which
       is the case for a machine that sold before the QR run or on a day with
       more shipments than orders.
       But **the return label names the order**. Amazon's returns report carries
       the order id against the RMA or tracking number, and the customer sent
       this machine back against that order, so it is not an inference at all —
       it is the strongest evidence there is, better than the date-and-model
       guess the matcher makes. */
    try {
      const seen = await previewRef(typed);
      const labelOrder = seen.ok ? seen.facts.orderId : null;
      if (labelOrder) {
        /* The line within the order, so the money attaches to the right item
           when an order held more than one machine. */
        const item = await conn.get<{ id: string }>(
          `SELECT i."OrderItemId" AS id
             FROM amazon."OrderItems" i
             JOIN platform_map pm ON pm.external_id = i."ASIN" AND pm.platform = 'amazon'
            WHERE i."AmazonOrderId" = ? AND pm.model_number = ?
            LIMIT 1`,
          [labelOrder, unit.model_number]
        );
        await confirmFromReturn(unit.serial, labelOrder, item?.id ?? null);
        linkedTo = labelOrder;
      }
    } catch {
      // Amazon unreachable. The machine is in; the link can be made later.
    }
  }

  return {
    ok: true,
    message: `${name} · ${g.label}`,
    detail: linkedTo ? `Back in · order ${linkedTo}` : "Back in",
  };
}


/**
 * Look up a return from **both** boxes at once: the carrier label, and the
 * machine's own sticker if it still has one.
 *
 * They answer different questions and neither is redundant. The label says what
 * the customer sent back and why, and carries the refund. The sticker says which
 * machine is physically on the bench and which order it went out on. Having both
 * lets them be checked against each other — and a mismatch is worth catching at
 * the bench, because it means the wrong box was opened, or the wrong sticker
 * read, and every figure downstream inherits the error.
 *
 * Either box alone still works. The serial is optional because most returns
 * arrive with our label long gone.
 */
export async function kioskLookupReturnAction(
  reference: string,
  serial: string
): Promise<ScannedReturn> {
  const kiosk = await requireKiosk("returns");
  if (!kiosk) return { ok: false, message: "This station is not set up for returns." };
  const ref = reference.trim();
  const ser = serial.trim();
  if (!ref && !ser) return { ok: false, message: "Scan a return label, or the machine's sticker." };

  // --- the machine's own sticker, if one was given ---
  let mine: ScannedReturn | null = null;
  let serialNote: string | undefined;
  if (ser) {
    mine = await ourSticker(ser);
    if (!mine) {
      /* One character adrift is the ordinary failure, not a wrong machine: read
         off a sticker, `S53-EN127S-0004-3Z6B` becomes `0043-Z6B` because the
         ear puts the group boundary in the wrong place. Naming the serial they
         almost certainly meant turns a dead end into a correction. It is only
         ever offered, never applied — guessing between machines is how the
         wrong one gets booked in. */
      const near = await nearestSerials(ser.replace(/[^A-Za-z0-9]/g, "").toUpperCase(), kiosk.warehouse_id ?? 1);
      serialNote =
        near.length === 1
          ? `Not found. Did you mean ${near[0]}?`
          : near.length > 1
            ? `Not found. Close to: ${near.join(", ")}`
            : "Not one of our serials.";
    }
    else if (!mine.ok) serialNote = mine.message;
  }

  // --- the carrier label, if one was given ---
  let label: Awaited<ReturnType<typeof previewRef>> | null = null;
  if (ref) {
    try {
      label = await previewRef(ref);
    } catch {
      return { ok: false, message: "The marketplace could not be reached — try the serial on its own." };
    }
  }

  /* A label that has already been spent may not print a second machine — but
     only when it *would* print one. A machine coming back on its own sticker
     creates nothing, so a reference that names it again is not a second use. */
  if (label?.ok && !(mine && mine.ok)) {
    const use = await refUsage(label.ref.norm, f0(label).lines);
    if (use.spent) {
      return {
        ok: false,
        message: `Already scanned — ${use.serials.join(", ")}. This label has been used${
          use.allowed > 1 ? ` for all ${use.allowed} of its machines` : ""
        }.`,
      };
    }
  }

  const f = label?.ok ? label.facts : null;

  // --- neither box produced anything usable ---
  if (!f && !(mine && mine.ok)) {
    return {
      ok: false,
      message: serialNote ?? (label && !label.ok ? label.message : "Nothing found for that."),
      serialNote,
    };
  }

  // --- do they agree? ---
  let matched: boolean | null = null;
  let matchNote = "";
  if (f && mine?.ok) {
    if (!mine.orderId && f.orderId) {
      /* Not a problem, and certainly not a warning: the label names the order,
         and the customer returned this machine against it, so the pairing is
         about to be made from better evidence than the matcher ever had. */
      matched = null;
      matchNote = `This machine had no order against it — the label supplies one, and it will be linked to ${f.orderId}.`;
    } else if (!f.orderId || !mine.orderId) {
      matched = null;
      matchNote = "";
    } else if (f.orderId === mine.orderId) {
      matched = true;
      matchNote = `Both point at order ${f.orderId}.`;
    } else {
      matched = false;
      matchNote = `The label is for order ${f.orderId}, but this machine went out on ${mine.orderId}.`;
    }
  }

  /* The sticker wins on identity when both are present: it is the machine in
     their hands, where the label is what the customer says they posted. */
  const model = mine?.ok ? mine.model : f?.model ?? undefined;
  const modelName = mine?.ok ? mine.modelName : f?.modelName ?? f?.model ?? undefined;
  if (!model) {
    return {
      ok: false,
      message: `${f?.itemName ?? "That return"} is not mapped to one of our models — pick it by hand.`,
      serialNote,
    };
  }

  return {
    ok: true,
    message: modelName ?? model,
    model,
    modelName,
    reason: f?.reason ?? null,
    refunded: f?.refunded ?? 0,
    serial: mine?.ok ? mine.serial : undefined,
    orderId: mine?.ok ? mine.orderId ?? null : null,
    soldOn: mine?.ok ? mine.soldOn ?? null : null,
    labelOrderId: f?.orderId ?? null,
    /* Our own record first — it is ours and it is exact. Amazon's condition on
       the order line answers when the machine has no sticker. */
    soldNew: mine?.ok ? mine.soldNew : f?.soldAs ? f.soldAs === "New" : undefined,
    matched,
    matchNote,
    serialNote,
  };
}

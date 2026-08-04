"use server";

import { redirect } from "next/navigation";
import { db, nowIso } from "@/lib/db";
import { createUnits } from "@/lib/scan";
import { previewRef, refUsage } from "@/lib/return-refs";
import { requireKiosk, currentKiosk, signOutKiosk, type Capability } from "@/lib/kiosk";
import type { CatalogModel, UnitCondition, UnitState } from "@/lib/types";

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
      detail = "Not linked — Amazon could not be reached.";
    }
  }

  return {
    ok: true,
    message: `${label} · ${g.label}`,
    detail,
    printUrl: `/kiosk/print/${sourceId}?since=${encodeURIComponent(since)}`,
  };
}

export interface StockLine {
  model: string;
  qty: number;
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
  condition: UnitCondition,
  kiosk: { id: number },
  batchLabel: (first: string, total: number, models: number) => string
): Promise<KioskResult> {
  const clean = lines
    .map((l) => ({ model: l.model, qty: Math.floor(l.qty) }))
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
  const sourceId = await batchFor(kind, batchLabel(names[0], total, clean.length), kiosk.id);
  for (const l of clean) {
    await createUnits(sourceId, l.model, l.qty, condition === "NEW" ? "NEW" : "UNPROCESSED", condition, {
      kioskId: kiosk.id,
    });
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
  condition: UnitCondition
): Promise<KioskResult> {
  const kiosk = await requireKiosk("existing");
  if (!kiosk) return denied("existing");
  return addLines("existing", lines, condition, kiosk, (first, total, models) =>
    models === 1 ? `${first} x${total}` : `${first} +${models - 1} more, ${total} machines`
  );
}

/** Truck stock: the same, tagged to a shipment. */
export async function kioskShipmentAction(
  shipmentId: number,
  lines: StockLine[],
  condition: UnitCondition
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

  const res = await addLines("shipment", lines, condition, kiosk, (first, total, models) =>
    models === 1
      ? `${truck.name} — ${first} x${total}`
      : `${truck.name} — ${models} models, ${total} machines`
  );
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
/** Narrow helper so the usage check can read `lines` before `facts` is aliased. */
function f0(seen: { facts: { lines: number } }) {
  return seen.facts;
}

export async function kioskScanReturnAction(reference: string): Promise<ScannedReturn> {
  const kiosk = await requireKiosk("returns");
  if (!kiosk) return { ok: false, message: "This station is not set up for returns." };
  const typed = reference.trim();
  if (!typed) return { ok: false, message: "Scan a label." };

  let seen;
  try {
    seen = await previewRef(typed);
  } catch {
    return { ok: false, message: "Amazon could not be reached — pick the machine by hand." };
  }
  if (!seen.ok) return { ok: false, message: seen.message };

  /* Refuse a label that has already been spent, **before** a unit exists or a
     sticker prints. Checking afterwards would mean the machine is already in the
     system by the time anyone finds out. */
  const use = await refUsage(seen.ref.norm, f0(seen).lines);
  if (use.spent) {
    return {
      ok: false,
      message: `Already scanned — ${use.serials.join(", ")}. This label has been used${
        use.allowed > 1 ? ` for all ${use.allowed} of its machines` : ""
      }.`,
    };
  }

  const f = seen.facts;
  if (!f.model) {
    return {
      ok: false,
      message: `${f.itemName ?? "That return"} is not mapped to one of our models — pick it by hand.`,
    };
  }
  return {
    ok: true,
    message: f.modelName ?? f.model,
    model: f.model,
    modelName: f.modelName ?? f.model,
    reason: f.reason,
    refunded: f.refunded,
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
 * The catalog as it stands right now.
 *
 * The station is opened in the morning and left open, so its copy of the
 * catalog is however old the page is. A model added at lunchtime simply did not
 * exist at the bench, and the only cure was knowing to refresh — which is not
 * something a person at a labelling station should have to know.
 *
 * Called when a search finds nothing, so the answer to "it isn't here" is one
 * more look rather than a phone call.
 */
export async function kioskCatalogAction(): Promise<CatalogModel[]> {
  const kiosk = await currentKiosk();
  if (!kiosk) return [];
  const conn = await db();
  return conn.all<CatalogModel>("SELECT * FROM catalog ORDER BY item_name, model_number");
}

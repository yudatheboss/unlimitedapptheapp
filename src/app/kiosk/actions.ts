"use server";

import { redirect } from "next/navigation";
import { db, nowIso } from "@/lib/db";
import { createUnits } from "@/lib/scan";
import { previewRef, refUsage } from "@/lib/return-refs";
import { requireKiosk, signOutKiosk, type Capability } from "@/lib/kiosk";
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
export type ReturnGrade = "unprocessed" | "used" | "new";

/* The three states a box can be in when it is opened at the bench.
   **Used** is the one that saves the most work: a machine that came back
   working, is plainly clean, and needs neither testing nor cleaning. Without it
   a perfectly good return walks the whole cycle again for nothing. */
const GRADE: Record<ReturnGrade, { state: UnitState; condition: UnitCondition; label: string }> = {
  unprocessed: { state: "UNPROCESSED", condition: "REFURBISHED", label: "Unprocessed" },
  used: { state: "CLEANED", condition: "REFURBISHED", label: "Used — ready to sell" },
  new: { state: "NEW", condition: "NEW", label: "New in box" },
};

export async function kioskReturnAction(
  model: string,
  grade: ReturnGrade,
  reference: string
): Promise<KioskResult> {
  const kiosk = await requireKiosk("returns");
  if (!kiosk) return denied("returns");
  if (!model) return { ok: false, message: "Pick a model first." };
  const label = await nameOf(model);
  if (!label) return { ok: false, message: `${model} is not in the catalog.` };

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
  const [serial] = await createUnits(sourceId, model, 1, g.state, g.condition);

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

/** Existing stock: a model, a count, labels. */
export async function kioskStockAction(
  model: string,
  qty: number,
  condition: UnitCondition
): Promise<KioskResult> {
  const kiosk = await requireKiosk("existing");
  if (!kiosk) return denied("existing");
  if (!model) return { ok: false, message: "Pick a model first." };
  const n = Math.floor(qty);
  if (!Number.isFinite(n) || n < 1) return { ok: false, message: "How many?" };
  if (n > 500) return { ok: false, message: "500 at a time — the sheet has to render." };
  const label = await nameOf(model);
  if (!label) return { ok: false, message: `${model} is not in the catalog.` };

  const since = nowIso();
  const sourceId = await batchFor("existing", `${label} x${n}`, kiosk.id);
  await createUnits(sourceId, model, n, condition === "NEW" ? "NEW" : "UNPROCESSED", condition);

  return {
    ok: true,
    message: `${n} × ${label}`,
    printUrl: `/kiosk/print/${sourceId}?since=${encodeURIComponent(since)}`,
  };
}

/** Truck stock: the same, tagged to a shipment. */
export async function kioskShipmentAction(
  shipmentId: number,
  model: string,
  qty: number,
  condition: UnitCondition
): Promise<KioskResult> {
  const kiosk = await requireKiosk("shipment");
  if (!kiosk) return denied("shipment");
  const label = await nameOf(model);
  if (!label) return { ok: false, message: `${model} is not in the catalog.` };
  const n = Math.floor(qty);
  if (!Number.isFinite(n) || n < 1) return { ok: false, message: "How many?" };

  const conn = await db();
  const truck = await conn.get<{ name: string; closed_at: string | null }>(
    "SELECT name, closed_at FROM shipments WHERE id = ?",
    [shipmentId]
  );
  if (!truck) return { ok: false, message: "Pick a truck." };
  if (truck.closed_at) return { ok: false, message: `${truck.name} is closed.` };

  const since = nowIso();
  const sourceId = await batchFor("shipment", `${truck.name} — ${label} x${n}`, kiosk.id);
  await conn.run("UPDATE sources SET shipment_id = ? WHERE id = ?", [shipmentId, sourceId]);
  await createUnits(sourceId, model, n, condition === "NEW" ? "NEW" : "UNPROCESSED", condition);

  return {
    ok: true,
    message: `${n} × ${label} → ${truck.name}`,
    printUrl: `/kiosk/print/${sourceId}?since=${encodeURIComponent(since)}`,
  };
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

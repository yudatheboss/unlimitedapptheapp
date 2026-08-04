"use server";

import { db, nowIso } from "@/lib/db";
import { requireInventoryWrite } from "@/lib/auth";
import { createUnits } from "@/lib/scan";
import { previewRef } from "@/lib/return-refs";
import type { UnitCondition, UnitState } from "@/lib/types";

/**
 * The kiosk's two jobs, each one round trip.
 *
 * There are ~6,000 machines to label. Every extra click is 6,000 clicks, every
 * extra page load is 6,000 page loads, so both of these do the whole job in a
 * single call and hand back the URL of the sticker sheet. Nothing here asks a
 * second question.
 */

async function batchFor(kind: "returns" | "existing", label: string, employeeId: number) {
  const conn = await db();
  /* One batch per press, named after what is in it. `sources.name` is unique, so
     a suffix is tried rather than throwing the problem back at somebody holding
     a machine — at this pace a clash is a matter of time, not bad luck. */
  for (let attempt = 1; attempt <= 50; attempt++) {
    const name = attempt === 1 ? label : `${label} (${attempt})`;
    try {
      const row = await conn.get<{ id: number }>(
        `INSERT INTO sources (name, track, kind, created_at, created_by)
         VALUES (?, 'main', ?, ?, ?) RETURNING id`,
        [name, kind, nowIso(), employeeId]
      );
      if (row) return Number(row.id);
    } catch {
      // taken — next suffix
    }
  }
  throw new Error("Could not create the batch.");
}

export interface KioskResult {
  ok: boolean;
  message: string;
  /** Where the stickers are. The kiosk opens it the moment this comes back. */
  printUrl?: string;
  /** Said back so the operator can see the scan was understood. */
  detail?: string;
}

/**
 * A return: scan, pick the condition, labels.
 *
 * The reference is looked up first so a mistyped barcode cannot become a link to
 * a return that does not exist — but a machine is still labelled either way. The
 * box is in front of them; refusing to print because Amazon has not caught up
 * would stop the line for a fact nobody needs yet.
 */
export async function kioskReturnAction(
  model: string,
  condition: UnitCondition,
  reference: string
): Promise<KioskResult> {
  const me = await requireInventoryWrite();
  if (!model) return { ok: false, message: "Pick a model first." };

  const conn = await db();
  const cat = await conn.get<{ item_name: string | null }>(
    "SELECT item_name FROM catalog WHERE model_number = ?",
    [model]
  );
  if (!cat) return { ok: false, message: `${model} is not in the catalog.` };
  const label = (cat.item_name ?? "").trim() || model;

  const stage: UnitState = condition === "NEW" ? "NEW" : "UNPROCESSED";
  const since = nowIso();
  const sourceId = await batchFor("returns", `Returns — ${label}`, me.id);
  const [serial] = await createUnits(sourceId, model, 1, stage, condition);

  let detail = "No return reference — priced from this model's recent sales.";
  const typed = reference.trim();
  if (typed) {
    try {
      const seen = await previewRef(typed);
      if (seen.ok) {
        await conn.run(
          `INSERT INTO unit_return_ref (serial, ref_type, ref_value, ref_norm, entered_at, entered_by)
           VALUES (?, ?, ?, ?, ?, ?)`,
          [serial, seen.ref.type, seen.ref.value, seen.ref.norm, nowIso(), me.id]
        );
        const f = seen.facts;
        detail = `Linked · ${f.reason ?? "no reason given"}${f.refunded > 0 ? ` · $${f.refunded.toFixed(2)} refunded` : ""}`;
      } else {
        detail = `Not linked — ${seen.message}`;
      }
    } catch {
      detail = "Not linked — Amazon could not be reached.";
    }
  }

  return {
    ok: true,
    message: `${label} · ${condition === "NEW" ? "New in box" : "Unprocessed"}`,
    detail,
    printUrl: `/admin/intake/${sourceId}/print?since=${encodeURIComponent(since)}`,
  };
}

/**
 * Existing stock: a model, a count, labels. No scanner involved.
 */
export async function kioskStockAction(
  model: string,
  qty: number,
  condition: UnitCondition,
  stage: UnitState
): Promise<KioskResult> {
  const me = await requireInventoryWrite();
  if (!model) return { ok: false, message: "Pick a model first." };
  const n = Math.floor(qty);
  if (!Number.isFinite(n) || n < 1) return { ok: false, message: "How many?" };
  if (n > 500) return { ok: false, message: "500 at a time is the limit — the sheet has to render." };

  const conn = await db();
  const cat = await conn.get<{ item_name: string | null }>(
    "SELECT item_name FROM catalog WHERE model_number = ?",
    [model]
  );
  if (!cat) return { ok: false, message: `${model} is not in the catalog.` };
  const label = (cat.item_name ?? "").trim() || model;

  const since = nowIso();
  const sourceId = await batchFor("existing", `${label} x${n}`, me.id);
  await createUnits(sourceId, model, n, condition === "NEW" ? "NEW" : stage, condition);

  return {
    ok: true,
    message: `${n} × ${label}`,
    printUrl: `/admin/intake/${sourceId}/print?since=${encodeURIComponent(since)}`,
  };
}

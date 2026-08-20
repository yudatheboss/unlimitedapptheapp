"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { db, nowIso } from "@/lib/db";
import { requireAdmin, requireInventoryWrite } from "@/lib/auth";
import { currentWarehouse } from "@/lib/warehouse";
import { createUnits } from "@/lib/scan";
import { previewRef, refUsage } from "@/lib/return-refs";
import { reasonInfo } from "@/lib/return-reasons";
import { money2 } from "@/lib/format";
import type { Conn } from "@/lib/db";

/**
 * Which shipment this batch rolls up under. A typed-in new name wins (created if
 * needed, reused if it already exists); otherwise an existing pick; otherwise
 * none. Never throws on a duplicate name — it just reuses that shipment.
 */
async function resolveShipmentId(conn: Conn, formData: FormData, creatorId: number, warehouseId: number): Promise<number | null> {
  const newName = String(formData.get("new_shipment") ?? "").trim();
  if (newName) {
    try {
      const row = await conn.get<{ id: number }>(
        "INSERT INTO shipments (name, created_by, warehouse_id, created_at) VALUES (?, ?, ?, ?) RETURNING id",
        [newName, creatorId, warehouseId, nowIso()]
      );
      if (row) return Number(row.id);
    } catch {
      // name already taken — fall through and reuse it
    }
    const existing = await conn.get<{ id: number }>("SELECT id FROM shipments WHERE name = ?", [newName]);
    return existing ? Number(existing.id) : null;
  }
  const sel = String(formData.get("shipment_id") ?? "").trim();
  return sel && sel !== "new" && Number.isFinite(Number(sel)) ? Number(sel) : null;
}
import { START_STAGES, CONDITIONS, SOURCE_KINDS, type UnitState, type UnitCondition, type SourceKind } from "@/lib/types";

/** Only the three declared entry points are accepted. */
function startStage(formData: FormData): UnitState {
  const raw = String(formData.get("start_stage") ?? "UNPROCESSED");
  return (START_STAGES.some((s) => s.value === raw) ? raw : "UNPROCESSED") as UnitState;
}

/**
 * Refurbished unless the form explicitly says otherwise — except on a delivery.
 *
 * A delivery is stock we ordered in, so it is new in the box by definition. The
 * form does not offer anything else, but the form is not the guard: a posted
 * body can say whatever it likes, and narrowing the buttons without narrowing
 * this would leave the rule cosmetic.
 */
function unitCondition(formData: FormData, kind: SourceKind): UnitCondition {
  if (kind === "delivery") return "NEW";
  const raw = String(formData.get("condition") ?? "REFURBISHED");
  return (CONDITIONS.some((c) => c.value === raw) ? raw : "REFURBISHED") as UnitCondition;
}

/**
 * The state a freshly intaken unit enters at. New-in-box needs no work — it is
 * sealed and sold as-is — so choosing "New in box" drops it straight into NEW,
 * ready to fulfill, with no check-in scan. The start-stage radios only apply to
 * refurbished stock (unprocessed / already-tested / already-cleaned).
 */
function entryState(formData: FormData, condition: UnitCondition, kind: SourceKind): UnitState {
  if (condition === "NEW") return "NEW";
  /* Straight off a truck, so nothing has been tested or cleaned yet. "Already
     tested" and "already cleaned" cannot be true of a shipment, and a machine
     that skips testing because of a wrong click is a machine that ships faulty —
     which is why this is enforced here and not only in the buttons. */
  if (kind === "shipment") return "UNPROCESSED";
  return startStage(formData);
}

/**
 * Pull qty_<model> fields off the form.
 *
 * On a returns batch a blank quantity beside a filled-in return ID means **one**.
 * Returns arrive one at a time — a box turns up, you open it, you log that
 * machine — so typing the ID is the whole gesture and asking for a "1" as well
 * is a keystroke that only ever has one right answer.
 */
function quantities(formData: FormData, isReturns = false): { model: string; qty: number }[] {
  const out: { model: string; qty: number }[] = [];
  for (const [key, value] of formData.entries()) {
    if (!key.startsWith("qty_")) continue;
    const model = key.slice(4);
    const raw = String(value).trim();
    const qty = Math.floor(Number(raw));
    if (raw !== "" && Number.isFinite(qty) && qty > 0) {
      out.push({ model, qty });
    } else if (isReturns && raw === "" && String(formData.get(`rma_${model}`) ?? "").trim()) {
      out.push({ model, qty: 1 });
    }
  }
  return out;
}

/** Only returns run the separate flow; everything else is the main one. */
function sourceKind(formData: FormData): SourceKind {
  const raw = String(formData.get("kind") ?? "shipment");
  return (SOURCE_KINDS.some((k) => k.value === raw) ? raw : "shipment") as SourceKind;
}

/**
 * A name made of what is actually in the batch.
 *
 * "ECP3220 x12" tells you what it is from the list without opening it, and it is
 * different from the last one by construction — which is the point, because the
 * old failure was being told a typed name already existed and having to invent a
 * distinguishing word while holding a machine.
 *
 * One model gets named after it. Several get the biggest plus a count of the
 * rest, because "3 models, 20 machines" says nothing you would search for. The
 * catalog's item name is preferred over the code where there is one — a person
 * reading the list is looking for "Magnifica Evo", not ECAM29084SB.
 */
async function describeBatch(
  conn: Conn,
  kind: SourceKind,
  picked: { model: string; qty: number }[]
): Promise<string> {
  const prefix = kind === "returns" ? "Returns" : kind === "delivery" ? "Delivery" : "Stock";
  if (picked.length === 0) return prefix;

  const sorted = [...picked].sort((a, b) => b.qty - a.qty);
  const top = sorted[0];
  const row = await conn.get<{ item_name: string | null }>(
    "SELECT item_name FROM catalog WHERE model_number = ?",
    [top.model]
  );
  const label = (row?.item_name ?? "").trim() || top.model;
  const total = picked.reduce((n, p) => n + p.qty, 0);

  if (sorted.length === 1) return `${prefix} — ${label} x${top.qty}`;
  return `${prefix} — ${label} +${sorted.length - 1} more, ${total} machines`;
}

/**
 * One screen, one action: name the batch, say how many of each model there are,
 * and go straight to the sticker sheet.
 */
export async function createShipmentAction(formData: FormData) {
  const me = await requireInventoryWrite();
  const here = await currentWarehouse(me);
  let name = String(formData.get("name") ?? "").trim();
  const kind = sourceKind(formData);
  /* Shipments are the owner's alone. The card is hidden from everyone else, but
     a hidden control is not a permission — a posted body can say anything, so
     the rule lives here too. Rejected outright rather than quietly downgraded:
     silently filing someone's truck as "existing stock" would lose the tag that
     the whole shipment view is built on. */
  if (kind === "shipment" && me.role !== "admin") {
    redirect("/admin/intake?error=" + encodeURIComponent("Only an admin can log a shipment."));
  }
  // Returns are no longer a parallel rail: a returns batch lands in normal
  // stock and its units simply carry the date they came back (createUnits
  // stamps that from the batch kind). Everything is one inventory.
  const track = "main";
  /* Batches name themselves now, all of them.
     `sources.name` is unique, so anyone typing "ecp3220" for the second time got
     *"already exists — pick another name"* and had to invent a distinguishing
     word. That is a puzzle handed to somebody holding a machine, and the answer
     they invent carries no information. A name derived from the contents is
     always meaningful, always different from the last one, and never rejected. */

  const picked = quantities(formData, kind === "returns");
  if (picked.length === 0) {
    redirect(
      "/admin/intake?error=" +
        encodeURIComponent(
          kind === "returns"
            ? "Say which machine came back — a quantity, or a return ID."
            : "Enter a quantity for at least one model."
        )
    );
  }

  const conn = await db();
  const shipmentId = await resolveShipmentId(conn, formData, me.id, here.id);
  if (!name && kind !== "shipment") {
    name = await describeBatch(conn, kind, picked);
  }
  if (!name && kind === "shipment") {
    if (!shipmentId) {
      redirect("/admin/intake?error=" + encodeURIComponent("Pick a truck, or start the next one."));
    }
    const truck = await conn.get<{ name: string }>("SELECT name FROM shipments WHERE id = ?", [shipmentId]);
    const prior = await conn.get<{ n: number }>(
      "SELECT COUNT(*) AS n FROM sources WHERE shipment_id = ?",
      [shipmentId]
    );
    const load = Number(prior?.n ?? 0) + 1;
    name = truck?.name ? (load > 1 ? `${truck.name} · load ${load}` : truck.name) : `Shipment ${shipmentId}`;
  }
  /* Insert, and on a name clash try again with a suffix rather than throwing the
     problem back at the floor. A typed name can still collide — two people, same
     word, same morning — and being told to think of another one mid-intake is
     the thing this replaces. Bounded so a genuine fault cannot spin. */
  let id: number | null = null;
  for (let attempt = 1; attempt <= 25 && id === null; attempt++) {
    const tryName = attempt === 1 ? name : `${name} (${attempt})`;
    try {
      const row = await conn.get<{ id: number }>(
        /* The batch — and therefore every machine on it — belongs to the
           building whose inventory the admin is looking at. */
        "INSERT INTO sources (name, track, kind, created_at, created_by, shipment_id, warehouse_id) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id",
        [tryName, track, kind, nowIso(), me.id, shipmentId, here.id]
      );
      if (row) {
        id = Number(row.id);
        name = tryName;
      }
    } catch {
      // name taken — the loop tries the next suffix
    }
  }
  if (id === null) {
    redirect("/admin/intake?error=" + encodeURIComponent("Could not create the batch. Try again."));
  }

  const condition = unitCondition(formData, kind);
  const stage = entryState(formData, condition, kind);
  const since = nowIso();
  for (const { model, qty } of picked) {
    const serials = await createUnits(id!, model, qty, stage, condition, { employeeId: me.id });
    /* The slip that came in the box. Only ever attached where the row is a
       single machine — an RMA names one return — and only after Amazon has
       confirmed it exists. A number that matches nothing is dropped rather
       than stored, so a typo can never become a link to a return that is not
       there. Failing to attach it must not lose the machine: the unit is
       already created and the reference can be added afterwards. */
    if (kind !== "returns" || qty !== 1 || !serials[0]) continue;
    const typed = String(formData.get(`rma_${model}`) ?? "").trim();
    if (!typed) continue;
    try {
      const seen = await previewRef(typed);
      /* A reference is spendable once — twice would mean two machines in the
         system where one came back, and its refund counted against both. The
         same rule the kiosk enforces, because the same mistake is possible here. */
      const use = seen.ok ? await refUsage(seen.ref.norm, seen.facts.lines) : null;
      if (seen.ok && use && !use.spent) {
        await conn.run(
          `INSERT INTO unit_return_ref (serial, ref_type, ref_value, ref_norm, entered_at, entered_by)
           VALUES (?, ?, ?, ?, ?, ?)`,
          [serials[0], seen.ref.type, seen.ref.value, seen.ref.norm, nowIso(), me.id]
        );
      }
    } catch {
      // Amazon unreachable, or no copy of its data here. The machine still exists.
    }
  }

  revalidatePath("/admin/intake");
  redirect(`/admin/intake/${id!}/print?since=${encodeURIComponent(since)}`);
}

/** Add more machines to a batch that already exists. */
export async function addUnitsAction(formData: FormData) {
  const me = await requireInventoryWrite();
  const sourceId = Number(formData.get("source_id"));
  const picked = quantities(formData);
  if (picked.length === 0) {
    redirect(`/admin/intake/${sourceId}?error=${encodeURIComponent("Enter a quantity for at least one model.")}`);
  }
  /* Adding to a batch that already exists obeys that batch's kind, not whatever
     the form posts — otherwise the rules could be walked around by topping up a
     shipment later. */
  const conn2 = await db();
  const parent = await conn2.get<{ kind: SourceKind }>("SELECT kind FROM sources WHERE id = ?", [sourceId]);
  const parentKind = (parent?.kind ?? "existing") as SourceKind;
  const condition = unitCondition(formData, parentKind);
  const stage = entryState(formData, condition, parentKind);
  const since = nowIso();
  for (const { model, qty } of picked) await createUnits(sourceId, model, qty, stage, condition, { employeeId: me.id });
  revalidatePath(`/admin/intake/${sourceId}`);
  redirect(`/admin/intake/${sourceId}/print?since=${encodeURIComponent(since)}`);
}

/**
 * Check a return ID the moment the bench moves on from it.
 *
 * There is no Sync button on purpose. A button is a step somebody can skip, and
 * a skipped check is exactly the phantom link this was meant to prevent — a
 * number typed wrong, saved anyway, pointing at a return that does not exist.
 * Leaving the field is already the signal that they are done with it, so the
 * check rides on that and nothing has to be remembered.
 *
 * Read-only: it looks the reference up and reports, it stores nothing. The write
 * happens when the batch is created, and re-validates then.
 */
export async function checkReturnRefAction(
  raw: string
): Promise<{ ok: boolean; message: string }> {
  await requireInventoryWrite();
  const typed = String(raw ?? "").trim();
  if (!typed) return { ok: false, message: "" };
  try {
    const seen = await previewRef(typed);
    if (!seen.ok) return { ok: false, message: seen.message };
    const f = seen.facts;
    const money = f.refunded > 0 ? ` · ${money2(f.refunded)} refunded` : "";
    const many = f.lines > 1 ? ` · ${f.lines} returns on this order` : "";
    return {
      ok: true,
      message: `${reasonInfo(f.reason).label}${money}${many}`,
    };
  } catch {
    return { ok: false, message: "Couldn't reach Amazon — save it and link later." };
  }
}

/**
 * Cancel a mis-printed label.
 *
 * About one label in twenty-five is printed by accident. Until this existed the
 * only remedy was deleting the row by hand — which is not a process, it is
 * somebody being careful, and it does not survive that somebody being away.
 *
 * The label is **voided, not deleted**, the way a carrier voids a shipping
 * label: the row stays, the serial is never reissued, the intake scan stays in
 * the history, and the whole thing can be undone. `VOID` is a state, so every
 * count that names the states it wants drops it automatically.
 *
 * **One serial per call, and no bulk caller exists.** That is the entire
 * guard against the disaster of cancelling a hundred labels with one slip —
 * there is no code path that could, so there is no cap to get wrong.
 *
 * Refused once anything has happened to the machine: only UNPROCESSED, and only
 * while its intake scan is the sole scan on it. A machine somebody has tested or
 * cleaned is a real machine, whatever the label says.
 */
export async function voidUnitAction(formData: FormData) {
  const me = await requireAdmin();
  const serial = String(formData.get("serial") ?? "").trim();
  const sourceId = Number(formData.get("source_id"));
  const back = `/admin/intake/${sourceId}`;
  if (!serial) redirect(back);

  const conn = await db();
  const unit = await conn.get<{ serial: string; state: string; model_number: string }>(
    "SELECT serial, state, model_number FROM units WHERE serial = ?",
    [serial]
  );
  if (!unit) redirect(`${back}?error=${encodeURIComponent("That serial is not in the system.")}`);
  /* The same set the page offers, and for the same reason: a label is
     cancellable while it is still in the state intake put it in. Restricting
     this to UNPROCESSED meant a fulfilment-only building, whose machines are
     booked in as NEW, could never cancel anything. TRASH stays out: it carries
     a reason and is a disposition, not a misprint. */
  const CANCELLABLE = ["UNPROCESSED", "NEW", "CLEANED", "REPAIRED"];
  if (!CANCELLABLE.includes(unit!.state)) {
    redirect(`${back}?error=${encodeURIComponent(
      `${serial} is ${unit!.state} and cannot be cancelled.`)}`);
  }
  const scans = await conn.get<{ n: number }>(
    "SELECT COUNT(*) AS n FROM scans WHERE serial = ? AND accepted = 1 AND bookkeeping = 0",
    [serial]
  );
  if (Number(scans?.n ?? 0) > 1) {
    redirect(`${back}?error=${encodeURIComponent(
      `${serial} has been scanned since it was printed — cancel is only for a label nobody has used.`)}`);
  }

  await conn.tx(async (t) => {
    const moved = await t.run(
      /* The state is re-asserted in the UPDATE so a machine scanned between the
         check above and this write is not voided out from under whoever scanned
         it. `moved` is checked below and the transaction rolls back on 0. */
      `UPDATE units SET state = 'VOID', voided_by = ? WHERE serial = ? AND state IN (${CANCELLABLE.map(() => "?").join(",")})`,
      [me.id, serial, ...CANCELLABLE]
    );
    if (moved.changes !== 1) throw new Error("the unit moved while cancelling");
    await t.run(
      /* The real state it came from, not a hardcoded UNPROCESSED. This is also
         how `restoreUnitAction` knows where to put the machine back. */
      `INSERT INTO scans (serial, model_number, employee_id, scanned_at, from_state, to_state,
                          trash_reason_id, accepted, message)
       VALUES (?, ?, ?, ?, ?, 'VOID', NULL, 1, ?)`,
      [serial, unit!.model_number, me.id, nowIso(), unit!.state, "Label cancelled. Printed by mistake."]
    );
  });
  revalidatePath(back);
  redirect(`${back}?msg=${encodeURIComponent(`${serial} cancelled. The label is void.`)}`);
}

/**
 * Put a cancelled label back. The reason void beats delete: a wrong cancel is a
 * click to undo rather than a restore from a backup file.
 */
export async function restoreUnitAction(formData: FormData) {
  const me = await requireAdmin();
  const serial = String(formData.get("serial") ?? "").trim();
  const sourceId = Number(formData.get("source_id"));
  const back = `/admin/intake/${sourceId}`;
  if (!serial) redirect(back);

  const conn = await db();
  const unit = await conn.get<{ model_number: string }>(
    "SELECT model_number FROM units WHERE serial = ? AND state = 'VOID'",
    [serial]
  );
  if (!unit) redirect(`${back}?error=${encodeURIComponent("That serial is not a cancelled label.")}`);

  await conn.tx(async (t) => {
    /* **Back to the state it was cancelled from, not to UNPROCESSED.** A New
       York machine is booked in as NEW and that building is not allowed to hold
       UNPROCESSED at all, so restoring one used to invent a state its warehouse
       cannot have. The void scan recorded where it came from; that is the
       answer, and it falls back to UNPROCESSED only for labels voided before
       that was written down. */
    /* work-ok: reading this machine's own history to find where it came from,
       which is exactly the case the bookkeeping filter is not for. A cancel is
       recorded as ordinary work anyway; the point here is the from_state it
       wrote down, whoever wrote it. */
    const priorRow = await t.get<{ from_state: string | null }>(
      `SELECT from_state FROM scans
        WHERE serial = ? AND to_state = 'VOID' AND accepted = 1
        ORDER BY scanned_at DESC LIMIT 1`,
      [serial]
    );
    const prior = priorRow?.from_state ?? "UNPROCESSED";
    const moved = await t.run(
      "UPDATE units SET state = ?, voided_by = NULL WHERE serial = ? AND state = 'VOID'",
      [prior, serial]
    );
    if (moved.changes !== 1) throw new Error("the unit moved while restoring");
    await t.run(
      `INSERT INTO scans (serial, model_number, employee_id, scanned_at, from_state, to_state,
                          trash_reason_id, accepted, message)
       VALUES (?, ?, ?, ?, 'VOID', ?, NULL, 1, ?)`,
      [serial, unit.model_number, me.id, nowIso(), prior, "Cancelled label restored."]
    );
  });
  revalidatePath(back);
  redirect(`${back}?msg=${encodeURIComponent(`${serial} restored.`)}`);
}

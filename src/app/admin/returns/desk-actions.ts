"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { db, nowIso } from "@/lib/db";
import { createUnits } from "@/lib/scan";
import { OUTCOMES, type OutcomeKey } from "@/lib/returns-desk";
import { stationsOf } from "@/lib/types";

/**
 * Who may work the returns desk.
 *
 * The `returns` station is a role like tester or cleaner — it can be given to
 * anybody. Admins and managers can always work it, because somebody has to be
 * able to when the returns person is off.
 */
async function requireReturnsDesk() {
  const me = await requireUser();
  const allowed =
    me.role === "admin" || me.role === "manager" || stationsOf(me).includes("returns");
  if (!allowed) redirect("/admin?error=Only+the+returns+desk+can+process+returns");
  return me;
}

function back(msg: string, key: "msg" | "error" = "msg"): never {
  redirect(`/admin/returns/desk?${key}=${encodeURIComponent(msg)}`);
}

/**
 * The batch every returned machine is filed under.
 *
 * One standing batch rather than one per box: a batch is a delivery of stock,
 * and returns trickle in one at a time forever. `kind = 'returns'` is what makes
 * `createUnits` stamp `returned_at`, which is what puts the machine on the
 * Returns lens rather than in with fresh stock.
 */
async function returnsBatchId(employeeId: number): Promise<number> {
  const conn = await db();
  const found = await conn.get<{ id: number }>(
    "SELECT id FROM sources WHERE name = ? AND kind = 'returns'",
    ["Customer returns"]
  );
  if (found?.id) return found.id;
  // track stays 'main', exactly as Intake does it. Returns are not a parallel
  // rail — they are ordinary stock carrying the date they came back, and
  // `kind = 'returns'` is what makes createUnits stamp `returned_at`. Setting
  // track='returns' would hide every recovered machine from the default
  // inventory view, which is the one place it most needs to appear.
  const made = await conn.get<{ id: number }>(
    `INSERT INTO sources (name, track, kind, created_at, created_by)
     VALUES (?, 'main', 'returns', ?, ?) RETURNING id`,
    ["Customer returns", nowIso(), employeeId]
  );
  if (!made?.id) throw new Error("Could not open the returns batch.");
  return made.id;
}

/**
 * Grade a returned machine and put it back into stock.
 *
 * This is the one action that recovers money: until it runs, the refund has been
 * paid and nothing has come back. After it, the machine is ordinary stock and
 * will be scanned, cleaned and sold like any other.
 *
 * Two ways a machine arrives, and both are real:
 *
 *  - **With our sticker.** It was sold after the scanner existed, so it is
 *    already a unit and keeps its serial and its whole history. Nothing new is
 *    created; the existing row moves back into stock.
 *  - **Without one.** Sold before the software, or the label is gone. It gets a
 *    fresh serial and a QR to print — a machine we cannot scan is a machine we
 *    cannot track.
 */
export async function processReturnAction(formData: FormData): Promise<void> {
  const me = await requireReturnsDesk();
  const id = Number(formData.get("id"));
  const outcomeKey = String(formData.get("outcome") ?? "") as OutcomeKey;
  const knownSerial = String(formData.get("serial") ?? "").trim().toUpperCase();

  const outcome = OUTCOMES.find((o) => o.key === outcomeKey);
  if (!Number.isFinite(id) || !outcome) back("Pick what condition it came back in.", "error");

  const conn = await db();
  const ret = await conn.get<{
    id: number; rma_id: string; model_number: string | null; quantity: number; status: string;
  }>("SELECT id, rma_id, model_number, quantity, status FROM return_requests WHERE id = ?", [id]);

  if (!ret) back("That return could not be found.", "error");
  if (ret.status !== "open") back("That return has already been processed.", "error");
  if (!ret.model_number) {
    back("We do not know what machine this is yet — map its Amazon listing first.", "error");
  }

  let serial = knownSerial;
  let batchId = 0;

  if (serial) {
    // Came back wearing our sticker. Keep the unit and its history; just put it
    // back on the shelf at the graded stage.
    const unit = await conn.get<{ serial: string }>("SELECT serial FROM units WHERE serial = ?", [serial]);
    if (!unit) back(`No machine in the system carries the serial ${serial}.`, "error");
    // `returned_at` is what marks this as a return; `track` is left alone so the
    // machine stays visible in normal stock.
    await conn.run(
      "UPDATE units SET state = ?, condition = ?, returned_at = ? WHERE serial = ?",
      [outcome.stage, outcome.condition, nowIso(), serial]
    );
  } else {
    // No sticker — mint one. Quantity is almost always 1; a return of two
    // identical machines produces two serials and the first is recorded here.
    batchId = await returnsBatchId(me.id);
    const made = await createUnits(
      batchId,
      ret.model_number!,
      Math.max(1, Number(ret.quantity) || 1),
      outcome.stage as "CLEANED",
      outcome.condition as "REFURBISHED"
    );
    if (!made.length) back("The machine could not be added to stock.", "error");
    serial = made[0];
  }

  // The task now changes from "process this box" to "refund this person".
  await conn.run(
    `UPDATE return_requests
        SET status = 'received', serial = ?, outcome = ?, received_at = ?, received_by = ?,
            delivered_at = COALESCE(delivered_at, ?), updated_at = ?
      WHERE id = ? AND status = 'open'`,
    [serial, outcome.key, nowIso(), me.id, nowIso(), nowIso(), id]
  );

  revalidatePath("/admin/returns/desk");
  revalidatePath("/admin/inventory");
  // A freshly minted serial needs a sticker before the machine can be scanned
  // again, so the desk offers it immediately rather than sending somebody to
  // hunt through Intake for the batch.
  redirect(
    `/admin/returns/desk?msg=${encodeURIComponent(
      `${serial} is back in stock as ${outcome.label.toLowerCase()}. Now owed a refund.`
    )}${batchId ? `&label=${encodeURIComponent(serial)}&batch=${batchId}` : ""}`
  );
}

/**
 * Mark a customer as refunded.
 *
 * The refund itself happens in Seller Central — Amazon gives a seller no way to
 * issue one through the API, and pretending otherwise would be a lie on a
 * button. This records that a person did it, and takes the task off the list.
 */
export async function markRefundedAction(formData: FormData): Promise<void> {
  const me = await requireReturnsDesk();
  const id = Number(formData.get("id"));
  if (!Number.isFinite(id)) back("That return could not be found.", "error");

  const conn = await db();
  await conn.run(
    `UPDATE return_requests
        SET refund_state = 'done', refund_marked_at = ?, refund_marked_by = ?,
            status = 'closed', updated_at = ?
      WHERE id = ? AND refund_state = 'pending'`,
    [nowIso(), me.id, nowIso(), id]
  );
  revalidatePath("/admin/returns/desk");
  back("Refund recorded. Return closed.");
}

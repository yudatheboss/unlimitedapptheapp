"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { db, nowIso } from "@/lib/db";
import { requireAdmin } from "@/lib/auth";
import { EXPENSE_CATEGORIES } from "@/lib/types";
import { deleteOrphan, uploadFile } from "@/lib/storage";

const INVOICE_TYPES = ["application/pdf", "image/jpeg", "image/png", "image/heic"];

/**
 * What a truck cost.
 *
 * Deliberately an ordinary expense carrying a `shipment_id`, not a new kind of
 * record. Money already has one home, and a second one would be a second answer
 * to "what did this load cost" — the two would drift and the finance page would
 * stop agreeing with this one. The invoice upload it already has comes free.
 *
 * Several lines per truck is the normal case: the machines, the freight, the
 * duty. They are separate expenses because they are separate money.
 */
export async function addShipmentCostAction(formData: FormData) {
  const me = await requireAdmin();
  const shipmentId = Number(formData.get("shipment_id"));
  const back = `/admin/shipments/${shipmentId}`;
  const description = String(formData.get("description") ?? "").trim();
  const amount = Number(formData.get("amount"));
  const date = String(formData.get("date") ?? "").trim();
  const rawCategory = String(formData.get("category") ?? "Other");
  const category = EXPENSE_CATEGORIES.includes(rawCategory as (typeof EXPENSE_CATEGORIES)[number])
    ? rawCategory
    : "Other";

  if (!Number.isFinite(shipmentId) || !description || !Number.isFinite(amount) || amount <= 0 || !date) {
    redirect(`${back}?error=${encodeURIComponent("A description, a positive amount and a date are required.")}`);
  }

  const conn = await db();
  const truck = await conn.get<{ id: number }>("SELECT id FROM shipments WHERE id = ?", [shipmentId]);
  if (!truck) redirect("/admin/shipments");

  /* The invoice rides along with the cost, on the same form. A truck's paperwork
     is the proof of its cost, so splitting them across two screens would mean
     entering a number in one place and the document proving it in another. */
  const file = formData.get("file");
  const hasFile = file instanceof File && file.size > 0;
  if (hasFile) {
    if (file.size > 25 * 1024 * 1024) {
      redirect(`${back}?error=${encodeURIComponent("That file is larger than 25MB.")}`);
    }
    if (file.type && !INVOICE_TYPES.includes(file.type)) {
      redirect(`${back}?error=${encodeURIComponent("An invoice must be a PDF or a photo.")}`);
    }
  }

  /* Uploaded before the rows, because it is the part that fails slowly and for
     reasons outside us. If the rows fail afterwards the file is removed rather
     than left in the bucket as a document nobody can reach. */
  let storedPath: string | null = null;
  if (hasFile) {
    const up = await uploadFile(file, "expenses");
    if ("error" in up) {
      redirect(`${back}?error=${encodeURIComponent("The file could not be uploaded.")}`);
    }
    storedPath = up.path;
  }

  try {
    const row = await conn.get<{ id: number }>(
      `INSERT INTO expenses (description, amount, date, category, entered_by, is_demo, created_at, shipment_id)
       VALUES (?, ?, ?, ?, ?, 0, ?, ?) RETURNING id`,
      [description, amount, date, category, me.id, nowIso(), shipmentId]
    );
    if (storedPath && hasFile) {
      if (!row?.id) throw new Error("expense id missing");
      await conn.run(
        `INSERT INTO invoice_files
           (expense_id, storage_path, filename, content_type, size_bytes, uploaded_by, uploaded_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [row.id, storedPath, file.name.slice(-120), file.type || null, file.size, me.id, nowIso()]
      );
    }
  } catch {
    if (storedPath) await deleteOrphan(storedPath);
    redirect(`${back}?error=${encodeURIComponent("The cost was not saved.")}`);
  }

  revalidatePath(back);
  revalidatePath("/admin/shipments");
  redirect(back);
}

/** Untag a cost from this truck. The expense itself is never deleted — it stays
 *  on the books, it simply stops belonging to this load. */
export async function detachShipmentCostAction(formData: FormData) {
  await requireAdmin();
  const id = Number(formData.get("expense_id"));
  const shipmentId = Number(formData.get("shipment_id"));
  if (Number.isFinite(id)) {
    const conn = await db();
    await conn.run("UPDATE expenses SET shipment_id = NULL WHERE id = ?", [id]);
  }
  revalidatePath(`/admin/shipments/${shipmentId}`);
  redirect(`/admin/shipments/${shipmentId}`);
}

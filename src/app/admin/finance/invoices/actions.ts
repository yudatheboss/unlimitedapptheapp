"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import { deleteOrphan, uploadFile } from "@/lib/storage";
import { EXPENSE_CATEGORIES } from "@/lib/types";

const MAX_BYTES = 25 * 1024 * 1024;
const ALLOWED = ["application/pdf", "image/jpeg", "image/png", "image/heic"];

function back(msg: string, key: "msg" | "error" = "msg"): never {
  redirect(`/admin/finance/invoices?${key}=${encodeURIComponent(msg)}`);
}

/**
 * File an invoice: the expense it represents, and the document itself.
 *
 * Both are written, or neither is. The file is uploaded first — it is the part
 * that can fail slowly and for reasons outside us — and if the database write
 * afterwards fails, the uploaded file is removed rather than left as an orphan
 * nobody can see or reach.
 *
 * Admin only. Partners read invoices; they do not file them.
 */
export async function addInvoiceAction(formData: FormData): Promise<void> {
  const me = await requireAdmin();

  const description = String(formData.get("description") ?? "").trim();
  const category = String(formData.get("category") ?? "Other");
  const amount = Number(formData.get("amount"));
  const date = String(formData.get("date") ?? "").trim();
  const file = formData.get("file");

  if (!description) back("Say what the invoice was for.", "error");
  if (!Number.isFinite(amount) || amount <= 0) back("The amount must be a positive number.", "error");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) back("Pick a date for the invoice.", "error");
  if (!EXPENSE_CATEGORIES.includes(category as (typeof EXPENSE_CATEGORIES)[number])) {
    back("Pick a category.", "error");
  }
  if (!(file instanceof File) || file.size === 0) back("Attach the invoice file.", "error");
  if (file.size > MAX_BYTES) back("That file is larger than 25MB.", "error");
  if (file.type && !ALLOWED.includes(file.type)) {
    back("Invoices must be a PDF or a photo (JPEG, PNG, HEIC).", "error");
  }

  const up = await uploadFile(file, "expenses");
  if ("error" in up) back(up.error, "error");

  const conn = await db();
  const now = new Date().toISOString();
  try {
    const expense = await conn.get<{ id: number }>(
      `INSERT INTO expenses (description, category, amount, date, entered_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?) RETURNING id`,
      [description, category, amount, date, me.id, now]
    );
    if (!expense?.id) throw new Error("The expense could not be recorded.");
    await conn.run(
      `INSERT INTO invoice_files
         (expense_id, storage_path, filename, content_type, size_bytes, uploaded_by, uploaded_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [expense.id, up.path, file.name.slice(-120), file.type || null, file.size, me.id, now]
    );
  } catch (e) {
    // The document landed but the record of it did not. Leaving the file would
    // mean an invoice nobody can reach and nobody knows exists.
    await deleteOrphan(up.path);
    back(e instanceof Error ? e.message : "The invoice could not be filed.", "error");
  }

  revalidatePath("/admin/finance/invoices");
  revalidatePath("/admin/finance");
  back("Invoice filed.");
}

/**
 * Take an invoice off the list.
 *
 * The row is marked archived and the document is left exactly where it is —
 * nothing is destroyed, so a removal by mistake costs nothing. The expense it
 * belongs to is deliberately untouched: the money was still spent, and quietly
 * removing it here would change the Finance page behind somebody's back.
 */
export async function archiveInvoiceAction(formData: FormData): Promise<void> {
  const me = await requireAdmin();
  const id = Number(formData.get("id"));
  if (!Number.isFinite(id)) back("That invoice could not be found.", "error");

  const conn = await db();
  await conn.run(
    `UPDATE invoice_files SET archived_at = ?, archived_by = ?
      WHERE id = ? AND archived_at IS NULL`,
    [new Date().toISOString(), me.id, id]
  );
  revalidatePath("/admin/finance/invoices");
  back("Invoice removed from the list. The document is still stored.");
}

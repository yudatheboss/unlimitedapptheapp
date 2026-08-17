"use server";

/* scope-ok: an expense is entered against the business, or against one truck or
   sale which already carries its building. */
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { db, nowIso } from "@/lib/db";
import { requireAdmin } from "@/lib/auth";
import { EXPENSE_CATEGORIES } from "@/lib/types";
import { deleteOrphan, uploadFile, signedUploadUrl } from "@/lib/storage";

/** What an invoice may be: the supplier's PDF, or a photo of the receipt. */
const INVOICE_TYPES = ["application/pdf", "image/jpeg", "image/png", "image/heic"];

export async function addExpenseAction(formData: FormData) {
  const admin = await requireAdmin();
  const description = String(formData.get("description") ?? "").trim();
  const rawCategory = String(formData.get("category") ?? "Other");
  const category = (EXPENSE_CATEGORIES as readonly string[]).includes(rawCategory)
    ? rawCategory
    : "Other";
  const amount = Number(formData.get("amount"));
  const date = String(formData.get("date") ?? "").trim();
  if (!description || !Number.isFinite(amount) || amount <= 0 || !date) {
    redirect("/admin/finance?error=1");
  }
  // The invoice is optional and attaches to this same expense. There is one
  // place to record money going out, not two — an earlier version put uploads
  // on their own page, which meant two forms that both created expenses and
  // nobody could find the one with the file on it.
  const file = formData.get("file");
  const hasFile = file instanceof File && file.size > 0;
  if (hasFile) {
    if (file.size > 25 * 1024 * 1024) redirect("/admin/finance?error=big");
    if (file.type && !INVOICE_TYPES.includes(file.type)) redirect("/admin/finance?error=type");
  }

  // Uploaded first: it is the part that fails slowly and for reasons outside
  // us. If the rows below fail afterwards the file is removed, rather than left
  // in the bucket as a document nobody can see or reach.
  let storedPath: string | null = null;
  if (hasFile) {
    const up = await uploadFile(file, "expenses");
    if ("error" in up) redirect("/admin/finance?error=upload");
    storedPath = up.path;
  }

  const conn = await db();
  try {
    const row = await conn.get<{ id: number }>(
      `INSERT INTO expenses (description, category, amount, date, entered_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?) RETURNING id`,
      [description, category, amount, date, admin.id, nowIso()]
    );
    if (storedPath && hasFile) {
      if (!row?.id) throw new Error("expense id missing");
      await conn.run(
        `INSERT INTO invoice_files
           (expense_id, storage_path, filename, content_type, size_bytes, uploaded_by, uploaded_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [row.id, storedPath, file.name.slice(-120), file.type || null, file.size, admin.id, nowIso()]
      );
    }
  } catch {
    if (storedPath) await deleteOrphan(storedPath);
    redirect("/admin/finance?error=1");
  }

  revalidatePath("/admin/finance");
  revalidatePath("/admin/finance/invoices");
  redirect("/admin/finance");
}

export async function deleteExpenseAction(formData: FormData) {
  await requireAdmin();
  const id = Number(formData.get("id"));
  const conn = await db();
  await conn.run("DELETE FROM expenses WHERE id = ?", [id]);
  revalidatePath("/admin/finance");
  redirect("/admin/finance");
}

/**
 * A one-shot URL for the browser to upload one invoice page to.
 *
 * The files cannot come through a server action at all: Vercel caps a
 * serverless request body at 4.5MB and a scanned invoice is routinely larger,
 * so the request died before any of our code ran. The secret key never leaves
 * the server; the browser gets a URL that expires and writes exactly one object.
 */
export async function signExpenseUploadAction(
  filename: string
): Promise<{ path: string; url: string } | { error: string }> {
  await requireAdmin();
  const signed = await signedUploadUrl(String(filename ?? "invoice").slice(-120), "expenses");
  if ("error" in signed) return { error: signed.error };
  return { path: signed.path, url: signed.url };
}

/** Record an expense whose pages are already in the bucket. */
export async function saveExpenseAction(
  fields: { description: string; amount: number; date: string; category: string },
  pages: { path: string; name: string; type: string; size: number }[]
): Promise<{ error: string } | void> {
  const admin = await requireAdmin();
  const category = EXPENSE_CATEGORIES.includes(fields.category as (typeof EXPENSE_CATEGORIES)[number])
    ? fields.category
    : "Other";
  if (!fields.description || !Number.isFinite(fields.amount) || fields.amount <= 0 || !fields.date) {
    return { error: "A description, a positive amount and a date are required." };
  }
  const conn = await db();
  try {
    const row = await conn.get<{ id: number }>(
      `INSERT INTO expenses (description, category, amount, date, entered_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?) RETURNING id`,
      [fields.description, category, fields.amount, fields.date, admin.id, nowIso()]
    );
    if (!row?.id) throw new Error("expense id missing");
    for (const p of pages) {
      await conn.run(
        `INSERT INTO invoice_files
           (expense_id, storage_path, filename, content_type, size_bytes, uploaded_by, uploaded_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [row.id, p.path, p.name.slice(-120), p.type || null, p.size, admin.id, nowIso()]
      );
    }
  } catch {
    await Promise.all(
      pages.map(async (p) => {
        try {
          await deleteOrphan(p.path);
        } catch {
          // a file left in the bucket is a tidy-up problem, not a crash
        }
      })
    );
    return { error: "The expense was not saved." };
  }
  revalidatePath("/admin/finance");
  revalidatePath("/admin/finance/invoices");
}

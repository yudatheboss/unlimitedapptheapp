"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { db, nowIso } from "@/lib/db";
import { requireAdmin } from "@/lib/auth";
import { EXPENSE_CATEGORIES } from "@/lib/types";
import { setPlatformFees } from "@/lib/metrics";

/**
 * Save the platform fee percentages. Reporting math only — the stored sale
 * prices never change, so the percentages read backwards over all history and
 * can be corrected any time.
 */
export async function setPlatformFeesAction(formData: FormData) {
  await requireAdmin();
  const amazonPct = Number(formData.get("amazon_pct"));
  const ebayPct = Number(formData.get("ebay_pct"));
  // Come back to the dates the page was showing. The form posts them; this used
  // to read a `view`/`p` pair that the form never sent, so saving a fee threw
  // you back to Today from whatever range you were studying.
  const ymd = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);
  const from = ymd(formData.get("from"));
  const to = ymd(formData.get("to"));
  const back = from && to ? `?from=${from}&to=${to}` : "";
  if (
    !Number.isFinite(amazonPct) || amazonPct < 0 || amazonPct > 100 ||
    !Number.isFinite(ebayPct) || ebayPct < 0 || ebayPct > 100
  ) {
    const sep = back ? "&" : "?";
    redirect(
      `/admin/finance${back}${sep}error=` +
        encodeURIComponent("Fees must be between 0 and 100 percent.")
    );
  }
  await setPlatformFees({ amazonPct, ebayPct });
  revalidatePath("/admin/finance");
  revalidatePath("/admin");
  redirect(`/admin/finance${back}`);
}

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
  const conn = await db();
  await conn.run(
    "INSERT INTO expenses (description, category, amount, date, entered_by, created_at) VALUES (?, ?, ?, ?, ?, ?)",
    [description, category, amount, date, admin.id, nowIso()]
  );
  revalidatePath("/admin/finance");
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

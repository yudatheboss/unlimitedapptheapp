"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/auth";
import { db } from "@/lib/db";

function back(msg: string, key: "msg" | "error" = "msg"): never {
  redirect(`/admin/finance/invoices?${key}=${encodeURIComponent(msg)}`);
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

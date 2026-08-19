"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { requireAdmin } from "@/lib/auth";

/**
 * Our own details, as they appear at the top of every invoice and consignment
 * agreement.
 *
 * Ordinary `settings` rows rather than a table: there is exactly one of us, and a
 * table with a single row forever is a table nobody should have to read.
 *
 * Changing these does **not** change a document already generated. Those are
 * stored files, set in stone when they were made — which is the point of storing
 * them. The new details apply to the next one.
 */
export async function updateCompanyAction(formData: FormData) {
  await requireAdmin();
  const conn = await db();
  for (const k of [
    "company_name", "company_address1", "company_address2",
    "company_city", "company_region", "company_postal",
  ]) {
    await conn.run(
      `INSERT INTO settings (key, value) VALUES (?, ?)
       ON CONFLICT (key) DO UPDATE SET value = excluded.value`,
      [k, String(formData.get(k) ?? "").trim()]
    );
  }
  /* Back to the page that was edited, exactly as saving a client does.
     This used to send you to `/admin/settings`, which now redirects to the
     catalog — so the save worked and then threw you onto another page with the
     confirmation swallowed, which reads as nothing having happened. */
  revalidatePath("/admin/settings/company");
  redirect(`/admin/settings/company?msg=${encodeURIComponent("Company details saved.")}`);
}

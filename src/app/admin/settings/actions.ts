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
  /* **Each dock's own address.** The company NAME above is shared — there is one
     of us — but an invoice names the building the goods left, so the address
     belongs to the building. Fields arrive as `wh_<id>_address1` and so on.

     Blank is meaningful and is stored as NULL rather than "": a building with no
     address of its own falls back to the company settings above, so clearing a
     field puts that line back to the shared one instead of printing an empty
     row on an invoice. */
  const warehouses = await conn.all<{ id: number }>("SELECT id FROM warehouses WHERE active = 1");
  for (const w of warehouses) {
    const v = (f: string) => {
      const raw = String(formData.get(`wh_${w.id}_${f}`) ?? "").trim();
      return raw === "" ? null : raw;
    };
    await conn.run(
      `UPDATE warehouses SET address1 = ?, address2 = ?, city = ?, region = ?, postal = ? WHERE id = ?`,
      [v("address1"), v("address2"), v("city"), v("region"), v("postal"), w.id]
    );
  }

  /* Back to the page that was edited, exactly as saving a client does.
     This used to send you to `/admin/settings`, which now redirects to the
     catalog — so the save worked and then threw you onto another page with the
     confirmation swallowed, which reads as nothing having happened. */
  revalidatePath("/admin/settings/company");
  redirect(`/admin/settings/company?msg=${encodeURIComponent("Saved.")}`);
}

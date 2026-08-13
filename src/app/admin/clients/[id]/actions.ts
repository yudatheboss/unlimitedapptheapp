"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { requireAdmin } from "@/lib/auth";

/**
 * Edit a client's details.
 *
 * The address lives on the client, not on each document. An address typed per
 * invoice disagrees with itself by the third one, and the disagreement is only
 * ever found by the person it was posted to.
 *
 * Every field is optional. A client who collects in person has no address, and
 * an invoice leaves out the lines that are blank rather than printing empty ones.
 */
export async function updateClientAction(formData: FormData) {
  await requireAdmin();
  const id = Number(formData.get("id"));
  if (!Number.isFinite(id) || !id) redirect("/admin/clients");
  const t = (k: string) => {
    const v = String(formData.get(k) ?? "").trim();
    return v || null;
  };
  const name = String(formData.get("name") ?? "").trim();
  if (!name) redirect(`/admin/clients/${id}?error=name`);

  const conn = await db();
  await conn.run(
    `UPDATE buyers SET name = ?, address_line1 = ?, address_line2 = ?, city = ?,
                       region = ?, postal_code = ?, email = ?, phone = ?, notes = ?
      WHERE id = ?`,
    [name, t("address_line1"), t("address_line2"), t("city"), t("region"),
     t("postal_code"), t("email"), t("phone"), t("notes"), id]
  );
  revalidatePath(`/admin/clients/${id}`);
  revalidatePath("/admin/clients");
  redirect(`/admin/clients/${id}?msg=${encodeURIComponent("Saved.")}`);
}

/**
 * Our own details, as they appear at the top of every document. Ordinary
 * settings rows because there is exactly one of us, and a table with a single
 * row forever is a table nobody should have to read.
 */
export async function updateCompanyAction(formData: FormData) {
  await requireAdmin();
  const conn = await db();
  for (const k of ["company_name", "company_address1", "company_address2",
                   "company_city", "company_region", "company_postal"]) {
    const v = String(formData.get(k) ?? "").trim();
    await conn.run(
      `INSERT INTO settings (key, value) VALUES (?, ?)
       ON CONFLICT (key) DO UPDATE SET value = excluded.value`,
      [k, v]
    );
  }
  revalidatePath("/admin/clients");
  redirect(`/admin/clients?msg=${encodeURIComponent("Company details saved.")}`);
}

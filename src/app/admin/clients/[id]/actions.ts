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

/* `updateCompanyAction` moved to `src/app/admin/settings/actions.ts`. The company
   details are edited on Settings, where they belong — they are not a property of
   any one client. */

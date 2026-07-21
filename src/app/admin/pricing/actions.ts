"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/auth";
import { applyPrice } from "@/lib/pricing";
import { money2 } from "@/lib/format";

export async function applyPriceAction(formData: FormData) {
  await requireAdmin();

  const model = String(formData.get("model") ?? "").trim().toUpperCase();
  const price = Number(formData.get("price") ?? NaN);
  const overwrite = String(formData.get("overwrite") ?? "") === "on";
  const rawFrom = String(formData.get("from") ?? "").trim();

  const fail = (msg: string) => redirect("/admin/pricing?error=" + encodeURIComponent(msg));

  if (!model) fail("Pick a model.");
  if (!Number.isFinite(price) || price < 0) fail("Enter a price of zero or more.");

  // Overwriting real prices is only ever allowed from an explicit date, so it
  // cannot silently restate everything ever sold.
  if (overwrite && !/^\d{4}-\d{2}-\d{2}$/.test(rawFrom)) {
    fail("To overwrite prices that are already recorded, give the date to apply from.");
  }
  const from = /^\d{4}-\d{2}-\d{2}$/.test(rawFrom)
    ? new Date(`${rawFrom}T00:00:00`).toISOString()
    : null;

  const { updated, delta } = await applyPrice(model, price, { from, overwrite });

  revalidatePath("/admin/pricing");
  revalidatePath("/admin/finance");
  revalidatePath("/admin");

  const moved =
    delta === 0 ? "" : ` Sales ${delta > 0 ? "up" : "down"} ${money2(Math.abs(delta))}.`;
  redirect(
    "/admin/pricing?msg=" +
      encodeURIComponent(
        `${model} set to ${money2(price)}. ${updated} past sale${updated === 1 ? "" : "s"} updated.${moved}` +
          ` Everything sold from now on uses ${money2(price)}.`
      )
  );
}

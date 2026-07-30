"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/auth";
import { intakeReturn } from "@/lib/scan";

export async function returnIntakeAction(formData: FormData) {
  const admin = await requireAdmin();
  const serial = String(formData.get("serial") ?? "").trim();
  // `lens=returns` is what actually opens the Returns view; `track=returns`
  // only filters which units are counted and would land on the stock lens.
  if (!serial) redirect("/admin/inventory?lens=returns");
  const result = await intakeReturn(serial, admin);
  revalidatePath("/admin/inventory");
  redirect(
    `/admin/inventory?lens=returns&${result.accepted ? "msg" : "error"}=${encodeURIComponent(result.message)}`
  );
}

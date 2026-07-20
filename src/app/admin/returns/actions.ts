"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/auth";
import { intakeReturn } from "@/lib/scan";

export async function returnIntakeAction(formData: FormData) {
  const admin = await requireAdmin();
  const serial = String(formData.get("serial") ?? "").trim();
  if (!serial) redirect("/admin/inventory?track=returns");
  const result = await intakeReturn(serial, admin);
  revalidatePath("/admin/inventory");
  redirect(
    `/admin/inventory?track=returns&${result.accepted ? "msg" : "error"}=${encodeURIComponent(result.message)}`
  );
}

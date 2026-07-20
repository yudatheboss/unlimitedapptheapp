"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { requireAdmin } from "@/lib/auth";
import { processScan } from "@/lib/scan";
import { purgeDemoData, seedDemoData } from "@/lib/seed";
import type { Employee } from "@/lib/types";

export async function seedDemoAction() {
  await requireAdmin();
  if (process.env.DATABASE_URL) {
    redirect("/admin/test?error=" + encodeURIComponent("Test Lab is disabled on the production database."));
  }
  await seedDemoData();
  revalidatePath("/admin");
  redirect("/admin/test?msg=" + encodeURIComponent("Demo data seeded. Every page now has data — check the dashboard."));
}

export async function purgeDemoAction() {
  await requireAdmin();
  if (process.env.DATABASE_URL) {
    redirect("/admin/test?error=" + encodeURIComponent("Test Lab is disabled on the production database."));
  }
  await purgeDemoData();
  revalidatePath("/admin");
  redirect("/admin/test?msg=" + encodeURIComponent("All demo data purged."));
}

export async function simulateScanAction(formData: FormData) {
  await requireAdmin();
  if (process.env.DATABASE_URL) {
    redirect("/admin/test?error=" + encodeURIComponent("Test Lab is disabled on the production database."));
  }
  const employeeId = Number(formData.get("employee_id"));
  const serial = String(formData.get("serial") ?? "").trim();
  const trashMode = formData.get("trash_mode") === "on";
  const trashReasonId = Number(formData.get("trash_reason_id")) || null;
  if (!employeeId || !serial) redirect("/admin/test");

  const conn = await db();
  const employee = await conn.get<Employee>("SELECT * FROM employees WHERE id = ?", [employeeId]);
  if (!employee) redirect("/admin/test?error=" + encodeURIComponent("Employee not found."));

  const result = await processScan(serial, employee!, { trashMode, trashReasonId });
  revalidatePath("/admin/test");
  redirect(
    `/admin/test?${result.accepted ? "msg" : "error"}=${encodeURIComponent(
      `${employee!.name}: ${result.message}`
    )}&emp=${employeeId}${trashMode ? "&trash=1" : ""}`
  );
}

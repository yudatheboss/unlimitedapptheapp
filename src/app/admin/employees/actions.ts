"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { db, nowIso } from "@/lib/db";
import { hashPassword, requireAdmin } from "@/lib/auth";

export async function createEmployeeAction(formData: FormData) {
  await requireAdmin();
  const name = String(formData.get("name") ?? "").trim();
  const username = String(formData.get("username") ?? "").trim().toLowerCase();
  const password = String(formData.get("password") ?? "");
  const role = String(formData.get("role") ?? "worker");
  const station = String(formData.get("station") ?? "") || null;
  const language = String(formData.get("language") ?? "en");
  const wage = Number(formData.get("wage") ?? 0);
  const email = String(formData.get("email") ?? "").trim() || null;
  const phone = String(formData.get("phone") ?? "").trim() || null;

  if (!name || !username || !password) redirect("/admin/employees?error=missing");

  const conn = await db();
  try {
    await conn.run(
      `INSERT INTO employees (name, email, phone, username, password_hash, role, station, language, hourly_wage, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        name, email, phone, username, hashPassword(password),
        // Only workers have a station; admins and view-only partners never do.
        role === "admin" ? "admin" : role === "partner" ? "partner" : "worker",
        role === "worker" ? station : null,
        language === "es" ? "es" : "en",
        isFinite(wage) ? wage : 0,
        nowIso(),
      ]
    );
  } catch {
    redirect("/admin/employees?error=duplicate");
  }
  revalidatePath("/admin/employees");
  redirect("/admin/employees");
}

export async function updateEmployeeAction(formData: FormData) {
  await requireAdmin();
  const id = Number(formData.get("id"));
  const name = String(formData.get("name") ?? "").trim();
  const rawRole = String(formData.get("role") ?? "worker");
  const role = rawRole === "admin" ? "admin" : rawRole === "partner" ? "partner" : "worker";
  const station = role === "worker" ? String(formData.get("station") ?? "") || null : null;
  const language = String(formData.get("language") ?? "en");
  const wage = Number(formData.get("wage") ?? 0);
  const active = formData.get("active") === "on" ? 1 : 0;
  const email = String(formData.get("email") ?? "").trim() || null;
  const phone = String(formData.get("phone") ?? "").trim() || null;
  const newPassword = String(formData.get("new_password") ?? "");

  const conn = await db();

  // Never allow the last active admin to be demoted or deactivated — that would
  // lock everyone out of the admin area permanently.
  const current = await conn.get<{ role: string }>("SELECT role FROM employees WHERE id = ?", [id]);
  if (current?.role === "admin" && (role !== "admin" || !active)) {
    const others = await conn.get<{ n: number }>(
      "SELECT COUNT(*) AS n FROM employees WHERE role = 'admin' AND active = 1 AND id <> ?",
      [id]
    );
    if (Number(others?.n ?? 0) === 0) {
      redirect(`/admin/employees/${id}?error=lastadmin`);
    }
  }

  await conn.run(
    `UPDATE employees SET name=?, email=?, phone=?, role=?, station=?, language=?, hourly_wage=?, active=? WHERE id=?`,
    [name, email, phone, role, station, language === "es" ? "es" : "en", isFinite(wage) ? wage : 0, active, id]
  );

  if (newPassword) {
    await conn.run("UPDATE employees SET password_hash=? WHERE id=?", [hashPassword(newPassword), id]);
  }
  if (!active) {
    await conn.run("DELETE FROM sessions WHERE employee_id=?", [id]);
  }
  revalidatePath(`/admin/employees/${id}`);
  redirect(`/admin/employees/${id}?saved=1`);
}

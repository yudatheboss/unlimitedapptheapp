"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { requireAdmin } from "@/lib/auth";
import { STATIONS, DISPOSITIONS, type Disposition } from "@/lib/types";

/** The ticked people, as a stable comma-separated list. Empty -> null. */
function employeeIds(formData: FormData): string | null {
  const ids = formData
    .getAll("employee_ids")
    .map((v) => Number(String(v)))
    .filter((n) => Number.isInteger(n) && n > 0);
  return ids.length ? [...new Set(ids)].sort((a, b) => a - b).join(",") : null;
}

/**
 * Point an existing reason at particular people, or back at a station.
 *
 * Ticking nobody restores the station rule, so this is always reversible and
 * never leaves a reason that nobody can see.
 */
export async function setReasonAudienceAction(formData: FormData) {
  await requireAdmin();
  const id = Number(formData.get("id"));
  const raw = String(formData.get("station") ?? "").trim();
  const station = STATIONS.some((s) => s.value === raw) ? raw : null;
  const people = employeeIds(formData);
  if (id) {
    const conn = await db();
    await conn.run("UPDATE trash_reasons SET employee_ids = ?, station = ? WHERE id = ?", [
      people,
      people ? null : station,
      id,
    ]);
  }
  revalidatePath("/admin/trash-reasons");
  redirect("/admin/trash-reasons");
}

/**
 * Where a reason sends the machine, and which shelf it may be picked from.
 *
 * These two were the last part of scrapping that only an engineer could change.
 * `disposition` decided the destination and lived in the database with no way to
 * edit it; the shelf rule lived in the code as a hardcoded reason id. Both are
 * now here, which is what makes a new stage in a machine's life — "I took parts
 * off it, now I'm throwing it out" — something you add rather than something we
 * deploy.
 *
 * Blank destination is not "nowhere": it means **let the model decide**, which
 * is how every ordinary reason already behaves and why it is the default.
 */
export async function setReasonRoutingAction(formData: FormData) {
  await requireAdmin();
  const id = Number(formData.get("id"));
  const dispo = String(formData.get("disposition") ?? "").trim();
  const requires = String(formData.get("requires_disposition") ?? "").trim();
  const ok = (v: string) => (DISPOSITIONS.includes(v as Disposition) ? v : null);
  if (id) {
    const conn = await db();
    await conn.run(
      "UPDATE trash_reasons SET disposition = ?, requires_disposition = ? WHERE id = ?",
      [ok(dispo), ok(requires), id]
    );
  }
  revalidatePath("/admin/trash-reasons");
  redirect("/admin/trash-reasons");
}

export async function addReasonAction(formData: FormData) {
  await requireAdmin();
  const label = String(formData.get("label") ?? "").trim();
  const labelEs = String(formData.get("label_es") ?? "").trim() || null;
  // Blank = every station sees it, which is how every existing reason behaves.
  const raw = String(formData.get("station") ?? "").trim();
  const station = STATIONS.some((s) => s.value === raw) ? raw : null;
  // Naming people beats naming a station, so if any are ticked the station box
  // is ignored rather than quietly narrowing the list further.
  const people = employeeIds(formData);
  if (label) {
    const conn = await db();
    await conn.run(
      "INSERT INTO trash_reasons (label, label_es, station, employee_ids, active) VALUES (?, ?, ?, ?, 1)",
      [label, labelEs, people ? null : station, people]
    );
  }
  revalidatePath("/admin/trash-reasons");
  redirect("/admin/trash-reasons");
}

/** Reword a reason in either language. Blank Spanish falls back to English. */
export async function updateReasonAction(formData: FormData) {
  await requireAdmin();
  const id = Number(formData.get("id"));
  const label = String(formData.get("label") ?? "").trim();
  const labelEs = String(formData.get("label_es") ?? "").trim() || null;
  if (id && label) {
    const conn = await db();
    await conn.run("UPDATE trash_reasons SET label = ?, label_es = ? WHERE id = ?", [label, labelEs, id]);
  }
  revalidatePath("/admin/trash-reasons");
  redirect("/admin/trash-reasons");
}

export async function toggleReasonAction(formData: FormData) {
  await requireAdmin();
  const id = Number(formData.get("id"));
  const conn = await db();
  await conn.run("UPDATE trash_reasons SET active = 1 - active WHERE id = ?", [id]);
  revalidatePath("/admin/trash-reasons");
  redirect("/admin/trash-reasons");
}

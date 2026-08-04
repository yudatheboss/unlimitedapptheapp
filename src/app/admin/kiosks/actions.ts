"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { db, nowIso } from "@/lib/db";
import { requireAdmin } from "@/lib/auth";
import { CAPABILITIES, newKioskCode, normaliseCode } from "@/lib/kiosk";

export async function createKioskAction(formData: FormData) {
  await requireAdmin();
  const name = String(formData.get("name") ?? "").trim();
  if (!name) redirect("/admin/kiosks?error=" + encodeURIComponent("Give the station a name."));

  const conn = await db();
  for (let attempt = 0; attempt < 25; attempt++) {
    try {
      await conn.run(
        `INSERT INTO kiosks (name, code, capabilities, active, created_at)
         VALUES (?, ?, 'returns,existing', 1, ?)`,
        [name, newKioskCode(), nowIso()]
      );
      break;
    } catch {
      // a clashing code or a duplicate name — try again, then give up
      if (attempt === 24) {
        redirect("/admin/kiosks?error=" + encodeURIComponent(`"${name}" already exists.`));
      }
    }
  }
  revalidatePath("/admin/kiosks");
  redirect("/admin/kiosks");
}

/**
 * What a station is allowed to do.
 *
 * Toggled here and read on every kiosk action, so taking Returns away from a
 * station takes effect on its next press — not when somebody remembers to
 * restart it.
 */
export async function setKioskCapabilitiesAction(formData: FormData) {
  await requireAdmin();
  const id = Number(formData.get("kiosk_id"));
  const caps = CAPABILITIES.map((c) => c.value).filter((c) => formData.get(`cap_${c}`) === "on");
  const conn = await db();
  await conn.run("UPDATE kiosks SET capabilities = ? WHERE id = ?", [caps.join(","), id]);
  revalidatePath("/admin/kiosks");
  redirect("/admin/kiosks");
}

/** Switching a station off signs it out everywhere on its next press. Its
 *  batches are untouched — a kiosk is retired, never erased. */
export async function setKioskActiveAction(formData: FormData) {
  await requireAdmin();
  const id = Number(formData.get("kiosk_id"));
  const active = String(formData.get("active") ?? "") === "1" ? 1 : 0;
  const conn = await db();
  await conn.run("UPDATE kiosks SET active = ? WHERE id = ?", [active, id]);
  revalidatePath("/admin/kiosks");
  redirect("/admin/kiosks");
}

/** A new code, for when one has been seen by the wrong person. */
export async function rollKioskCodeAction(formData: FormData) {
  await requireAdmin();
  const id = Number(formData.get("kiosk_id"));
  const conn = await db();
  for (let attempt = 0; attempt < 25; attempt++) {
    try {
      await conn.run("UPDATE kiosks SET code = ? WHERE id = ?", [normaliseCode(newKioskCode()), id]);
      break;
    } catch {
      // clash — try another
    }
  }
  revalidatePath("/admin/kiosks");
  redirect("/admin/kiosks");
}

"use server";

import { redirect } from "next/navigation";
import { currentWarehouse } from "@/lib/warehouse";
import { revalidatePath } from "next/cache";
import { db, nowIso } from "@/lib/db";
import { requireAdmin } from "@/lib/auth";
import { CAPABILITIES, hashKioskPassword, normaliseUsername } from "@/lib/kiosk";

export async function createKioskAction(formData: FormData) {
  const me = await requireAdmin();
  const name = String(formData.get("name") ?? "").trim();
  const username = normaliseUsername(String(formData.get("username") ?? ""));
  const password = String(formData.get("password") ?? "");
  const back = "/admin/kiosks?error=";
  if (!name) redirect(back + encodeURIComponent("Give the station a name."));
  if (!username) redirect(back + encodeURIComponent("Give it a username."));
  if (password.length < 6) {
    redirect(back + encodeURIComponent("The password needs at least six characters."));
  }

  const conn = await db();
  try {
    await conn.run(
      `INSERT INTO kiosks (name, username, password_hash, capabilities, active, warehouse_id, created_at)
       VALUES (?, ?, ?, 'returns,existing', 1, ?, ?)`,
      /* A station is a device bolted to a bench in one building. It takes the
         warehouse from where it was created, and the scanner reads it from the
         kiosk rather than from whoever signs in. */
      [name, username, hashKioskPassword(password), (await currentWarehouse(me)).id, nowIso()]
    );
  } catch {
    redirect(back + encodeURIComponent(`"${name}" or "${username}" is already taken.`));
  }
  revalidatePath("/admin/kiosks");
  redirect("/admin/kiosks");
}

/** A new password, for when one has been seen by the wrong person. */
export async function setKioskPasswordAction(formData: FormData) {
  await requireAdmin();
  const id = Number(formData.get("kiosk_id"));
  const password = String(formData.get("password") ?? "");
  if (password.length < 6) {
    redirect(`/admin/kiosks/${id}?error=` + encodeURIComponent("The password needs at least six characters."));
  }
  const conn = await db();
  await conn.run("UPDATE kiosks SET password_hash = ? WHERE id = ?", [hashKioskPassword(password), id]);
  revalidatePath("/admin/kiosks");
  redirect(`/admin/kiosks/${id}?saved=1&pw=1`);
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
  /* Say so. Saving redirected to the same page with the boxes already ticked the
     way the operator had just ticked them, so a successful save and a dead
     button looked identical — and the owner reasonably assumed the latter. */
  redirect(`/admin/kiosks/${id}?saved=1`);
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
  redirect(`/admin/kiosks/${id}?saved=1`);
}


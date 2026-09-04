"use server";

import { redirect } from "next/navigation";
import { currentWarehouse, currentView } from "@/lib/warehouse";
import { revalidatePath } from "next/cache";
import { db, nowIso } from "@/lib/db";
import { hashPassword, requireAdmin, MIN_PASSWORD_LENGTH } from "@/lib/auth";
import { STATIONS, type Role } from "@/lib/types";

/** Keep only the four real roles; anything unexpected falls back to worker. */
function normRole(raw: string): Role {
  return (["admin", "partner", "manager", "worker"] as const).includes(raw as Role)
    ? (raw as Role)
    : "worker";
}

/**
 * The stations a worker may cover. `station` stays populated with the first of
 * them so anything still reading the old single column keeps working.
 */
function parseStations(formData: FormData): { station: string | null; stations: string | null } {
  const raw = String(formData.get("stations") ?? formData.get("station") ?? "");
  const picked = raw
    .split(",")
    .map((s) => s.trim())
    .filter((s) => STATIONS.some((x) => x.value === s));
  if (!picked.length) return { station: null, stations: null };
  return { station: picked[0], stations: picked.join(",") };
}

export async function createEmployeeAction(formData: FormData) {
  const me = await requireAdmin();
  const name = String(formData.get("name") ?? "").trim();
  const username = String(formData.get("username") ?? "").trim().toLowerCase();
  const password = String(formData.get("password") ?? "");
  const role = String(formData.get("role") ?? "worker");
  const { station, stations } = parseStations(formData);
  const language = String(formData.get("language") ?? "en");
  const wage = Number(formData.get("wage") ?? 0);
  const perMachine = Number(formData.get("per_machine") ?? 0);
  const email = String(formData.get("email") ?? "").trim() || null;
  const phone = String(formData.get("phone") ?? "").trim() || null;
  /* The number the fingerprint reader knows them by. Optional here because
     people are usually enrolled on the device after the account exists. */
  const devicePin = String(formData.get("device_pin") ?? "").trim() || null;

  /* **Say which field, and give back what was typed.** This used to redirect to
     a bare `?error=missing`, so a form with ten fields filled in came back empty
     with one sentence naming all three required fields — leaving the reader to
     work out which one they had actually missed, and to type the rest again. */
  const keep = new URLSearchParams();
  for (const k of ["name", "username", "email", "phone", "wage", "per_machine", "role", "stations", "language", "device_pin"]) {
    const v = String(formData.get(k) ?? "").trim();
    if (v) keep.set(k, v);
  }
  const back = (error: string) => {
    keep.set("error", error);
    redirect(`/admin/employees?${keep.toString()}`);
  };

  const blank = [
    !name && "a name",
    !username && "a username",
    !password && "a password",
  ].filter(Boolean) as string[];
  if (blank.length) back(`missing:${blank.join(", ")}`);
  // The reset flow has always enforced a minimum; creating an account did not,
  // so a one-character warehouse password was accepted.
  if (password.length < MIN_PASSWORD_LENGTH) back("weakpw");

  const conn = await db();
  try {
    await conn.run(
      /* Thirteen columns, thirteen placeholders. It shipped with twelve, so
         every attempt to add a team member failed with "INSERT has more target
         columns than expressions" — and the page reported that as "Name,
         username and password are required", which is why it went unnoticed. */
      `INSERT INTO employees (name, email, phone, username, password_hash, role, station, stations, language, hourly_wage, per_machine, warehouse_id, created_at, device_pin)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        name, email, phone, username, hashPassword(password),
        normRole(role),
        // Managers may hold stations too — that is what lets one also work
        // returns. Wage/piece-rate stay worker-only.
        role === "worker" || role === "manager" ? station : null,
        role === "worker" || role === "manager" ? stations : null,
        language === "es" ? "es" : "en",
        role === "worker" && isFinite(wage) ? wage : 0,
        role === "worker" && isFinite(perMachine) ? perMachine : 0,
        /* Hired into the building the admin is looking at. A New York account
           cannot be created from the Florida view by accident. */
        (await currentWarehouse(me)).id,
        nowIso(),
        devicePin,
      ]
    );
  } catch (e) {
    // Only a UNIQUE violation means the name is taken. Reporting every failure
    // as "duplicate" hid a broken INSERT for hours.
    const msg = String((e as Error)?.message ?? "");
    const taken = /unique|duplicate/i.test(msg);
    console.error("createEmployee failed:", msg);
    back(taken ? "duplicate" : `real:${msg.slice(0, 160)}`);
  }
  revalidatePath("/admin/employees");
  redirect("/admin/employees");
}

export async function updateEmployeeAction(formData: FormData) {
  await requireAdmin();
  const id = Number(formData.get("id"));
  const name = String(formData.get("name") ?? "").trim();
  const rawRole = String(formData.get("role") ?? "worker");
  const role = normRole(rawRole);
  const picked = parseStations(formData);
  const holdsStations = role === "worker" || role === "manager";
  const station = holdsStations ? picked.station : null;
  const stations = holdsStations ? picked.stations : null;
  const language = String(formData.get("language") ?? "en");
  const wage = Number(formData.get("wage") ?? 0);
  const perMachine = Number(formData.get("per_machine") ?? 0);
  const active = formData.get("active") === "on" ? 1 : 0;
  const email = String(formData.get("email") ?? "").trim() || null;
  const phone = String(formData.get("phone") ?? "").trim() || null;
  const newPassword = String(formData.get("new_password") ?? "");
  /* Digits only, or blank to unlink. Anything else would simply never match a
     punch, and a value that silently never matches is worse than a refusal. */
  const rawPin = String(formData.get("device_pin") ?? "").trim();
  const devicePin = rawPin === "" ? null : rawPin;

  const conn = await db();
  if (devicePin !== null && !/^\d{1,20}$/.test(devicePin)) {
    redirect(`/admin/employees/${id}?error=` + encodeURIComponent("A reader PIN is digits only."));
  }
  if (devicePin !== null) {
    /* Two people on one PIN means both read the same punches and the same hours
       get paid twice. Refused rather than resolved. */
    /* scope-ok: deliberately across buildings. A fingerprint reader is one
       physical device with one numbering space, so two people on one PIN is a
       collision wherever they work — and scoping this check to one warehouse
       would let a Florida and a New York account both claim PIN 5 and both read
       the same punches. */
    const taken = await conn.get<{ name: string }>(
      "SELECT name FROM employees WHERE device_pin = ? AND id <> ?",
      [devicePin, id]
    );
    if (taken) {
      redirect(
        `/admin/employees/${id}?error=` +
          encodeURIComponent(`PIN ${devicePin} is already ${taken.name}'s.`)
      );
    }
  }

  // Never allow the last active admin to be demoted or deactivated — that would
  // lock everyone out of the admin area permanently.
  const current = await conn.get<{ role: string }>("SELECT role FROM employees WHERE id = ?", [id]);
  if (current?.role === "admin" && (role !== "admin" || !active)) {
    const others = await conn.get<{ n: number }>(
      /* scope-ok: deliberately across both buildings. The rule is that the business
       always has an admin, not that each site does — locking yourself out of
       Florida because New York has one would be the same outage. */
    "SELECT COUNT(*) AS n FROM employees WHERE role = 'admin' AND active = 1 AND id <> ?",
      [id]
    );
    if (Number(others?.n ?? 0) === 0) {
      redirect(`/admin/employees/${id}?error=lastadmin`);
    }
  }

  await conn.run(
    `UPDATE employees SET name=?, email=?, phone=?, role=?, station=?, stations=?, language=?, hourly_wage=?, per_machine=?, active=?, device_pin=? WHERE id=?`,
    [name, email, phone, role, station, stations, language === "es" ? "es" : "en",
     isFinite(wage) ? wage : 0, isFinite(perMachine) ? perMachine : 0, active, devicePin, id]
  );

  if (newPassword) {
    if (newPassword.length < MIN_PASSWORD_LENGTH) {
      redirect(`/admin/employees/${id}?error=weakpw`);
    }
    await conn.run("UPDATE employees SET password_hash=? WHERE id=?", [hashPassword(newPassword), id]);
  }
  if (!active) {
    await conn.run("DELETE FROM sessions WHERE employee_id=?", [id]);
  }
  revalidatePath(`/admin/employees/${id}`);
  redirect(`/admin/employees/${id}?saved=1`);
}

/**
 * Say which reader PIN belongs to a person.
 *
 * **Nothing can infer this.** The terminal numbers its own users as an admin
 * enrols them — in whatever order people walked up — and the employee ids in
 * this database were handed out over years by an entirely different process.
 * Matching them by number would be a coincidence dressed as a fact, and the
 * cost of getting it wrong is one person's wages landing in another's row.
 *
 * Blank clears it, which is what happens when somebody leaves and their finger
 * is re-enrolled for the next hire on the same slot.
 */
export async function setDevicePinAction(formData: FormData) {
  const me = await requireAdmin();
  const employeeId = Number(formData.get("employee_id"));
  if (!Number.isFinite(employeeId) || employeeId <= 0) return;

  const raw = String(formData.get("device_pin") ?? "").trim();
  const pin = raw === "" ? null : raw;
  /* The device sends PINs as digits; anything else is a typo that would simply
     never match a punch, and a silent never-matching value is worse than a
     refusal. */
  if (pin !== null && !/^\d{1,20}$/.test(pin)) {
    redirect("/admin/employees?error=" + encodeURIComponent("A reader PIN is digits only."));
  }

  const conn = await db();
  const here = await currentWarehouse(me);
  const view = await currentView(me);
  const scope = view.all ? 0 : here.id;
  const emp = await conn.get<{ id: number }>(
    `SELECT id FROM employees
      WHERE id = ? AND warehouse_id = COALESCE(NULLIF(?,0), warehouse_id)`,
    [employeeId, scope]
  );
  if (!emp) return;

  /* Two people on one PIN means both rows read the same punches, and the same
     hours get paid twice. Refused rather than resolved. */
  if (pin !== null) {
    /* scope-ok: deliberately across buildings. A fingerprint reader is one
       physical device with one numbering space, so two people on one PIN is a
       collision wherever they work — and scoping this check to one warehouse
       would let a Florida and a New York account both claim PIN 5 and both read
       the same punches. */
    const taken = await conn.get<{ name: string }>(
      "SELECT name FROM employees WHERE device_pin = ? AND id <> ?",
      [pin, employeeId]
    );
    if (taken) {
      redirect(
        "/admin/employees?error=" +
          encodeURIComponent(`PIN ${pin} is already ${taken.name}'s.`)
      );
    }
  }

  await conn.run("UPDATE employees SET device_pin = ? WHERE id = ?", [pin, employeeId]);
  revalidatePath("/admin/employees");
}

/**
 * Ask the terminal to send its user list again.
 *
 * **Because a new hire is enrolled on the device, not here.** The reader
 * volunteers its list when it feels like it — usually on a cold start — so
 * somebody added on Tuesday might not be named until the next reboot. A queued
 * `DATA QUERY USERINFO` is picked up on the device's next poll, which is every
 * few seconds.
 *
 * Queued rather than sent: nothing here can dial the device. It calls us.
 */
export async function askReaderForUsersAction() {
  await requireAdmin();
  const conn = await db();
  /* One pending request at a time. Pressing the button twice should not leave
     the device answering the same question all afternoon. */
  const pending = await conn.get<{ n: number }>(
    "SELECT COUNT(*) AS n FROM device_commands WHERE delivered_at IS NULL AND cmd = ?",
    ["DATA QUERY USERINFO"]
  );
  if (Number(pending?.n ?? 0) === 0) {
    await conn.run(
      "INSERT INTO device_commands (sn, cmd, created_at) VALUES (NULL, ?, ?)",
      ["DATA QUERY USERINFO", nowIso()]
    );
  }
  revalidatePath("/admin/employees");
}

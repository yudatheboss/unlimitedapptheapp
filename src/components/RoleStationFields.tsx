"use client";

import { useState } from "react";
import { inputCls } from "@/components/ui";
import { STATIONS, type Role, type Station } from "@/lib/types";

const ROLE_HELP: Record<Role, string> = {
  worker: "Scanner only. Never sees the admin area.",
  manager:
    "Runs the floor: inventory, batches, QR labels. Never sees any money. Give a station below if they also work machines — leave blank and their scanner only looks.",
  partner: "Sees everything including money. The only thing he can change is a model's price.",
  admin: "Full control. Their scanner is verify-only — it never moves a machine.",
};

/**
 * Role picker + station picker. Stations only mean something for a worker, so
 * they disappear entirely for admins and partners.
 *
 * More than one station is normal — plenty of people clean in the morning and
 * pack in the afternoon. They pick which one they are on when they open the
 * scanner.
 */
export default function RoleStationFields({
  defaultRole = "worker",
  defaultStations = ["tester"],
}: {
  defaultRole?: Role;
  defaultStations?: Station[];
}) {
  const [role, setRole] = useState<Role>(defaultRole);
  // A manager starts with no station — verify-only until you give them one.
  // A worker needs one to do anything, so tester is the sensible default.
  const [stations, setStations] = useState<Station[]>(
    defaultStations.length ? defaultStations : defaultRole === "manager" ? [] : ["tester"]
  );

  const toggle = (st: Station) =>
    setStations((prev) => (prev.includes(st) ? prev.filter((s) => s !== st) : [...prev, st]));

  return (
    <>
      <label className="flex flex-col gap-1">
        <span className="text-xs font-medium text-slate-500">Role</span>
        <select
          name="role"
          value={role}
          onChange={(e) => setRole(e.target.value as Role)}
          className={inputCls}
        >
          <option value="worker">Worker</option>
          <option value="manager">Manager (no finances)</option>
          <option value="partner">Partner (prices only)</option>
          <option value="admin">Admin</option>
        </select>
        <span className="text-xs text-slate-400">{ROLE_HELP[role]}</span>
      </label>

      {/* Stations are what let someone move machines. Workers, managers **and
          admins** may hold them — an owner who wants to process returns himself
          ticks Returns here, and then scans like anyone else. Holding none is
          what keeps an account verify-only, so an admin with no ticks behaves
          exactly as before. Partners never hold one. */}
      {role !== "partner" ? (
        <div className="flex flex-col gap-1">
          <span className="text-xs font-medium text-slate-500">Stations</span>
          <div className="flex flex-wrap gap-2">
            {STATIONS.map((st) => {
              const on = stations.includes(st.value as Station);
              return (
                <button
                  key={st.value}
                  type="button"
                  onClick={() => toggle(st.value as Station)}
                  className={`press rounded-lg border px-3 py-2 text-sm font-medium ${
                    on
                      ? "border-sky-500 bg-sky-50 text-sky-800"
                      : "border-slate-300 bg-white text-slate-500 hover:border-slate-400"
                  }`}
                >
                  {on ? "✓ " : ""}
                  {st.label}
                </button>
              );
            })}
          </div>
          <input type="hidden" name="stations" value={stations.join(",")} />
          <span className="text-xs text-slate-400">
            {role === "manager"
              ? "Optional for a manager. Whatever you tick here is the only work their scanner can do; leave all blank and it only looks."
              : stations.length > 1
                ? "They pick which one they're on when they open the scanner, before the camera starts."
                : "Which scan this person performs. Pick more than one if they cover several."}
          </span>
        </div>
      ) : (
        <div className="hidden sm:block" aria-hidden="true" />
      )}
    </>
  );
}

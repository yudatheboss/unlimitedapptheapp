"use client";

import { useState } from "react";
import { inputCls } from "@/components/ui";
import type { Role, Station } from "@/lib/types";

const ROLE_HELP: Record<Role, string> = {
  worker: "Scanner only. Never sees the admin area.",
  partner: "View only. Sees everything, can't change anything.",
  admin: "Full control.",
};

/**
 * Role picker + station picker. A station only means something for a worker,
 * so it disappears entirely for admins and partners.
 */
export default function RoleStationFields({
  defaultRole = "worker",
  defaultStation = "tester",
}: {
  defaultRole?: Role;
  defaultStation?: Station | null;
}) {
  const [role, setRole] = useState<Role>(defaultRole);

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
          <option value="partner">Partner (view only)</option>
          <option value="admin">Admin</option>
        </select>
        <span className="text-xs text-slate-400">{ROLE_HELP[role]}</span>
      </label>

      {role === "worker" ? (
        <label className="flex flex-col gap-1">
          <span className="text-xs font-medium text-slate-500">Station</span>
          <select name="station" defaultValue={defaultStation ?? "tester"} className={inputCls}>
            <option value="tester">Tester / repair</option>
            <option value="cleaner">Cleaner</option>
            <option value="fulfiller">Fulfiller / packer</option>
            <option value="returns">Returns</option>
          </select>
          <span className="text-xs text-slate-400">Which scan this person performs.</span>
        </label>
      ) : (
        <div className="hidden sm:block" aria-hidden="true" />
      )}
    </>
  );
}

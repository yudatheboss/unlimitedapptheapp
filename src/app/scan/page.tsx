import { requireUser } from "@/lib/auth";
import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { getDict } from "@/lib/i18n";
import { stationsOf, type Language, type TrashReason } from "@/lib/types";
import ScannerClient from "./ScannerClient";
import { logoutAction } from "../login/actions";
import Link from "next/link";

export const dynamic = "force-dynamic";

export default async function ScanPage() {
  const user = await requireUser();
  if (user.role === "partner") redirect("/admin");
  // Managers run the floor: like an admin in the scanner, they can work any
  // station and jump to the admin area.
  const staff = user.role === "admin" || user.role === "manager";
  const dict = getDict(user.language as Language);
  const conn = await db();
  const trashReasons = await conn.all<Pick<TrashReason, "id" | "label">>(
    "SELECT id, label FROM trash_reasons WHERE active = 1 ORDER BY id"
  );
  const myStations = stationsOf(user);

  return (
    <div className="flex flex-1 flex-col bg-slate-950 text-white">
      <header className="flex items-center justify-between px-4 py-3 border-b border-slate-800">
        <div>
          <div className="text-sm text-slate-400">
            {dict.scanning_as}{" "}
            <span className="font-semibold text-white">{user.name}</span>
          </div>
          <div className="text-xs text-slate-500">
            {dict.station}:{" "}
            {staff ? user.role : myStations.length ? myStations.join(" + ") : "—"}
          </div>
        </div>
        <div className="flex items-center gap-3">
          {staff && (
            <Link href="/admin" className="text-xs text-sky-400 underline">
              ← Dashboard
            </Link>
          )}
          <form action={logoutAction}>
            <button className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-300">
              {dict.logout}
            </button>
          </form>
        </div>
      </header>
      <ScannerClient
        dict={dict}
        station={staff ? null : myStations[0] ?? null}
        myStations={staff ? [] : myStations}
        isAdmin={staff}
        trashReasons={trashReasons}
      />
    </div>
  );
}

import { requireUser } from "@/lib/auth";
import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { getDict } from "@/lib/i18n";
import { reasonVisibleTo, stationsOf, type Language, type Station, type TrashReason } from "@/lib/types";
import ScannerClient from "./ScannerClient";
import { logoutAction } from "../login/actions";
import Link from "next/link";

export const dynamic = "force-dynamic";

export default async function ScanPage() {
  const user = await requireUser();
  if (user.role === "partner") redirect("/admin");
  const dict = getDict(user.language as Language);
  const conn = await db();
  const myStations = stationsOf(user);
  // Who sees which reason, most specific rule first: a reason aimed at named
  // people shows only to them; otherwise a station-specific one shows to people
  // who work that station; otherwise it belongs to everyone. Naming people
  // matters because two technicians can have genuinely different options — one
  // keeps machines for the parts pile, another's scrap is only ever thrown out.
  const allReasons = await conn.all<TrashReason>(
    "SELECT id, label, label_es, station, employee_ids, active FROM trash_reasons WHERE active = 1 ORDER BY id"
  );
  // Show the reason in the worker's own language. A reason with no Spanish
  // wording falls back to the English label, so an untranslated one reads
  // exactly as it always has rather than coming out blank.
  const speaksSpanish = user.language === "es";
  const trashReasons = allReasons
    .filter((r) => reasonVisibleTo(r, user))
    .map((r) => ({ id: r.id, label: (speaksSpanish && r.label_es) || r.label }));
  // One rule for everyone: your stations decide what you can move. An admin
  // never has one, so their scanner only looks. A manager may have one — a
  // manager who also works returns ticks Returns and scans like anyone else,
  // limited to exactly the stations they hold. No station, no moving.
  const verifyOnly = user.role === "admin" || myStations.length === 0;
  const inAdminArea = user.role === "admin" || user.role === "manager";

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
            {myStations.length ? myStations.join(" + ") : verifyOnly ? "verify only" : "—"}
          </div>
        </div>
        <div className="flex items-center gap-3">
          {inAdminArea && (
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
        station={verifyOnly ? null : myStations[0] ?? null}
        myStations={verifyOnly ? [] : myStations}
        isAdmin={verifyOnly}
        trashReasons={trashReasons}
      />
    </div>
  );
}

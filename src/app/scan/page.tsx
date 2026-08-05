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
  /* One rule for everyone: your stations decide what you can move. No station,
     no moving — and that now applies to admins on the same terms as everybody
     else rather than as a special case. An admin who has been given Returns
     scans returns; an admin given nothing still only looks.

     Partners never reach this page at all. */
  /* **Verify only is now a station somebody holds**, not the absence of one.
     The old rule — no station means look-but-don't-touch — stays as the
     fallback, because an account with nothing assigned still must not move
     anything. But an admin or manager who holds `verify` reads as what they
     are, on their own account, rather than through a side effect. */
  const holdsVerify = myStations.includes("verify");
  const workStations = myStations.filter((s) => s !== "verify");
  const verifyOnly = holdsVerify || workStations.length === 0;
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
            {workStations.length
              ? workStations.join(" + ") + (holdsVerify ? " + verify only" : "")
              : holdsVerify
                ? "verify only"
                : "—"}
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
        station={verifyOnly ? null : workStations[0] ?? null}
        myStations={verifyOnly ? [] : workStations}
        isAdmin={verifyOnly}
        /* Admins open in look-but-don't-touch and switch to live deliberately.
           An admin at the scanner is usually checking where a machine is, not
           doing production work, so the safe mode is the one that greets them. */
        /* An admin who also holds a real station may switch out of verify into
           live scanning. Holding *only* verify is the deliberate choice to look
           and never touch, so there is nothing to switch to. */
        canGoLive={user.role === "admin" && workStations.length > 0}
        trashReasons={trashReasons}
      />
    </div>
  );
}

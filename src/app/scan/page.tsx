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
            {user.role === "admin" ? "admin" : myStations.length ? myStations.join(" + ") : "—"}
          </div>
        </div>
        <div className="flex items-center gap-3">
          {user.role === "admin" && (
            <Link href="/admin" className="text-xs text-sky-400 underline">
              Admin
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
        station={user.role === "admin" ? null : myStations[0] ?? null}
        myStations={user.role === "admin" ? [] : myStations}
        isAdmin={user.role === "admin"}
        trashReasons={trashReasons}
      />
    </div>
  );
}

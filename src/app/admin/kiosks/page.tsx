/* The station list is this building's, read through the same `currentWarehouse`
   the rest of the admin uses.

   This comment used to sit above a query with no warehouse filter at all — it
   described the intention, not the code, and the scope audit went on flagging
   the file while the note above it said everything was fine. Florida's scanner
   showed up on New York's page for as long as that was true. */
import Link from "next/link";
import { requireAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import { currentWarehouse } from "@/lib/warehouse";
import { etDayStart } from "@/lib/format";
import { CAPABILITIES, capabilitiesOf, type Kiosk } from "@/lib/kiosk";
import { Card, inputCls, btnCls, thCls, tdCls } from "@/components/ui";
import { createKioskAction } from "./actions";

export const dynamic = "force-dynamic";

/**
 * Stations — **a team member that is not a person.**
 *
 * That is the whole idea, and everything here follows from it. A kiosk has a
 * name, signs in with its own username and password, holds a role, does work,
 * and answers for that work in the log exactly as a person does. It is listed
 * beside people, in the same shape, because it is the same kind of thing: the
 * only difference is that anybody may walk up and use it.
 *
 * It signs in as itself rather than borrowing somebody's account — otherwise
 * every batch it makes is attributed to whoever happened to log it in, and
 * narrowing what it may do means editing that person's permissions.
 *
 * Its **capabilities are its role**: returns, existing stock, truck stock. What
 * protects the business is the ceiling — a station reaches no money, no staff
 * records and no scanner. It labels machines.
 */
export default async function KiosksPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const me = await requireAdmin();
  const { error } = await searchParams;
  const conn = await db();
  /* **A station is bolted to a bench in one building.** This listed every
     kiosk in the company whichever building you were looking at, so Florida's
     scanner appeared on New York's page — the one screen where a station's
     location is the whole point. Creation already stamps the building
     correctly; only the reading was wrong. */
  const here = await currentWarehouse(me);

  /* Counted the same way the dashboard counts labelling: an **origin scan** is
     one sticker, so this is machines labelled, not batches made. Today is the
     figure that matters at a glance — a station is judged by what it got
     through, the same as anybody else. */
  const kiosks = await conn.all<Kiosk & { today: number; total: number; batches: number }>(
    `SELECT k.*,
            (SELECT COUNT(*) FROM scans sc
              -- work-ok: per kiosk, and a swap note carries no kiosk
              WHERE sc.kiosk_id = k.id AND sc.accepted = 1
                AND sc.from_state IN ('SHIPMENT','DELIVERY','EXISTING','RETURNS')
                AND sc.scanned_at >= ?) AS today,
            (SELECT COUNT(*) FROM scans sc
              -- work-ok: per kiosk, and a swap note carries no kiosk
              WHERE sc.kiosk_id = k.id AND sc.accepted = 1
                AND sc.from_state IN ('SHIPMENT','DELIVERY','EXISTING','RETURNS')) AS total,
            (SELECT COUNT(*) FROM sources s WHERE s.kiosk_id = k.id) AS batches
       FROM kiosks k WHERE k.warehouse_id = ? ORDER BY k.name`,
    [etDayStart(new Date(), 0).toISOString(), here.id]
  );

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="mr-1 text-xl font-bold">Team</h1>
        <div className="inline-flex rounded-lg border border-slate-300 bg-white p-0.5 text-sm">
          <Link
            href="/admin/employees"
            className="rounded-md px-3 py-1.5 font-medium text-slate-600 hover:bg-slate-100"
          >
            People
          </Link>
          <span className="rounded-md bg-slate-900 px-3 py-1.5 font-medium text-white">Stations</span>
        </div>
      </div>
      <p className="-mt-3 text-sm text-slate-500">
        A station is a team member that is not a person. It signs in at{" "}
        <span className="font-mono font-semibold">/login</span> like everyone else, holds a role,
        and its work is answerable for in the scan log under its own name. It reaches no money, no
        staff records and no scanner.
      </p>

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>
      )}

      <Card>
        <table className="w-full">
          <thead>
            <tr className="border-b border-slate-200">
              <th className={thCls}>Name</th>
              <th className={thCls}>Username</th>
              <th className={thCls}>Role</th>
              <th className={`${thCls} text-right`}>QR coded today</th>
              <th className={`${thCls} text-right`}>All time</th>
              <th className={thCls}>Status</th>
            </tr>
          </thead>
          <tbody>
            {kiosks.length === 0 && (
              <tr><td colSpan={6} className={tdCls}>No stations yet.</td></tr>
            )}
            {kiosks.map((k) => {
              const caps = capabilitiesOf(k);
              return (
                <tr key={k.id} className="border-b border-slate-100 hover:bg-slate-50">
                  <td className={tdCls}>
                    <Link href={`/admin/kiosks/${k.id}`} className="font-medium text-sky-700 hover:underline">
                      {k.name}
                    </Link>
                  </td>
                  <td className={`${tdCls} font-mono text-xs`}>{k.username}</td>
                  <td className={tdCls}>
                    {caps.length === 0 ? (
                      <span className="text-slate-400">nothing yet</span>
                    ) : (
                      <span className="flex flex-wrap gap-1">
                        {caps.map((c) => (
                          <span
                            key={c}
                            className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-700"
                          >
                            {CAPABILITIES.find((x) => x.value === c)?.label ?? c}
                          </span>
                        ))}
                      </span>
                    )}
                  </td>
                  <td className={`${tdCls} text-right font-bold tabular-nums`}>
                    {Number(k.today) || <span className="font-normal text-slate-300">—</span>}
                  </td>
                  <td className={`${tdCls} text-right tabular-nums text-slate-500`}>{Number(k.total)}</td>
                  <td className={tdCls}>
                    {k.active ? (
                      <span className="text-emerald-700">active</span>
                    ) : (
                      <span className="text-slate-400">switched off</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Card>

      {/* At the foot, exactly where "+ Add employee" sits on the People tab —
          the same thing in the same place. */}
      <details className="rounded-xl border border-slate-200 bg-white shadow-sm" open={!!error}>
        <summary className="cursor-pointer select-none px-4 py-3 text-sm font-semibold text-sky-700">
          + Add station
        </summary>
        <form action={createKioskAction} className="grid grid-cols-1 gap-3 border-t border-slate-100 p-4 sm:grid-cols-3">
          <label className="flex flex-col gap-1">
            <span className="text-xs font-medium text-slate-500">Name it</span>
            <input name="name" required placeholder='e.g. "Returns bench"' className={inputCls} />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-xs font-medium text-slate-500">Username</span>
            <input name="username" required placeholder="returnsbench" autoCapitalize="none" className={inputCls} />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-xs font-medium text-slate-500">Password</span>
            <input name="password" type="password" required minLength={6} className={inputCls} />
          </label>
          <div className="sm:col-span-3">
            <button className={btnCls}>Create station</button>
            <span className="ml-3 text-xs text-slate-500">
              Choose what it may do after it exists.
            </span>
          </div>
        </form>
      </details>
    </div>
  );
}

import Link from "next/link";
import { requireAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import { fmtDateTime } from "@/lib/format";
import { CAPABILITIES, capabilitiesOf, type Kiosk } from "@/lib/kiosk";
import { Card, inputCls, btnCls, thCls, tdCls } from "@/components/ui";
import {
  createKioskAction, setKioskCapabilitiesAction, setKioskActiveAction, setKioskPasswordAction,
} from "./actions";

export const dynamic = "force-dynamic";

/**
 * Stations, not people.
 *
 * A kiosk is a machine in a corner that anybody walks up to, so it signs in as
 * itself rather than borrowing somebody's account — otherwise every batch it
 * makes is attributed to whoever happened to log it in, and narrowing what it
 * can do means editing that person's permissions.
 *
 * The code is short and typed on a shared keyboard, so it is not a password and
 * is not treated as one. What protects the business is the ceiling: a kiosk
 * reaches no money, no staff records and no scanner. It creates stock and prints
 * labels.
 */
export default async function KiosksPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; saved?: string; pw?: string }>;
}) {
  await requireAdmin();
  const { error, saved, pw } = await searchParams;
  const conn = await db();
  const kiosks = await conn.all<Kiosk & { batches: number; units: number }>(
    `SELECT k.*,
            (SELECT COUNT(*) FROM sources s WHERE s.kiosk_id = k.id) AS batches,
            (SELECT COUNT(*) FROM units u JOIN sources s ON s.id = u.source_id
              WHERE s.kiosk_id = k.id) AS units
       FROM kiosks k ORDER BY k.id`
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
      <div>
        <p className="mt-1 text-sm text-slate-500">
          A labelling PC signs in with its own username and password at{" "}
          <span className="font-mono font-semibold">/kiosk</span> and does only what you tick here.
          It cannot reach money, staff or the scanner.
        </p>
      </div>

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>
      )}

      <Card title="Add a station">
        <form action={createKioskAction} className="flex flex-wrap items-end gap-3">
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
          <button className={btnCls}>Create station</button>
        </form>
      </Card>

      {kiosks.map((k) => {
        const caps = capabilitiesOf(k);
        const justSaved = saved === String(k.id);
        return (
          <Card key={k.id} title={k.name}>
            {justSaved && (
              <div className="mb-3 rounded-lg border-2 border-emerald-500 bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-900">
                ✓ {pw ? "New password set." : `Saved — this station can do: ${caps.length ? caps.map((c) => CAPABILITIES.find((x) => x.value === c)?.label).join(", ") : "nothing yet"}.`}
              </div>
            )}
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  Signs in as
                </div>
                <div className="font-mono text-2xl font-bold">{k.username}</div>
                <div className="mt-1 text-[11px] text-slate-400">
                  {k.active ? "Switched on" : "Switched off"} ·{" "}
                  {k.last_seen_at ? `last used ${fmtDateTime(k.last_seen_at)}` : "never used"} ·{" "}
                  {k.batches} batches, {k.units} machines
                </div>
              </div>
              <div className="flex gap-2">
                <form action={setKioskPasswordAction} className="flex items-end gap-1">
                  <input type="hidden" name="kiosk_id" value={k.id} />
                  <input
                    name="password" type="password" minLength={6} placeholder="new password"
                    className="w-36 rounded-lg border border-slate-300 px-2 py-2 text-xs"
                  />
                  <button className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold">
                    Set
                  </button>
                </form>
                <form action={setKioskActiveAction}>
                  <input type="hidden" name="kiosk_id" value={k.id} />
                  <input type="hidden" name="active" value={k.active ? "0" : "1"} />
                  <button
                    className={`rounded-lg px-3 py-2 text-xs font-semibold ${
                      k.active ? "border border-slate-300 text-slate-700" : "bg-slate-900 text-white"
                    }`}
                  >
                    {k.active ? "Switch off" : "Switch on"}
                  </button>
                </form>
              </div>
            </div>

            <form action={setKioskCapabilitiesAction} className="mt-4 border-t border-slate-100 pt-4">
              <input type="hidden" name="kiosk_id" value={k.id} />
              <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                What this station may do
              </div>
              <div className="mt-2 grid gap-2 sm:grid-cols-3">
                {CAPABILITIES.map((c) => (
                  <label
                    key={c.value}
                    className="flex cursor-pointer items-start gap-2 rounded-xl border-2 border-slate-200 p-3 has-[:checked]:border-slate-900 has-[:checked]:bg-slate-50"
                  >
                    <input
                      type="checkbox"
                      name={`cap_${c.value}`}
                      defaultChecked={caps.includes(c.value)}
                      className="mt-0.5 h-4 w-4"
                    />
                    <span>
                      <span className="block text-sm font-semibold">{c.label}</span>
                      <span className="block text-[11px] text-slate-500">{c.hint}</span>
                    </span>
                  </label>
                ))}
              </div>
              <button className="mt-3 rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white">
                Save what this station may do
              </button>
            </form>
          </Card>
        );
      })}
    </div>
  );
}

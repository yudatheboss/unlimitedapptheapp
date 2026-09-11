/* scope-ok: a developer scratch page, not part of the warehouse flow. */
import { requireView } from "@/lib/auth";
import { db } from "@/lib/db";
import { demoAllowed, isDemoSeeded } from "@/lib/seed";
import type { Employee, TrashReason } from "@/lib/types";
import { Card, StateBadge, inputCls, btnCls, btnSecondary, tdCls, thCls } from "@/components/ui";
import { SettingsTabs } from "@/components/SettingsTabs";
import { purgeDemoAction, seedDemoAction, simulateScanAction } from "./actions";

export const dynamic = "force-dynamic";

export default async function TestLabPage({
  searchParams,
}: {
  searchParams: Promise<{ msg?: string; error?: string; emp?: string; trash?: string }>;
}) {
  const me = await requireView();

  // Production database: the Test Lab is completely disabled to protect real data.
  if (!demoAllowed()) {
    return (
      <div className="flex flex-col gap-6">
        <SettingsTabs active="/admin/test" isAdmin={me.role === "admin"} />
        <Card>
          {/* A drawn padlock rather than the 🔒 character. An emoji renders as
              whatever the machine reading it happens to have — on the floor's
              Android tablets that is a different lock from the one on the
              owner's Mac — and at 24px it was the largest thing on the page.
              This one is the right size and the right colour on every screen. */}
          <div className="flex items-start gap-3">
            <span className="mt-0.5 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-amber-100 text-amber-700">
              <svg viewBox="0 0 20 20" fill="currentColor" aria-hidden="true" className="h-5 w-5">
                <path
                  fillRule="evenodd"
                  d="M10 1a4 4 0 0 0-4 4v2H5.5A1.5 1.5 0 0 0 4 8.5v8A1.5 1.5 0 0 0 5.5 18h9a1.5 1.5 0 0 0 1.5-1.5v-8A1.5 1.5 0 0 0 14.5 7H14V5a4 4 0 0 0-4-4Zm2.5 6V5a2.5 2.5 0 0 0-5 0v2h5Z"
                  clipRule="evenodd"
                />
              </svg>
            </span>
            <div>
              <div className="font-semibold text-slate-900">
                Test Lab is disabled — this app is connected to the live database.
              </div>
              <p className="mt-1 text-sm text-slate-500">
                Demo data and simulated scans can never touch production. To practice or demo the
                system, run it locally with the practice database (see OWNERS_MANUAL.md § 6).
              </p>
            </div>
          </div>
        </Card>
      </div>
    );
  }

  const { msg, error, emp, trash } = await searchParams;
  const seeded = await isDemoSeeded();
  const conn = await db();
  const workers = await conn.all<Employee>(
    "SELECT * FROM employees WHERE role = 'worker' AND active = 1 ORDER BY station, name"
  );
  const reasons = await conn.all<TrashReason>("SELECT * FROM trash_reasons WHERE active = 1");

  // Sample units at each stage so transitions can be exercised with one click.
  const samples = await conn.all<{ serial: string; state: string; track: string; item_name: string | null }>(
    `SELECT u.serial, u.state, u.track, c.item_name
     FROM units u LEFT JOIN catalog c ON c.model_number = u.model_number
     WHERE u.state IN ('UNPROCESSED','REPAIRED','CLEANED')
     ORDER BY u.state, u.track, u.serial
     LIMIT 400`
  );
  const byState = new Map<string, typeof samples>();
  for (const s of samples) {
    const key = `${s.state}${s.track === "returns" ? " (returns)" : ""}`;
    if (!byState.has(key)) byState.set(key, []);
    if (byState.get(key)!.length < 8) byState.get(key)!.push(s);
  }

  return (
    <div className="flex flex-col gap-6">
      <SettingsTabs active="/admin/test" isAdmin={me.role === "admin"} />
      <p className="text-sm text-slate-500">
        Practice database only — simulate scans as any worker, same state machine as the real scanner.
      </p>

      {msg && <div className="rounded-lg border border-emerald-200 border-l-4 border-l-emerald-500 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{msg}</div>}
      {error && <div className="rounded-lg border border-red-200 border-l-4 border-l-red-500 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>}

      <Card title="Demo data">
        <div className="flex flex-wrap items-center gap-3">
          {seeded ? (
            <>
              <span className="text-sm font-medium text-emerald-700">✓ Demo data is loaded (workers: domingo, brenda, marcos, luisa — password “demo123”).</span>
              <form action={purgeDemoAction}>
                <button className={`${btnSecondary} press`}>Purge all demo data</button>
              </form>
            </>
          ) : (
            <>
              <span className="text-sm text-slate-600">
                Load 3 weeks of sample data: catalog, shipments, units, scans, a client, expenses, returns.
              </span>
              <form action={seedDemoAction}>
                <button className={`${btnCls} press`}>Seed demo data</button>
              </form>
            </>
          )}
        </div>
      </Card>

      <Card title="Simulate a scan (same state machine as the real scanner)">
        <form action={simulateScanAction} className="flex flex-wrap items-end gap-3">
          <label className="flex flex-col gap-1 text-xs font-medium text-slate-500">
            Scan as
            <select name="employee_id" defaultValue={emp ?? ""} required className={`${inputCls} w-56`}>
              <option value="" disabled>Worker…</option>
              {workers.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name} — {w.station}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs font-medium text-slate-500">
            Serial
            <input name="serial" placeholder="Paste or click one below" required className={`${inputCls} w-72 font-mono`} />
          </label>
          <label className="flex items-center gap-1.5 pb-2 text-sm text-slate-600">
            <input type="checkbox" name="trash_mode" defaultChecked={trash === "1"} className="h-4 w-4" />
            Trash mode
          </label>
          <label className="flex flex-col gap-1 text-xs font-medium text-slate-500">
            Trash reason
            <select name="trash_reason_id" className={`${inputCls} w-48`}>
              <option value="">—</option>
              {reasons.map((r) => (
                <option key={r.id} value={r.id}>{r.label}</option>
              ))}
            </select>
          </label>
          <button className={`${btnCls} press`}>Scan</button>
        </form>
      </Card>

      <Card title="Sample units to test with (click to copy a serial)">
        <div className="grid gap-4 md:grid-cols-2">
          {[...byState.entries()].map(([state, units]) => (
            <div key={state}>
              <div className="mb-2">
                <StateBadge state={state.replace(" (returns)", "")} />
                {state.includes("returns") && (
                  <span className="ml-1 text-xs font-semibold text-pink-700">returns track</span>
                )}
              </div>
              <table className="w-full">
                <thead>
                  <tr className="border-b border-pane-edge">
                    <th className={thCls}>Serial</th>
                    <th className={thCls}>Item</th>
                  </tr>
                </thead>
                <tbody>
                  {units.map((u) => (
                    <tr key={u.serial} className="border-b border-slate-200/70">
                      <td className={`${tdCls} font-mono text-xs tabular-nums`}>{u.serial}</td>
                      <td className={`${tdCls} text-xs`}>{u.item_name}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
          {byState.size === 0 && (
            <div className="text-sm text-slate-400">No units yet — seed demo data or run an intake.</div>
          )}
        </div>
      </Card>
    </div>
  );
}

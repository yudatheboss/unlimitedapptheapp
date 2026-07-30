import { canWrite, requireView } from "@/lib/auth";
import { db } from "@/lib/db";
import { DISPOSITION_LABELS, STATIONS, type TrashReason } from "@/lib/types";
import { Card, inputCls, btnCls, tdCls, thCls } from "@/components/ui";
import { SettingsTabs } from "@/components/SettingsTabs";
import { addReasonAction, setReasonAudienceAction, toggleReasonAction, updateReasonAction } from "./actions";

export const dynamic = "force-dynamic";

export default async function TrashReasonsPage() {
  const me = await requireView();
  const writable = canWrite(me);
  const conn = await db();
  const reasons = await conn.all<TrashReason>("SELECT * FROM trash_reasons ORDER BY id");
  // Only people who actually scan can be given a reason.
  const scanners = await conn.all<{ id: number; name: string; stations: string | null; station: string | null }>(
    `SELECT id, name, stations, station FROM employees
      WHERE active = 1 AND role IN ('worker','manager')
      ORDER BY name`
  );
  const usage = await conn.all<{ trash_reason_id: number; n: number }>(
    `SELECT trash_reason_id, COUNT(*) AS n FROM scans
     WHERE accepted = 1 AND to_state = 'TRASH' AND trash_reason_id IS NOT NULL
     GROUP BY trash_reason_id`
  );
  const usageMap = new Map(usage.map((u) => [u.trash_reason_id, Number(u.n)]));

  return (
    <div className="flex flex-col gap-6">
      <SettingsTabs active="/admin/trash-reasons" />

      <Card>
        <table className="w-full">
          <thead>
            <tr className="border-b border-slate-200">
              <th className={thCls}>Reason (English)</th>
              <th className={thCls}>Español</th>
              <th className={thCls}>Who sees it</th>
              <th className={thCls}>Files as</th>
              <th className={thCls}>Used</th>
              <th className={thCls}>Status</th>
              <th className={thCls}></th>
            </tr>
          </thead>
          <tbody>
            {reasons.map((r) => (
              <tr key={r.id} className="border-b border-slate-100">
                <td className={`${tdCls} font-medium`}>{r.label}</td>
                <td className={tdCls}>
                  {r.label_es ? (
                    <span className="text-slate-700">{r.label_es}</span>
                  ) : (
                    <span className="text-xs text-amber-700">not translated — shows English</span>
                  )}
                </td>
                <td className={tdCls}>
                  {(() => {
                    const ids = (r.employee_ids ?? "").split(",").map((x) => x.trim()).filter(Boolean);
                    if (ids.length) {
                      const names = ids
                        .map((id) => scanners.find((e) => String(e.id) === id)?.name ?? `#${id}`);
                      return (
                        <span className="rounded-full bg-sky-100 px-2 py-0.5 text-xs font-semibold text-sky-800">
                          {names.join(", ")}
                        </span>
                      );
                    }
                    return r.station ? (
                      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-700">
                        {STATIONS.find((s) => s.value === r.station)?.label ?? r.station} only
                      </span>
                    ) : (
                      <span className="text-xs text-slate-400">everyone</span>
                    );
                  })()}
                </td>
                <td className={tdCls}>
                  {r.disposition ? (
                    <span className="rounded-full bg-sky-50 px-2 py-0.5 text-xs font-semibold text-sky-700">
                      {DISPOSITION_LABELS[r.disposition].label}
                    </span>
                  ) : (
                    <span className="text-xs text-slate-400">the model decides</span>
                  )}
                </td>
                <td className={tdCls}>{usageMap.get(r.id) ?? 0}</td>
                <td className={tdCls}>
                  {r.active ? <span className="text-emerald-700">active</span> : <span className="text-slate-400">off</span>}
                </td>
                <td className={tdCls}>
                  {writable && (
                  <div className="flex flex-col items-end gap-1">
                    <form action={toggleReasonAction}>
                      <input type="hidden" name="id" value={r.id} />
                      <button className="text-xs text-sky-700 underline">
                        {r.active ? "Deactivate" : "Reactivate"}
                      </button>
                    </form>
                    <details>
                      <summary className="cursor-pointer select-none text-xs text-sky-700">Who gets it</summary>
                      <form action={setReasonAudienceAction} className="mt-2 flex flex-col gap-2 text-left">
                        <input type="hidden" name="id" value={r.id} />
                        <span className="text-[11px] text-slate-400">
                          Tick people to give this reason only to them. Tick nobody to fall back
                          to a station.
                        </span>
                        {scanners.map((e) => {
                          const on = (r.employee_ids ?? "").split(",").map((x) => x.trim()).includes(String(e.id));
                          return (
                            <label key={e.id} className="flex items-center gap-2 text-xs">
                              <input type="checkbox" name="employee_ids" value={e.id} defaultChecked={on} />
                              {e.name}
                              <span className="text-slate-400">{e.stations ?? e.station ?? "no station"}</span>
                            </label>
                          );
                        })}
                        <select name="station" defaultValue={r.station ?? ""} className={`${inputCls} text-xs`}>
                          <option value="">…or everyone</option>
                          {STATIONS.map((s) => (
                            <option key={s.value} value={s.value}>{s.label} only</option>
                          ))}
                        </select>
                        <button className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white">Save</button>
                      </form>
                    </details>
                    <details>
                      <summary className="cursor-pointer select-none text-xs text-sky-700">Reword</summary>
                      <form action={updateReasonAction} className="mt-2 flex flex-col gap-2">
                        <input type="hidden" name="id" value={r.id} />
                        <input name="label" defaultValue={r.label} required className={`${inputCls} text-sm`} />
                        <input
                          name="label_es"
                          defaultValue={r.label_es ?? ""}
                          placeholder="Español (blank = show English)"
                          className={`${inputCls} text-sm`}
                        />
                        <button className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white">Save</button>
                      </form>
                    </details>
                  </div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {writable && (
        <form action={addReasonAction} className="mt-4 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-4">
          <input name="label" placeholder="New reason (English)" required className={`${inputCls} max-w-xs`} />
          <input name="label_es" placeholder="Español (optional)" className={`${inputCls} max-w-xs`} />
          <select name="station" defaultValue="" className={`${inputCls} max-w-[13rem]`}>
            <option value="">Everyone sees it</option>
            {STATIONS.map((s) => (
              <option key={s.value} value={s.value}>{s.label} only</option>
            ))}
          </select>
          <button className={btnCls}>Add reason</button>
        </form>
        )}
      </Card>
    </div>
  );
}

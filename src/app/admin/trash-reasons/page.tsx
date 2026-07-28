import { canWrite, requireView } from "@/lib/auth";
import { db } from "@/lib/db";
import { STATIONS, type TrashReason } from "@/lib/types";
import { Card, inputCls, btnCls, tdCls, thCls } from "@/components/ui";
import { SettingsTabs } from "@/components/SettingsTabs";
import { addReasonAction, toggleReasonAction } from "./actions";

export const dynamic = "force-dynamic";

export default async function TrashReasonsPage() {
  const me = await requireView();
  const writable = canWrite(me);
  const conn = await db();
  const reasons = await conn.all<TrashReason>("SELECT * FROM trash_reasons ORDER BY id");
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
              <th className={thCls}>Reason</th>
              <th className={thCls}>Who sees it</th>
              <th className={thCls}>Times used</th>
              <th className={thCls}>Status</th>
              <th className={thCls}></th>
            </tr>
          </thead>
          <tbody>
            {reasons.map((r) => (
              <tr key={r.id} className="border-b border-slate-100">
                <td className={`${tdCls} font-medium`}>{r.label}</td>
                <td className={tdCls}>
                  {r.station ? (
                    <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-700">
                      {STATIONS.find((s) => s.value === r.station)?.label ?? r.station} only
                    </span>
                  ) : (
                    <span className="text-xs text-slate-400">everyone</span>
                  )}
                </td>
                <td className={tdCls}>{usageMap.get(r.id) ?? 0}</td>
                <td className={tdCls}>
                  {r.active ? <span className="text-emerald-700">active</span> : <span className="text-slate-400">off</span>}
                </td>
                <td className={tdCls}>
                  {writable && (
                  <form action={toggleReasonAction}>
                    <input type="hidden" name="id" value={r.id} />
                    <button className="text-xs text-sky-700 underline">
                      {r.active ? "Deactivate" : "Reactivate"}
                    </button>
                  </form>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {writable && (
        <form action={addReasonAction} className="mt-4 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-4">
          <input name="label" placeholder="New reason" required className={`${inputCls} max-w-sm`} />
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

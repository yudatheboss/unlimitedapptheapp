import Link from "next/link";
import { requireAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import { Card, inputCls, btnCls, thCls, tdCls } from "@/components/ui";
import { createSourceAction } from "./actions";
import { fmtDateTime } from "@/lib/format";

export const dynamic = "force-dynamic";

export default async function IntakePage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  await requireAdmin();
  const { error } = await searchParams;
  const conn = await db();
  const sources = await conn.all<{
    id: number; name: string; track: string; excel_filename: string | null;
    created_at: string; total: number; labeled: number;
  }>(
    `SELECT src.id, src.name, src.track, src.excel_filename, src.created_at,
            COUNT(u.serial) AS total,
            COALESCE(SUM(CASE WHEN u.state = 'LABELED' THEN 1 ELSE 0 END), 0) AS labeled
     FROM sources src LEFT JOIN units u ON u.source_id = src.id
     GROUP BY src.id, src.name, src.track, src.excel_filename, src.created_at
     ORDER BY src.id DESC`
  );

  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-xl font-bold">Intake</h1>
      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          {error === "duplicate" ? "A source with that name already exists." : "Source name is required."}
        </div>
      )}

      <Card title="Create a source">
        <form action={createSourceAction} className="flex flex-wrap items-center gap-3">
          <input
            name="name"
            placeholder='e.g. "Shipment 3" or "Warehouse Inventory"'
            required
            className={`${inputCls} max-w-sm`}
          />
          <select name="track" className={`${inputCls} w-auto`} defaultValue="main">
            <option value="main">Main flow</option>
            <option value="returns">Returns flow</option>
          </select>
          <button className={btnCls}>Create source</button>
        </form>
      </Card>

      <Card>
        <table className="w-full">
          <thead>
            <tr className="border-b border-slate-200">
              <th className={thCls}>Source</th>
              <th className={thCls}>Track</th>
              <th className={thCls}>Units</th>
              <th className={thCls}>Awaiting add</th>
              <th className={thCls}>File</th>
              <th className={thCls}>Created</th>
            </tr>
          </thead>
          <tbody>
            {sources.length === 0 && (
              <tr><td colSpan={6} className={tdCls}>No sources yet — create the first shipment above.</td></tr>
            )}
            {sources.map((s) => (
              <tr key={s.id} className="border-b border-slate-100 hover:bg-slate-50">
                <td className={tdCls}>
                  <Link href={`/admin/intake/${s.id}`} className="font-medium text-sky-700 hover:underline">
                    {s.name}
                  </Link>
                </td>
                <td className={tdCls}>{s.track}</td>
                <td className={tdCls}>{s.total}</td>
                <td className={tdCls}>
                  {s.labeled > 0 ? <span className="font-semibold text-amber-700">{s.labeled}</span> : "0"}
                </td>
                <td className={`${tdCls} text-xs`}>{s.excel_filename ?? "—"}</td>
                <td className={`${tdCls} text-xs`}>{fmtDateTime(s.created_at)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </div>
  );
}

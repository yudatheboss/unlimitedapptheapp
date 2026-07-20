import Link from "next/link";
import { canWrite, requireView } from "@/lib/auth";
import { db } from "@/lib/db";
import { inventoryCounts } from "@/lib/metrics";
import { Card, StateBadge, stateLabel, inputCls, btnCls, tdCls, thCls } from "@/components/ui";
import { NavSelect } from "@/components/NavFilters";
import { returnIntakeAction } from "../returns/actions";
import InventoryChart from "./InventoryChart";

export const dynamic = "force-dynamic";

const STATES = ["LABELED", "UNTESTED", "REPAIRED", "CLEANED", "TRASH", "FULFILLED", "BUYER"] as const;

export default async function InventoryPage({
  searchParams,
}: {
  searchParams: Promise<{ track?: string; source?: string; msg?: string; error?: string }>;
}) {
  const me = await requireView();
  const writable = canWrite(me);
  const { track = "main", source, msg, error } = await searchParams;
  const conn = await db();
  const sources = await conn.all<{ id: number; name: string; track: string }>(
    "SELECT id, name, track FROM sources ORDER BY id DESC"
  );
  const sourceId = source ? Number(source) : undefined;
  const rows = await inventoryCounts(track === "all" ? undefined : track, sourceId);

  const totals: Record<string, number> = {};
  for (const st of STATES) totals[st] = 0;
  for (const r of rows) for (const st of STATES) totals[st] += r.counts[st] ?? 0;

  const visibleStates = track === "returns"
    ? (["UNTESTED", "REPAIRED", "CLEANED", "TRASH", "FULFILLED"] as const)
    : STATES;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-bold">Inventory</h1>
        <div className="flex items-center gap-2">
          <div className="inline-flex rounded-lg border border-slate-300 bg-white p-0.5 text-sm">
            {[
              { t: "main", label: "Main" },
              { t: "returns", label: "Returns" },
              { t: "all", label: "All" },
            ].map(({ t, label }) => (
              <Link
                key={t}
                href={`?track=${t}${sourceId ? `&source=${sourceId}` : ""}`}
                className={`rounded-md px-3 py-1.5 font-medium ${
                  track === t ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-100"
                }`}
              >
                {label}
              </Link>
            ))}
          </div>
          <div className="w-48">
            <NavSelect
              param="source"
              value={source ?? ""}
              allLabel="All sources"
              options={sources.map((s) => ({ value: String(s.id), label: s.name }))}
            />
          </div>
        </div>
      </div>

      {msg && <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{msg}</div>}
      {error && <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>}

      {track === "returns" && writable && (
        <Card title="Add a return">
          <form action={returnIntakeAction} className="flex flex-wrap items-center gap-3">
            <input
              name="serial"
              placeholder="Scan or type the unit's serial"
              required
              className={`${inputCls} max-w-md font-mono`}
            />
            <button className={btnCls}>Add to Returns → Untested</button>
          </form>
          <p className="mt-2 text-xs text-slate-400">
            No usable sticker? Create a returns source in{" "}
            <Link href="/admin/intake" className="text-sky-700 underline">Intake</Link> and print a new label.
          </p>
        </Card>
      )}

      <div className={`grid grid-cols-2 gap-3 sm:grid-cols-4 ${visibleStates.length === 7 ? "lg:grid-cols-7" : "lg:grid-cols-5"}`}>
        {visibleStates.map((st) => (
          <div key={st} className="rounded-xl border border-slate-200 bg-white p-3 text-center shadow-sm">
            <StateBadge state={st} />
            <div className="mt-1 text-2xl font-bold">{totals[st]}</div>
          </div>
        ))}
      </div>

      {rows.length > 0 && (
        <Card title="Pipeline by model">
          <InventoryChart
            rows={rows.map((r) => ({ itemName: r.itemName, model: r.model, counts: r.counts }))}
            states={visibleStates}
          />
        </Card>
      )}

      <Card title="Per model">
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr className="border-b border-slate-200">
                <th className={thCls}>Item</th>
                {visibleStates.map((st) => (
                  <th key={st} className={`${thCls} text-center`}>{stateLabel(st)}</th>
                ))}
                <th className={`${thCls} text-center`}>Total</th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 && (
                <tr><td colSpan={visibleStates.length + 2} className={tdCls}>No units match this filter.</td></tr>
              )}
              {rows.map((r) => (
                <tr key={r.model} className="border-b border-slate-100 hover:bg-slate-50">
                  <td className={tdCls}>
                    <div className="font-medium">{r.itemName}</div>
                    <div className="font-mono text-xs text-slate-400">{r.model}</div>
                  </td>
                  {visibleStates.map((st) => (
                    <td key={st} className={`${tdCls} text-center ${r.counts[st] ? "font-semibold" : "text-slate-300"}`}>
                      {r.counts[st] ?? 0}
                    </td>
                  ))}
                  <td className={`${tdCls} text-center font-bold`}>{r.total}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}

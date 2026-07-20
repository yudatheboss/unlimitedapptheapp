import Link from "next/link";
import { requireAdmin } from "@/lib/auth";
import { periodRange, type Period } from "@/lib/format";
import { itemsProcessed, scansInRange } from "@/lib/metrics";
import { Card, PeriodToggle, StateBadge, tdCls, thCls } from "@/components/ui";

export const dynamic = "force-dynamic";

const STAGE_INFO: Record<string, { title: string }> = {
  REPAIRED: { title: "Tested" },
  CLEANED: { title: "Cleaned" },
  FULFILLED: { title: "Fulfilled" },
  TRASH: { title: "Thrown out" },
};

/** Drill-down behind the dashboard stage KPIs: per-model and per-person breakdown. */
export default async function ProcessedPage({
  searchParams,
}: {
  searchParams: Promise<{ stage?: string; p?: string }>;
}) {
  await requireAdmin();
  const sp = await searchParams;
  const stage = STAGE_INFO[sp.stage ?? ""] ? sp.stage! : "FULFILLED";
  const period: Period = sp.p === "week" ? "week" : sp.p === "month" ? "month" : "day";
  const range = periodRange(period);
  const scans = await scansInRange(range.start, range.end);
  const processed = itemsProcessed(scans);
  const days = period === "day" ? 1 : period === "week" ? 7 : 30;

  const stageScans = scans.filter((s) => s.to_state === stage);
  const perPerson = new Map<number, { name: string; n: number }>();
  for (const s of stageScans) {
    const row = perPerson.get(s.employee_id) ?? { name: s.employee_name, n: 0 };
    row.n += 1;
    perPerson.set(s.employee_id, row);
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link href="/admin" className="text-xs text-sky-700 hover:underline">← Dashboard</Link>
          <h1 className="text-xl font-bold">Items processed — {range.label}</h1>
        </div>
        <PeriodToggle current={period} basePath={`/admin/processed?stage=${stage}&`} />
      </div>

      {/* Stage tabs */}
      <div className="flex flex-wrap gap-2">
        {Object.entries(STAGE_INFO).map(([key, info]) => (
          <Link
            key={key}
            href={`/admin/processed?stage=${key}&p=${period}`}
            className={`rounded-lg px-4 py-2 text-sm font-semibold ${
              stage === key ? "bg-slate-900 text-white" : "border border-slate-300 bg-white text-slate-600 hover:bg-slate-50"
            }`}
          >
            {info.title} · {processed.byStage[key]}
          </Link>
        ))}
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card title={`${STAGE_INFO[stage].title} per model`}>
          <table className="w-full">
            <thead>
              <tr className="border-b border-slate-200">
                <th className={thCls}>Item</th>
                <th className={`${thCls} text-right`}>Units</th>
              </tr>
            </thead>
            <tbody>
              {processed.perModel.filter((m) => m[stage as "FULFILLED"] > 0).length === 0 && (
                <tr><td colSpan={2} className={tdCls}>Nothing in this period.</td></tr>
              )}
              {processed.perModel
                .filter((m) => m[stage as "FULFILLED"] > 0)
                .sort((a, b) => b[stage as "FULFILLED"] - a[stage as "FULFILLED"])
                .map((m) => (
                  <tr key={m.model} className="border-b border-slate-100">
                    <td className={tdCls}>
                      <div className="font-medium">{m.itemName}</div>
                      <div className="font-mono text-xs text-slate-400">{m.model}</div>
                    </td>
                    <td className={`${tdCls} text-right font-bold`}>{m[stage as "FULFILLED"]}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </Card>

        <Card title={`${STAGE_INFO[stage].title} per person`}>
          <table className="w-full">
            <thead>
              <tr className="border-b border-slate-200">
                <th className={thCls}>Employee</th>
                <th className={`${thCls} text-right`}>Units</th>
              </tr>
            </thead>
            <tbody>
              {perPerson.size === 0 && (
                <tr><td colSpan={2} className={tdCls}>Nothing in this period.</td></tr>
              )}
              {[...perPerson.entries()]
                .sort((a, b) => b[1].n - a[1].n)
                .map(([id, r]) => (
                  <tr key={id} className="border-b border-slate-100">
                    <td className={tdCls}>
                      <Link href={`/admin/employees/${id}`} className="text-sky-700 hover:underline">{r.name}</Link>
                    </td>
                    <td className={`${tdCls} text-right font-bold`}>{r.n}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </Card>
      </div>

      <Card title="All stages per model">
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr className="border-b border-slate-200">
                <th className={thCls}>Item</th>
                <th className={`${thCls} text-center`}>Tested</th>
                <th className={`${thCls} text-center`}>Cleaned</th>
                <th className={`${thCls} text-center`}>Fulfilled</th>
                <th className={`${thCls} text-center`}>Thrown out</th>
              </tr>
            </thead>
            <tbody>
              {processed.perModel.length === 0 && (
                <tr><td colSpan={5} className={tdCls}>No scans in this period.</td></tr>
              )}
              {processed.perModel.map((m) => (
                <tr key={m.model} className="border-b border-slate-100">
                  <td className={tdCls}>
                    <div className="font-medium">{m.itemName}</div>
                    <div className="font-mono text-xs text-slate-400">{m.model}</div>
                  </td>
                  <td className={`${tdCls} text-center`}>{m.REPAIRED}</td>
                  <td className={`${tdCls} text-center`}>{m.CLEANED}</td>
                  <td className={`${tdCls} text-center`}>{m.FULFILLED}</td>
                  <td className={`${tdCls} text-center`}>{m.TRASH}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <div className="text-right text-sm">
        <Link
          href={`/admin/scans?stage=${stage}&days=${days}`}
          className="text-sky-700 hover:underline"
        >
          <StateBadge state={stage} /> scans in the log →
        </Link>
      </div>
    </div>
  );
}

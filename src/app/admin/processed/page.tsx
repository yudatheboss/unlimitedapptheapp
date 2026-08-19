import Link from "next/link";
import { currentWarehouse, currentView } from "@/lib/warehouse";
import { canSeeFinance, requireView } from "@/lib/auth";
import { etDayStartOf, money2, resolveRange } from "@/lib/format";
import { DateRangePicker } from "@/components/DateRangePicker";
import { itemsProcessed, scansInRange } from "@/lib/metrics";
import { Card, StateBadge, tdCls, thCls } from "@/components/ui";
import StageChart from "./StageChart";
import { STAGE_COLORS, STATE_COLORS } from "@/lib/colors";

export const dynamic = "force-dynamic";

/* Imported, not restated. The comment here used to claim these matched the
   dashboard tiles while quietly holding different values, which is how a
   "matching" palette drifts without anyone noticing. */
const STAGE_COLOR: Record<string, string> = {
  ...STATE_COLORS,
  NEW: "#38bdf8",
};

const STAGE_INFO: Record<string, { title: string }> = {
  REPAIRED: { title: "Tested" },
  CLEANED: { title: "Cleaned" },
  NEW: { title: "New checked in" },
  FULFILLED: { title: "Fulfilled" },
  TRASH: { title: "Pulled from stock" },
};

/** Drill-down behind the dashboard stage KPIs: per-model and per-person breakdown. */
export default async function ProcessedPage({
  searchParams,
}: {
  searchParams: Promise<{ stage?: string; p?: string; from?: string; to?: string; msg?: string; error?: string }>;
}) {
  const me = await requireView();
  const here = await currentWarehouse(me);
  /* **`scope` is the building this page is READING, and 0 means all of them.**
     `here` stays the real building for anything that has to name one. */
  const whView = await currentView(me);
  const scope = whView.all ? 0 : here.id;
  const showMoney = canSeeFinance(me); // managers see units shipped, never sale prices
  const sp = await searchParams;
  const stage = STAGE_INFO[sp.stage ?? ""] ? sp.stage! : "FULFILLED";
  const range = resolveRange(sp);
  const scans = await scansInRange(scope, range.start, range.end);
  const processed = itemsProcessed(scans);
  const days = Math.max(
    1,
    Math.round((etDayStartOf(range.to).getTime() - etDayStartOf(range.from).getTime()) / 86_400_000) + 1
  );

  // The day-price editor lived here until 2026-08-02. It let somebody set a
  // price for a day, which then inherited forward AND reached backwards over
  // any earlier $0 sale — so typing a number rewrote what past machines had
  // sold for. Amazon's ledger now carries the real price of every order line,
  // and a rewritable history beside an immutable one is not a feature.
  const params = `from=${range.from}&to=${range.to}`;

  // Only the stage that was clicked — the point of opening it is to see that
  // one thing, not every stage side by side.
  const stageBars = processed.perModel
    .map((m) => ({ name: m.itemName, model: m.model, units: m[stage as "FULFILLED"] }))
    .filter((r) => r.units > 0)
    .sort((a, b) => b.units - a.units);

  /* Keyed by actor, not by employee id: a station has no employee id, and
     several stations would otherwise collapse into one nameless row. */
  const stageScans = scans.filter((s) => s.to_state === stage);
  const perPerson = new Map<string, { name: string; href: string | null; n: number }>();
  for (const s of stageScans) {
    const key = s.employee_id ? `e${s.employee_id}` : s.kiosk_id ? `k${s.kiosk_id}` : "unknown";
    const row = perPerson.get(key) ?? {
      name: s.employee_name ?? (s.kiosk_name ? `${s.kiosk_name} (station)` : "—"),
      href: s.employee_id ? `/admin/employees/${s.employee_id}` : null,
      n: 0,
    };
    row.n += 1;
    perPerson.set(key, row);
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Link href="/admin" className="text-xs text-sky-700 hover:underline">← Dashboard</Link>
          <h1 className="text-xl font-bold">Items processed — {range.label}</h1>
        </div>
        <DateRangePicker range={range} basePath="/admin/processed" extra={{ stage }} />
      </div>

      {sp.msg && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{sp.msg}</div>
      )}
      {sp.error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{sp.error}</div>
      )}

      {/* Stage tabs */}
      <div className="flex flex-wrap gap-2">
        {Object.entries(STAGE_INFO).map(([key, info]) => (
          <Link
            key={key}
            href={`/admin/processed?stage=${key}&${params}`}
            className={`rounded-lg px-4 py-2 text-sm font-semibold ${
              stage === key ? "bg-slate-900 text-white" : "border border-slate-300 bg-white text-slate-600 hover:bg-slate-50"
            }`}
          >
            {info.title} · {processed.byStage[key]}
          </Link>
        ))}
      </div>

      <Card title={`${STAGE_INFO[stage].title} — by model`}>
        <StageChart rows={stageBars} color={STAGE_COLOR[stage] ?? STAGE_COLORS.tested} />
      </Card>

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
                      {r.href ? (
                        <Link href={r.href} className="text-sky-700 hover:underline">{r.name}</Link>
                      ) : (
                        <span className="text-slate-600">{r.name}</span>
                      )}
                    </td>
                    <td className={`${tdCls} text-right font-bold`}>{r.n}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </Card>
      </div>

      <div className="text-right text-sm">
        <Link
          href={`/admin/scans?stage=${stage}&${params}`}
          className="text-sky-700 hover:underline"
        >
          <StateBadge state={stage} /> scans in the log →
        </Link>
      </div>
    </div>
  );
}

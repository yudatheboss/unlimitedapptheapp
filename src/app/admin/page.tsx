import Link from "next/link";
import { requireView } from "@/lib/auth";
import { duration, money, periodRange, type Period } from "@/lib/format";
import {
  avgStageTimes, avgTimeToShip, clientRevenueInRange, clientTotals, dailySeries, hourlySeriesToday, itemsProcessed,
  leaderboard, lossPerSource, moneyMade, scansInRange,
} from "@/lib/metrics";
import { Card, KpiCard, PeriodToggle } from "@/components/ui";
import { ProcessedChart, SalesAreaDark } from "./DashboardCharts";
import type { Station } from "@/lib/types";

export const dynamic = "force-dynamic";

const STATION_LABELS: Record<Station, string> = {
  tester: "Testers",
  cleaner: "Cleaners",
  fulfiller: "Packers",
  returns: "Returns",
};

// Dark-surface steps of the same series hues (hero panel dots).
const DARK_DOTS: Record<string, string> = {
  tested: "#3987e5",
  cleaned: "#199e70",
  packed: "#9085e9",
  trashed: "#e66767",
};

export default async function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<{ p?: string }>;
}) {
  await requireView();
  const { p } = await searchParams;
  const period: Period = p === "week" ? "week" : p === "month" ? "month" : "day";
  const range = periodRange(period);
  const scans = await scansInRange(range.start, range.end);

  const processed = itemsProcessed(scans);
  const stageTimes = await avgStageTimes(scans);
  const timeToShip = await avgTimeToShip(scans);
  const board = leaderboard(scans);
  // Sales = machines shipped to customers (catalog price)
  //       + machines moved to clients (the price that client actually paid).
  const customerSales = moneyMade(scans);
  const clientSales = await clientRevenueInRange(range.start, range.end);
  const sales = {
    total: customerSales.total + clientSales.revenue,
    units: customerSales.units + clientSales.units,
  };
  const losses = await lossPerSource();
  const clients = await clientTotals();
  // The chart matches the selected period: today = by hour, 7d / 30d = by day.
  const series =
    period === "day" ? await hourlySeriesToday() : await dailySeries(period === "week" ? 7 : 30);

  const totalLoss = [...losses.values()].reduce((a, l) => a + l.loss, 0);
  const totalClientUnits = clients.reduce((a, b) => a + Number(b.units), 0);

  const days = period === "day" ? 1 : period === "week" ? 7 : 30;
  const drill = (stage: string) => `/admin/processed?stage=${stage}&p=${period}`;

  const stageStats = [
    { label: "Tested", value: String(processed.byStage.REPAIRED), href: drill("REPAIRED"), dot: DARK_DOTS.tested },
    { label: "Cleaned", value: String(processed.byStage.CLEANED), href: drill("CLEANED"), dot: DARK_DOTS.cleaned },
    { label: "Fulfilled", value: String(processed.byStage.FULFILLED), href: drill("FULFILLED"), dot: DARK_DOTS.packed },
    { label: "Thrown out", value: String(processed.byStage.TRASH), href: "/admin/losses", dot: DARK_DOTS.trashed },
    {
      label: "Time to ship",
      value: isNaN(timeToShip.ms) ? "—" : duration(timeToShip.ms),
      href: `/admin/scans?stage=FULFILLED&days=${days}`,
      dot: null,
    },
  ];

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-bold">Dashboard</h1>
        <PeriodToggle current={period} basePath="/admin" />
      </div>

      {/* Hero: sales + trend + the stage strip, one panel */}
      <section className="rounded-2xl bg-slate-900 p-5 text-white shadow-lg sm:p-6">
        <div className="flex flex-col gap-6 lg:flex-row lg:items-stretch">
          <Link href={`/admin/finance?p=${period}`} className="group shrink-0 lg:w-56">
            <div className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              Sales · {range.label}
            </div>
            <div className="mt-2 text-5xl font-bold tracking-tight">{money(sales.total)}</div>
            <div className="mt-2 text-sm text-slate-400">
              {sales.units} units sold
              <span className="ml-1 inline-block transition group-hover:translate-x-0.5">→</span>
            </div>
          </Link>
          <div className="h-40 min-w-0 lg:h-44 lg:flex-1">
            <SalesAreaDark data={series} />
          </div>
        </div>

        <div className="mt-6 grid grid-cols-2 gap-px overflow-hidden rounded-xl bg-white/10 sm:grid-cols-5">
          {stageStats.map((s) => (
            <Link
              key={s.label}
              href={s.href}
              className="group bg-slate-900 px-4 py-3 transition hover:bg-slate-800"
            >
              <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                {s.dot && <span className="h-2 w-2 rounded-full" style={{ background: s.dot }} />}
                {s.label}
              </div>
              <div className="mt-1 text-2xl font-bold">{s.value}</div>
            </Link>
          ))}
        </div>
      </section>

      {/* Throughput + leaderboard */}
      <div className="grid gap-6 lg:grid-cols-2">
        <Card title={period === "day" ? "Items processed by hour" : "Items processed per day"}>
          <ProcessedChart data={series} />
        </Card>

        <Card title={`Leaderboard — ${range.label.toLowerCase()}`}>
          <div className="grid grid-cols-2 gap-x-4 gap-y-5">
            {(Object.keys(STATION_LABELS) as Station[]).map((st) => {
              const rows = board.get(st) ?? [];
              return (
                <div key={st}>
                  <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    {STATION_LABELS[st]}
                  </div>
                  {rows.length === 0 ? (
                    <div className="text-sm text-slate-300">—</div>
                  ) : (
                    <ol className="flex flex-col gap-1.5">
                      {rows.map((r, i) => (
                        <li key={r.employeeId} className="flex items-center gap-2 text-sm">
                          <span
                            className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold ${
                              i === 0 ? "bg-amber-400 text-white" : "bg-slate-100 text-slate-500"
                            }`}
                          >
                            {i + 1}
                          </span>
                          <Link
                            href={`/admin/employees/${r.employeeId}`}
                            className="flex-1 truncate text-slate-700 hover:text-sky-700 hover:underline"
                          >
                            {r.name}
                          </Link>
                          <span className="font-bold tabular-nums">{r.units}</span>
                        </li>
                      ))}
                    </ol>
                  )}
                </div>
              );
            })}
          </div>
        </Card>
      </div>

      {/* Secondary tiles */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <KpiCard
          label="Losses"
          value={money(totalLoss)}
          sub="all-time"
          href="/admin/losses"
          dot="#e34948"
        />
        <KpiCard
          label="Clients"
          value={String(totalClientUnits)}
          sub="units moved"
          href="/admin/clients"
          dot="#eda100"
        />
        <KpiCard
          label="Repair → Clean"
          value={isNaN(stageTimes.repairToCleanMs) ? "—" : duration(stageTimes.repairToCleanMs)}
          sub="avg"
          href={drill("CLEANED")}
          dot="#1baf7a"
        />
        <KpiCard
          label="Clean → Pack"
          value={isNaN(stageTimes.cleanToPackMs) ? "—" : duration(stageTimes.cleanToPackMs)}
          sub="avg"
          href={drill("FULFILLED")}
          dot="#4a3aa7"
        />
      </div>

      <div className="text-right">
        <Link href={`/admin/scans?days=${days}`} className="text-sm text-sky-700 hover:underline">
          Raw scan log →
        </Link>
      </div>
    </div>
  );
}

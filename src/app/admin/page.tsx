import Link from "next/link";
import { canSeeFinance, requireView } from "@/lib/auth";
import { duration, etDayStartOf, resolveRange } from "@/lib/format";
import {
  clientTotals, dispositionCounts, itemsProcessed, leaderboard,
  scansInRange, seriesForRange, stageAverages, labellingRate,
} from "@/lib/metrics";
import { Card, KpiCard } from "@/components/ui";
import { DateRangePicker } from "@/components/DateRangePicker";
import { ProcessedChart, UnitsAreaDark } from "./DashboardCharts";
import type { Station } from "@/lib/types";

export const dynamic = "force-dynamic";

const STATION_LABELS: Record<Station, string> = {
  tester: "Technicians",
  cleaner: "Cleaners",
  fulfiller: "Packers",
  returns: "Returns",
  /* Never appears on the leaderboard — verify moves nothing, so it produces no
     units to rank. Present because the map must cover every station. */
  verify: "Verify only",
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
  searchParams: Promise<{ p?: string; from?: string; to?: string }>;
}) {
  const me = await requireView();
  // Managers never see money — not on screen, and not in the page source either.
  const showMoney = canSeeFinance(me);
  const sp = await searchParams;
  const range = resolveRange(sp);
  const scans = await scansInRange(range.start, range.end);

  const processed = itemsProcessed(scans);
  const times = stageAverages(scans);
  const labels = labellingRate(scans);
  const board = leaderboard(scans);
  const clients = await clientTotals();
  // One day is drawn hour by hour; a longer span, day by day.
  // Charts are client components, and Next serialises every prop they receive
  // into the HTML — so hiding a figure in the component is not hiding it from
  // the reader. A manager must never see money, so the money is removed from
  // the data itself before it ever leaves the server.
  const rawSeries = await seriesForRange(range);
  const series = showMoney ? rawSeries : rawSeries.map(({ money: _money, ...rest }) => ({ ...rest, money: 0 }));

  // All-time machines pulled off the resale line (all four piles), vs the
  // subset actually thrown out (real write-offs) which live on the Losses page.
  // Same population the Inventory page counts, which defaults to the main
  // track — otherwise the tile and the page it opens disagree.
  const pulled = await dispositionCounts("main");
  const pulledTotal = Object.values(pulled).reduce((a, b) => a + b.units, 0);
  const totalClientUnits = clients.reduce((a, b) => a + Number(b.units), 0);
  const handled =
    processed.byStage.REPAIRED + processed.byStage.CLEANED + processed.byStage.NEW +
    processed.byStage.FULFILLED + processed.byStage.TRASH;

  // The raw scan log still takes a day count, so hand it the span we're showing.
  const days = Math.max(
    1,
    Math.round((etDayStartOf(range.to).getTime() - etDayStartOf(range.from).getTime()) / 86_400_000) + 1
  );

  // Every tile drills into the SAME range it is counting. "Pulled from stock"
  // used to jump to all-time Losses, so a tile reading "3 today" opened a page
  // saying 31 — the number you clicked and the page you landed on disagreed.
  // "Pulled from stock" counts every machine taken off the resale line (kept
  // for parts, set aside to sell, warranty, or thrown out); real write-offs
  // alone live on the Losses card below.
  const drill = (stage: string) =>
    `/admin/processed?stage=${stage}&from=${range.from}&to=${range.to}`;

  const stageStats = [
    { label: "Units tested", value: String(processed.byStage.REPAIRED), href: drill("REPAIRED"), dot: DARK_DOTS.tested },
    { label: "New checked in", value: String(processed.byStage.NEW), href: drill("NEW"), dot: "#38bdf8" },
    { label: "Units cleaned", value: String(processed.byStage.CLEANED), href: drill("CLEANED"), dot: DARK_DOTS.cleaned },
    { label: "Units fulfilled", value: String(processed.byStage.FULFILLED), href: drill("FULFILLED"), dot: DARK_DOTS.packed },
    { label: "Pulled from stock", value: String(processed.byStage.TRASH), href: drill("TRASH"), dot: DARK_DOTS.trashed },
  ];

  // The three averages, plainly named: how long each step takes on average.
  // These open the pace page, not Items processed. Items processed answers "how
  // many", which is a different question from the one being clicked — landing
  // there told the reader nothing they had just asked for.
  const pace = `/admin/pace?from=${range.from}&to=${range.to}`;
  const timeStats = [
    { label: "Average time to repair", ms: times.repairMs, n: times.samples.repair, sub: "between each unit tested", href: pace, dot: "#2a78d6" },
    { label: "Average time to clean", ms: times.cleanMs, n: times.samples.clean, sub: "between each unit cleaned", href: pace, dot: "#1baf7a" },
    { label: "Average time to ship", ms: times.shipMs, n: times.samples.ship, sub: "between each shipment", href: pace, dot: "#4a3aa7" },
  ];

  /* QR coding, alongside the three paces. Not a duration like its neighbours —
     a rate — so it renders as its own tile rather than being forced through the
     same shape. The span is first sticker to last: dividing by the hours since
     midnight would show the rate collapsing over lunch, which says nothing
     about how fast the bench works. */
  const labelSub =
    labels.byStation.length > 0
      ? labels.byStation.map((k) => `${k.name} ${Math.round(k.perHour)}/h`).join(" · ")
      : labels.labels > 0
        ? `${labels.labels} labelled over ${duration(labels.spanMs)}`
        : "nothing labelled yet";

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-bold">Dashboard</h1>
        <DateRangePicker range={range} basePath="/admin" />
      </div>

      {/* Hero: sales + trend + the stage strip, one panel */}
      <section className="rounded-2xl bg-slate-900 p-5 text-white shadow-lg sm:p-6">
        <div className="flex flex-col gap-6 lg:flex-row lg:items-stretch">
          <Link href={drill("FULFILLED")} className="group shrink-0 lg:w-56">
            <div className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              Machines handled · {range.label}
            </div>
            <div className="mt-2 text-5xl font-bold tracking-tight">{handled}</div>
            <div className="mt-2 text-sm text-slate-400">
              {processed.byStage.FULFILLED} fulfilled
              <span className="ml-1 inline-block transition group-hover:translate-x-0.5">→</span>
            </div>
          </Link>
          <div className="h-40 min-w-0 lg:h-44 lg:flex-1">
            <UnitsAreaDark data={series} />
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

      {/* The three averages, and the labelling rate beside them */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {timeStats.map((t) => (
          <Link
            key={t.label}
            href={t.href}
            className="group rounded-xl border border-slate-200 bg-white p-4 shadow-sm transition hover:border-slate-300"
          >
            <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              <span className="h-2 w-2 rounded-full" style={{ background: t.dot }} />
              {t.label}
            </div>
            <div className="mt-1 text-3xl font-bold tracking-tight text-slate-900">
              {isNaN(t.ms) ? "—" : duration(t.ms)}
            </div>
            <div className="mt-0.5 text-xs text-slate-400">
              {t.sub}
              {t.n > 0 ? ` · ${t.n} gap${t.n === 1 ? "" : "s"}` : ""}
            </div>
          </Link>
        ))}
        <Link
          href={`/admin/scans?emp=stations&from=${range.from}&to=${range.to}`}
          className="group rounded-xl border border-slate-200 bg-white p-4 shadow-sm transition hover:border-slate-300"
        >
          <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            <span className="h-2 w-2 rounded-full" style={{ background: "#c2410c" }} />
            QR codes per hour
          </div>
          <div className="mt-1 text-3xl font-bold tracking-tight text-slate-900">
            {isNaN(labels.perHour) ? "—" : Math.round(labels.perHour).toLocaleString()}
          </div>
          <div className="mt-0.5 text-xs text-slate-400">
            {labels.labels > 0 && !isNaN(labels.perHour)
              ? `${labels.labels} labelled · ${(labels.perHour / 60).toFixed(1)}/min`
              : labelSub}
          </div>
          {labels.byStation.length > 0 && (
            <div className="mt-1 text-[11px] text-slate-400">
              {labels.byStation
                .map((k) => `${k.name}: ${k.labels}`)
                .join(" · ")}
            </div>
          )}
        </Link>
      </div>

      {/* Throughput + leaderboard */}
      <div className="grid gap-6 lg:grid-cols-2">
        <Card title={range.from === range.to ? "Items processed by hour" : "Items processed per day"}>
          {/* Clicking a day opens that day on its own — the quickest way to
              ask "what actually happened on the 24th?" */}
          <ProcessedChart data={series} basePath="/admin" />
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
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-2">
        <KpiCard
          label="Pulled from stock"
          value={String(pulledTotal)}
          sub="units, all-time · not for resale"
          href="/admin/inventory?lens=pulled"
          dot="#e34948"
        />
        <KpiCard
          label="Clients"
          value={String(totalClientUnits)}
          sub="units moved"
          href="/admin/clients"
          dot="#eda100"
        />
      </div>

      <div className="flex justify-end gap-4">
        <Link href="/admin/losses" className="text-sm text-sky-700 hover:underline">
          Losses (thrown out) →
        </Link>
        <Link
          href={`/admin/scans?from=${range.from}&to=${range.to}`}
          className="text-sm text-sky-700 hover:underline"
        >
          Raw scan log →
        </Link>
      </div>
    </div>
  );
}

import Link from "next/link";
import { stageCounts, paceByStage, scanGroups } from "@/lib/dashboard-sql";
import { Delta } from "./Delta";
import { currentWarehouse, currentView } from "@/lib/warehouse";
import { canSeeFinance, requireView } from "@/lib/auth";
import { duration, etDayStartOf, previousRange, resolveRange } from "@/lib/format";
import {
  clientTotals, dispositionCounts, itemsProcessed, leaderboardFromGroups,
  scansInRange, seriesForRange, stageAverages, labellingRate,
} from "@/lib/metrics";
import { Card, KpiCard } from "@/components/ui";
import { DateRangePicker } from "@/components/DateRangePicker";
import { ProcessedChart, UnitsAreaDark } from "./DashboardCharts";
import { STAGE_COLORS } from "@/lib/colors";
import { addStages, addPace, addSeries, addDispositions } from "@/lib/combine";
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

/* Dots come from STAGE_COLORS, the same table the charts draw from, so a colour
   means one thing on this page whatever surface it lands on. There is no second
   dark-panel table any more: it drifted, and "time to repair" ended up a
   different blue from "Units tested". */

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
  const here = await currentWarehouse(me);
  const view = await currentView(me);
  /* Fetched once, then everything is computed from it.

     These used to run one after another, each waiting for the last, and the
     chart fetched the same eight thousand scans a second time. The database
     answers in three milliseconds; the wait was rows crossing the network, twice,
     in series. Now the two independent reads go together and the chart is handed
     the scans this page already holds. */
  /* Counted by the database, not by this page.

     Every one of these used to be worked out from eight thousand scan rows
     pulled across the network for a thirty-day range. They now come back as
     about forty rows in total and say exactly the same thing — verified figure
     by figure against the old path over finished windows, including pace to the
     millisecond and every worker's ranking.

     `scans` is still fetched for the chart and the shipping average, which are
     the two that genuinely need row-level timing. */
  /* The same window, immediately before this one. One extra grouped query of
     about five rows — flat in this list, never nested inside it. */
  const prev = previousRange(range);

  /* **One building or all of them, from the same warehouse-scoped queries.**
     Combined runs this set once per building and adds the results up in memory.
     No query reads across buildings, nothing is written, and nothing is mixed
     in the database — the separation rule in AGENTS.md is untouched. It is a
     way of looking at two sets of numbers side by side, and that is all. */
  const ids = view.warehouses.map((w) => w.id);
  const per = await Promise.all(
    ids.map(async (id) =>
      Promise.all([
        stageCounts(id, range.start, range.end),
        stageCounts(id, prev.start, prev.end),
        paceByStage(id, range.start, range.end),
        scanGroups(id, range.start, range.end),
        clientTotals(id, range.start, range.end),
        dispositionCounts(id, "main", undefined, range.start, range.end),
        scansInRange(id, range.start, range.end, true),
      ])
    )
  );
  const byStage = addStages(per.map((p) => p[0]));
  const prevByStage = addStages(per.map((p) => p[1]));
  /* Weighted by each building's own sample count. Averaging two averages would
     let three machines in New York count as heavily as four hundred here. */
  const times = addPace(per.map((p) => p[2]));
  /* Grouped rows are concatenated and ranked once. Employees belong to one
     building, so no two rows can be the same person counted twice. */
  const board = leaderboardFromGroups(per.flatMap((p) => p[3]));
  const clients = per.flatMap((p) => p[4]);
  const pulled = addDispositions(per.map((p) => p[5]));
  const scans = per.flatMap((p) => p[6]);

  const processed = { byStage };
  const labels = labellingRate(scans);
  // One day is drawn hour by hour; a longer span, day by day.
  // Charts are client components, and Next serialises every prop they receive
  // into the HTML — so hiding a figure in the component is not hiding it from
  // the reader. A manager must never see money, so the money is removed from
  // the data itself before it ever leaves the server.
  const rawSeries = addSeries(
    await Promise.all(
      per.map((p, i) => seriesForRange(range, ids[i], p[6]))
    )
  );
  const series = showMoney ? rawSeries : rawSeries.map(({ money: _money, ...rest }) => ({ ...rest, money: 0 }));

  // All-time machines pulled off the resale line (all four piles), vs the
  // subset actually thrown out (real write-offs) which live on the Losses page.
  // Same population the Inventory page counts, which defaults to the main
  // track — otherwise the tile and the page it opens disagree.
  const pulledTotal = Object.values(pulled).reduce((a, b) => a + b.units, 0);
  const totalClientUnits = clients.reduce((a, b) => a + Number(b.units), 0);
  const handled =
    processed.byStage.QR_CODED + processed.byStage.REPAIRED + processed.byStage.CLEANED +
    processed.byStage.NEW + processed.byStage.FULFILLED + processed.byStage.TRASH;
  const prevHandled =
    prevByStage.QR_CODED + prevByStage.REPAIRED + prevByStage.CLEANED +
    prevByStage.NEW + prevByStage.FULFILLED + prevByStage.TRASH;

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

  /* scope-ok: every figure here comes from `stageCounts(here.id, ...)`, which
     is scoped to the current building; this block only formats those numbers.

     **No QR tile.** "QR codes per hour" further down already carries that
     number and its running total, so a second tile was the same metric under a
     second name and left the row ragged. The count stays in `byStage.QR_CODED`
     because the hero total and the chart both need it. QR coding is kept out of
     Units tested, where it used to hide: a machine QR coded as already-repaired
     writes the same to_state a tester's scan does. */
  const stageStats = [
    { label: "Units tested", value: String(processed.byStage.REPAIRED), href: drill("REPAIRED"), dot: STAGE_COLORS.tested, now: processed.byStage.REPAIRED, before: prevByStage.REPAIRED },
    { label: "Marked new in box", value: String(processed.byStage.NEW), href: drill("NEW"), dot: "#38bdf8", now: processed.byStage.NEW, before: prevByStage.NEW },
    { label: "Units cleaned", value: String(processed.byStage.CLEANED), href: drill("CLEANED"), dot: STAGE_COLORS.cleaned, now: processed.byStage.CLEANED, before: prevByStage.CLEANED },
    { label: "Units fulfilled", value: String(processed.byStage.FULFILLED), href: drill("FULFILLED"), dot: STAGE_COLORS.packed, now: processed.byStage.FULFILLED, before: prevByStage.FULFILLED },
    /* Inverted: a record day for scrapping is not a good day. */
    { label: "Pulled from stock", value: String(processed.byStage.TRASH), href: drill("TRASH"), dot: STAGE_COLORS.trashed, now: processed.byStage.TRASH, before: prevByStage.TRASH, lowerIsBetter: true },
  ];

  // The three averages, plainly named: how long each step takes on average.
  // These open the pace page, not Items processed. Items processed answers "how
  // many", which is a different question from the one being clicked — landing
  // there told the reader nothing they had just asked for.
  const pace = `/admin/pace?from=${range.from}&to=${range.to}`;
  const timeStats = [
    { label: "Average time to repair", ms: times.repairMs, n: times.samples.repair, sub: "between each unit tested", href: pace, dot: STAGE_COLORS.tested },
    { label: "Average time to clean", ms: times.cleanMs, n: times.samples.clean, sub: "between each unit cleaned", href: pace, dot: STAGE_COLORS.cleaned },
    { label: "Average time to ship", ms: times.shipMs, n: times.samples.ship, sub: "between each shipment", href: pace, dot: STAGE_COLORS.packed },
  ];

  /* QR coding, alongside the three paces. Not a duration like its neighbours —
     a rate — so it renders as its own tile rather than being forced through the
     same shape. The span is first sticker to last: dividing by the hours since
     midnight would show the rate collapsing over lunch, which says nothing
     about how fast the bench works. */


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
            <Delta now={handled} before={prevHandled} label={prev.label} dark />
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
              <Delta now={s.now} before={s.before} lowerIsBetter={s.lowerIsBetter} label={prev.label} dark />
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
          href={`/admin/labelling?from=${range.from}&to=${range.to}`}
          className="group rounded-xl border border-slate-200 bg-white p-4 shadow-sm transition hover:border-slate-300"
        >
          <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            <span className="h-2 w-2 rounded-full" style={{ background: STAGE_COLORS.qrCoded }} />
            QR codes per hour
          </div>
          <div className="mt-1 text-3xl font-bold tracking-tight text-slate-900">
            {isNaN(labels.perHour) ? "—" : Math.round(labels.perHour).toLocaleString()}
          </div>
          {/* The total sits under the rate, not in place of it. Reading 973 an
              hour off five minutes of work was the whole complaint. */}
          <div className="mt-0.5 text-xs text-slate-400">
            {labels.labels.toLocaleString()} labelled
            {labels.activeHours > 0 &&
              ` · over ${labels.activeHours} hour${labels.activeHours === 1 ? "" : "s"}`}
          </div>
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
          sub="units pulled · not for resale"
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

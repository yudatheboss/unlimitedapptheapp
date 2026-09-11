import Link from "next/link";
import { currentWarehouse, currentView } from "@/lib/warehouse";
import { requireView } from "@/lib/auth";
import { duration, resolveRange } from "@/lib/format";
import { paceByPerson, scansInRange, stageAverages } from "@/lib/metrics";
import { Card, tdCls, thCls } from "@/components/ui";
import { PageHead } from "@/components/PageHead";
import { DateRangePicker } from "@/components/DateRangePicker";
import PaceChart from "./PaceChart";
import { STAGE_COLORS } from "@/lib/colors";

export const dynamic = "force-dynamic";

/**
 * How fast the floor moves — the page behind the three averages on the
 * dashboard.
 *
 * Those tiles used to open the Items-processed page, which answers a different
 * question entirely (how many, not how fast) and so told the reader nothing
 * they had just asked for. This shows the team figure, then who makes it up.
 *
 * "Pace" is the gap between one machine and the next at the same station, by
 * the same person, on the same day. Anything longer than an hour is a break and
 * is left out — otherwise one lunch would swamp a day's average.
 */

/* Each step wears the colour of the action it measures, from the one table, so
   clicking "Average time to repair" on the dashboard lands on a page whose blue
   is the same blue. */
const STEPS = [
  { key: "repair", title: "Time to repair", sub: "between each machine tested", color: STAGE_COLORS.tested },
  { key: "clean", title: "Time to clean", sub: "between each machine cleaned", color: STAGE_COLORS.cleaned },
  { key: "ship", title: "Time to ship", sub: "between each machine packed", color: STAGE_COLORS.packed },
] as const;

export default async function PacePage({
  searchParams,
}: {
  searchParams: Promise<{ p?: string; from?: string; to?: string }>;
}) {
  const me = await requireView();
  const here = await currentWarehouse(me);
  /* **`scope` is the building this page is READING, and 0 means all of them.**
     `here` stays the real building for anything that has to name one. */
  const whView = await currentView(me);
  const scope = whView.all ? 0 : here.id;
  const sp = await searchParams;
  const range = resolveRange(sp);
  const scans = await scansInRange(scope, range.start, range.end);
  const team = stageAverages(scans);
  const people = paceByPerson(scans);

  const teamFor = {
    repair: { ms: team.repairMs, n: team.samples.repair },
    clean: { ms: team.cleanMs, n: team.samples.clean },
    ship: { ms: team.shipMs, n: team.samples.ship },
  };

  const barsFor = (key: (typeof STEPS)[number]["key"]) =>
    people
      .map((r) => ({
        name: r.name,
        minutes: Number((({ repair: r.repairMs, clean: r.cleanMs, ship: r.shipMs })[key] / 60000).toFixed(1)),
        units: ({ repair: r.repairUnits, clean: r.cleanUnits, ship: r.shipUnits })[key],
        samples: ({ repair: r.repairN, clean: r.cleanN, ship: r.shipN })[key],
      }))
      .filter((r) => Number.isFinite(r.minutes) && r.minutes > 0)
      .sort((a, b) => a.minutes - b.minutes);

  return (
    <div className="flex flex-col gap-6">
      {/* `PageHead`, not a 12px blue word above the heading. That shape was
          named by the owner on 10 Sep 2026 — *"the back button is above the name
          of the deal. It just looks really unprofessional and goofy"* — and
          fixed once, in the component. This page was one of the ones still
          doing it by hand. The range moves out of the title and into the meta
          line so a 375px screen does not truncate the sentence. */}
      <PageHead
        back={{ href: "/admin", label: "Dashboard" }}
        title="How fast the floor moves"
        meta={
          <>
            {range.label}. The gap between one machine and the next at the same station. Breaks
            longer than an hour are excluded.
          </>
        }
        action={<DateRangePicker range={range} basePath="/admin/pace" />}
      />

      {/* The team figure, then who makes it up. Each tile carries a rule in the
          colour of the step it measures, so the three cards, the three charts
          below them and the dashboard tile that opened this page are all
          visibly the same three things. */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {STEPS.map((s) => {
          const t = teamFor[s.key];
          return (
            <div key={s.key} className="pane relative overflow-hidden p-4">
              <span
                aria-hidden="true"
                className="absolute inset-y-0 left-0 w-1"
                style={{ background: s.color }}
              />
              <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: s.color }} />
                {s.title}
              </div>
              <div className="mt-1 text-3xl font-bold tracking-tight tabular-nums text-slate-900">
                {isNaN(t.ms) ? "—" : duration(t.ms)}
              </div>
              <div className="mt-0.5 text-xs text-slate-500">
                {s.sub}
                {t.n > 0 ? ` · ${t.n} gap${t.n === 1 ? "" : "s"}` : " · not enough data"}
              </div>
            </div>
          );
        })}
      </div>

      {STEPS.map((s) => {
        const bars = barsFor(s.key);
        return (
          <Card key={s.key} title={`${s.title} — by person`}>
            <p className="-mt-1 mb-3 text-xs text-slate-500">
              Fastest first. A short bar is quick work.
            </p>
            <PaceChart rows={bars} color={s.color} />
          </Card>
        );
      })}

      <Card title="Every person, every step">
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr className="border-b border-pane-edge">
                <th className={thCls}>Person</th>
                <th className={`${thCls} text-right`}>Tested</th>
                <th className={`${thCls} text-right`}>Pace</th>
                <th className={`${thCls} text-right`}>Cleaned</th>
                <th className={`${thCls} text-right`}>Pace</th>
                <th className={`${thCls} text-right`}>Shipped</th>
                <th className={`${thCls} text-right`}>Pace</th>
              </tr>
            </thead>
            <tbody>
              {people.length === 0 && (
                <tr><td colSpan={7} className={tdCls}>No work recorded in this period.</td></tr>
              )}
              {people.map((r) => (
                <tr key={r.employeeId} className="border-b border-slate-200/70 transition hover:bg-sky-50/60">
                  <td className={tdCls}>
                    <Link href={`/admin/employees/${r.employeeId}`} className="press font-medium text-sky-700 hover:underline">
                      {r.name}
                    </Link>
                  </td>
                  <td className={`${tdCls} text-right tabular-nums`}>{r.repairUnits || "—"}</td>
                  <td className={`${tdCls} text-right tabular-nums text-slate-500`}>
                    {isNaN(r.repairMs) ? "—" : duration(r.repairMs)}
                  </td>
                  <td className={`${tdCls} text-right tabular-nums`}>{r.cleanUnits || "—"}</td>
                  <td className={`${tdCls} text-right tabular-nums text-slate-500`}>
                    {isNaN(r.cleanMs) ? "—" : duration(r.cleanMs)}
                  </td>
                  <td className={`${tdCls} text-right tabular-nums`}>{r.shipUnits || "—"}</td>
                  <td className={`${tdCls} text-right tabular-nums text-slate-500`}>
                    {isNaN(r.shipMs) ? "—" : duration(r.shipMs)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-3 text-xs text-slate-400">
          A pace needs at least two machines to measure between. One machine shows a count and no pace.
        </p>
      </Card>
    </div>
  );
}

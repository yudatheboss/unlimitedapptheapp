import Link from "next/link";
import { currentWarehouse, currentView } from "@/lib/warehouse";
import { requireView } from "@/lib/auth";
import { resolveRange, fmtDate, fmtDateTime, fmtTime } from "@/lib/format";
import { scansInRange, labellingDetail } from "@/lib/metrics";
import { Card, Stat, thCls, tdCls } from "@/components/ui";
import { DateRangePicker } from "@/components/DateRangePicker";

export const dynamic = "force-dynamic";

/**
 * QR coding, in detail.
 *
 * The dashboard tile is one number; this is where it comes from. Every figure
 * uses the same definition — labels over the clock hours that had labelling in
 * them — so the headline here always ties out to the tile that led here. An
 * hour with no work is shown as an empty row rather than dropped, because a
 * gap in the day is the thing worth seeing.
 */
export default async function LabellingPage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string; to?: string; p?: string }>;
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
  const d = labellingDetail(scans);

  const WHERE_FROM: Record<string, string> = {
    SHIPMENT: "Off a truck",
    EXISTING: "Existing stock",
    RETURNS: "Returns",
    DELIVERY: "Delivery",
  };
  const peak = Math.max(1, ...d.byHour.map((h) => h.labels));
  const hour12 = (h: string) => {
    const n = Number(h);
    return `${n % 12 === 0 ? 12 : n % 12}${n < 12 ? "am" : "pm"}`;
  };

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link href="/admin" className="press inline-block text-xs text-sky-700 hover:underline">← Dashboard</Link>
          <h1 className="text-xl font-bold">QR coding — {range.label}</h1>
          <p className="mt-1 text-sm text-slate-500">
            Machines labelled into the system, counted per clock hour that had labelling in it.
          </p>
        </div>
        <DateRangePicker range={range} basePath="/admin/labelling" />
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat
          label="Per hour"
          value={isNaN(d.perHour) ? "—" : String(Math.round(d.perHour))}
          sub={d.activeHours > 0 ? `over ${d.activeHours} working hour${d.activeHours === 1 ? "" : "s"}` : undefined}
        />
        <Stat label="Labelled" value={d.labels.toLocaleString()} sub={range.label.toLowerCase()} />
        <Stat
          label="Busiest hour"
          value={d.busiest ? hour12(d.busiest.hour) : "—"}
          sub={d.busiest ? `${d.busiest.labels} labels` : undefined}
        />
        <Stat label="Stations & people" value={String(d.byWho.length)} sub="labelling in this range" />
      </div>

      {/* **What was labelled, first.** Owner, 18 Sep 2026: *"When clicking the
          QR pane I want it to show which models were QR coded with all the
          necessary info. Now it only shows what time."* He was right: this page
          answered when and who and never what. So the machines come before the
          clock. One row per model, with everything a person asks about a
          sticker afterwards: how many, what state they were labelled into,
          where they came from, which batch, who, and the first and last one. */}
      <Card title="What was labelled">
        {d.byModel.length === 0 ? (
          <p className="text-sm text-slate-500">Nothing labelled in this range.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="border-b border-slate-200">
                  <th className={thCls}>Model</th>
                  <th className={`${thCls} text-right`}>Machines</th>
                  <th className={thCls}>Labelled as</th>
                  <th className={thCls}>From</th>
                  <th className={thCls}>Batch</th>
                  <th className={thCls}>By</th>
                  <th className={thCls}>When</th>
                </tr>
              </thead>
              <tbody>
                {d.byModel.map((m) => {
                  const sameDay = m.first.slice(0, 10) === m.last.slice(0, 10);
                  const when =
                    m.labels === 1 || m.first.slice(0, 16) === m.last.slice(0, 16)
                      ? fmtDateTime(m.first)
                      : sameDay
                        ? `${fmtDate(m.first)} · ${fmtTime(m.first)} to ${fmtTime(m.last)}`
                        : `${fmtDateTime(m.first)} to ${fmtDateTime(m.last)}`;
                  const list = (xs: { n: number }[], label: (x: never) => string) =>
                    xs.map((x) => `${label(x as never)}${xs.length > 1 ? ` ${x.n}` : ""}`).join(" · ");
                  return (
                    <tr key={m.model_number} className="border-b border-slate-100 align-top">
                      <td className={tdCls}>
                        <div className="font-medium text-slate-800">{m.item_name ?? m.model_number}</div>
                        <div className="font-mono text-[11px] text-slate-400">{m.model_number}</div>
                      </td>
                      <td className={`${tdCls} text-right font-semibold tabular-nums`}>{m.labels}</td>
                      <td className={`${tdCls} text-xs text-slate-600`}>
                        {list(m.labelledAs, (x: { state: string }) => x.state.toLowerCase())}
                      </td>
                      <td className={`${tdCls} text-xs text-slate-600`}>
                        {list(m.from, (x: { kind: string }) => WHERE_FROM[x.kind] ?? x.kind)}
                      </td>
                      <td className={`${tdCls} text-xs`}>
                        {m.batches.map((b, i) => (
                          <span key={b.name}>
                            {i > 0 && " · "}
                            {b.id != null ? (
                              <Link href={`/admin/inventory?shipment=${b.id}`} className="text-sky-700 hover:underline">
                                {b.name}
                              </Link>
                            ) : (
                              <span className="text-slate-600">{b.name}</span>
                            )}
                            {m.batches.length > 1 && <span className="text-slate-400"> {b.n}</span>}
                          </span>
                        ))}
                      </td>
                      <td className={`${tdCls} text-xs text-slate-600`}>
                        {list(m.who, (x: { name: string }) => x.name)}
                      </td>
                      <td className={`${tdCls} text-xs tabular-nums text-slate-500`}>{when}</td>
                    </tr>
                  );
                })}
                <tr>
                  <td className={`${tdCls} font-semibold`}>Total</td>
                  <td className={`${tdCls} text-right font-semibold tabular-nums`}>{d.labels}</td>
                  <td className={tdCls} colSpan={5} />
                </tr>
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card title="By the hour">
        {d.labels === 0 ? (
          <p className="text-sm text-slate-500">Nothing labelled in this range.</p>
        ) : (
          <div className="flex flex-col gap-1">
            {d.byHour.map((h) => (
              <div key={h.hour} className="flex items-center gap-3">
                <span className="w-12 shrink-0 text-right text-xs tabular-nums text-slate-500">
                  {hour12(h.hour)}
                </span>
                <div className="h-5 flex-1 rounded bg-slate-100">
                  <div
                    className="h-5 rounded bg-orange-600"
                    style={{ width: `${Math.round((h.labels / peak) * 100)}%` }}
                  />
                </div>
                <span className="w-14 shrink-0 text-right text-sm font-semibold tabular-nums">
                  {h.labels || <span className="font-normal text-slate-300">—</span>}
                </span>
              </div>
            ))}
          </div>
        )}
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Who labelled them">
          <table className="w-full">
            <thead>
              <tr className="border-b border-slate-200">
                <th className={thCls}>Who</th>
                <th className={`${thCls} text-right`}>Labels</th>
                <th className={`${thCls} text-right`}>Hours</th>
                <th className={`${thCls} text-right`}>Per hour</th>
              </tr>
            </thead>
            <tbody>
              {d.byWho.length === 0 && (
                <tr><td colSpan={4} className={tdCls}>Nobody yet.</td></tr>
              )}
              {d.byWho.map((w) => (
                <tr key={w.name} className="border-b border-slate-100">
                  <td className={tdCls}>
                    {w.name}
                    {w.station && (
                      <span className="ml-1 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                        station
                      </span>
                    )}
                  </td>
                  <td className={`${tdCls} text-right font-semibold tabular-nums`}>{w.labels}</td>
                  <td className={`${tdCls} text-right tabular-nums text-slate-500`}>{w.activeHours}</td>
                  <td className={`${tdCls} text-right tabular-nums`}>
                    {isNaN(w.perHour) ? "—" : Math.round(w.perHour)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>

        <Card title="Where the machines came from">
          <table className="w-full">
            <thead>
              <tr className="border-b border-slate-200">
                <th className={thCls}>Source</th>
                <th className={`${thCls} text-right`}>Machines</th>
                <th className={`${thCls} text-right`}>Share</th>
              </tr>
            </thead>
            <tbody>
              {d.byKind.length === 0 && (
                <tr><td colSpan={3} className={tdCls}>Nothing in this range.</td></tr>
              )}
              {d.byKind.map((k) => (
                <tr key={k.kind} className="border-b border-slate-100">
                  <td className={tdCls}>{WHERE_FROM[k.kind] ?? k.kind}</td>
                  <td className={`${tdCls} text-right font-semibold tabular-nums`}>{k.labels}</td>
                  <td className={`${tdCls} text-right tabular-nums text-slate-500`}>
                    {Math.round((k.labels / d.labels) * 100)}%
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      </div>

      {d.byDay.length > 1 && (
        <Card title="Day by day">
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="border-b border-slate-200">
                  <th className={thCls}>Day</th>
                  <th className={`${thCls} text-right`}>Labelled</th>
                  <th className={`${thCls} text-right`}>Hours worked</th>
                  <th className={`${thCls} text-right`}>Per hour</th>
                </tr>
              </thead>
              <tbody>
                {d.byDay.map((x) => (
                  <tr key={x.day} className="border-b border-slate-100">
                    <td className={tdCls}>{fmtDate(`${x.day}T12:00:00Z`)}</td>
                    <td className={`${tdCls} text-right font-semibold tabular-nums`}>{x.labels}</td>
                    <td className={`${tdCls} text-right tabular-nums text-slate-500`}>{x.activeHours}</td>
                    <td className={`${tdCls} text-right tabular-nums`}>
                      {isNaN(x.perHour) ? "—" : Math.round(x.perHour)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </div>
  );
}

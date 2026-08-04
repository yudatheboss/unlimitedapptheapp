"use client";

import {
  ScatterChart, Scatter, Cell, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid,
} from "recharts";

export interface DayScans {
  day: string; // YYYY-MM-DD
  label: string; // "Mon 7/14"
  points: {
    minutes: number; cum: number; time: string; text: string; state: string;
    /** Machines in this batch. Only set on a QR-coding, which is one point for
     *  a whole batch rather than one per machine. */
    n?: number;
  }[];
}

/** Each job a scan can be gets its own color — validated categorical slots. */
const JOB: Record<string, { label: string; color: string }> = {
  /* Labelling a batch is not a stage a machine passes through, it is how a
     machine *enters*. It gets its own name and colour so it is never mistaken
     for work done on the floor — and it used to fall through to "Other", or
     worse, a sealed box logged in read as "New in box", which is a cleaner's
     action and not what happened at all. */
  QRCODED: { label: "QR coded into inventory", color: "#c2410c" },
  REPAIRED: { label: "Tested", color: "#2a78d6" },
  CLEANED: { label: "Cleaned", color: "#1baf7a" },
  NEW: { label: "New in box", color: "#4a3aa7" },
  FULFILLED: { label: "Shipped", color: "#eda100" },
  TRASH: { label: "Pulled from stock", color: "#e34948" },
  BUYER: { label: "Sold to client", color: "#e87ba4" },
};
const OTHER = { label: "Other", color: "#94a3b8" };
const jobOf = (state: string) => JOB[state] ?? OTHER;

function minutesLabel(m: number): string {
  const h = Math.floor(m / 60);
  const mm = Math.round(m % 60);
  const ampm = h >= 12 ? "PM" : "AM";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(mm).padStart(2, "0")} ${ampm}`;
}

/** Every machine finished is a dot, colored by the job; gaps are breaks. */
export default function EmployeeTimeline({ days }: { days: DayScans[] }) {
  if (days.every((d) => d.points.length === 0)) {
    return <div className="py-10 text-center text-sm text-slate-400">No scans in this range.</div>;
  }

  // Count each job across the whole range, so the legend doubles as a tally —
  // "Cleaned 12 · Shipped 5" at a glance.
  const tally = new Map<string, number>();
  /* A QR-coding point stands for a whole batch, so it tallies its machines
     rather than itself — one dot, fifteen machines. */
  for (const d of days) for (const p of d.points) tally.set(p.state, (tally.get(p.state) ?? 0) + (p.n ?? 1));
  const legend = [...Object.keys(JOB), ...(tally.has("") || [...tally.keys()].some((k) => !JOB[k]) ? ["__other"] : [])]
    .map((state) => {
      const j = state === "__other" ? OTHER : JOB[state];
      const count =
        state === "__other"
          ? [...tally.entries()].filter(([k]) => !JOB[k]).reduce((a, [, n]) => a + n, 0)
          : tally.get(state) ?? 0;
      return { ...j, count };
    })
    .filter((l) => l.count > 0);
  // 6 AM – 6 PM covers the normal workday; stretch to whole hours when scans
  // fall outside it, so an early or late scan is plotted instead of clipped.
  const all = days.flatMap((d) => d.points.map((p) => p.minutes));
  const lo = Math.min(6 * 60, Math.floor(Math.min(...all) / 60) * 60);
  const hi = Math.max(18 * 60, Math.ceil(Math.max(...all) / 60) * 60);
  const ticks: number[] = [];
  for (let t = lo; t <= hi; t += 120) ticks.push(t);
  return (
    <div className="flex flex-col gap-3">
    <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-slate-600">
      {legend.map((l) => (
        <span key={l.label} className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-full" style={{ background: l.color }} />
          {l.label} <span className="font-semibold tabular-nums text-slate-800">{l.count}</span>
        </span>
      ))}
    </div>
    <div className={`grid gap-4 ${days.length > 1 ? "sm:grid-cols-2 lg:grid-cols-3" : ""}`}>
      {days.map((d) => (
        <div key={d.day}>
          <div className="mb-1 text-xs font-semibold text-slate-600">
            {d.label}
            <span className="ml-2 font-normal text-slate-400">{d.points.length} scans</span>
          </div>
          <div style={{ height: days.length > 1 ? 180 : 320 }}>
            <ResponsiveContainer width="100%" height="100%">
              <ScatterChart margin={{ top: 8, right: 8, bottom: 0, left: -18 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis
                  type="number"
                  dataKey="minutes"
                  domain={[lo, hi]}
                  ticks={ticks}
                  tickFormatter={(m) => `${Math.floor(m / 60)}`}
                  tick={{ fontSize: 10, fill: "#94a3b8" }}
                  label={undefined}
                />
                <YAxis
                  type="number"
                  dataKey="cum"
                  tick={{ fontSize: 10, fill: "#94a3b8" }}
                  allowDecimals={false}
                />
                <Tooltip
                  cursor={{ strokeDasharray: "3 3" }}
                  content={({ payload }) => {
                    const p = payload?.[0]?.payload as DayScans["points"][number] | undefined;
                    if (!p) return null;
                    const j = jobOf(p.state);
                    return (
                      <div className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs shadow">
                        <div className="font-semibold">{minutesLabel(p.minutes)}</div>
                        <div className="flex items-center gap-1.5">
                          <span className="h-2 w-2 rounded-full" style={{ background: j.color }} />
                          {p.text}
                        </div>
                        <div className="text-slate-400">machine #{p.cum} of the day</div>
                      </div>
                    );
                  }}
                />
                {/* One dot per scan, colored by job. No entry animation: it runs
                    on animation frames a backgrounded tab may never grant. */}
                <Scatter data={d.points} shape="circle" isAnimationActive={false}>
                  {d.points.map((p, i) => (
                    <Cell key={i} fill={jobOf(p.state).color} />
                  ))}
                </Scatter>
              </ScatterChart>
            </ResponsiveContainer>
          </div>
        </div>
      ))}
    </div>
    </div>
  );
}

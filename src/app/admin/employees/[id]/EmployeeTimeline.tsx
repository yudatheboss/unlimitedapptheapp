"use client";

import {
  ScatterChart, Scatter, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid,
} from "recharts";

export interface DayScans {
  day: string; // YYYY-MM-DD
  label: string; // "Mon 7/14"
  points: { minutes: number; cum: number; time: string; text: string }[];
}

function minutesLabel(m: number): string {
  const h = Math.floor(m / 60);
  const mm = Math.round(m % 60);
  const ampm = h >= 12 ? "PM" : "AM";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(mm).padStart(2, "0")} ${ampm}`;
}

/** Every machine finished is a dot; gaps in the dots are breaks. */
export default function EmployeeTimeline({ days }: { days: DayScans[] }) {
  if (days.every((d) => d.points.length === 0)) {
    return <div className="py-10 text-center text-sm text-slate-400">No scans in this range.</div>;
  }
  // 6 AM – 6 PM covers the normal workday; stretch to whole hours when scans
  // fall outside it, so an early or late scan is plotted instead of clipped.
  const all = days.flatMap((d) => d.points.map((p) => p.minutes));
  const lo = Math.min(6 * 60, Math.floor(Math.min(...all) / 60) * 60);
  const hi = Math.max(18 * 60, Math.ceil(Math.max(...all) / 60) * 60);
  const ticks: number[] = [];
  for (let t = lo; t <= hi; t += 120) ticks.push(t);
  return (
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
                    return (
                      <div className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs shadow">
                        <div className="font-semibold">{minutesLabel(p.minutes)}</div>
                        <div>{p.text}</div>
                        <div className="text-slate-400">machine #{p.cum} of the day</div>
                      </div>
                    );
                  }}
                />
                {/* No entry animation: it runs on animation frames, which a
                    throttled or backgrounded tab may never grant. */}
                <Scatter data={d.points} fill="#0284c7" shape="circle" isAnimationActive={false} />
              </ScatterChart>
            </ResponsiveContainer>
          </div>
        </div>
      ))}
    </div>
  );
}

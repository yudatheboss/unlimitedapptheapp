"use client";

import {
  ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid,
} from "recharts";
import { PANE_CHART, TOOLTIP_SHADOW } from "../chart-ink";

/**
 * Machines arriving back, by hour of today — "ten came in over three hours".
 *
 * Grid, ticks and tooltip come from `@/app/admin/chart-ink` as of 10 Sep 2026.
 * They were the old warm greys (`#e1e0d9`, `#898781`) typed in here, which were
 * right when the page was off-white and read as dirt once the ground became a
 * blue-tinted slate. Four values, four files, one place now.
 */
export default function ReturnsArrivals({ data }: { data: { label: string; units: number }[] }) {
  if (data.length === 0) {
    /* An empty hour chart is good news on this page, so it says so rather than
       reading like a query that failed. */
    return (
      <div className="flex h-[170px] flex-col items-center justify-center gap-1 text-center">
        <p className="text-sm font-semibold text-slate-600">Nothing has come back today.</p>
        <p className="text-xs text-slate-400">Returns booked in today would appear here by hour.</p>
      </div>
    );
  }
  return (
    <div style={{ height: 170 }}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 4, right: 8, bottom: 0, left: -20 }} barSize={18}>
          <CartesianGrid vertical={false} stroke={PANE_CHART.grid} strokeWidth={1} />
          <XAxis
            dataKey="label"
            tick={{ fontSize: 10, fill: PANE_CHART.tick }}
            axisLine={false}
            tickLine={false}
            interval="preserveStartEnd"
          />
          <YAxis
            tick={{ fontSize: 10, fill: PANE_CHART.tick }}
            axisLine={false}
            tickLine={false}
            allowDecimals={false}
          />
          <Tooltip
            cursor={{ fill: "rgba(15,23,42,0.04)" }}
            formatter={(v) => [String(v), "Came back"]}
            contentStyle={{
              background: PANE_CHART.surface,
              border: `1px solid ${PANE_CHART.edge}`,
              borderRadius: 10,
              fontSize: 12,
              boxShadow: TOOLTIP_SHADOW,
            }}
          />
          {/* Amber: arrivals are neither good nor bad news, just volume. */}
          <Bar dataKey="units" fill="#eda100" isAnimationActive={false} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

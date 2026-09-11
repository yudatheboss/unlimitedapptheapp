"use client";

import {
  Bar, BarChart, CartesianGrid, Cell, LabelList, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from "recharts";
import { PANE_CHART, TOOLTIP_SHADOW } from "../chart-ink";

/**
 * Units of ONE stage, by model — the picture behind the number that was
 * clicked. Horizontal bars because model names are long and would be unreadable
 * rotated under a vertical axis.
 */
export interface StageBar {
  name: string;
  model: string;
  units: number;
}

export default function StageChart({
  rows,
  color,
}: {
  rows: StageBar[];
  color: string;
}) {
  if (rows.length === 0) {
    return <div className="py-8 text-center text-sm text-slate-500">Nothing in this period.</div>;
  }
  // Long lists become unreadable as bars, so the tail is left to the table
  // underneath rather than squeezed into 2px slivers.
  const top = rows.slice(0, 15);
  const height = Math.max(140, top.length * 34 + 30);

  return (
    <div>
      <div style={{ height }}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={top} layout="vertical" /* `right` is the gutter the value labels are printed into. */
            margin={{ top: 0, right: 46, bottom: 0, left: 8 }} barSize={16}>
            <CartesianGrid horizontal={false} stroke={PANE_CHART.grid} strokeWidth={1} />
            <XAxis type="number" tick={{ fontSize: 10, fill: PANE_CHART.tick }} axisLine={false} tickLine={false} allowDecimals={false} />
            <YAxis
              type="category"
              dataKey="name"
              width={150}
              tick={{ fontSize: 11, fill: "#334155" }}
              interval={0}
              axisLine={false}
              tickLine={false}
            />
            <Tooltip
              cursor={{ fill: "rgba(15,23,42,0.04)" }}
              formatter={(v: unknown) => [String(v), "units"]}
              labelFormatter={(l: unknown, p) => {
                const row = (p?.[0]?.payload ?? {}) as StageBar;
                return `${l}${row.model ? ` · ${row.model}` : ""}`;
              }}
              contentStyle={{
                background: PANE_CHART.surface,
                border: `1px solid ${PANE_CHART.edge}`,
                borderRadius: 10,
                fontSize: 12,
                boxShadow: TOOLTIP_SHADOW,
              }}
            />
            {/* **The bar says its own number.** A horizontal bar chart with no
                labels makes the reader look up the table underneath to learn
                what any bar is worth, which is the table doing the chart's job.
                `right` puts the figure in the margin the chart already reserves
                for it. */}
            <Bar dataKey="units" fill={color} stroke={PANE_CHART.surface} strokeWidth={1} isAnimationActive={false} radius={[0, 3, 3, 0]}>
              {top.map((r) => (
                <Cell key={r.model} fill={color} />
              ))}
              <LabelList
                dataKey="units"
                position="right"
                style={{ fontSize: 11, fontWeight: 700, fill: "#334155", fontVariantNumeric: "tabular-nums" }}
              />
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
      {rows.length > top.length && (
        <p className="mt-2 text-center text-[11px] text-slate-400">
          Showing the top {top.length} of {rows.length} models — the rest are in the table below.
        </p>
      )}
    </div>
  );
}

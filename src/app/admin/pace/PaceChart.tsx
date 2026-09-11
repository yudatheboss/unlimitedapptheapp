"use client";

import {
  Bar, BarChart, CartesianGrid, LabelList, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from "recharts";
import { PANE_CHART, TOOLTIP_SHADOW } from "../chart-ink";

export interface PaceBar {
  name: string;
  minutes: number;
  units: number;
  samples: number;
}

/**
 * Minutes between machines, per person. Shorter is faster, which is the one
 * thing a bar chart of durations gets wrong by default — so the axis is
 * labelled and the tooltip spells it out rather than relying on the reader to
 * invert it in their head.
 */
export default function PaceChart({ rows, color }: { rows: PaceBar[]; color: string }) {
  if (rows.length === 0) {
    return (
      <div className="py-6 text-center text-sm text-slate-500">
        Nobody did this work in this period.
      </div>
    );
  }
  const height = Math.max(120, rows.length * 34 + 30);
  return (
    <div style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={rows} layout="vertical" /* `right` is the gutter the value labels are printed into. */
          margin={{ top: 0, right: 54, bottom: 0, left: 8 }} barSize={16}>
          <CartesianGrid horizontal={false} stroke={PANE_CHART.grid} strokeWidth={1} />
          <XAxis
            type="number"
            tick={{ fontSize: 10, fill: PANE_CHART.tick }}
            axisLine={false}
            tickLine={false}
            tickFormatter={(n) => `${n}m`}
          />
          <YAxis
            type="category"
            dataKey="name"
            width={120}
            tick={{ fontSize: 11, fill: "#334155" }}
            interval={0}
            axisLine={false}
            tickLine={false}
          />
          <Tooltip
            cursor={{ fill: "rgba(15,23,42,0.04)" }}
            formatter={(v: unknown, _k, p) => {
              const row = (p?.payload ?? {}) as PaceBar;
              return [`${Number(v).toFixed(1)} min between machines · ${row.units} done`, "Pace"];
            }}
            contentStyle={{
              background: PANE_CHART.surface,
              border: `1px solid ${PANE_CHART.edge}`,
              borderRadius: 10,
              fontSize: 12,
              boxShadow: TOOLTIP_SHADOW,
            }}
          />
          {/* The bar carries its own figure, in the unit the axis is in. A
              duration chart is the one people misread — shorter is better — so
              the number has to be next to the bar, not only in a tooltip
              nobody on a wall screen can open. */}
          <Bar dataKey="minutes" fill={color} stroke={PANE_CHART.surface} strokeWidth={1} isAnimationActive={false} radius={[0, 3, 3, 0]}>
            <LabelList
              dataKey="minutes"
              position="right"
              formatter={(v: unknown) => `${Number(v).toFixed(1)}m`}
              style={{ fontSize: 11, fontWeight: 700, fill: "#334155", fontVariantNumeric: "tabular-nums" }}
            />
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

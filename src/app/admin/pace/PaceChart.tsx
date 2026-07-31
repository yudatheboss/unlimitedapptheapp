"use client";

import {
  Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from "recharts";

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
      <div className="py-6 text-center text-sm text-slate-400">
        Nobody did this work in this period.
      </div>
    );
  }
  const height = Math.max(120, rows.length * 34 + 30);
  return (
    <div style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={rows} layout="vertical" margin={{ top: 0, right: 30, bottom: 0, left: 8 }} barSize={16}>
          <CartesianGrid horizontal={false} stroke="#e1e0d9" strokeWidth={1} />
          <XAxis
            type="number"
            tick={{ fontSize: 10, fill: "#898781" }}
            axisLine={false}
            tickLine={false}
            tickFormatter={(n) => `${n}m`}
          />
          <YAxis
            type="category"
            dataKey="name"
            width={120}
            tick={{ fontSize: 11, fill: "#4b5563" }}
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
              background: "#ffffff",
              border: "1px solid rgba(11,11,11,0.10)",
              borderRadius: 8,
              fontSize: 12,
              boxShadow: "0 4px 12px rgba(0,0,0,0.08)",
            }}
          />
          <Bar dataKey="minutes" fill={color} stroke="#ffffff" strokeWidth={1} isAnimationActive={false} radius={[0, 3, 3, 0]} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

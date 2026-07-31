"use client";

import {
  Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from "recharts";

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
    return <div className="py-8 text-center text-sm text-slate-400">Nothing in this period.</div>;
  }
  // Long lists become unreadable as bars, so the tail is left to the table
  // underneath rather than squeezed into 2px slivers.
  const top = rows.slice(0, 15);
  const height = Math.max(140, top.length * 34 + 30);

  return (
    <div>
      <div style={{ height }}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={top} layout="vertical" margin={{ top: 0, right: 28, bottom: 0, left: 8 }} barSize={16}>
            <CartesianGrid horizontal={false} stroke="#e1e0d9" strokeWidth={1} />
            <XAxis type="number" tick={{ fontSize: 10, fill: "#898781" }} axisLine={false} tickLine={false} allowDecimals={false} />
            <YAxis
              type="category"
              dataKey="name"
              width={150}
              tick={{ fontSize: 11, fill: "#4b5563" }}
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
                background: "#ffffff",
                border: "1px solid rgba(11,11,11,0.10)",
                borderRadius: 8,
                fontSize: 12,
                boxShadow: "0 4px 12px rgba(0,0,0,0.08)",
              }}
            />
            <Bar dataKey="units" fill={color} stroke="#ffffff" strokeWidth={1} isAnimationActive={false} radius={[0, 3, 3, 0]}>
              {top.map((r) => (
                <Cell key={r.model} fill={color} />
              ))}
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

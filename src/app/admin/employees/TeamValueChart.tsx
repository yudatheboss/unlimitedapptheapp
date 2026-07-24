"use client";

import {
  ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid,
} from "recharts";

export interface ValueRow {
  employeeId: number;
  name: string;
  cleaned: number;
  tested: number;
  newBox: number;
  total: number;
}

/**
 * Cleaning is the headline the boss asked for, so it leads and gets the biggest
 * color; testing and new-in-box stack behind it. Fulfillment is deliberately
 * absent — that value is the sale, shown on the money side, not here. Colors
 * match the per-employee timeline so a job reads the same everywhere.
 */
const SERIES = [
  { key: "cleaned", label: "Cleaned", color: "#1baf7a" },
  { key: "tested", label: "Tested / repaired", color: "#2a78d6" },
  { key: "newBox", label: "New in box", color: "#4a3aa7" },
] as const;

const usd0 = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });

/** Axis tick: name on top, that person's total value in small mono underneath. */
function NameTick({ x, y, payload, totals }: { x?: number; y?: number; payload?: { value?: string }; totals: Map<string, number> }) {
  const name = String(payload?.value ?? "");
  return (
    <text x={x} y={y} textAnchor="end" fill="#52514e" fontSize={12}>
      <tspan x={x} dy="-1">{name}</tspan>
      <tspan x={x} dy="12" fontSize={9} fill="#898781" fontFamily="ui-monospace, SFMono-Regular, monospace">
        {usd0(totals.get(name) ?? 0)}
      </tspan>
    </text>
  );
}

/** Horizontal stacked bar per person — retail value of product they processed. */
export default function TeamValueChart({ rows }: { rows: ValueRow[] }) {
  if (rows.length === 0) {
    return <div className="py-8 text-center text-sm text-slate-400">No processing work recorded yet.</div>;
  }
  const totals = new Map(rows.map((r) => [r.name, r.total]));
  const data = rows.map((r) => ({
    name: r.name, cleaned: r.cleaned, tested: r.tested, newBox: r.newBox,
  }));
  const height = Math.max(140, rows.length * 44 + 40);

  return (
    <div>
      <div style={{ height }}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} layout="vertical" margin={{ top: 0, right: 16, bottom: 0, left: 8 }} barSize={18}>
            <CartesianGrid horizontal={false} stroke="#e1e0d9" strokeWidth={1} />
            <XAxis
              type="number"
              tick={{ fontSize: 10, fill: "#898781" }}
              axisLine={false}
              tickLine={false}
              tickFormatter={(n) => usd0(Number(n))}
            />
            <YAxis
              type="category"
              dataKey="name"
              width={132}
              tick={<NameTick totals={totals} />}
              interval={0}
              axisLine={false}
              tickLine={false}
            />
            <Tooltip
              cursor={{ fill: "rgba(15,23,42,0.04)" }}
              formatter={(v, key) => [usd0(Number(v)), SERIES.find((s) => s.key === key)?.label ?? String(key)]}
              contentStyle={{
                background: "#ffffff",
                border: "1px solid rgba(11,11,11,0.10)",
                borderRadius: 8,
                fontSize: 12,
                boxShadow: "0 4px 12px rgba(0,0,0,0.08)",
              }}
            />
            {SERIES.map((s) => (
              <Bar
                key={s.key}
                dataKey={s.key}
                name={s.label}
                stackId="a"
                fill={s.color}
                stroke="#ffffff"
                strokeWidth={1}
                // Full size immediately: the grow-from-zero animation runs on
                // frames a backgrounded tab may never grant, hiding the bars.
                isAnimationActive={false}
              />
            ))}
          </BarChart>
        </ResponsiveContainer>
      </div>
      <div className="mt-2 flex flex-wrap justify-center gap-x-4 gap-y-1">
        {SERIES.map((s) => (
          <span key={s.key} className="inline-flex items-center gap-1.5 text-xs text-slate-600">
            <span className="h-2 w-2 rounded-full" style={{ background: s.color }} />
            {s.label}
          </span>
        ))}
      </div>
    </div>
  );
}

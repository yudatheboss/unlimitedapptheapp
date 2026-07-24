"use client";

import {
  ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid,
} from "recharts";

export interface ValueRow {
  employeeId: number;
  name: string;
  tested: number;
  cleaned: number;
  newBox: number;
  shipped: number;
  other: number;
  total: number;
}

/**
 * Same order and colors as each person's scan timeline, so a job reads the same
 * everywhere. Cleaning leads because that's the station the boss watches; the
 * stack's total is that person's "value produced" for the window — it ties out
 * to their own page exactly. Shipped is included for that reason: leaving it out
 * would make the bar disagree with the number on the page it links to.
 */
const SERIES = [
  { key: "cleaned", label: "Cleaned", color: "#1baf7a" },
  { key: "tested", label: "Tested / repaired", color: "#2a78d6" },
  { key: "newBox", label: "New in box", color: "#4a3aa7" },
  { key: "shipped", label: "Shipped", color: "#eda100" },
  { key: "other", label: "Other", color: "#94a3b8" },
] as const;

const usd0 = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });

/**
 * Name on top, that person's total underneath — and the whole tick is a link to
 * their page, so the boss can jump from the bar straight to the detail. An SVG
 * <a> is used because the tick renders inside the chart's SVG; a plain anchor
 * navigates fine.
 */
function NameTick({
  x, y, payload, meta,
}: {
  x?: number; y?: number; payload?: { value?: string };
  meta: Map<string, { id: number; total: number }>;
}) {
  const name = String(payload?.value ?? "");
  const m = meta.get(name);
  return (
    <a href={m ? `/admin/employees/${m.id}` : undefined} style={{ cursor: "pointer" }}>
      <text x={x} y={y} textAnchor="end" fill="#0369a1" fontSize={12} style={{ textDecoration: "underline" }}>
        <tspan x={x} dy="-1">{name}</tspan>
        <tspan x={x} dy="12" fontSize={9} fill="#898781" fontFamily="ui-monospace, SFMono-Regular, monospace" style={{ textDecoration: "none" }}>
          {usd0(m?.total ?? 0)}
        </tspan>
      </text>
    </a>
  );
}

/** Horizontal stacked bar per person — value produced in the chosen window. */
export default function TeamValueChart({ rows }: { rows: ValueRow[] }) {
  const active = rows.filter((r) => r.total > 0);
  if (active.length === 0) {
    return <div className="py-8 text-center text-sm text-slate-400">No work recorded in this period.</div>;
  }
  const meta = new Map(active.map((r) => [r.name, { id: r.employeeId, total: r.total }]));
  const data = active.map((r) => ({
    name: r.name, cleaned: r.cleaned, tested: r.tested, newBox: r.newBox, shipped: r.shipped, other: r.other,
  }));
  // Drop any series that's zero across everyone, so the legend stays honest.
  const series = SERIES.filter((s) => active.some((r) => (r[s.key] as number) > 0));
  const height = Math.max(140, active.length * 44 + 40);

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
              tick={<NameTick meta={meta} />}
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
            {series.map((s) => (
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
        {series.map((s) => (
          <span key={s.key} className="inline-flex items-center gap-1.5 text-xs text-slate-600">
            <span className="h-2 w-2 rounded-full" style={{ background: s.color }} />
            {s.label}
          </span>
        ))}
      </div>
    </div>
  );
}

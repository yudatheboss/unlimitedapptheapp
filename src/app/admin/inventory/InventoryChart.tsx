"use client";

import {
  ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid,
} from "recharts";

export interface ModelRow {
  itemName: string;
  model: string;
  counts: Record<string, number>;
}

/**
 * Pipeline order, left → right — in-building states only. A fulfilled, sold,
 * or trashed machine is not inventory, so it has no bar here (it lives in the
 * "Left the building" tiles). NEW is drawn like CLEANED: ready to sell —
 * omitting it hid every new-in-box unit from the graph.
 * Colors are validated categorical slots.
 */
const STATE_SERIES = [
  { key: "UNPROCESSED", label: "Unprocessed", color: "#eda100" },
  { key: "REPAIRED", label: "Repaired", color: "#2a78d6" },
  { key: "CLEANED", label: "Cleaned", color: "#1baf7a" },
  { key: "NEW", label: "New in box", color: "#4a3aa7" },
] as const;

/** Axis tick: item name with its model number in small mono underneath. */
function NameTick({ x, y, payload }: { x?: number; y?: number; payload?: { value?: string } }) {
  const [name, model] = String(payload?.value ?? "").split("\n");
  return (
    <text x={x} y={y} textAnchor="end" fill="#52514e" fontSize={12}>
      <tspan x={x} dy="-1">{name}</tspan>
      <tspan x={x} dy="12" fontSize={9} fill="#898781" fontFamily="ui-monospace, SFMono-Regular, monospace">
        {model}
      </tspan>
    </text>
  );
}

/** Horizontal stacked bar per model — where every machine sits in the pipeline. */
export default function InventoryChart({
  rows,
  states,
}: {
  rows: ModelRow[];
  states: readonly string[];
}) {
  const series = STATE_SERIES.filter((s) => states.includes(s.key));
  const data = rows.map((r) => {
    const d: Record<string, string | number> = { name: `${r.itemName}\n${r.model}` };
    for (const s of series) d[s.key] = r.counts[s.key] ?? 0;
    return d;
  });
  const height = Math.max(120, rows.length * 44 + 40);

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
              allowDecimals={false}
            />
            <YAxis
              type="category"
              dataKey="name"
              width={132}
              tick={<NameTick />}
              interval={0}
              axisLine={false}
              tickLine={false}
            />
            <Tooltip
              cursor={{ fill: "rgba(15,23,42,0.04)" }}
              labelFormatter={(l) => String(l).replace("\n", " · ")}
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
                // Draw at full size immediately. The grow-from-zero entry
                // animation runs on animation frames, which throttled or
                // backgrounded tabs may never grant — leaving invisible bars.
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

"use client";

import {
  ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid,
} from "recharts";

export interface ModelRow {
  itemName: string;
  model: string;
  counts: Record<string, number>;
  avgPrice: number;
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

const usd0 = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });

/**
 * Name on top, then both measures underneath — "$7,000 · 350 units". The bar
 * length answers one question (where is the money / where is the volume) and
 * the subtitle answers the other, so no toggle is needed just to read a number.
 */
function NameTick({
  x, y, payload, meta, showMoney,
}: {
  x?: number; y?: number; payload?: { value?: string };
  meta: Map<string, { value: number; units: number }>;
  showMoney: boolean;
}) {
  const name = String(payload?.value ?? "");
  const m = meta.get(name);
  const sub = m
    ? showMoney
      ? `${usd0(m.value)} · ${m.units}`
      : `${m.units} units`
    : "";
  return (
    <text x={x} y={y} textAnchor="end" fill="#52514e" fontSize={12}>
      <tspan x={x} dy="-1">{name.length > 26 ? name.slice(0, 25) + "…" : name}</tspan>
      <tspan x={x} dy="12" fontSize={9} fill="#898781" fontFamily="ui-monospace, SFMono-Regular, monospace">
        {sub}
      </tspan>
    </text>
  );
}

/**
 * Horizontal stacked bar per model — where every machine sits in the pipeline.
 * `measure` sizes the bars by dollars or by unit count; the stack always shows
 * the pipeline split either way.
 */
export default function InventoryChart({
  rows,
  states,
  measure = "value",
  showMoney = true,
}: {
  rows: ModelRow[];
  states: readonly string[];
  measure?: "value" | "qty";
  showMoney?: boolean;
}) {
  // Managers never see money, so the value measure isn't available to them.
  const m: "value" | "qty" = showMoney ? measure : "qty";
  const series = STATE_SERIES.filter((s) => states.includes(s.key));
  const meta = new Map<string, { value: number; units: number }>();
  const data = rows.map((r) => {
    const d: Record<string, string | number> = { name: `${r.itemName}​${r.model}` };
    let units = 0;
    let value = 0;
    for (const s of series) {
      const n = r.counts[s.key] ?? 0;
      d[s.key] = m === "value" ? n * r.avgPrice : n;
      units += n;
      value += n * r.avgPrice;
    }
    meta.set(String(d.name), { value, units });
    return d;
  });
  const height = Math.max(140, rows.length * 44 + 40);
  const fmt = (n: number) => (m === "value" ? usd0(n) : String(n));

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
              tickFormatter={(n) => fmt(Number(n))}
            />
            <YAxis
              type="category"
              dataKey="name"
              width={190}
              tick={<NameTick meta={meta} showMoney={showMoney} />}
              interval={0}
              axisLine={false}
              tickLine={false}
            />
            <Tooltip
              cursor={{ fill: "rgba(15,23,42,0.04)" }}
              labelFormatter={(l) => String(l).replace("​", " · ")}
              formatter={(v, key) => [fmt(Number(v)), STATE_SERIES.find((s) => s.key === key)?.label ?? String(key)]}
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

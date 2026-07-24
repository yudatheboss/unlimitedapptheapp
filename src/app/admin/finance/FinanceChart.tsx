"use client";

import {
  ResponsiveContainer, ComposedChart, Bar, Line, Cell, XAxis, YAxis, Tooltip, CartesianGrid,
} from "recharts";
import type { FinanceDayRow } from "@/lib/metrics";

const UP = "#1baf7a";
const DOWN = "#e34948";
const RUNNING = "#2a78d6";

const fmt$ = (v: number) =>
  v.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });

/**
 * The finance hero: one bar per day for that day's profit (green up, red down),
 * and a running-total line climbing (or falling) across the period on its own
 * right-hand scale. Same daily rows as the ledger, so the two always agree.
 */
export default function FinanceChart({ data }: { data: FinanceDayRow[] }) {
  let run = 0;
  const rows = data.map((d) => {
    run += d.profit;
    return { label: d.label, profit: d.profit, running: run };
  });

  const axis = { tick: { fontSize: 11, fill: "#898781" }, axisLine: false as const, tickLine: false as const };

  return (
    <div style={{ height: 340 }}>
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={rows} margin={{ top: 8, right: 4, bottom: 0, left: -4 }} barSize={16}>
          <CartesianGrid vertical={false} stroke="#e1e0d9" strokeWidth={1} />
          <XAxis dataKey="label" {...axis} interval="preserveStartEnd" minTickGap={24} />
          <YAxis yAxisId="daily" {...axis} tickFormatter={(v) => fmt$(Number(v))} width={64} />
          <YAxis yAxisId="run" orientation="right" {...axis} tickFormatter={(v) => fmt$(Number(v))} width={64} />
          <Tooltip
            cursor={{ fill: "rgba(15,23,42,0.04)" }}
            contentStyle={{ background: "#fff", border: "1px solid rgba(11,11,11,0.10)", borderRadius: 8, fontSize: 12, boxShadow: "0 4px 12px rgba(0,0,0,0.08)" }}
            formatter={(value, name) => [fmt$(Number(value)), name === "profit" ? "That day" : "Running total"]}
          />
          <Bar yAxisId="daily" dataKey="profit" name="profit" isAnimationActive={false} radius={[2, 2, 0, 0]}>
            {rows.map((r) => (
              <Cell key={r.label} fill={r.profit >= 0 ? UP : DOWN} />
            ))}
          </Bar>
          <Line
            yAxisId="run" dataKey="running" name="running" type="monotone"
            stroke={RUNNING} strokeWidth={2.5} dot={false} isAnimationActive={false}
          />
        </ComposedChart>
      </ResponsiveContainer>
      <div className="mt-1 flex flex-wrap justify-center gap-x-5 gap-y-1 text-xs text-slate-600">
        <span className="inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-full" style={{ background: UP }} />Profit that day</span>
        <span className="inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-full" style={{ background: DOWN }} />Loss that day</span>
        <span className="inline-flex items-center gap-1.5"><span className="h-2 w-6 rounded" style={{ background: RUNNING }} />Running total</span>
      </div>
    </div>
  );
}

"use client";

import { useState } from "react";
import {
  ResponsiveContainer, ComposedChart, Bar, Line, Cell, XAxis, YAxis, Tooltip, CartesianGrid,
} from "recharts";
import type { FinanceDayRow } from "@/lib/metrics";

/** Ledger-line colors — validated categorical slots, one per money stream. */
const C = {
  revenue: "#1baf7a",
  profit_up: "#1baf7a",
  profit_down: "#e34948",
  costs: "#e34948",
  fees: "#e87ba4",
  shipping: "#eda100",
  payroll: "#2a78d6",
  expenses: "#4a3aa7",
};

type View = "flow" | "profit" | "costs";

const VIEWS: { key: View; label: string }[] = [
  { key: "flow", label: "In vs out" },
  { key: "profit", label: "Profit" },
  { key: "costs", label: "Cost breakdown" },
];

const fmt$ = (v: number) =>
  v.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });

/**
 * The finance page's one graph. Same daily rows as the ledger, three lenses:
 * money in vs money out, profit per day, and what the costs are made of.
 */
export default function FinanceChart({ data }: { data: FinanceDayRow[] }) {
  const [view, setView] = useState<View>("flow");

  const rows = data.map((d) => ({
    ...d,
    costs: d.fees + d.shipping + d.payroll + d.expenses,
  }));

  const axis = {
    tick: { fontSize: 10, fill: "#898781" },
    axisLine: false as const,
    tickLine: false as const,
  };
  const tooltipStyle = {
    background: "#ffffff",
    border: "1px solid rgba(11,11,11,0.10)",
    borderRadius: 8,
    fontSize: 12,
    boxShadow: "0 4px 12px rgba(0,0,0,0.08)",
  };

  return (
    <div>
      <div className="mb-3 inline-flex rounded-lg border border-slate-300 bg-white p-0.5 text-sm">
        {VIEWS.map((v) => (
          <button
            key={v.key}
            onClick={() => setView(v.key)}
            className={`rounded-md px-3 py-1.5 font-medium ${
              view === v.key ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-100"
            }`}
          >
            {v.label}
          </button>
        ))}
      </div>

      <div style={{ height: 260 }}>
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={rows} margin={{ top: 6, right: 8, bottom: 0, left: -4 }} barSize={14}>
            <CartesianGrid vertical={false} stroke="#e1e0d9" strokeWidth={1} />
            <XAxis dataKey="label" {...axis} interval="preserveStartEnd" />
            <YAxis {...axis} tickFormatter={(v) => fmt$(Number(v))} width={64} />
            <Tooltip
              cursor={{ fill: "rgba(15,23,42,0.04)" }}
              contentStyle={tooltipStyle}
              formatter={(value, name) => [fmt$(Number(value)), String(name)]}
            />

            {view === "flow" && [
              <Bar key="r" dataKey="revenue" name="Money in" fill={C.revenue} isAnimationActive={false} />,
              <Bar key="c" dataKey="costs" name="Money out" fill={C.costs} isAnimationActive={false} />,
            ]}

            {view === "profit" && (
              <Bar dataKey="profit" name="Profit" isAnimationActive={false}>
                {rows.map((r) => (
                  <Cell key={r.day} fill={r.profit >= 0 ? C.profit_up : C.profit_down} />
                ))}
              </Bar>
            )}

            {view === "costs" && [
              <Bar key="f" dataKey="fees" name="Platform fees" stackId="c" fill={C.fees} isAnimationActive={false} />,
              <Bar key="s" dataKey="shipping" name="Shipping" stackId="c" fill={C.shipping} isAnimationActive={false} />,
              <Bar key="p" dataKey="payroll" name="Payroll" stackId="c" fill={C.payroll} isAnimationActive={false} />,
              <Bar key="e" dataKey="expenses" name="Expenses" stackId="c" fill={C.expenses} isAnimationActive={false} />,
              <Line
                key="rl" dataKey="revenue" name="Revenue" type="monotone"
                stroke={C.revenue} strokeWidth={2} dot={false} isAnimationActive={false}
              />,
            ]}
          </ComposedChart>
        </ResponsiveContainer>
      </div>

      <div className="mt-2 flex flex-wrap justify-center gap-x-4 gap-y-1 text-xs text-slate-600">
        {view === "flow" && [
          <LegendDot key="1" color={C.revenue} label="Money in (revenue)" />,
          <LegendDot key="2" color={C.costs} label="Money out (fees + shipping + payroll + expenses)" />,
        ]}
        {view === "profit" && [
          <LegendDot key="1" color={C.profit_up} label="Made money" />,
          <LegendDot key="2" color={C.profit_down} label="Lost money" />,
        ]}
        {view === "costs" && [
          <LegendDot key="1" color={C.fees} label="Platform fees" />,
          <LegendDot key="2" color={C.shipping} label="Shipping" />,
          <LegendDot key="3" color={C.payroll} label="Payroll" />,
          <LegendDot key="4" color={C.expenses} label="Expenses" />,
          <LegendDot key="5" color={C.revenue} label="Revenue line" />,
        ]}
      </div>
    </div>
  );
}

function LegendDot({ color, label }: { color: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className="h-2 w-2 rounded-full" style={{ background: color }} />
      {label}
    </span>
  );
}

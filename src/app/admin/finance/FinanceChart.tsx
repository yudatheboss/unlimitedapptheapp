"use client";

import {
  ResponsiveContainer, ComposedChart, Bar, Line, XAxis, YAxis, Tooltip, CartesianGrid,
} from "recharts";

export interface MoneyDay {
  label: string;
  revenue: number;
  expenses: number;
}

const REVENUE = "#1baf7a";
const EXPENSES = "#e34948";
const NET = "#2a78d6";

/** Revenue vs expenses per day, with the running net line on the same scale. */
export default function FinanceChart({ data }: { data: MoneyDay[] }) {
  const rows = data.map((d) => ({ ...d, net: d.revenue - d.expenses }));

  return (
    <div>
      <div style={{ height: 240 }}>
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={rows} margin={{ top: 6, right: 8, bottom: 0, left: -8 }} barSize={14}>
            <CartesianGrid vertical={false} stroke="#e1e0d9" strokeWidth={1} />
            <XAxis
              dataKey="label"
              tick={{ fontSize: 10, fill: "#898781" }}
              axisLine={false}
              tickLine={false}
              interval="preserveStartEnd"
            />
            <YAxis
              tick={{ fontSize: 10, fill: "#898781" }}
              tickFormatter={(v) => `$${Number(v).toLocaleString()}`}
              axisLine={false}
              tickLine={false}
              width={64}
            />
            <Tooltip
              cursor={{ fill: "rgba(15,23,42,0.04)" }}
              formatter={(v, n) => [`$${Number(v).toLocaleString()}`, String(n)]}
              contentStyle={{
                background: "#ffffff",
                border: "1px solid rgba(11,11,11,0.10)",
                borderRadius: 8,
                fontSize: 12,
                boxShadow: "0 4px 12px rgba(0,0,0,0.08)",
              }}
            />
            <Bar dataKey="revenue" name="Revenue" fill={REVENUE} stroke="#ffffff" strokeWidth={1} />
            <Bar dataKey="expenses" name="Expenses" fill={EXPENSES} stroke="#ffffff" strokeWidth={1} />
            <Line type="monotone" dataKey="net" name="Net" stroke={NET} strokeWidth={2} dot={false} />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      <div className="mt-2 flex flex-wrap justify-center gap-x-4 gap-y-1">
        {[
          { label: "Revenue", color: REVENUE },
          { label: "Expenses", color: EXPENSES },
          { label: "Net", color: NET },
        ].map((s) => (
          <span key={s.label} className="inline-flex items-center gap-1.5 text-xs text-slate-600">
            <span className="h-2 w-2 rounded-full" style={{ background: s.color }} />
            {s.label}
          </span>
        ))}
      </div>
    </div>
  );
}

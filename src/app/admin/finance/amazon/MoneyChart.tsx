"use client";

import {
  Area, AreaChart, Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from "recharts";

export interface MoneyPoint {
  day: string;
  value: number;
}

/**
 * One line of the ledger, day by day.
 *
 * Money out is drawn as bars below the axis rather than as a positive line —
 * a refund is not a smaller sale, it is money leaving, and the shape should say
 * so before the reader has read the label.
 */
export default function MoneyChart({
  data,
  color,
  negative = false,
}: {
  data: MoneyPoint[];
  color: string;
  negative?: boolean;
}) {
  if (data.length === 0) {
    return <div className="py-8 text-center text-sm text-slate-400">Nothing in this period.</div>;
  }

  const money = (n: number) =>
    `${n < 0 ? "−" : ""}$${Math.abs(Math.round(n)).toLocaleString()}`;
  const label = (d: string) =>
    new Date(`${d.slice(0, 10)}T12:00:00`).toLocaleDateString(undefined, {
      month: "short",
      day: "numeric",
    });

  const common = (
    <>
      <CartesianGrid vertical={false} stroke="#e1e0d9" strokeWidth={1} />
      <XAxis
        dataKey="day"
        tickFormatter={label}
        tick={{ fontSize: 10, fill: "#898781" }}
        axisLine={false}
        tickLine={false}
        minTickGap={24}
      />
      <YAxis
        tick={{ fontSize: 10, fill: "#898781" }}
        axisLine={false}
        tickLine={false}
        width={62}
        tickFormatter={money}
      />
      <Tooltip
        cursor={{ fill: "rgba(15,23,42,0.04)" }}
        formatter={(v: unknown) => [money(Number(v)), ""]}
        labelFormatter={(d: unknown) =>
          new Date(`${String(d).slice(0, 10)}T12:00:00`).toLocaleDateString(undefined, {
            weekday: "long",
            month: "short",
            day: "numeric",
          })
        }
        contentStyle={{
          background: "#ffffff",
          border: "1px solid rgba(11,11,11,0.10)",
          borderRadius: 8,
          fontSize: 12,
          boxShadow: "0 4px 12px rgba(0,0,0,0.08)",
        }}
      />
    </>
  );

  return (
    <div style={{ height: 240 }}>
      <ResponsiveContainer width="100%" height="100%">
        {negative ? (
          <BarChart data={data} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
            {common}
            <Bar dataKey="value" fill={color} isAnimationActive={false} radius={[0, 0, 2, 2]} />
          </BarChart>
        ) : (
          <AreaChart data={data} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
            <defs>
              <linearGradient id={`g-${color.replace("#", "")}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={color} stopOpacity={0.28} />
                <stop offset="100%" stopColor={color} stopOpacity={0.02} />
              </linearGradient>
            </defs>
            {common}
            <Area
              type="monotone"
              dataKey="value"
              stroke={color}
              strokeWidth={2}
              fill={`url(#g-${color.replace("#", "")})`}
              isAnimationActive={false}
            />
          </AreaChart>
        )}
      </ResponsiveContainer>
    </div>
  );
}

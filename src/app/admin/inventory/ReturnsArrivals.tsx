"use client";

import {
  ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid,
} from "recharts";

/** Machines arriving back, by hour of today — "ten came in over three hours". */
export default function ReturnsArrivals({ data }: { data: { label: string; units: number }[] }) {
  if (data.length === 0) {
    return <div className="py-6 text-center text-sm text-slate-400">Nothing has come back today.</div>;
  }
  return (
    <div style={{ height: 170 }}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 4, right: 8, bottom: 0, left: -20 }} barSize={18}>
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
            axisLine={false}
            tickLine={false}
            allowDecimals={false}
          />
          <Tooltip
            cursor={{ fill: "rgba(15,23,42,0.04)" }}
            formatter={(v) => [String(v), "Came back"]}
            contentStyle={{
              background: "#ffffff",
              border: "1px solid rgba(11,11,11,0.10)",
              borderRadius: 8,
              fontSize: 12,
              boxShadow: "0 4px 12px rgba(0,0,0,0.08)",
            }}
          />
          {/* Amber: arrivals are neither good nor bad news, just volume. */}
          <Bar dataKey="units" fill="#eda100" isAnimationActive={false} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

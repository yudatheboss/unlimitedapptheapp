"use client";

import {
  ResponsiveContainer, AreaChart, Area, BarChart, Bar, XAxis, YAxis, Tooltip,
  CartesianGrid, ReferenceDot,
} from "recharts";

export interface DayPoint {
  label: string;
  money: number;
  tested: number;
  cleaned: number;
  packed: number;
  trashed: number;
}

/** Series colors — validated categorical slots (see dataviz palette). */
export const STAGE_COLORS = {
  tested: "#2a78d6",
  cleaned: "#1baf7a",
  packed: "#4a3aa7",
  trashed: "#e34948",
} as const;

const UNITS_DARK = "#38bdf8"; // single throughput series on the dark hero surface

/**
 * Machines handled, on the dark hero panel. Deliberately units and not money —
 * the dashboard is the floor's scoreboard; money lives on Finance.
 */
export function UnitsAreaDark({ data }: { data: DayPoint[] }) {
  const points = data.map((d) => ({
    ...d,
    units: d.tested + d.cleaned + d.packed + d.trashed,
  }));
  const last = points.length ? points[points.length - 1] : null;
  return (
    <div className="h-full w-full">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={points} margin={{ top: 10, right: 12, bottom: 0, left: 0 }}>
          <defs>
            <linearGradient id="unitsWash" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={UNITS_DARK} stopOpacity={0.18} />
              <stop offset="100%" stopColor={UNITS_DARK} stopOpacity={0.02} />
            </linearGradient>
          </defs>
          <CartesianGrid vertical={false} stroke="#2c2c2a" strokeWidth={1} />
          <XAxis
            dataKey="label"
            tick={{ fontSize: 10, fill: "#898781" }}
            axisLine={false}
            tickLine={false}
            interval="preserveStartEnd"
          />
          <YAxis
            width={42}
            tickCount={3}
            tick={{ fontSize: 10, fill: "#898781" }}
            allowDecimals={false}
            axisLine={false}
            tickLine={false}
          />
          <Tooltip
            cursor={{ stroke: "#475569", strokeWidth: 1 }}
            contentStyle={{
              background: "#1e293b",
              border: "1px solid rgba(255,255,255,0.12)",
              borderRadius: 8,
              fontSize: 12,
              color: "#fff",
            }}
            labelStyle={{ color: "#94a3b8" }}
            formatter={(v) => [Number(v).toLocaleString(), "Machines handled"]}
          />
          <Area
            type="monotone"
            dataKey="units"
            stroke={UNITS_DARK}
            strokeWidth={2}
            strokeLinejoin="round"
            strokeLinecap="round"
            fill="url(#unitsWash)"
            activeDot={{ r: 4, strokeWidth: 2, stroke: "#0f172a" }}
          />
          {last && (
            <ReferenceDot
              x={last.label}
              y={last.units}
              r={4}
              fill={UNITS_DARK}
              stroke="#0f172a"
              strokeWidth={2}
            />
          )}
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

const PROCESSED_SERIES = [
  { key: "tested", name: "Tested", color: STAGE_COLORS.tested },
  { key: "cleaned", name: "Cleaned", color: STAGE_COLORS.cleaned },
  { key: "packed", name: "Fulfilled", color: STAGE_COLORS.packed },
  { key: "trashed", name: "Thrown out", color: STAGE_COLORS.trashed },
] as const;

/** Stacked daily throughput on the light card surface. */
export function ProcessedChart({ data }: { data: DayPoint[] }) {
  return (
    <div>
      <div style={{ height: 210 }}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} margin={{ top: 4, right: 8, bottom: 0, left: -16 }} barSize={16}>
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
              contentStyle={{
                background: "#ffffff",
                border: "1px solid rgba(11,11,11,0.10)",
                borderRadius: 8,
                fontSize: 12,
                boxShadow: "0 4px 12px rgba(0,0,0,0.08)",
              }}
            />
            {PROCESSED_SERIES.map((s) => (
              <Bar
                key={s.key}
                dataKey={s.key}
                name={s.name}
                stackId="a"
                fill={s.color}
                stroke="#ffffff"
                strokeWidth={1}
              />
            ))}
          </BarChart>
        </ResponsiveContainer>
      </div>
      {/* Legend: identity never rides on color alone */}
      <div className="mt-2 flex flex-wrap justify-center gap-x-4 gap-y-1">
        {PROCESSED_SERIES.map((s) => (
          <span key={s.key} className="inline-flex items-center gap-1.5 text-xs text-slate-600">
            <span className="h-2 w-2 rounded-full" style={{ background: s.color }} />
            {s.name}
          </span>
        ))}
      </div>
    </div>
  );
}

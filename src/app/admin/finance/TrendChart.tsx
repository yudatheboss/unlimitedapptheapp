"use client";

import {
  Bar, Cell, CartesianGrid, ComposedChart, Line, ReferenceLine,
  ResponsiveContainer, Tooltip, XAxis, YAxis,
} from "recharts";
import { PANE_CHART, TOOLTIP_SHADOW } from "../chart-ink";

export interface TrendPoint {
  day: string;
  value: number;
}

/**
 * One figure, day by day, with the running total drawn over it.
 *
 * The bars are what each day did; the line is where that had got you by the end
 * of it. Both are needed and they answer different questions — the bars show the
 * rhythm (weekends, a bad Tuesday), the line shows whether the month is going
 * anywhere. A single headline figure is the last point on that line, which is
 * exactly why a headline on its own tells you so little.
 *
 * Bars are coloured by sign when the figure can go either way, so a losing day
 * inside a winning month is visible without reading a single number. Lines that
 * only ever have one sign — sales, commission — keep their own colour, because
 * colouring them by sign would say nothing.
 *
 * There is no daily/cumulative toggle on purpose. A toggle would make the reader
 * hold two states in their head to compare them, when both fit on one chart.
 */
export default function TrendChart({
  data,
  colour,
  signed = false,
  height = 260,
}: {
  data: TrendPoint[];
  colour: string;
  /** True when days can be positive or negative — profit, mainly. */
  signed?: boolean;
  height?: number;
}) {
  if (data.length === 0) {
    return (
      <div className="flex items-center justify-center rounded-lg border border-dashed border-pane-edge py-12 text-sm text-slate-500">
        Nothing in this period.
      </div>
    );
  }

  let run = 0;
  const rows = data.map((d) => {
    run += d.value;
    return { ...d, total: run };
  });

  const money = (n: number) =>
    `${n < 0 ? "−" : ""}$${Math.abs(Math.round(n)).toLocaleString()}`;
  const short = (d: string) =>
    new Date(`${d.slice(0, 10)}T12:00:00`).toLocaleDateString(undefined, {
      month: "short",
      day: "numeric",
    });

  const UP = "#15803d";
  const DOWN = "#dc2626";
  const barFill = (v: number) => (signed ? (v >= 0 ? UP : DOWN) : colour);

  // Any day below zero means the axis has to show it, so draw the zero line.
  const hasNegative = rows.some((r) => r.value < 0);

  return (
    <div style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={rows} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
          <CartesianGrid vertical={false} stroke={PANE_CHART.grid} />
          <XAxis
            dataKey="day"
            tickFormatter={short}
            tick={{ fontSize: 10, fill: PANE_CHART.tick }}
            axisLine={false}
            tickLine={false}
            minTickGap={28}
          />
          <YAxis
            yAxisId="day"
            tick={{ fontSize: 10, fill: PANE_CHART.tick }}
            axisLine={false}
            tickLine={false}
            width={64}
            tickFormatter={money}
          />
          {/* The running total lives on its own scale — it is an order of
              magnitude bigger than a single day and would flatten the bars. */}
          <YAxis yAxisId="total" orientation="right" hide />
          {hasNegative && <ReferenceLine yAxisId="day" y={0} stroke="#cbd5e1" />}
          <Tooltip
            cursor={{ fill: "rgba(15,23,42,0.04)" }}
            formatter={(v: unknown, name: unknown) => [
              money(Number(v)),
              name === "total" ? "Running total" : "That day",
            ]}
            labelFormatter={(d: unknown) =>
              new Date(`${String(d).slice(0, 10)}T12:00:00`).toLocaleDateString(undefined, {
                weekday: "long",
                month: "short",
                day: "numeric",
              })
            }
            contentStyle={{
              background: PANE_CHART.surface,
              border: `1px solid ${PANE_CHART.edge}`,
              borderRadius: 10,
              fontSize: 12,
              boxShadow: TOOLTIP_SHADOW,
            }}
          />
          <Bar yAxisId="day" dataKey="value" isAnimationActive={false} radius={[2, 2, 0, 0]}>
            {rows.map((r) => (
              <Cell key={r.day} fill={barFill(r.value)} fillOpacity={0.75} />
            ))}
          </Bar>
          <Line
            yAxisId="total"
            type="monotone"
            dataKey="total"
            stroke="#0f172a"
            strokeWidth={2}
            dot={false}
            isAnimationActive={false}
          />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}

"use client";

import { useRouter } from "next/navigation";
import { STAGE_COLORS } from "@/lib/colors";
import { INK_CHART, PANE_CHART, TOOLTIP_SHADOW } from "./chart-ink";
import {
  ResponsiveContainer, AreaChart, Area, BarChart, Bar, XAxis, YAxis, Tooltip,
  CartesianGrid, ReferenceDot,
} from "recharts";

export interface DayPoint {
  /** YYYY-MM-DD when the bucket is a whole day; absent for hourly buckets. */
  day?: string;
  label: string;
  money: number;
  /** Machines QR coded. Its own bar, never inside "tested". */
  qrCoded: number;
  tested: number;
  cleaned: number;
  packed: number;
  trashed: number;
}

/* The palette lives in `@/lib/colors` so server pages can import it too. */
export { STAGE_COLORS } from "@/lib/colors";
import { machinesHandledOnDay } from "@/lib/work";

const UNITS_DARK = "#38bdf8"; // single throughput series on the dark hero surface


/**
 * Machines handled, on the dark hero panel. Deliberately units and not money —
 * the dashboard is the floor's scoreboard; money lives on Finance.
 */
export function UnitsAreaDark({ data }: { data: DayPoint[] }) {
  const points = data.map((d) => ({
    ...d,
    units: machinesHandledOnDay(d),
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
          <CartesianGrid vertical={false} stroke={INK_CHART.grid} strokeWidth={1} />
          <XAxis
            dataKey="label"
            tick={{ fontSize: 10, fill: INK_CHART.tick }}
            axisLine={false}
            tickLine={false}
            interval="preserveStartEnd"
          />
          <YAxis
            width={42}
            tickCount={3}
            tick={{ fontSize: 10, fill: INK_CHART.tick }}
            allowDecimals={false}
            axisLine={false}
            tickLine={false}
          />
          <Tooltip
            cursor={{ stroke: "#475569", strokeWidth: 1 }}
            contentStyle={{
              background: INK_CHART.tooltipBg,
              border: `1px solid ${INK_CHART.tooltipEdge}`,
              borderRadius: 10,
              fontSize: 12,
              color: "#fff",
            }}
            labelStyle={{ color: INK_CHART.tick }}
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
            activeDot={{ r: 4, strokeWidth: 2, stroke: INK_CHART.surface }}
          />
          {/* **The last point says what it is worth.** The line ends at a number
              the reader has to hover to learn, and nobody hovers a wall screen.
              The dot was already emphasised; naming it is what makes the
              emphasis useful. */}
          {last && (
            <ReferenceDot
              x={last.label}
              y={last.units}
              r={4}
              fill={UNITS_DARK}
              stroke={INK_CHART.surface}
              strokeWidth={2}
              label={{
                value: last.units.toLocaleString(),
                position: "top",
                fill: "#e2e8f0",
                fontSize: 11,
                fontWeight: 700,
              }}
            />
          )}
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

const PROCESSED_SERIES = [
  /* First, because it is the first thing that happens to a machine. */
  { key: "qrCoded", name: "QR coded", color: STAGE_COLORS.qrCoded },
  { key: "tested", name: "Tested", color: STAGE_COLORS.tested },
  { key: "cleaned", name: "Cleaned", color: STAGE_COLORS.cleaned },
  { key: "packed", name: "Fulfilled", color: STAGE_COLORS.packed },
  { key: "trashed", name: "Pulled from stock", color: STAGE_COLORS.trashed },
] as const;

/**
 * Stacked daily throughput on the light card surface.
 *
 * When the buckets are whole days, clicking one opens that day on its own —
 * the fastest way to answer "what happened on the 24th?". Hourly buckets have
 * no day to drill into, so they stay inert.
 */
export function ProcessedChart({ data, basePath }: { data: DayPoint[]; basePath?: string }) {
  const router = useRouter();
  const drillable = !!basePath && data.some((d) => d.day);
  // Recharts types the click arg loosely; the clicked row is the active payload.
  const openDay = (e: unknown) => {
    if (!drillable) return;
    const d = (e as { activePayload?: { payload?: DayPoint }[] } | undefined)
      ?.activePayload?.[0]?.payload;
    if (d?.day) router.push(`${basePath}?from=${d.day}&to=${d.day}`);
  };
  return (
    <div>
      <div style={{ height: 210 }}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart
            data={data}
            margin={{ top: 4, right: 8, bottom: 0, left: -16 }}
            barSize={16}
            onClick={openDay}
            style={drillable ? { cursor: "pointer" } : undefined}
          >
            <CartesianGrid vertical={false} stroke={PANE_CHART.grid} strokeWidth={1} />
            <XAxis
              dataKey="label"
              tick={{ fontSize: 10, fill: PANE_CHART.tick }}
              axisLine={false}
              tickLine={false}
              interval="preserveStartEnd"
            />
            <YAxis
              tick={{ fontSize: 10, fill: PANE_CHART.tick }}
              axisLine={false}
              tickLine={false}
              allowDecimals={false}
            />
            <Tooltip
              cursor={{ fill: "rgba(15,23,42,0.05)" }}
              contentStyle={{
                background: PANE_CHART.surface,
                border: `1px solid ${PANE_CHART.edge}`,
                borderRadius: 10,
                fontSize: 12,
                boxShadow: TOOLTIP_SHADOW,
              }}
            />
            {PROCESSED_SERIES.map((s) => (
              /* The hairline between stacked segments is the pane it is drawn
                 on, not white: on the blue-white card a white divider was a
                 brighter stripe than either colour it separated. */
              <Bar
                key={s.key}
                dataKey={s.key}
                name={s.name}
                stackId="a"
                fill={s.color}
                stroke={PANE_CHART.surface}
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

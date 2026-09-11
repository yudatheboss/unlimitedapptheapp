"use client";

import {
  ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid,
} from "recharts";
import { PANE_CHART, TOOLTIP_SHADOW } from "../chart-ink";

/**
 * The axis furniture came from `@/app/admin/chart-ink` on 10 Sep 2026 and stops
 * being written down here.
 *
 * Every value below used to be a warm grey typed into this file — `#e1e0d9`
 * grid, `#898781` ticks, a `#ffffff` hairline between the stacked segments —
 * from when the application's ground was an off-white. It is a blue-tinted
 * slate now, and this was the last big chart still drawing beige rules on a
 * blue-white card. A white hairline between two bars on that card reads as a
 * third, brighter stripe rather than a separator.
 *
 * The one colour that is NOT from there is `NAME_INK` below: the item name is
 * the label a person reads, not furniture, so it takes the pane's own body ink
 * rather than the tick grey.
 */
const NAME_INK = "#334155";

export interface ModelRow {
  itemName: string;
  model: string;
  /** Another model on this chart carries the same name — see NameTick. */
  sharedName?: boolean;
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

/** Invisible joiner: keeps the row key unique without showing up as text. */
const SEP = "​";
/** Roughly what fits in the axis gutter at 12px. */
const WRAP_AT = 27;

/**
 * Break a long item name across at most two lines on word boundaries, so
 * "DeLonghi La Specialista Arte Evo" reads in full instead of being chopped
 * mid-word. Only the genuinely enormous get an ellipsis.
 */
function wrapName(text: string, max = WRAP_AT, maxLines = 2): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let cur = "";
  for (const w of words) {
    const next = cur ? `${cur} ${w}` : w;
    if (next.length <= max) {
      cur = next;
    } else {
      if (cur) lines.push(cur);
      cur = w;
      if (lines.length === maxLines) break;
    }
  }
  if (lines.length < maxLines && cur) lines.push(cur);
  // Anything that still doesn't fit gets trimmed on the last line only.
  const joined = lines.join(" ");
  if (joined.length < text.length && lines.length) {
    const last = lines[lines.length - 1];
    lines[lines.length - 1] = last.length > max - 1 ? `${last.slice(0, max - 1)}…` : `${last}…`;
  }
  return lines;
}

/**
 * Item name on its own line(s), then one quiet line carrying the model number
 * and both measures — "ENV120C · $6,520 · 326". The bar length answers where
 * the money is; this line answers everything else, so nothing needs a hover.
 */
function NameTick({
  x, y, payload, meta, showMoney,
}: {
  x?: number; y?: number; payload?: { value?: string };
  meta: Map<string, { itemName: string; model: string; value: number; units: number; sharedName?: boolean }>;
  showMoney: boolean;
}) {
  const key = String(payload?.value ?? "");
  const m = meta.get(key);
  if (!m) return <text />;
  const lines = wrapName(m.itemName);
  const rest = showMoney ? ` · ${usd0(m.value)} · ${m.units}` : ` · ${m.units} units`;
  // Centre the block on the row: shift up by half the stack of lines drawn.
  const startDy = -((lines.length - 1) * 12) / 2 - 3;
  return (
    <text x={x} y={y} textAnchor="end" fill={NAME_INK} fontSize={12}>
      {lines.map((ln, i) => (
        <tspan key={i} x={x} dy={i === 0 ? startDy : 12}>{ln}</tspan>
      ))}
      {/* Four different machines are called "DeLonghi Magnifica Evo". Where the
          name repeats, the model number is the only thing telling two bars
          apart, so it stops being the faintest text on the row. */}
      <tspan x={x} dy="13" fontSize={9} fill={PANE_CHART.tick} fontFamily="ui-monospace, SFMono-Regular, monospace">
        <tspan
          fill={m.sharedName ? "#92400e" : PANE_CHART.tick}
          fontWeight={m.sharedName ? 700 : 400}
          fontSize={m.sharedName ? 10 : 9}
        >
          {m.model}
        </tspan>
        {rest}
      </tspan>
    </text>
  );
}

/**
 * **A bar is worth drawing at ten machines.**
 *
 * Owner, 10 Sep 2026: *"For the bar chart in the inventory, the ones that go
 * from left to right, there's no need to show them after ten units... we added
 * back the line items at the bottom, so if we have the line items we don't
 * need to show the bar chart. It's taking up way too much space."*
 *
 * The chart gives every model a 54px row whether it holds four hundred
 * machines or one, so a long tail of ones and twos pushed the models that
 * matter off the screen and made the page mostly whitespace. Nothing is lost
 * by dropping them: the table directly underneath lists every model in the
 * building, which is the whole reason it was put back.
 *
 * Exported because the page has to decide whether to draw the panel at all,
 * and a second copy of the number would drift.
 */
export const MIN_BAR_UNITS = 10;

/** How many machines this model holds across the stages currently shown. */
export function unitsInRow(r: ModelRow, states: readonly string[]): number {
  return STATE_SERIES.filter((s) => states.includes(s.key))
    .reduce((a, s) => a + (r.counts[s.key] ?? 0), 0);
}

/** The models big enough to be worth a row of the chart. */
export function chartableRows<T extends ModelRow>(rows: T[], states: readonly string[]): T[] {
  return rows.filter((r) => unitsInRow(r, states) >= MIN_BAR_UNITS);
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
  const meta = new Map<string, { itemName: string; model: string; value: number; units: number; sharedName?: boolean }>();
  /* Filtered here as well as at the call site: the threshold is a property of
     the chart, not of one page's decision to render it. */
  const drawn = chartableRows(rows, states);
  const data = drawn.map((r) => {
    const key = `${r.itemName}${SEP}${r.model}`;
    const d: Record<string, string | number> = { name: key };
    let units = 0;
    let value = 0;
    for (const s of series) {
      const n = r.counts[s.key] ?? 0;
      d[s.key] = m === "value" ? n * r.avgPrice : n;
      units += n;
      value += n * r.avgPrice;
    }
    meta.set(key, { itemName: r.itemName, model: r.model, value, units, sharedName: r.sharedName });
    return d;
  });
  // Rows are taller than a single line of text: a long name takes two lines
  // plus the model/measures line underneath.
  const height = Math.max(160, drawn.length * 54 + 40);
  const fmt = (n: number) => (m === "value" ? usd0(n) : String(n));

  /* Every model is under the threshold, so there is no chart to draw. The
     table below the panel still lists all of them. */
  if (drawn.length === 0) return null;

  return (
    <div>
      <div style={{ height }}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} layout="vertical" margin={{ top: 0, right: 16, bottom: 0, left: 8 }} barSize={18}>
            <CartesianGrid horizontal={false} stroke={PANE_CHART.grid} strokeWidth={1} />
            <XAxis
              type="number"
              tick={{ fontSize: 10, fill: PANE_CHART.tick }}
              axisLine={false}
              tickLine={false}
              allowDecimals={false}
              tickFormatter={(n) => fmt(Number(n))}
            />
            <YAxis
              type="category"
              dataKey="name"
              width={210}
              tick={<NameTick meta={meta} showMoney={showMoney} />}
              interval={0}
              axisLine={false}
              tickLine={false}
            />
            <Tooltip
              cursor={{ fill: "rgba(15,23,42,0.04)" }}
              labelFormatter={(l) => String(l).replace(SEP, " · ")}
              formatter={(v, key) => [fmt(Number(v)), STATE_SERIES.find((s) => s.key === key)?.label ?? String(key)]}
              contentStyle={{
                background: PANE_CHART.surface,
                border: `1px solid ${PANE_CHART.edge}`,
                borderRadius: 10,
                fontSize: 12,
                boxShadow: TOOLTIP_SHADOW,
              }}
            />
            {series.map((s) => (
              <Bar
                key={s.key}
                dataKey={s.key}
                name={s.label}
                stackId="a"
                fill={s.color}
                stroke={PANE_CHART.surface}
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
          <span key={s.key} className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600">
            <span className="h-2 w-2 rounded-full" style={{ background: s.color }} />
            {s.label}
          </span>
        ))}
      </div>
    </div>
  );
}

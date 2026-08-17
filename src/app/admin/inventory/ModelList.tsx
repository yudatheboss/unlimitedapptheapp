"use client";

import { useState } from "react";

/**
 * Every model in the building, as a picture per row.
 *
 * What this replaces: a stacked bar chart, and directly underneath it a table
 * of the same 137 models with eight number columns. The two showed the same
 * data twice, and three of the eight columns carried nothing at all:
 *
 *   - "On auction" was 0 on 137 of 137 rows
 *   - "Free to sell" was identical to "In stock" on 137 of 137 rows
 *   - "In stock" was the four stage columns added together, on every row
 *
 * 62% of the remaining cells were a zero. On the Cleaned filter it was worse:
 * Cleaned, In stock and Free to sell were the same number three times, on all
 * 41 rows — 137 137 137, then 57 57 57.
 *
 * So the row became the bar. Its length is how big the pile is (by value or by
 * count, whichever is being measured); its segments are where those machines
 * sit in the pipeline. The counts are written out in words underneath, and only
 * where they are not zero — a column of zeros is not information, it is 137
 * things to read past.
 *
 * What is gone, and why it is not a loss:
 *   - "In stock" is the big number on the right of every row.
 *   - "Free to sell" only appears when it actually differs from the total.
 *   - "On auction" only appears when it is not zero, as an amber pill.
 */

/* The four in-building colours are the ones the old chart used, because the
   legend is already in people's heads. The four "left the building" ones are
   solid versions of their StateBadge hues, for the batch page — a batch keeps
   showing its machines after they ship, are sold or are scrapped. */
const STATES = [
  { key: "UNPROCESSED", word: "not started", color: "#eda100" },
  { key: "REPAIRED", word: "to clean", color: "#2a78d6" },
  { key: "CLEANED", word: "ready to sell", color: "#1baf7a" },
  { key: "NEW", word: "new in box", color: "#4a3aa7" },
  { key: "FULFILLED", word: "shipped", color: "#7c5cd6" },
  { key: "BUYER", word: "sold to a client", color: "#d6559b" },
  { key: "TRASH", word: "scrapped", color: "#d64545" },
  { key: "VOID", word: "voided", color: "#94a3b8" },
] as const;

export type ModelListRow = {
  itemName: string;
  model: string;
  /** Whether another model on this page carries the same name. */
  sharedName: boolean;
  counts: Record<string, number>;
  inBuilding: number;
  /** Committed to a live or won auction — still here, just not sellable. */
  held?: number;
  free?: number;
  /** Already zeroed by the caller when the viewer may not see money. */
  value?: number;
};

const usd0 = (n: number) =>
  n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });

/** How many rows before it becomes a scroll instead of a glance. */
const FOLD = 15;

export default function ModelList({
  rows,
  states,
  measure = "qty",
  showMoney = true,
  stageLabel,
}: {
  rows: ModelListRow[];
  /** Which pipeline stages are in play — one only, when a stage is filtered. */
  states: readonly string[];
  measure?: "value" | "qty";
  showMoney?: boolean;
  /** Set when one stage is filtered, e.g. "ready to sell". */
  stageLabel?: string;
}) {
  const [all, setAll] = useState(false);

  const series = STATES.filter((s) => states.includes(s.key));
  /* One stage in play means every bar is a single colour and the words under it
     would just repeat the number beside it. Draw the proportion, say it once. */
  const single = series.length <= 1;
  const m: "value" | "qty" = showMoney ? measure : "qty";
  const sizeOf = (r: ModelListRow) => (m === "value" ? (r.value ?? 0) : r.inBuilding);
  const max = Math.max(1, ...rows.map(sizeOf));

  const shown = all ? rows : rows.slice(0, FOLD);
  const hidden = rows.length - shown.length;

  return (
    <div>
      <ul className="flex flex-col">
        {shown.map((r) => {
          /* Two proportions, and they do different jobs. The track's width says
             how this model compares with the biggest one on the page; the
             segments inside say where its own machines are. Sizing the segments
             against the page maximum instead would make small models invisible
             rather than small. */
          const width = Math.max(1.5, (sizeOf(r) / max) * 100);
          return (
            <li
              key={`${r.model}|${r.itemName}`}
              className="flex items-start gap-4 border-b border-slate-100 py-2.5 last:border-0"
            >
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-baseline gap-x-2">
                  <span className="text-sm font-medium text-slate-900">{r.itemName}</span>
                  {/* Four machines are called "DeLonghi Magnifica Evo". Where a
                      name is shared the model number is the row, so it stops
                      being small grey type under it. */}
                  <span
                    className={
                      r.sharedName
                        ? "rounded bg-amber-100 px-1.5 py-0.5 font-mono text-[11px] font-bold text-amber-900"
                        : "font-mono text-[11px] text-slate-400"
                    }
                  >
                    {r.model}
                  </span>
                  {(r.held ?? 0) > 0 && (
                    <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-amber-900">
                      {r.held} on auction
                    </span>
                  )}
                </div>

                <div className="mt-1.5 h-2.5 w-full overflow-hidden rounded-full bg-slate-100">
                  <div className="flex h-full overflow-hidden rounded-full" style={{ width: `${width}%` }}>
                    {series.map((s) => {
                      const n = r.counts[s.key] ?? 0;
                      if (n === 0) return null;
                      return (
                        <div
                          key={s.key}
                          title={`${n} ${s.word}`}
                          style={{ background: s.color, flexGrow: n, flexBasis: 0 }}
                        />
                      );
                    })}
                  </div>
                </div>

                {!single && (
                  <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px]">
                    {series.map((s) => {
                      const n = r.counts[s.key] ?? 0;
                      /* 62% of these were zeros. A zero is not news. */
                      if (n === 0) return null;
                      const ready = s.key === "CLEANED" || s.key === "NEW";
                      return (
                        <span key={s.key} className={ready ? "font-semibold text-emerald-700" : "text-slate-500"}>
                          <span className="tabular-nums">{n}</span> {s.word}
                        </span>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="shrink-0 text-right">
                <div className="text-lg font-bold leading-none tabular-nums text-slate-900">{r.inBuilding}</div>
                {/* Only when it actually differs. It was identical on every
                    single row, which is why it was a column worth deleting. */}
                {r.free !== undefined && r.free !== r.inBuilding && (
                  <div className="text-[11px] font-semibold text-sky-800">{r.free} free</div>
                )}
                {showMoney && (r.value ?? 0) > 0 && (
                  <div className="mt-0.5 text-xs font-semibold text-emerald-700 tabular-nums">{usd0(r.value ?? 0)}</div>
                )}
              </div>
            </li>
          );
        })}
      </ul>

      {hidden > 0 && (
        <button
          onClick={() => setAll(true)}
          className="mt-3 w-full rounded-lg border border-slate-300 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50"
        >
          Show all {rows.length} models ({hidden} more)
        </button>
      )}
      {all && rows.length > FOLD && (
        <button
          onClick={() => setAll(false)}
          className="mt-3 w-full rounded-lg border border-slate-200 py-2 text-xs font-medium text-slate-500 hover:bg-slate-50"
        >
          Show fewer
        </button>
      )}

      {!single && (
        <div className="mt-3 flex flex-wrap justify-center gap-x-4 gap-y-1">
          {series.map((s) => (
            <span key={s.key} className="inline-flex items-center gap-1.5 text-[11px] text-slate-500">
              <span className="h-2 w-2 rounded-full" style={{ background: s.color }} />
              {s.word}
            </span>
          ))}
        </div>
      )}
      {single && stageLabel && (
        <p className="mt-3 text-center text-[11px] text-slate-400">
          {m === "value"
            ? /* Say which number the bar encodes. It is value, while the number
                 beside it is a count — so a pile of 211 cheap machines draws a
                 shorter bar than 57 dear ones, which reads as a mistake unless
                 the page says plainly that it isn't. */
              `Bar length is what this model's ${stageLabel} stock is worth, against the most valuable. The number is how many.`
            : `Bar length is how this model's pile of ${stageLabel} compares with the biggest.`}
        </p>
      )}
    </div>
  );
}

"use client";

import { useState } from "react";
import { setModelPriceAction } from "./actions";

/**
 * One model's price, shown as text until you say otherwise.
 *
 * **Not an open input.** A row of live boxes across three hundred models is a
 * row of three hundred chances to nudge a number with a stray keystroke and not
 * notice. This reads as text; the pencil turns exactly one of them into a field,
 * and Escape puts it back.
 *
 * There is one price per model on purpose. The catalog used to carry five —
 * `avg_price`, `price_single`, `price_ebay`, `price_new`, `price_amazon` — of
 * which four were set on a handful of rows and none agreed on what they meant.
 * This is what a machine is worth to us, and that is the whole definition.
 */
export default function ModelPrice({
  model,
  price,
  units,
  editable,
}: {
  model: string;
  price: number | null;
  units: number;
  editable: boolean;
}) {
  const [open, setOpen] = useState(false);
  const has = Number(price ?? 0) > 0;
  const shown = has
    ? `$${Number(price).toLocaleString("en-US", { maximumFractionDigits: 0 })}`
    : "—";

  if (!editable) {
    return <span className={has ? "font-semibold" : "text-slate-300"}>{shown}</span>;
  }

  if (!open) {
    return (
      <button
        onClick={() => setOpen(true)}
        title={`Set the price for ${model}`}
        className={`press group inline-flex items-center gap-1.5 rounded-md px-1.5 py-0.5 tabular-nums hover:bg-sky-50 ${
          has ? "font-semibold text-slate-900" : "text-slate-300"
        }`}
      >
        {shown}
        <span className="text-[10px] opacity-0 transition group-hover:opacity-60">✎</span>
        {/* The value at stake, so it is obvious which blanks are worth filling. */}
        {!has && units > 0 && (
          <span className="rounded bg-amber-100 px-1 text-[10px] font-semibold text-amber-800">
            {units}
          </span>
        )}
      </button>
    );
  }

  return (
    <form action={setModelPriceAction} className="flex items-center gap-1">
      <input type="hidden" name="model_number" value={model} />
      <span className="text-slate-400">$</span>
      <input
        name="price"
        type="number"
        min="0"
        step="1"
        autoFocus
        defaultValue={has ? String(Math.round(Number(price))) : ""}
        onKeyDown={(e) => { if (e.key === "Escape") setOpen(false); }}
        className="w-20 rounded-md border border-indigo-300 px-1.5 py-0.5 text-right text-sm tabular-nums outline-none focus:ring-2 focus:ring-indigo-100"
      />
      <button className="press rounded-md bg-slate-900 px-2 py-0.5 text-[11px] font-semibold text-white hover:bg-slate-700">
        Save
      </button>
      <button type="button" onClick={() => setOpen(false)} className="press rounded px-1 text-[11px] text-slate-400 hover:text-slate-600">
        Cancel
      </button>
    </form>
  );
}

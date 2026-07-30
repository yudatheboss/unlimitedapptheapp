"use client";

import { useState } from "react";
import { money2 } from "@/lib/format";
import { setDayPriceAction, clearDayPriceAction } from "./actions";

interface Props {
  day: string;
  model: string;
  itemName: string;
  upc: string | null;
  units: number;
  price: number;
  /** What the day's sales of this model actually summed to. */
  total: number;
  mixed: boolean;
  pinned: boolean;
  params: string;
  writable: boolean;
}

/**
 * One day's sales of one model. Typing a price says what that day was worth —
 * and every day after it, until another day is given a different price.
 */
export default function DayPrice({
  day,
  model,
  itemName,
  upc,
  units,
  price,
  total,
  mixed,
  pinned,
  params,
  writable,
}: Props) {
  const [value, setValue] = useState(price > 0 ? String(price) : "");
  const [open, setOpen] = useState(false);

  const p = Number(value);
  const valid = value !== "" && Number.isFinite(p) && p >= 0;
  const changed = valid && p !== price;

  return (
    <tr className="border-b border-slate-100 last:border-0">
      <td className="px-3 py-2">
        <div className="font-medium text-slate-800">{itemName}</div>
        <div className="font-mono text-[11px] text-slate-400">
          {model}
          {upc ? <span className="ml-2">UPC {upc}</span> : null}
        </div>
      </td>
      <td className="px-3 py-2 text-right tabular-nums text-slate-700">{units}</td>
      <td className="px-3 py-2 text-right">
        {mixed ? (
          <span className="text-xs text-amber-600">mixed</span>
        ) : price > 0 ? (
          <span className="tabular-nums text-slate-700">{money2(price)}</span>
        ) : (
          <span className="text-xs font-semibold text-amber-600">not priced</span>
        )}
        {pinned && (
          <span
            title="A price change starts on this day"
            className="ml-1.5 rounded bg-sky-100 px-1 text-[10px] font-semibold text-sky-700"
          >
            SET
          </span>
        )}
      </td>
      <td className="px-3 py-2 text-right tabular-nums font-semibold text-slate-800">
        {/* The real sum, not price x units. On a day whose sales straddle a
            price change, `price` is only the lowest of them, so multiplying
            understated the row and contradicted the day header directly above
            it — six at $180 and four at $260 read $1,800 against the header's
            $2,120. */}
        {money2(total)}
      </td>
      <td className="px-3 py-2 text-right">
        {!writable ? null : !open ? (
          <button
            onClick={() => setOpen(true)}
            className="text-xs font-medium text-sky-700 hover:underline"
          >
            {price > 0 ? "Change" : "Set price"}
          </button>
        ) : (
          <div className="flex flex-col items-end gap-1.5">
            <form action={setDayPriceAction} className="flex items-center gap-1.5">
              <input type="hidden" name="model" value={model} />
              <input type="hidden" name="day" value={day} />
              <input type="hidden" name="params" value={params} />
              <span className="relative">
                <span className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-xs text-slate-400">
                  $
                </span>
                <input
                  name="price"
                  type="number"
                  step="0.01"
                  min="0"
                  autoFocus
                  value={value}
                  onChange={(e) => setValue(e.target.value)}
                  className="w-24 rounded-lg border border-slate-300 py-1.5 pl-5 pr-2 text-sm tabular-nums focus:border-sky-500 focus:outline-none"
                />
              </span>
              <button
                disabled={!valid}
                className="rounded-lg bg-sky-600 px-2.5 py-1.5 text-xs font-semibold text-white disabled:opacity-40"
              >
                Save
              </button>
              <button type="button" onClick={() => setOpen(false)} className="text-xs text-slate-400">
                ✕
              </button>
            </form>
            {changed && (
              <div className="text-[11px] text-sky-700">
                {units} × {money2(p)} = {money2(p * units)} · applies from {day} onward
                {" "}(plus any earlier sales still at $0)
              </div>
            )}
            {pinned && (
              <form action={clearDayPriceAction}>
                <input type="hidden" name="model" value={model} />
                <input type="hidden" name="day" value={day} />
                <input type="hidden" name="params" value={params} />
                <button className="text-[11px] text-slate-400 underline">
                  remove this price change
                </button>
              </form>
            )}
          </div>
        )}
      </td>
    </tr>
  );
}

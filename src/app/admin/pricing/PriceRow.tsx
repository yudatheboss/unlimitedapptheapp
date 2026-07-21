"use client";

import { useState } from "react";
import { money2 } from "@/lib/format";
import { inputCls, btnCls } from "@/components/ui";
import { applyPriceAction } from "./actions";

interface Props {
  model: string;
  itemName: string;
  catalogPrice: number;
  sold: number;
  unpriced: number;
  firstSale: string | null;
  lastSale: string | null;
  pricedAt: number | null;
  writable: boolean;
}

const dayOf = (iso: string | null) => (iso ? iso.slice(0, 10) : "");
const nice = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" }) : "";

/**
 * One model's sale price. Typing a number spells out exactly what will happen
 * before anything is submitted — how many past sales move, and by how much.
 */
export default function PriceRow({
  model,
  itemName,
  catalogPrice,
  sold,
  unpriced,
  firstSale,
  lastSale,
  pricedAt,
  writable,
}: Props) {
  const [price, setPrice] = useState(catalogPrice > 0 ? String(catalogPrice) : "");
  const [overwrite, setOverwrite] = useState(false);
  const [from, setFrom] = useState("");

  const p = Number(price);
  const valid = price !== "" && Number.isFinite(p) && p >= 0;

  // Without a date, blanks-only touches every unpriced sale there is.
  const dated = /^\d{4}-\d{2}-\d{2}$/.test(from);
  const affected = overwrite ? (dated ? null : 0) : dated ? null : unpriced;
  const gain = affected !== null && valid ? affected * p : null;

  return (
    <form
      action={applyPriceAction}
      className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4"
    >
      <input type="hidden" name="model" value={model} />

      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <div className="font-semibold text-slate-800">{itemName}</div>
          <div className="font-mono text-xs text-slate-400">{model}</div>
        </div>
        <div className="text-right text-xs text-slate-500">
          {sold} sold
          {firstSale && (
            <span className="text-slate-400">
              {" "}
              · {nice(firstSale)}
              {dayOf(firstSale) !== dayOf(lastSale) ? ` – ${nice(lastSale)}` : ""}
            </span>
          )}
        </div>
      </div>

      {unpriced > 0 ? (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          <span className="font-semibold">{unpriced}</span> of these sold with no price set — they
          are counting as <span className="font-semibold">$0</span> right now.
        </div>
      ) : (
        <div className="text-xs text-slate-500">
          All {sold} recorded a price{pricedAt ? ` of ${money2(pricedAt)}` : ""}.
        </div>
      )}

      {writable && (
        <>
          <div className="flex flex-wrap items-end gap-3">
            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-slate-500">Sale price per unit</span>
              <span className="relative block">
                <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-slate-400">
                  $
                </span>
                <input
                  name="price"
                  type="number"
                  step="0.01"
                  min="0"
                  required
                  value={price}
                  onChange={(e) => setPrice(e.target.value)}
                  className={`${inputCls} w-40 pl-6`}
                />
              </span>
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-slate-500">
                Apply from {overwrite ? "(required)" : "(optional)"}
              </span>
              <input
                type="date"
                name="from"
                value={from}
                onChange={(e) => setFrom(e.target.value)}
                className={`${inputCls} w-44`}
              />
            </label>
          </div>

          {valid && (
            <div className="rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-sm text-sky-900">
              {affected === 0 ? (
                <>Nothing to change in the past. {money2(p)} applies to everything sold from now on.</>
              ) : affected !== null ? (
                <>
                  <span className="font-semibold">{affected}</span> past sale
                  {affected === 1 ? "" : "s"} go from $0 to {money2(p)} each
                  {gain ? (
                    <>
                      {" "}
                      — sales up <span className="font-semibold">{money2(gain)}</span>
                    </>
                  ) : null}
                  . {money2(p)} applies from now on too.
                </>
              ) : (
                <>
                  Every sale on or after {from}
                  {overwrite ? " is set to " : " with no price is set to "}
                  {money2(p)}. Earlier sales are left alone, and {money2(p)} applies from now on.
                </>
              )}
            </div>
          )}

          <label className="flex items-start gap-2 text-xs text-slate-500">
            <input
              type="checkbox"
              name="overwrite"
              checked={overwrite}
              onChange={(e) => setOverwrite(e.target.checked)}
              className="mt-0.5 h-4 w-4 accent-red-500"
            />
            <span>
              Also change sales that <em>already</em> recorded a price. Needs a date, and rewrites
              what those sales were worth — only for fixing a genuinely wrong price.
            </span>
          </label>

          <div>
            <button className={btnCls} disabled={!valid || (overwrite && !dated)}>
              Save price
            </button>
          </div>
        </>
      )}
    </form>
  );
}

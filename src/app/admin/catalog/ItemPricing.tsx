"use client";

import { useEffect, useState } from "react";
import { money2 } from "@/lib/format";
import { setItemPricingAction } from "./actions";

type Channel = "amazon" | "ebay" | "single";

interface Props {
  model: string;
  itemName: string;
  /** The live price actually billed on a sale. */
  avgPrice: number;
  amazon: number | null;
  ebay: number | null;
  single: number | null;
  channel: Channel;
  /** Average shipping cost per unit — reporting only, same for every platform. */
  shipAvg: number | null;
  writable: boolean;
}

const LABEL: Record<Channel, string> = { amazon: "Amazon", ebay: "eBay", single: "One price" };

/**
 * One model's sale price, edited in a centered dialog so the table never
 * changes shape. The switch answers "where does this model sell?" and exactly
 * one price box follows it — the price for that place. The channels the switch
 * is not on stay saved (shown as a quiet note), so flipping loses nothing.
 */
export default function ItemPricing({
  model,
  itemName,
  avgPrice,
  amazon,
  ebay,
  single,
  channel,
  shipAvg,
  writable,
}: Props) {
  const [open, setOpen] = useState(false);
  const [ch, setCh] = useState<Channel>(channel);
  const [values, setValues] = useState<Record<Channel, string>>({ amazon: "", ebay: "", single: "" });
  const [ship, setShip] = useState("");

  const seed = (): Record<Channel, string> => ({
    amazon: amazon != null ? String(amazon) : "",
    ebay: ebay != null ? String(ebay) : "",
    // A model priced before channels existed only has avg_price — pre-fill so
    // its first edit doesn't start from blank.
    single: single != null ? String(single) : avgPrice > 0 ? String(avgPrice) : "",
  });

  // Re-seed from the freshest props on every open, so a save (which refreshes
  // the page) never leaves stale numbers behind.
  const openDialog = () => {
    setCh(channel);
    setValues(seed());
    setShip(shipAvg != null ? String(shipAvg) : "");
    setOpen(true);
  };

  useEffect(() => {
    if (!open) return;
    const h = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [open]);

  const current = values[ch];
  const n = Number(current);
  const valid = current.trim() !== "" && Number.isFinite(n) && n >= 0;

  const others = (["amazon", "ebay", "single"] as Channel[])
    .filter((c) => c !== ch && values[c].trim() !== "")
    .map((c) => `${LABEL[c]} ${money2(Number(values[c]))}`);

  return (
    <>
      {/* Collapsed: one fixed-height line, always. */}
      <div className="flex items-center gap-2 whitespace-nowrap">
        {avgPrice > 0 ? (
          <span className="font-medium tabular-nums text-slate-800">{money2(avgPrice)}</span>
        ) : (
          <span className="font-semibold text-amber-600">not priced</span>
        )}
        {avgPrice > 0 && channel !== "single" && (
          <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-slate-500">
            {LABEL[channel]}
          </span>
        )}
        {writable && (
          <button onClick={openDialog} className="text-xs font-medium text-sky-700 hover:underline">
            Edit
          </button>
        )}
      </div>

      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-slate-900/40" onClick={() => setOpen(false)} />
          <form
            action={setItemPricingAction}
            // Close just after the action dispatches; the redirect finishes on
            // its own. Closing synchronously would unmount the form before the
            // action fires.
            onSubmit={() => setTimeout(() => setOpen(false), 100)}
            className="relative w-full max-w-sm rounded-2xl bg-white p-5 shadow-xl"
          >
            <input type="hidden" name="model" value={model} />
            <input type="hidden" name="channel" value={ch} />
            <input type="hidden" name="price_amazon" value={values.amazon} />
            <input type="hidden" name="price_ebay" value={values.ebay} />
            <input type="hidden" name="price_single" value={values.single} />
            <input type="hidden" name="ship_avg" value={ship} />

            <div className="font-semibold text-slate-900">{itemName}</div>
            <div className="font-mono text-xs text-slate-400">{model}</div>

            <div className="mt-4 text-xs font-semibold uppercase tracking-wide text-slate-500">
              Where does it sell?
            </div>
            <div className="mt-1.5 grid grid-cols-3 rounded-lg border border-slate-300 bg-white p-0.5 text-sm">
              {(["amazon", "ebay", "single"] as Channel[]).map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setCh(c)}
                  className={`rounded-md py-1.5 font-medium ${
                    ch === c ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-100"
                  }`}
                >
                  {LABEL[c]}
                </button>
              ))}
            </div>

            <label className="mt-4 block">
              <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                {ch === "single" ? "Price" : `${LABEL[ch]} price`}
              </span>
              <span className="relative mt-1.5 block">
                <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400">
                  $
                </span>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  autoFocus
                  value={current}
                  onChange={(e) => setValues((v) => ({ ...v, [ch]: e.target.value }))}
                  className="w-full rounded-lg border border-slate-300 py-2.5 pl-7 pr-3 text-lg tabular-nums focus:border-sky-500 focus:outline-none"
                />
              </span>
            </label>

            {others.length > 0 && (
              <div className="mt-1.5 text-[11px] text-slate-400">Also saved — {others.join(" · ")}</div>
            )}
            {!valid && (
              <div className="mt-1.5 text-[11px] font-medium text-amber-600">
                {ch === "single" ? "Enter a price." : `Enter a price to sell on ${LABEL[ch]}.`}
              </div>
            )}

            <label className="mt-3 block">
              <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                Avg shipping $ per unit
              </span>
              <span className="relative mt-1.5 block">
                <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400">
                  $
                </span>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={ship}
                  onChange={(e) => setShip(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 py-2 pl-7 pr-3 text-sm tabular-nums focus:border-sky-500 focus:outline-none"
                />
              </span>
              <span className="mt-1 block text-[11px] text-slate-400">
                Same for every platform. Only changes the finance math — never a stored sale.
              </span>
            </label>

            <p className="mt-4 rounded-lg bg-slate-50 px-3 py-2 text-xs leading-relaxed text-slate-500">
              Applies from today onward and holds until you change it. Past sales still at $0 get this
              price; sales already priced keep what they sold for.
            </p>

            <div className="mt-4 flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="text-sm text-slate-500 hover:text-slate-700"
              >
                Cancel
              </button>
              <button
                disabled={!valid}
                className="rounded-lg bg-sky-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-40"
              >
                Save price
              </button>
            </div>
          </form>
        </div>
      )}
    </>
  );
}

"use client";

import { useState } from "react";
import { money2 } from "@/lib/format";
import { setItemPricingAction } from "./actions";

type Channel = "amazon" | "ebay" | "single";

interface Props {
  model: string;
  /** The live price actually billed on a sale — the source of truth to show. */
  avgPrice: number;
  amazon: number | null;
  ebay: number | null;
  single: number | null;
  channel: Channel;
  writable: boolean;
}

const LABEL: Record<Channel, string> = { amazon: "Amazon", ebay: "eBay", single: "Single" };

/**
 * One model's sale price. Two channel prices (Amazon, eBay) and a single/merge
 * price live behind a switch; the switch picks which is billed. Saving pushes
 * the live price through the timeline — today forward, backfilling earlier $0
 * sales, holding until changed.
 */
export default function ItemPricing({ model, avgPrice, amazon, ebay, single, channel, writable }: Props) {
  const [open, setOpen] = useState(false);
  const [ch, setCh] = useState<Channel>(channel);
  const [a, setA] = useState(amazon != null ? String(amazon) : "");
  const [e, setE] = useState(ebay != null ? String(ebay) : "");
  // A model priced before channels existed has only avg_price — pre-fill the
  // single box with it so its first edit doesn't start from blank.
  const [s, setS] = useState(single != null ? String(single) : avgPrice > 0 ? String(avgPrice) : "");

  // What actually gets billed today. After any edit this equals the chosen
  // channel price; for legacy prices it is just avg_price.
  const live = avgPrice > 0 ? avgPrice : null;

  // The price the current switch position would bill — must be filled to save.
  const chosen = ch === "amazon" ? a : ch === "ebay" ? e : s;
  const chosenNum = Number(chosen);
  const canSave = chosen.trim() !== "" && Number.isFinite(chosenNum) && chosenNum >= 0;

  if (!open) {
    return (
      <div className="flex items-center gap-2">
        <span className={live === null || live === 0 ? "font-semibold text-amber-600" : "tabular-nums text-slate-800"}>
          {live === null ? "not priced" : money2(live)}
        </span>
        <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-slate-500">
          {LABEL[channel]}
        </span>
        {writable && (
          <button onClick={() => setOpen(true)} className="text-xs font-medium text-sky-700 hover:underline">
            Edit
          </button>
        )}
      </div>
    );
  }

  const priceInput = (
    name: string,
    label: string,
    value: string,
    onChange: (v: string) => void,
    highlight: boolean
  ) => (
    <label className="flex items-center gap-1.5 text-xs text-slate-500">
      <span className={`w-16 shrink-0 font-medium ${highlight ? "text-slate-800" : ""}`}>{label}</span>
      <span className="relative">
        <span className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-xs text-slate-400">$</span>
        <input
          name={name}
          type="number"
          step="0.01"
          min="0"
          value={value}
          onChange={(ev) => onChange(ev.target.value)}
          className={`w-28 rounded-lg border py-1.5 pl-5 pr-2 text-sm tabular-nums focus:outline-none ${
            highlight ? "border-sky-400 bg-sky-50/40 focus:border-sky-500" : "border-slate-300 focus:border-slate-400"
          }`}
        />
      </span>
    </label>
  );

  return (
    <form action={setItemPricingAction} className="flex flex-col gap-2">
      <input type="hidden" name="model" value={model} />
      <input type="hidden" name="channel" value={ch} />

      {/* The switch */}
      <div className="inline-flex w-fit rounded-lg border border-slate-300 bg-white p-0.5 text-xs">
        {(["amazon", "ebay", "single"] as Channel[]).map((c) => (
          <button
            key={c}
            type="button"
            onClick={() => setCh(c)}
            className={`rounded-md px-2.5 py-1 font-medium ${
              ch === c ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-100"
            }`}
          >
            {LABEL[c]}
          </button>
        ))}
      </div>

      {/* All three inputs always render (so switching keeps every value); the
          irrelevant ones are just hidden. */}
      <div className={ch === "single" ? "hidden" : "flex flex-col gap-1.5"}>
        {priceInput("price_amazon", "Amazon", a, setA, ch === "amazon")}
        {priceInput("price_ebay", "eBay", e, setE, ch === "ebay")}
      </div>
      <div className={ch === "single" ? "flex flex-col gap-1.5" : "hidden"}>
        {priceInput("price_single", "Price", s, setS, true)}
      </div>

      {!canSave && (
        <p className="text-[11px] text-amber-600">
          Enter {ch === "single" ? "a price" : `an ${LABEL[ch]} price`} before switching to it.
        </p>
      )}

      <div className="flex items-center gap-2">
        <button
          disabled={!canSave}
          className="rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-40"
        >
          Save
        </button>
        <button
          type="button"
          onClick={() => {
            setOpen(false);
            setCh(channel);
            setA(amazon != null ? String(amazon) : "");
            setE(ebay != null ? String(ebay) : "");
            setS(single != null ? String(single) : avgPrice > 0 ? String(avgPrice) : "");
          }}
          className="text-xs text-slate-400 hover:text-slate-600"
        >
          Cancel
        </button>
      </div>
    </form>
  );
}

"use client";

import { useState } from "react";
import { money2 } from "@/lib/format";
import { setClientPricesAction } from "./actions";

/**
 * What we charge a **client** for one of these — refurbished, and new.
 *
 * These are the only prices left in the catalogue, and the only ones that were
 * ever really ours to set. Everything Amazon sells now carries its own real
 * price from the ledger, so the old per-channel prices, the channel switch and
 * the average shipping cost were all removed: an editable estimate sitting
 * beside a measured figure is how two numbers start disagreeing.
 *
 * A client sale is different. It is a price we negotiate, per shipment, for
 * machines going out by the pallet. No API will ever supply it. These two
 * numbers are the defaults the client-move form starts from.
 */
export default function ClientPricing({
  model,
  itemName,
  refurb,
  brandNew,
  writable,
}: {
  model: string;
  itemName: string;
  refurb: number;
  brandNew: number | null;
  writable: boolean;
}) {
  const [open, setOpen] = useState(false);

  if (!writable) {
    return (
      <span className="tabular-nums text-slate-600">
        {refurb > 0 ? money2(refurb) : <span className="text-slate-300">not set</span>}
      </span>
    );
  }

  return (
    <>
      <button
        onClick={() => setOpen(true)}
        className="rounded-lg border border-slate-300 px-2 py-1 text-sm tabular-nums hover:border-slate-900"
      >
        {refurb > 0 ? money2(refurb) : <span className="text-slate-400">set price</span>}
      </button>

      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <form
            action={setClientPricesAction}
            className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-xl"
          >
            <div className="text-sm font-bold text-slate-900">{itemName}</div>
            <div className="font-mono text-xs text-slate-400">{model}</div>
            <p className="mt-2 text-xs text-slate-500">
              What a client pays for one of these. Amazon&apos;s own prices are used for Amazon
              sales — this is only the starting figure for a client shipment.
            </p>

            <input type="hidden" name="model_number" value={model} />
            <label className="mt-4 block">
              <span className="text-xs font-medium text-slate-500">Refurbished</span>
              <input
                name="avg_price"
                type="number"
                step="0.01"
                min="0"
                defaultValue={refurb || ""}
                autoFocus
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-base"
              />
            </label>
            <label className="mt-3 block">
              <span className="text-xs font-medium text-slate-500">
                New in box <span className="font-normal text-slate-400">— optional</span>
              </span>
              <input
                name="price_new"
                type="number"
                step="0.01"
                min="0"
                defaultValue={brandNew ?? ""}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-base"
              />
            </label>

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-sm"
              >
                Cancel
              </button>
              <button className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white">
                Save
              </button>
            </div>
          </form>
        </div>
      )}
    </>
  );
}

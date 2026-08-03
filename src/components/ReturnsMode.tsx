"use client";

import { useState } from "react";
import type { CatalogModel } from "@/lib/types";
import { SOURCE_KINDS } from "@/lib/types";
import { inputCls } from "@/components/ui";

/**
 * Returns are a **mode**, not a fourth entry in a dropdown.
 *
 * A returns batch was previously chosen by picking "Returns batch" from a Type
 * select sitting between three other options that all mean "new stock". Nothing
 * on the page then looked any different, so the only thing standing between a
 * returns batch and an ordinary one was whether somebody read a dropdown
 * carefully. That is how batches get mislabelled, and a mislabelled returns
 * batch is invisible for good — `returned_at` is stamped at creation and never
 * again.
 *
 * So the switch changes the whole form: colour, heading, and what it asks for.
 * You cannot fill this in without knowing which one you are logging.
 *
 * **Returns are logged one at a time, because that is how they arrive.** Nobody
 * bulk-prints labels for a pallet of returns — a box turns up, you open it, you
 * log that machine. So in returns mode the quantity is assumed to be 1 and the
 * return ID box is simply there, on every row, with nothing to click first.
 * Typing an ID is enough; the quantity can stay empty.
 *
 * Several of the same model can still be logged at once when it is genuinely
 * faster, but an RMA names a single machine — one slip, one box, one refund — so
 * the ID box steps aside above a quantity of one rather than inviting one number
 * to be spread across machines that were never part of that return.
 */
export function ReturnsMode({ catalog }: { catalog: CatalogModel[] }) {
  const [returns, setReturns] = useState(false);
  const [qty, setQty] = useState<Record<string, string>>({});

  const kinds = SOURCE_KINDS.filter((k) => k.value !== "returns");

  return (
    <div className="flex flex-col gap-4">
      {/* The switch. Deliberately the first thing on the form. */}
      <div
        className={`flex items-center justify-between gap-4 rounded-xl border-2 p-3 transition ${
          returns ? "border-amber-500 bg-amber-50" : "border-slate-200 bg-white"
        }`}
      >
        <div className="min-w-0">
          <div
            className={`text-sm font-bold ${returns ? "text-amber-900" : "text-slate-700"}`}
          >
            {returns ? "Returns batch" : "New stock"}
          </div>
          <div className={`text-xs ${returns ? "text-amber-800" : "text-slate-500"}`}>
            {returns
              ? "Machines coming back from customers. Each one is tagged as a return for good."
              : "Anything arriving for the first time — a shipment, a delivery, stock already here."}
          </div>
        </div>
        <button
          type="button"
          onClick={() => setReturns((v) => !v)}
          aria-pressed={returns}
          aria-label="Log this as a returns batch"
          className={`relative h-9 w-[68px] shrink-0 rounded-full transition ${
            returns ? "bg-amber-500" : "bg-slate-300"
          }`}
        >
          <span
            className={`absolute top-1 h-7 w-7 rounded-full bg-white shadow transition-all ${
              returns ? "left-[37px]" : "left-1"
            }`}
          />
        </button>
      </div>

      {/* In returns mode the kind is decided, so the picker goes away rather
          than sitting there contradicting the switch. */}
      {returns ? (
        <input type="hidden" name="kind" value="returns" />
      ) : (
        <label className="flex max-w-sm flex-col gap-1">
          <span className="text-xs font-medium text-slate-500">Type</span>
          <select name="kind" className={inputCls} defaultValue="existing">
            {kinds.map((k) => (
              <option key={k.value} value={k.value}>
                {k.label}
              </option>
            ))}
          </select>
        </label>
      )}

      <div>
        <div className="mb-2 text-sm font-medium text-slate-600">
          {returns ? "What came back?" : "How many of each are there?"}
        </div>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {catalog.map((m) => {
            const n = qty[m.model_number] ?? "";
            return (
              <div
                key={m.model_number}
                className={`rounded-lg border px-3 py-2 focus-within:border-sky-400 ${
                  returns ? "border-amber-300 bg-amber-50/40" : "border-slate-200"
                }`}
              >
                <label className="flex items-center justify-between gap-3">
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium">{m.item_name}</span>
                    <span className="block font-mono text-xs text-slate-400">{m.model_number}</span>
                  </span>
                  <input
                    type="number"
                    name={`qty_${m.model_number}`}
                    min="0"
                    placeholder={returns ? "1" : "0"}
                    value={n}
                    onChange={(e) =>
                      setQty((q) => ({ ...q, [m.model_number]: e.target.value }))
                    }
                    className="w-20 rounded-lg border border-slate-300 px-2 py-1.5 text-right text-sm focus:border-sky-500 focus:outline-none"
                  />
                </label>

                {returns && (
                  <div className="mt-2 border-t border-amber-200 pt-2">
                    {Number(n || 1) > 1 ? (
                      <p className="text-[11px] leading-snug text-amber-800">
                        {n} machines on one row, so no single return ID applies. Link them
                        one by one afterwards, or log them as separate rows.
                      </p>
                    ) : (
                      <input
                        name={`rma_${m.model_number}`}
                        placeholder="Order ID or RMA — optional"
                        autoCapitalize="none"
                        autoCorrect="off"
                        spellCheck={false}
                        className="w-full rounded-lg border border-amber-300 bg-white px-2 py-1.5 font-mono text-xs focus:border-amber-500 focus:outline-none"
                      />
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
        {returns && (
          <p className="mt-2 text-xs text-slate-500">
            One machine per row unless you say otherwise — leave the quantity empty and
            it is one. The ID is optional and can be added later; where it is given, the
            reason and the refund are pulled from Amazon and attached to that machine.
          </p>
        )}
      </div>
    </div>
  );
}

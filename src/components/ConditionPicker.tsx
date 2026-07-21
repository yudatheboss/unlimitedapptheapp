"use client";

import { useState } from "react";
import { CONDITIONS } from "@/lib/types";

/**
 * What this batch is sold as. Defaults to Refurbished, which is essentially
 * everything; picking New shows a confirmation so it can't happen by accident.
 */
export default function ConditionPicker() {
  const [condition, setCondition] = useState<string>("REFURBISHED");

  return (
    <div className="flex flex-col gap-2">
      <div className="text-sm font-medium text-slate-600">What are these sold as?</div>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {CONDITIONS.map((c) => {
          const on = condition === c.value;
          const warn = c.value !== "REFURBISHED";
          return (
            <label
              key={c.value}
              className={`cursor-pointer rounded-xl border-2 p-3 transition ${
                on
                  ? warn
                    ? "border-amber-500 bg-amber-50"
                    : "border-sky-500 bg-sky-50"
                  : "border-slate-200 hover:border-slate-300"
              }`}
            >
              <span className="flex items-start gap-2">
                <input
                  type="radio"
                  name="condition"
                  value={c.value}
                  checked={on}
                  onChange={() => setCondition(c.value)}
                  className="mt-0.5 h-4 w-4"
                />
                <span className="min-w-0">
                  <span className="block text-sm font-semibold text-slate-800">{c.label}</span>
                  <span className="mt-0.5 block text-xs text-slate-500">{c.hint}</span>
                </span>
              </span>
            </label>
          );
        })}
      </div>

      {condition === "NEW" && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          <span className="font-semibold">Heads up —</span> these will be marked{" "}
          <span className="font-semibold">new in box</span> and their stickers will say NEW. If a
          product has a separate new price in the catalog, that is what these count for when they
          sell. Everything you refurbish should stay on Refurbished.
        </div>
      )}
    </div>
  );
}

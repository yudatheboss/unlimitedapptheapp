"use client";

import { useState } from "react";
import { START_STAGES } from "@/lib/types";

/**
 * Where this batch enters the flow. Defaults to Unprocessed (the normal case);
 * anything else shows a loud confirmation so it can't be picked by accident.
 */
export default function StartStagePicker() {
  const [stage, setStage] = useState<string>("UNPROCESSED");
  const isDefault = stage === "UNPROCESSED";
  const chosen = START_STAGES.find((s) => s.value === stage)!;

  return (
    <div className="flex flex-col gap-2">
      <div className="text-sm font-medium text-slate-600">Where do these machines start?</div>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        {START_STAGES.map((s) => {
          const on = stage === s.value;
          const warn = s.value !== "UNPROCESSED";
          return (
            <label
              key={s.value}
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
                  name="start_stage"
                  value={s.value}
                  checked={on}
                  onChange={() => setStage(s.value)}
                  className="mt-0.5 h-4 w-4"
                />
                <span className="min-w-0">
                  <span className="block text-sm font-semibold text-slate-800">{s.label}</span>
                  <span className="mt-0.5 block text-xs text-slate-500">{s.hint}</span>
                </span>
              </span>
            </label>
          );
        })}
      </div>

      {!isDefault && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          <span className="font-semibold">Heads up —</span> these machines will be created as{" "}
          <span className="font-semibold">{chosen.label.toLowerCase()}</span>. {chosen.hint} Nobody
          will scan them for the skipped steps, so those workers get no credit for them. Only use
          this for stock that was genuinely already done.
        </div>
      )}
    </div>
  );
}

"use client";

import { useState } from "react";
import { START_STAGES, CONDITIONS } from "@/lib/types";

/**
 * The two choices that decide how a batch enters the flow, together because
 * they interact: new-in-box stock runs its own two-step track (unprocessed →
 * new → shipped), so "already tested" and "already cleaned" are meaningless for
 * it and the picker greys out rather than offering a choice that can't apply.
 */
export default function BatchOptions({ kind = "existing" }: { kind?: string }) {
  /* What a batch can possibly be depends on where it came from, so the choices
     narrow rather than sitting there offering impossible answers.

     A **delivery** is new stock we ordered in — there is no such thing as a
     refurbished one, so the condition is settled and the question is not asked.

     A **shipment** just came off a truck. It can be new-in-box or refurbished,
     but nobody has touched it yet, so "already tested" and "already cleaned"
     cannot be true of it. Offering them invites a batch to be logged as further
     along than it is, and a machine that skips testing because of a wrong click
     is a machine that ships faulty.

     Existing stock and returns keep every option: existing stock genuinely can
     be part-worked, and a return can arrive in any state. */
  const deliveryOnlyNew = kind === "delivery";
  const stagesLocked = kind === "shipment" || deliveryOnlyNew;

  const [condition, setCondition] = useState<string>(deliveryOnlyNew ? "NEW" : "REFURBISHED");
  const [stage, setStage] = useState<string>("UNPROCESSED");

  const effectiveCondition = deliveryOnlyNew ? "NEW" : condition;
  const isNew = effectiveCondition === "NEW";
  const conditions = deliveryOnlyNew ? CONDITIONS.filter((c) => c.value === "NEW") : CONDITIONS;
  const stages = stagesLocked
    ? START_STAGES.filter((s) => s.value === "UNPROCESSED")
    : START_STAGES;
  const chosenStage = START_STAGES.find((s) => s.value === stage)!;
  const stageWarns = !isNew && stage !== "UNPROCESSED";

  return (
    <div className="flex flex-col gap-5">
      {/* Condition first — it decides whether the stage picker applies at all. */}
      <div className="flex flex-col gap-2">
        <div className="text-sm font-medium text-slate-600">What are these sold as?</div>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {conditions.map((c) => {
            const on = effectiveCondition === c.value;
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
                    onChange={() => {
                      setCondition(c.value);
                      if (c.value === "NEW") setStage("UNPROCESSED");
                    }}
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
      </div>

      {/* Starting stage — off entirely for new stock. */}
      <div className={`flex flex-col gap-2 ${isNew ? "opacity-50" : ""}`}>
        <div className="text-sm font-medium text-slate-600">
          Where do these machines start?
          {isNew && (
            <span className="ml-2 rounded bg-slate-200 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-slate-600">
              not used for new stock
            </span>
          )}
        </div>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          {stages.map((s) => {
            const on = !isNew && stage === s.value;
            const warn = s.value !== "UNPROCESSED";
            return (
              <label
                key={s.value}
                className={`rounded-xl border-2 p-3 transition ${
                  isNew
                    ? "cursor-not-allowed border-slate-200 bg-slate-50"
                    : on
                      ? warn
                        ? "cursor-pointer border-amber-500 bg-amber-50"
                        : "cursor-pointer border-sky-500 bg-sky-50"
                      : "cursor-pointer border-slate-200 hover:border-slate-300"
                }`}
              >
                <span className="flex items-start gap-2">
                  <input
                    type="radio"
                    name="start_stage"
                    value={s.value}
                    checked={on}
                    disabled={isNew}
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
        {/* The form still needs a value while the radios are disabled. */}
        {isNew && <input type="hidden" name="start_stage" value="UNPROCESSED" />}
      </div>

      {isNew && (
        <div className="rounded-lg border border-sky-300 bg-sky-50 px-3 py-2 text-sm text-sky-900">
          <span className="font-semibold">New stock runs its own track:</span> unprocessed →{" "}
          <span className="font-semibold">new</span> → shipped. It is never repaired or cleaned, and
          it is counted separately in Inventory. Stickers will say NEW, and if the catalog has a New
          price for that product, that is what these sell for.
        </div>
      )}

      {stageWarns && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          <span className="font-semibold">Heads up —</span> these machines will be created as{" "}
          <span className="font-semibold">{chosenStage.label.toLowerCase()}</span>. {chosenStage.hint}{" "}
          Nobody will scan them for the skipped steps, so those workers get no credit for them. Only
          use this for stock that was genuinely already done.
        </div>
      )}
    </div>
  );
}

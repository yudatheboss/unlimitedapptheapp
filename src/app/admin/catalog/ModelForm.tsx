"use client";

import { useState } from "react";
import { inputCls, btnCls } from "@/components/ui";
import { upsertModelAction } from "./actions";

export type ModelOption = { model_number: string; item_name: string; upc: string | null };

/**
 * Add a model, or pick an existing one out of a dropdown and edit it.
 *
 * The catalogue is three hundred rows. Reaching one of them used to mean
 * scrolling the whole table looking for it and then typing its model number
 * back in by hand, exactly — and a typo did not fail, it silently created a
 * second model. The dropdown removes both: the list is a menu, and choosing
 * from it fills the fields in with what is already stored.
 *
 * A native `<select>` on purpose. It types-to-search, it is one tap on a
 * touchscreen, and it needs no filter box of our own to go wrong.
 */
export function ModelForm({ models }: { models: ModelOption[] }) {
  const [picked, setPicked] = useState("");
  const [model, setModel] = useState("");
  const [name, setName] = useState("");
  const [upc, setUpc] = useState("");

  function pick(value: string) {
    setPicked(value);
    const m = models.find((x) => x.model_number === value);
    // "New model" clears the form rather than leaving the last one half-loaded
    setModel(m?.model_number ?? "");
    setName(m?.item_name ?? "");
    setUpc(m?.upc ?? "");
  }

  const editing = picked !== "";

  return (
    <form action={upsertModelAction} className="flex flex-col gap-3">
      <label className="flex flex-col gap-1">
        <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">
          Pick a model to edit, or add a new one
        </span>
        <select value={picked} onChange={(e) => pick(e.target.value)} className={inputCls}>
          <option value="">+ New model</option>
          {models.map((m) => (
            <option key={m.model_number} value={m.model_number}>
              {m.item_name} · {m.model_number}
            </option>
          ))}
        </select>
      </label>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <label className="flex flex-col gap-1">
          <span className="text-xs font-medium text-slate-500">Model number</span>
          <input
            name="model"
            value={model}
            onChange={(e) => setModel(e.target.value)}
            placeholder="e.g. SMB5000A"
            required
            className={inputCls}
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-xs font-medium text-slate-500">Item name</span>
          <input
            name="name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder='e.g. "Specialista"'
            required
            className={inputCls}
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-xs font-medium text-slate-500">UPC (optional)</span>
          <input
            name="upc"
            value={upc}
            onChange={(e) => setUpc(e.target.value)}
            placeholder="UPC"
            className={inputCls}
          />
        </label>
      </div>

      <div className="flex items-center gap-3">
        <button className={`${btnCls} press`}>{editing ? "Save changes" : "Add model"}</button>
        {editing && (
          /* Changing the model number here does not rename anything — the model
             number is the key, so a changed one saves a *second* model. Said out
             loud because the form gives no other clue. */
          <span className="text-xs text-slate-500">
            Editing <span className="font-mono">{picked}</span>. Changing the model number adds a
            new model instead of renaming this one.
          </span>
        )}
      </div>
    </form>
  );
}

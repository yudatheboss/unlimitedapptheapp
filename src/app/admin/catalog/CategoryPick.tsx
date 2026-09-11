"use client";

import { useRef } from "react";
import { CATEGORIES, CATEGORY_LABEL, type Category } from "@/lib/category";
import { setCategoryAction } from "./actions";

/**
 * What kind of thing this model is. Auto-submits, like the scrap route beside
 * it — a row that already has two controls does not need two save buttons.
 *
 * Every model was given a category by a guesser reading its name and model
 * number. It gets most of them right and it will never get all of them right,
 * so this is the correction, and the stored value always wins.
 */
export default function CategoryPick({
  model,
  category,
  writable,
}: {
  model: string;
  category: Category | null;
  writable: boolean;
}) {
  const form = useRef<HTMLFormElement>(null);
  if (!writable) {
    return <span className="text-xs text-slate-500">{category ? CATEGORY_LABEL[category] : "—"}</span>;
  }
  return (
    <form ref={form} action={setCategoryAction}>
      <input type="hidden" name="model_number" value={model} />
      <select
        name="category"
        defaultValue={category ?? "appliance"}
        onChange={() => form.current?.requestSubmit()}
        className="press rounded-md border border-pane-edge bg-white px-1.5 py-1 text-xs text-slate-700 focus:border-sky-500 focus:outline-none"
      >
        {CATEGORIES.map((c) => (
          <option key={c} value={c}>{CATEGORY_LABEL[c]}</option>
        ))}
      </select>
    </form>
  );
}

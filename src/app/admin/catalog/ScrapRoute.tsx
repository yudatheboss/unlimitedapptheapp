"use client";

import { useRef } from "react";
import type { ScrapRoute } from "@/lib/types";
import { setScrapRouteAction } from "./actions";

/**
 * Where a scrapped one of this model goes. A three-way choice the admin sets
 * once per model; the technician never sees it — he just marks a machine broken
 * and this decides where it lands. Auto-submits on change so there is no extra
 * save button cluttering a row that is already busy.
 */
const OPTIONS: { value: "" | ScrapRoute; label: string }[] = [
  { value: "", label: "Thrown out — trash" },
  { value: "salvage", label: "Sell broken — whole, to a client" },
  { value: "warranty", label: "Warranty claim" },
];

export default function ScrapRoute({
  model,
  route,
  writable,
}: {
  model: string;
  route: ScrapRoute | null;
  writable: boolean;
}) {
  const form = useRef<HTMLFormElement>(null);
  const current = route ?? "";

  if (!writable) {
    return (
      <span className="text-xs text-slate-500">
        {OPTIONS.find((o) => o.value === current)?.label ?? "Trash — thrown out"}
      </span>
    );
  }

  return (
    <form ref={form} action={setScrapRouteAction}>
      <input type="hidden" name="model" value={model} />
      <select
        name="scrap_route"
        defaultValue={current}
        onChange={() => form.current?.requestSubmit()}
        className="press rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs text-slate-700 focus:border-sky-500 focus:outline-none"
      >
        {OPTIONS.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </form>
  );
}

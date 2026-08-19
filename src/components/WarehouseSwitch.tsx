"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { warehouseColor } from "@/lib/colors";

/**
 * Which building you are looking at.
 *
 * A slider rather than a dropdown, because there are two buildings and there is
 * one question: Florida or New York. A dropdown hides the answer behind a click;
 * this shows which one you are in without being asked.
 *
 * **Each building has its own colour**, from `@/lib/colors`. The first version
 * was two grey pills with a white one for the active choice, which told you
 * which was selected only if you looked straight at it. Amber is Florida, indigo
 * is New York, and the difference registers without reading.
 *
 * Only admins and partners see it at all — everybody else has exactly one
 * building and no choice to make, so showing them a switch would be offering
 * something that is not on the table.
 */
export default function WarehouseSwitch({
  warehouses,
  currentId,
  allowAll = false,
}: {
  warehouses: { id: number; code: string; name: string; refurbishes: number }[];
  /** 0 means the combined view. */
  currentId: number;
  allowAll?: boolean;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();

  if (warehouses.length < 2) return null;

  function pick(id: number) {
    if (id === currentId) return;
    /* A year, because this is "where I work", not "what I was looking at". The
       cookie is read server-side on every page, so the whole app moves at once
       rather than each screen remembering separately. */
    document.cookie = `inv_warehouse=${id}; path=/; max-age=${60 * 60 * 24 * 365}; samesite=lax`;
    start(() => router.refresh());
  }

  return (
    <div
      className={`flex items-center gap-0.5 rounded-lg bg-slate-100 p-0.5 ${pending ? "opacity-60" : ""}`}
      title="Which warehouse you are looking at"
    >
      {allowAll && (
        <button
          onClick={() => pick(0)}
          className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold transition ${
            currentId === 0
              ? "bg-slate-800 text-white shadow-sm"
              : "text-slate-500 hover:bg-white hover:text-slate-700"
          }`}
          title="Both buildings added together. Nothing can be changed from here."
        >
          {/* Both building colours in one dot, so the combined view reads as
              the two of them rather than as a third place. */}
          <span
            className="h-1.5 w-1.5 rounded-full"
            style={{
              background:
                currentId === 0
                  ? "rgba(255,255,255,0.9)"
                  : `linear-gradient(90deg, ${warehouseColor("GROVELAND").dot} 50%, ${warehouseColor("NEWYORK").dot} 50%)`,
            }}
          />
          All
        </button>
      )}
      {warehouses.map((w) => {
        const on = w.id === currentId;
        return (
          <button
            key={w.id}
            onClick={() => pick(w.id)}
            className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold transition ${
              on
                ? `${warehouseColor(w.code).on} shadow-sm`
                : "text-slate-500 hover:bg-white hover:text-slate-700"
            }`}
            title={w.refurbishes ? `${w.name} — refurbishes and ships` : `${w.name} — ships only`}
          >
            {/* The dot keeps the building's colour even on the unselected
                pills, so the pairing is learnable rather than only visible on
                whichever one happens to be active. */}
            <span
              className="h-1.5 w-1.5 rounded-full"
              style={{ background: on ? "rgba(255,255,255,0.9)" : warehouseColor(w.code).dot }}
            />
            {/* Abbreviated on a phone so three pills, a role badge and the
                account menu still fit on one line. */}
            <span className="sm:hidden">
              {w.code === "GROVELAND" ? "FL" : w.code === "NEWYORK" ? "NY" : w.name.slice(0, 2)}
            </span>
            <span className="hidden sm:inline">
              {w.code === "GROVELAND" ? "Florida" : w.code === "NEWYORK" ? "New York" : w.name}
            </span>
          </button>
        );
      })}
    </div>
  );
}

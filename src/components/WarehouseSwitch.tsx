"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";

/**
 * Which building you are looking at.
 *
 * A slider rather than a dropdown, because there are two buildings and there is
 * one question: Florida or New York. A dropdown hides the answer behind a click;
 * this shows which one you are in without being asked.
 *
 * Only admins and partners see it at all — everybody else has exactly one
 * building and no choice to make, so showing them a switch would be offering
 * something that is not on the table.
 */
export default function WarehouseSwitch({
  warehouses,
  currentId,
}: {
  warehouses: { id: number; code: string; name: string; refurbishes: number }[];
  currentId: number;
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
      {warehouses.map((w) => {
        const on = w.id === currentId;
        return (
          <button
            key={w.id}
            onClick={() => pick(w.id)}
            className={`rounded-md px-2.5 py-1 text-xs font-semibold transition ${
              on ? "bg-white text-slate-900 shadow-sm" : "text-slate-500 hover:text-slate-700"
            }`}
            title={w.refurbishes ? `${w.name} — refurbishes and ships` : `${w.name} — ships only`}
          >
            {w.code === "GROVELAND" ? "Florida" : w.code === "NEWYORK" ? "New York" : w.name}
          </button>
        );
      })}
    </div>
  );
}

"use client";

import Link, { useLinkStatus } from "next/link";

import { useEffect, useRef, useState } from "react";
import { RANGE_PRESETS, etToday, type ResolvedRange } from "@/lib/format";

/**
 * One button showing the dates you're looking at; everything else lives behind
 * it. A row of seven chips plus two date boxes was more furniture than the page
 * could carry for a choice made once and then ignored.
 *
 * It behaves the way a menu is expected to: it closes when you choose something,
 * when you click away, and on Escape. `<details>` gives none of that on its own
 * — and worse, its open state lives in the DOM, so it survived navigation and
 * hung there after a preset was picked.
 */
/**
 * The clicked preset, saying so.
 *
 * Changing the range is a navigation to the same page with different dates, and
 * Next treats that as an update rather than a fresh route — so `loading.tsx`
 * never appears and the old numbers sit there unchanged while the server works.
 * For a second or two the app looks like it ignored the click.
 *
 * `useLinkStatus` is the supported way to say otherwise: the chip goes busy the
 * instant it is pressed and stays that way until the new figures land. It makes
 * nothing faster; it stops the wait reading as a fault.
 */
function Pending() {
  const { pending } = useLinkStatus();
  if (!pending) return null;
  return (
    <span
      aria-hidden
      className="ml-2 inline-block h-3 w-3 animate-spin rounded-full border-2 border-current border-t-transparent align-[-1px] opacity-70"
    />
  );
}

export function DateRangePicker({
  range,
  basePath,
  extra = {},
}: {
  range: ResolvedRange;
  basePath: string;
  /** Other query params to carry through, e.g. the stage on Processed. */
  extra?: Record<string, string>;
}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  // Choosing a preset closes it from that link's own onClick, and submitting
  // the date form is a real navigation that remounts this — so nothing else is
  // needed to dismiss it after a selection.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const today = etToday();
  const href = (over: Record<string, string>) =>
    `${basePath}?${new URLSearchParams({ ...extra, ...over }).toString()}`;

  return (
    <div className="relative" ref={box}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
        className="press flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 hover:border-slate-400 hover:bg-slate-50"
      >
        <svg className="h-4 w-4 text-slate-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <rect x="3" y="4" width="18" height="18" rx="2" />
          <path d="M16 2v4M8 2v4M3 10h18" />
        </svg>
        {range.label}
        <span className={`text-slate-400 transition ${open ? "rotate-180" : ""}`}>▾</span>
      </button>

      {open && (
        <div
          role="menu"
          className="absolute right-0 z-30 mt-1 w-60 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-lg"
        >
          <div className="flex flex-col py-1">
            {RANGE_PRESETS.map((o) => {
              const on = range.preset === o.key;
              return (
                <Link
                  key={o.key}
                  href={href({ p: o.key })}
                  onClick={() => setOpen(false)}
                  className={`px-3 py-1.5 text-sm ${
                    on ? "bg-slate-900 font-semibold text-white" : "text-slate-700 hover:bg-slate-50"
                  }`}
                >
                  {o.label}
                  <Pending />
                </Link>
              );
            })}
          </div>

          <form method="get" action={basePath} className="border-t border-slate-100 p-3">
            {Object.entries(extra).map(([k, v]) => (
              <input key={k} type="hidden" name={k} value={v} />
            ))}
            <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-400">
              Or pick dates
            </div>
            <div className="flex flex-col gap-1.5">
              <input
                type="date"
                name="from"
                defaultValue={range.from}
                max={today}
                className="w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs text-slate-700"
              />
              <input
                type="date"
                name="to"
                defaultValue={range.to}
                max={today}
                className="w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs text-slate-700"
              />
              <button className="press rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-sky-700">
                Show these dates
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

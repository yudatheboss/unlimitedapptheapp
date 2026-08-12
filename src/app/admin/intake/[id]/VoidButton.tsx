"use client";

import { useState } from "react";

/**
 * Cancelling a label is one click and one confirmation, and it acts on exactly
 * one serial — the button is rendered per row and there is no select-all,
 * because the way this goes catastrophically wrong is somebody ticking a header
 * checkbox. The confirmation names the serial rather than asking "are you
 * sure?", so a mis-click is caught by reading rather than by remembering which
 * row was clicked.
 */
export function VoidButton({ serial }: { serial: string }) {
  const [armed, setArmed] = useState(false);
  if (!armed) {
    return (
      <button
        type="button"
        onClick={() => setArmed(true)}
        className="rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-semibold text-slate-500 transition hover:border-rose-300 hover:bg-rose-50 hover:text-rose-700"
      >
        Cancel label
      </button>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className="text-[11px] font-semibold text-rose-700">Cancel {serial}?</span>
      <button
        type="submit"
        className="rounded-lg bg-rose-600 px-2.5 py-1 text-[11px] font-bold text-white transition hover:bg-rose-700"
      >
        Yes, void it
      </button>
      <button
        type="button"
        onClick={() => setArmed(false)}
        className="rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-semibold text-slate-500 hover:bg-slate-50"
      >
        Keep
      </button>
    </span>
  );
}

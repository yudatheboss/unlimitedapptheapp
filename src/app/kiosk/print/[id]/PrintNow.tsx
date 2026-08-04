"use client";

/** One button, because the operator's hands are full of machines. */
export default function PrintNow() {
  return (
    <button
      type="button"
      onClick={() => window.print()}
      className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white"
    >
      Print
    </button>
  );
}

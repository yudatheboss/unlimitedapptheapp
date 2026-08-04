"use client";

/** One button, because the operator's hands are full of machines. */
export default function PrintNow() {
  return (
    <button
      type="button"
      onClick={() => window.print()}
      className="rounded-xl bg-slate-900 px-6 py-3 text-base font-bold text-white active:bg-slate-700"
    >
      Print
    </button>
  );
}

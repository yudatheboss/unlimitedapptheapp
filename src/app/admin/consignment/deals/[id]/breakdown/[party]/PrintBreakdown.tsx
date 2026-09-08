"use client";

/** Opens the browser's print dialog. Print to PDF is how this gets sent. */
export default function PrintBreakdown() {
  return (
    <button
      onClick={() => window.print()}
      className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
    >
      🖨 Print / save as PDF
    </button>
  );
}

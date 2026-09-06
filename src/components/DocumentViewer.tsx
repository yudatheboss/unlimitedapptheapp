"use client";

import { useState } from "react";

/**
 * The filed paperwork, shown rather than linked to.
 *
 * **Every screen that holds a document shows the same viewer.** The linking
 * screen has put the PDF beside the lines since it was built, which is the
 * whole reason that screen works: you read the document and the rows at the
 * same time. Every other record page offered a filename in blue and made you
 * open a tab to find out what it was. Owner, 2 Sep 2026: *"I want the PDFs
 * displayed like they are on the linked page. I want to see it."*
 *
 * So it is one component used in four places rather than four iframes that
 * drift apart. It is a client component only because the tabs need state; the
 * pages that use it stay server components and pass a list.
 *
 * **The height is the caller's business.** A viewer beside a table of lines
 * wants the whole window; one under a payment's details wants enough to read a
 * bank confirmation and no more. Everything else — the tabs, the new-tab
 * escape, the empty state — is the same wherever it appears.
 */
export type ViewerFile = {
  id: number | string;
  /** What the tab says. Keep it short; it truncates. */
  label: string;
  href: string;
};

export function DocumentViewer({
  files,
  heightClass = "h-[60vh]",
  empty = "No document is filed here yet.",
}: {
  files: ViewerFile[];
  heightClass?: string;
  empty?: string;
}) {
  const [idx, setIdx] = useState(0);
  /* A file list can shrink between renders — a document deleted in another tab,
     a receipt that stopped issuing — and an index past the end would render a
     blank frame with no way back. Clamped rather than trusted. */
  const file = files[Math.min(idx, Math.max(0, files.length - 1))];

  if (files.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-slate-300 bg-white px-4 py-10 text-center text-sm text-slate-500">
        {empty}
      </div>
    );
  }

  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div className="flex flex-wrap items-center gap-1.5">
        {/* One document needs no tab to choose it, so it gets none. */}
        {files.length > 1 &&
          files.map((f, i) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setIdx(i)}
              className={`max-w-full truncate rounded-lg border px-2 py-1 text-[11px] font-semibold ${
                i === idx
                  ? "border-slate-900 bg-slate-900 text-white"
                  : "border-slate-300 bg-white text-slate-600 hover:bg-slate-50"
              }`}
            >
              {f.label}
            </button>
          ))}
        {/* **The escape hatch stays.** An iframe is a small window onto a
            letter-sized page, and some documents want the whole screen or a
            print dialog. */}
        <a
          href={file.href}
          target="_blank"
          rel="noopener noreferrer"
          className="ml-auto shrink-0 text-[11px] font-medium text-slate-400 hover:text-sky-700 hover:underline"
        >
          Open in a new tab
        </a>
      </div>
      {/* Keyed on the href so switching tabs reloads the frame rather than
          leaving the previous document on screen while the next one fetches. */}
      <iframe
        key={file.href}
        /* **Fit the width, not the window.** Owner, 6 Sep 2026: *"For the PDF
           display on all columns there's a lot of black space to actual PDF
           ratio — we need to reduce that."* A PDF opened with no view
           parameters is rendered at the browser's default zoom inside a frame
           that is usually a different shape, and the difference is the grey
           surround. `FitH` scales the page to the frame's width, which is the
           dimension that is actually constrained here, and `navpanes=0`
           reclaims the sidebar Chrome opens by default. */
        src={`${file.href}#view=FitH&navpanes=0&toolbar=0`}
        title={file.label}
        className={`w-full rounded-xl border border-slate-200 bg-white ${heightClass}`}
      />
    </div>
  );
}

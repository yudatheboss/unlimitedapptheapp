"use client";

import { useState, type ReactNode } from "react";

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
 * So it is one component used in five places rather than five iframes that
 * drift apart. It is a client component only because the picker needs state;
 * the pages that use it stay server components and pass a list.
 *
 * **The picker is a dropdown, not a row of buttons.** Owner, 10 Sep 2026, on a
 * deal with eleven invoices: *"All the manifests should be within a menu. They
 * should not be all displayed there, because there's no need to see them unless
 * you need to. We can just look at the sales tab — that's the one that should
 * be open."* One button per document meant twenty-three of them wrapping onto
 * four lines above a frame, and the first document in the list is the one
 * anybody wants, so it is selected and the rest are one click away.
 *
 * A `group` puts a document under a heading in that menu, and the first file in
 * the list is what opens.
 *
 * **The height is the caller's business.** A viewer beside a table of lines
 * wants the whole window; one under a payment's details wants enough to read a
 * bank confirmation and no more.
 */
export type ViewerFile = {
  id: number | string;
  /** What the menu says. Keep it short; it truncates. */
  label: string;
  href: string;
  /** Optional heading to file it under. Ungrouped files come first. */
  group?: string;
};

export function DocumentViewer({
  files,
  empty = "No document is filed here yet.",
  actions,
  panel,
}: {
  files: ViewerFile[];
  empty?: string;
  /** Controls that belong on the same row as the picker. */
  actions?: ReactNode;
  /** What one of those controls opened. It sits under the row that opened it
      and above the frame, because a panel below a letter-shaped iframe is a
      panel nobody knows is open. */
  panel?: ReactNode;
}) {
  const [idx, setIdx] = useState(0);
  /* A file list can shrink between renders — a document deleted in another tab,
     a receipt that stopped issuing — and an index past the end would render a
     blank frame with no way back. Clamped rather than trusted, and **the menu
     is clamped with it**: clamping only the frame left the select with no
     matching option, so the browser fell back to showing the first one while
     the frame showed the last, and the picker was then lying about what was on
     screen. */
  const at = Math.min(idx, Math.max(0, files.length - 1));
  const file = files[at];

  if (files.length === 0) {
    return (
      <div className="flex flex-col gap-2">
        {actions && <div className="flex flex-wrap items-center gap-1.5">{actions}</div>}
        {panel}
        <div className="rounded-xl border border-dashed border-slate-300 bg-white px-4 py-10 text-center text-sm text-slate-500">
          {empty}
        </div>
      </div>
    );
  }

  /* Headings in the order they first appear, so the caller decides the order by
     the order it passes the files. */
  const groups: { name: string | null; items: { f: ViewerFile; i: number }[] }[] = [];
  files.forEach((f, i) => {
    const name = f.group ?? null;
    const last = groups.find((g) => g.name === name);
    if (last) last.items.push({ f, i });
    else groups.push({ name, items: [{ f, i }] });
  });

  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div className="flex flex-wrap items-center gap-1.5">
        {/* One document needs no menu to choose it, so it gets none. */}
        {files.length > 1 && (
          <select
            value={at}
            onChange={(e) => setIdx(Number(e.target.value))}
            aria-label="Which document"
            /* Full width on a phone, where sharing a line with two buttons
               squeezed it down to its arrow. From `sm:` up it sits beside
               them. */
            className="w-full min-w-0 rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs font-semibold text-slate-700 sm:w-auto sm:min-w-[11rem] sm:max-w-[16rem]"
          >
            {groups.map((g, gi) =>
              g.name === null ? (
                g.items.map(({ f, i }) => (
                  <option key={f.id} value={i}>{f.label}</option>
                ))
              ) : (
                <optgroup key={`${g.name}-${gi}`} label={g.name}>
                  {g.items.map(({ f, i }) => (
                    <option key={f.id} value={i}>{f.label}</option>
                  ))}
                </optgroup>
              )
            )}
          </select>
        )}
        {actions}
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
      {panel}
      {/* Keyed on the href so switching documents reloads the frame rather than
          leaving the previous one on screen while the next one fetches. */}
      <iframe
        key={file.href}
        /* **The frame is the shape of the paper.** Owner, 6 Sep 2026: *"There's
           a lot more space than the PDF is displayed. It looks goofy and is a
           waste of space... it just looks stupid on the same page and it's too
           small."*
        
           Fitting the page to the frame's width was only half the problem. The
           frame itself was a slice of the viewport — a wide, short box — and a
           portrait page centred inside it leaves grey down both sides no matter
           how it is scaled. So the frame now takes the proportions of US Letter
           and `view=Fit` puts exactly one whole page in it: the page fills the
           box because the box is the page's shape, and a second page is a
           scroll away rather than shrunk in beside the first.
        
           `navpanes=0` drops the thumbnail rail Chrome opens by default and
           `toolbar=0` the strip above it, both of which were eating the height
           this is trying to give back. */
        /* **`FitBH`, not `Fit` and not `FitH`.** Owner, 10 Sep 2026: *"You
           don't have to size the PDF zoomed all the way out, zoom in a
           little"*, then: *"zoom in a bit more so we don't see the edge of
           it."*

           `Fit` sizes the whole page to the frame, so a Letter page in a
           preview-sized box became a thumbnail of grey lines nobody can read a
           figure off. `FitH` fits the page's *width* -- but a page's width is
           mostly margin, so an inch of white ran down both sides and the sheet
           read as a photograph of paper rather than the document.

           `FitBH` fits the **bounding box**: the width of the ink, not of the
           paper. The margins go off-frame, the text fills the glass, and it
           still starts at the top, which is where the letterhead, the date and
           the first lines of the table are -- the part anybody checks a
           manifest against.

           `navpanes=0` drops the thumbnail rail Chrome opens by default and
           `toolbar=0` the strip above it, both of which eat the height this is
           trying to give back. */
        src={`${file.href}#view=FitBH&navpanes=0&toolbar=0`}
        title={file.label}
        /* **A fixed height, and no aspect ratio at all.** Owner, 10 Sep 2026:
           *"The viewfinder is still too big and it cuts. It makes the bar part
           go to the bottom, not aligned with the other side... it doesn't need
           to be that big, if someone wants to see it they can open it in a new
           tab. The proportions are all wrong."*

           The frame used to carry `aspect-[17/22]` -- the shape of the paper --
           capped with `max-h`. Those two fight: the width stays at 100% and the
           height clamps, so the box stops being a page shape and `view=Fit`
           letterboxed a shrunken page inside it. Worse, the height then
           depended on how wide the pane happened to be, so the column beside it
           never finished level and the bar chart was pushed down the page.

           One number instead. It is a preview -- enough to see which document
           you have open and read the top of it -- and the way to actually read
           one is the link beside this frame, which opens the whole thing. */
        className="h-[340px] w-full rounded-xl border border-pane-edge bg-white"
      />
    </div>
  );
}

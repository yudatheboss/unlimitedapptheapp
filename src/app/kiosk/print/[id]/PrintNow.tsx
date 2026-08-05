"use client";

import { useEffect, useRef, useState } from "react";

/**
 * The print button — and it presses itself.
 *
 * Choosing a condition already took the worker here; making them tap Print
 * before the browser's own print dialog is a step that answers no question. Six
 * thousand machines is six thousand taps for nothing.
 *
 * **It waits for the stickers to be ready first.** The QR codes are data URIs
 * built on the server, so they arrive inside the HTML rather than over the
 * network — but an `<img>` still has to decode before it will paint, and
 * printing a frame early yields a sheet of blank squares. Every image is
 * decoded, then one frame is allowed to pass so layout has settled, and only
 * then does the dialog open.
 *
 * **Once per page.** A ref rather than state, so a re-render cannot fire a
 * second dialog on top of the first.
 *
 * The button stays. Cancelling the dialog is ordinary — the wrong printer, the
 * wrong tray — and without it the only way back would be reloading the page.
 */
export default function PrintNow({ auto = true }: { auto?: boolean }) {
  const fired = useRef(false);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let alive = true;
    const images = Array.from(document.images);
    Promise.all(
      images.map((img) =>
        img.complete ? Promise.resolve() : img.decode().catch(() => undefined)
      )
    ).then(() => {
      if (!alive) return;
      setReady(true);
      if (!auto || fired.current) return;
      fired.current = true;
      /* One frame after the last decode: the images exist, but the 2in x 1in
         page rules have not necessarily been applied yet, and printing mid
         layout is how a label lands across two stickers. */
      requestAnimationFrame(() => requestAnimationFrame(() => window.print()));
    });
    return () => {
      alive = false;
    };
  }, [auto]);

  return (
    <button
      type="button"
      onClick={() => window.print()}
      disabled={!ready}
      className="rounded-xl bg-slate-900 px-6 py-3 text-base font-bold text-white active:bg-slate-700 disabled:opacity-50"
    >
      {ready ? (auto ? "Print again" : "Print") : "Preparing…"}
    </button>
  );
}

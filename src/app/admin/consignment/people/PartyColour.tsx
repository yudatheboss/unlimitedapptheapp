"use client";

import { useState, useTransition } from "react";
import { PARTY_SWATCHES, partyColour } from "@/lib/party-colors";
import { setProviderColorAction } from "../actions";

/**
 * **The party's colour, and the admin's control over it.**
 *
 * Owner, 10 Sep 2026: *"I want each party to have a set color which can be
 * selected by the admin, it should be bright and popping against the new dark
 * background."*
 *
 * The dot is the party's colour wherever you see it — every ring, bar and
 * legend in the book asks `partyColour` for the same value. Clicking it opens
 * the swatches; picking one writes the column and the whole book changes at
 * once, which is the point of storing it on the party rather than on a chart.
 *
 * The dot paints the new colour immediately rather than waiting for the server
 * round-trip, because the round-trip revalidates every consignment page and a
 * swatch that stays dark for a second reads as a click that missed.
 */
export function PartyColour({
  providerId,
  stored,
  writable,
}: {
  providerId: number;
  stored: string | null | undefined;
  writable: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [shown, setShown] = useState(() => partyColour(providerId, stored));
  const [pending, start] = useTransition();

  const pick = (colour: string) => {
    setShown(colour);
    setOpen(false);
    const body = new FormData();
    body.set("id", String(providerId));
    body.set("color", colour);
    start(() => {
      void setProviderColorAction(body);
    });
  };

  if (!writable) {
    return (
      <span
        aria-hidden
        className="h-4 w-4 shrink-0 rounded-full ring-2 ring-white/70"
        style={{ background: shown }}
      />
    );
  }

  return (
    <div className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label="Change this party's colour"
        aria-expanded={open}
        className={`h-5 w-5 rounded-full ring-2 ring-white/80 transition hover:scale-110 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500 ${
          pending ? "animate-pulse" : ""
        }`}
        style={{ background: shown }}
      />
      {open && (
        <div className="absolute left-0 top-7 z-20 flex w-max gap-1.5 rounded-2xl border border-slate-200 bg-white p-2 shadow-xl">
          {PARTY_SWATCHES.map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => pick(c)}
              aria-label={`Use ${c}`}
              className={`h-6 w-6 rounded-full transition hover:scale-110 ${
                c === shown ? "ring-2 ring-slate-900 ring-offset-2" : ""
              }`}
              style={{ background: c }}
            />
          ))}
        </div>
      )}
    </div>
  );
}

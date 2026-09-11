"use client";

import { useState, useTransition } from "react";
import { PARTY_SWATCHES, isPartyColour, partyColour } from "@/lib/party-colors";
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
  /* **What was chosen, not what is shown.** These are different: a party with
     no stored colour still has one on screen, derived from its id. Seeding
     this from the resolved colour put the "currently chosen" ring on whichever
     swatch the id happened to land on, so every party looked as though
     somebody had already picked for it. `null` means nobody has. */
  const [chosen, setChosen] = useState<string | null>(
    isPartyColour(stored) ? stored.trim().toLowerCase() : null
  );
  const [pending, start] = useTransition();
  const shown = partyColour(providerId, chosen);

  const pick = (colour: string | null) => {
    setChosen(colour);
    setOpen(false);
    const body = new FormData();
    body.set("id", String(providerId));
    body.set("color", colour ?? "");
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
                c === chosen ? "ring-2 ring-slate-900 ring-offset-2" : ""
              }`}
              style={{ background: c }}
            />
          ))}
          {/* The way back. The action already treats an empty value as "clear
              it", but until this button there was no way to send one, so a
              colour could be set and never unset. */}
          <button
            type="button"
            onClick={() => pick(null)}
            title="Back to the automatic colour"
            aria-label="Back to the automatic colour"
            className={`h-6 w-6 rounded-full border border-dashed border-slate-400 text-[10px] font-bold text-slate-500 transition hover:scale-110 hover:border-slate-600 ${
              chosen === null ? "ring-2 ring-slate-900 ring-offset-2" : ""
            }`}
          >
            A
          </button>
        </div>
      )}
    </div>
  );
}

/**
 * **A party's colour belongs to the party, not to the chart it lands in.**
 *
 * Owner, 10 Sep 2026: *"I don't fucking understand why each party's colour
 * keeps changing. They should be the same in all deals."* He is right, and it
 * was a real defect rather than a preference. `colourFor` already hashed a key
 * so that one subject kept one colour — but the three places that draw a party
 * handed it three different keys for the same party:
 *
 *   consignment/page.tsx      `earn-${providerId}`   and  `party-${providerId}`
 *   consignment/records       `party-${label}`        (the party's NAME)
 *   deals/[id]/page.tsx       `party-${providerId}`
 *
 * Three namespaces, three hashes, three colours for one company. The earnings
 * ring and the stake ring on the same screen disagreed with each other.
 *
 * So a party's colour is resolved here and nowhere else, from its provider id,
 * and every ring, bar, dot and legend asks this function.
 *
 * **The admin can set it.** *"I want each party to have a set colour which can
 * be selected by the admin."* A stored value on `consignment_providers.color`
 * wins over the derived one; the derived one is what a new party gets so that
 * nothing is ever colourless while nobody has chosen.
 */

/**
 * Bright enough to hold a dark navy panel, dark enough to hold white.
 *
 * The deal panes are `#0f172a` now, so the old slice palette — teal #0d9488,
 * indigo #4338ca — sank into the background. Every value here was picked to
 * clear roughly 4.5:1 against that navy AND stay legible as a 12px dot on
 * white, because a party's colour appears on both surfaces on the same screen.
 *
 * No pure red and no pure green: two parties at fifty-fifty must read as a
 * split, not as a pass/fail. That constraint is inherited from the palette
 * this replaces and has not stopped being true.
 */
export const PARTY_COLOURS = [
  "#38bdf8", // sky      — bright cyan-blue
  "#fbbf24", // amber    — gold
  "#a78bfa", // violet
  "#34d399", // emerald  — mint, not a "good" green
  "#fb7185", // rose     — pink, not a "bad" red
  "#22d3ee", // cyan
  "#f9a8d4", // blossom
  "#facc15", // lemon
  "#c4b5fd", // lilac
  "#5eead4", // aqua
] as const;

/** Every colour a party may be given, for the picker. */
export const PARTY_SWATCHES: readonly string[] = PARTY_COLOURS;

/** `#rgb` or `#rrggbb`, so a hand-typed value cannot reach an inline style. */
const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;

export function isPartyColour(v: unknown): v is string {
  return typeof v === "string" && HEX.test(v.trim());
}

/**
 * The colour for one party, anywhere it appears.
 *
 * `stored` is whatever the admin chose, and it wins when it is a real hex
 * value. Otherwise the id picks a slot. Multiplied before the modulo because
 * consecutive ids — which is exactly what a small book has — would otherwise
 * land on neighbouring hues and undo the spacing the palette was chosen for.
 */
export function partyColour(providerId: number | string, stored?: string | null): string {
  if (isPartyColour(stored)) return stored.trim().toLowerCase();
  /* NaN and Infinity index the tuple as `undefined`, and the tuple's index
     type hides that from the compiler -- `stroke={undefined}` paints an arc
     black and `background: undefined` paints a dot transparent. Ids come from
     the database today, so this is a guard rather than a fix, but the function
     claims to return a string and now does. */
  const n =
    typeof providerId === "number"
      ? Number.isFinite(providerId)
        ? Math.abs(Math.trunc(providerId))
        : 0
      : Math.abs([...providerId].reduce((a, c) => (a * 31 + c.charCodeAt(0)) | 0, 7));
  return PARTY_COLOURS[(n * 3) % PARTY_COLOURS.length];
}

/**
 * The same resolution for a whole book at once.
 *
 * A page usually has the providers in hand already; this saves it threading the
 * stored value through every slice it builds.
 */
export function partyColourMap(
  providers: readonly { id: number; color?: string | null }[]
): Map<number, string> {
  return new Map(providers.map((p) => [p.id, partyColour(p.id, p.color)]));
}

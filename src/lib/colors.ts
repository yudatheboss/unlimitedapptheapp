/**
 * **One colour per action, for every screen that shows that action.**
 *
 * Colour is how the floor reads this software. Somebody who has learned that
 * green means cleaned should not have to relearn it one page later, and until
 * 19 Aug 2026 they did: the dashboard kept a second, lighter table for the dots
 * on its dark hero panel, so "Average time to repair" on a white card and
 * "Units tested" on the dark panel were two different blues for the same idea.
 * The QR tile was a burnt orange close enough to Pulled from stock to read as
 * the same thing, while the QR bar beside it was amber.
 *
 * So there is one table, here, with no "use client" on it, and every surface
 * imports from it: the dashboard tiles, the processed chart, the pace page and
 * the drill-downs those tiles open.
 *
 * **Every value has to be legible on white and on `slate-900`.** That constraint
 * is what removed the second table rather than merely syncing it — `packed` used
 * to be #4a3aa7, which all but vanished on the dark panel, so it is a lighter
 * violet that still holds up on white.
 *
 * Amber for QR coded is deliberate and is not a blue: it sits immediately beside
 * Tested on the chart, and a second blue would rebuild the exact confusion that
 * splitting QR coding out of testing was meant to remove.
 *
 * These are validated categorical slots — see the dataviz palette. Changing one
 * means changing it for every screen at once, which is the point.
 */
export const STAGE_COLORS = {
  qrCoded: "#eda100",
  tested: "#3987e5",
  cleaned: "#1baf7a",
  packed: "#6f5fd6",
  trashed: "#e34948",
} as const;

/** The same colours keyed by the state a scan lands on, for the drill-downs. */
export const STATE_COLORS: Record<string, string> = {
  REPAIRED: STAGE_COLORS.tested,
  CLEANED: STAGE_COLORS.cleaned,
  FULFILLED: STAGE_COLORS.packed,
  TRASH: STAGE_COLORS.trashed,
};

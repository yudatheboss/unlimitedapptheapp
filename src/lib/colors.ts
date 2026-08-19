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

/* -------------------------------------------------------- warehouses ------ */

/**
 * **A colour per building, so you never have to read the switch to know where
 * you are.**
 *
 * Two grey pills with a white one for the active choice told you which was
 * selected only if you looked directly at it. These are far enough apart to
 * register from across the room, which is the point on a warehouse floor.
 *
 * Keyed by the warehouse `code`, not its id, so a new building gets a colour by
 * being given one here rather than by happening to be third in the table.
 */
export const WAREHOUSE_COLORS: Record<string, { dot: string; on: string; ring: string }> = {
  GROVELAND: { dot: "#f59e0b", on: "bg-amber-500 text-white", ring: "ring-amber-300" },
  NEWYORK: { dot: "#6366f1", on: "bg-indigo-500 text-white", ring: "ring-indigo-300" },
};

/** Anything not listed above, and the combined view. */
export const WAREHOUSE_FALLBACK = { dot: "#64748b", on: "bg-slate-700 text-white", ring: "ring-slate-300" };

export function warehouseColor(code: string) {
  return WAREHOUSE_COLORS[code] ?? WAREHOUSE_FALLBACK;
}

/**
 * **Grid lines, tick labels and tooltips, coloured for the surface underneath.**
 *
 * Every chart on the admin screens drew its furniture in a warm grey — `#e1e0d9`
 * rules, `#898781` labels, `#2c2c2a` on the navy panel, a `#ffffff` hairline
 * between stacked bars. Those were correct when the application's ground was an
 * off-white. It is not: the ground is a blue-tinted slate and the panes are a
 * blue-white (`--color-app`, `--color-pane` in `globals.css`), and a beige rule
 * on a blue-white card does not read as faint, it reads as dirty. A white
 * hairline on the same card reads as a stripe brighter than either bar it
 * separates.
 *
 * It was the same four values wrong in four files, which is why they are here
 * and not repeated — the same reason `@/lib/colors` exists for the stage
 * palette. **This is chart ink, not the stage palette**: nothing in here ever
 * names a machine, a stage or a person. Anything that does belongs in
 * `@/lib/colors` so that one action keeps one colour on every screen.
 *
 * There are exactly two surfaces in this application, so there are exactly two
 * sets: the light `pane` and the navy `pane-ink`. The values track the
 * variables those utilities are built from — change one there and change it
 * here, and nowhere else.
 */

/** Drawn on `pane-ink` (`--color-ink`, #0f172a). */
export const INK_CHART = {
  /** Faint enough to sit behind the data, cool enough to belong to the panel. */
  grid: "#233048",
  /** 11px labels have to clear 4.5:1 on the navy. This is roughly 7:1. */
  tick: "#8598b5",
  tooltipBg: "#1b2740",
  tooltipEdge: "#2c3a57",
  /** The panel itself, for dot outlines that need to punch a hole in the line. */
  surface: "#0f172a",
} as const;

/** Drawn on `pane` (`--color-pane`, #f7faff). */
export const PANE_CHART = {
  grid: "#dce7f8",
  tick: "#64748b",
  /** Also the hairline between stacked segments — the pane, never white. */
  surface: "#f7faff",
  edge: "#cddcf4",
} as const;

/** One shadow for every chart tooltip, so they all lift by the same amount. */
export const TOOLTIP_SHADOW = "0 8px 24px -12px rgba(15,23,42,0.35)";

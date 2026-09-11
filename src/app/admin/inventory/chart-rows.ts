/**
 * **What the stock chart draws, decided where the server can ask.**
 *
 * This is a plain module on purpose. `InventoryChart` carries `"use client"`
 * because it renders Recharts, and every export of a `"use client"` module
 * becomes a *client reference* -- not a function. The page is a server
 * component, so when it imported `chartableRows` from the chart and called it
 * during render, the call hit a reference instead of a function and the whole
 * route threw before it rendered a byte. A black page, on the busiest screen in
 * the app. The compiler cannot see this: the types are real, only the runtime
 * value is not.
 *
 * So anything both sides need lives here, where neither directive applies.
 */

export interface ModelRow {
  itemName: string;
  model: string;
  /** Another model on this chart carries the same name — see NameTick. */
  sharedName?: boolean;
  counts: Record<string, number>;
  avgPrice: number;
}

/**
 * Pipeline order, left → right — in-building states only. A fulfilled, sold,
 * or trashed machine is not inventory, so it has no bar here (it lives in the
 * "Left the building" tiles). NEW is drawn like CLEANED: ready to sell —
 * omitting it hid every new-in-box unit from the graph.
 * Colors are validated categorical slots.
 */
export const STATE_SERIES = [
  { key: "UNPROCESSED", label: "Unprocessed", color: "#eda100" },
  { key: "REPAIRED", label: "Repaired", color: "#2a78d6" },
  { key: "CLEANED", label: "Cleaned", color: "#1baf7a" },
  { key: "NEW", label: "New in box", color: "#4a3aa7" },
] as const;

/**
 * **A bar is worth drawing at ten machines.**
 *
 * Owner, 10 Sep 2026: *"For the bar chart in the inventory, the ones that go
 * from left to right, there's no need to show them after ten units... we added
 * back the line items at the bottom, so if we have the line items we don't
 * need to show the bar chart. It's taking up way too much space."*
 *
 * The chart gives every model a 54px row whether it holds four hundred
 * machines or one, so a long tail of ones and twos pushed the models that
 * matter off the screen: 102 models, a 5,548px chart. Nothing is lost by
 * dropping them — the table directly underneath lists every model in the
 * building, which is the whole reason it was put back.
 */
export const MIN_BAR_UNITS = 10;

/** How many machines this model holds across the stages currently shown. */
export function unitsInRow(r: ModelRow, states: readonly string[]): number {
  return STATE_SERIES.filter((s) => states.includes(s.key))
    .reduce((a, s) => a + (r.counts[s.key] ?? 0), 0);
}

/** The models big enough to be worth a row of the chart. */
export function chartableRows<T extends ModelRow>(rows: T[], states: readonly string[]): T[] {
  return rows.filter((r) => unitsInRow(r, states) >= MIN_BAR_UNITS);
}

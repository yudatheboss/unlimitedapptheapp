import { cookies } from "next/headers";
import { db } from "./db";
import type { Employee } from "./types";

/**
 * Which building you are looking at.
 *
 * **Groveland refurbishes. New York only ships.** Same software, same state
 * machine, fewer stations — a warehouse is a column and a filter, not a second
 * system. `WAREHOUSES.md` has the reasoning.
 *
 * Admins and partners switch freely. Everybody else is pinned to the building
 * their account belongs to: a New York manager has no business reading Florida's
 * floor, and the switch is not a filter they can undo.
 */

export const WAREHOUSE_COOKIE = "inv_warehouse";

export type Warehouse = {
  id: number;
  code: string;
  name: string;
  /** 0 = fulfilment only: no tester, no cleaner, no scrapping. */
  refurbishes: number;
  goflow_warehouse_id: string | null;
  active: number;
};

export async function allWarehouses(): Promise<Warehouse[]> {
  const conn = await db();
  return conn.all<Warehouse>(
    "SELECT id, code, name, refurbishes, goflow_warehouse_id, active FROM warehouses WHERE active = 1 ORDER BY id"
  );
}

export async function warehouseById(id: number): Promise<Warehouse | null> {
  const conn = await db();
  const w = await conn.get<Warehouse>(
    "SELECT id, code, name, refurbishes, goflow_warehouse_id, active FROM warehouses WHERE id = ?",
    [id]
  );
  return w ?? null;
}

/** Whoever may look at more than their own building. */
export function canSwitchWarehouse(me: Employee): boolean {
  return me.role === "admin" || me.role === "partner";
}

/**
 * The building this request is about.
 *
 * A worker or manager gets their own, always. An admin gets whatever they last
 * switched to, defaulting to their own — and their choice is only honoured if it
 * names a real, active building, so a stale or hand-edited cookie falls back
 * rather than showing an empty warehouse nobody can explain.
 */
export async function currentWarehouse(me: Employee): Promise<Warehouse> {
  const mine = (me as Employee & { warehouse_id?: number | null }).warehouse_id ?? null;
  const list = await allWarehouses();
  const fallback = list.find((w) => w.id === mine) ?? list[0];

  if (!canSwitchWarehouse(me)) return fallback;

  const store = await cookies();
  const picked = Number(store.get(WAREHOUSE_COOKIE)?.value ?? "");
  const hit = list.find((w) => w.id === picked);
  return hit ?? fallback;
}

/**
 * **There is no per-building restriction on stations or states, and there never was.**
 *
 * Two functions used to live here — `stationsAllowedAt` and `statesAllowedAt` —
 * saying that a fulfilment-only site had no tester, no cleaner and no scrapping,
 * and that New York held only finished stock. `GUARDRAILS.md` listed both as
 * live protections.
 *
 * **Nothing ever called either of them.** They were exported and never imported,
 * so the rule existed in prose only. New York's own data proved it: it held five
 * units in `VOID`, a state that list excluded. What actually kept New York to
 * finished stock was that all three of its workers held `stations=fulfiller` and
 * nothing else — staffing, not software.
 *
 * They are gone rather than wired up because New York now does the full range of
 * work (25 Aug 2026), so switching them on would have restricted nothing here
 * while newly restricting any fulfilment-only site added later — a behaviour
 * change nobody asked for, introduced by a function that had never once run.
 *
 * **What limits a building is who works there.** A station comes from
 * `employees.stations`; `scan.ts` gates on that, and on the scanner and the
 * machine being in the same building. Both of those are real and both are tested.
 *
 * `warehouses.refurbishes` stays, because it is still true and worth saying: it
 * describes what a site does and labels the building switch. It is not a guard.
 */

/* ----------------------------------------------------------- selling ------ */

/**
 * **Which building sells on eBay: Groveland, and only Groveland.**
 *
 * The eBay account ships from Groveland, the relister picks Groveland machines,
 * and an auction reserves a Groveland serial. New York holds finished stock for
 * a different channel and has no part in any of it.
 *
 * This existed only as a hardcoded `GROVELAND` inside `relist.ts`, which meant
 * the *runner* was correct while the *page* was not: `/admin/ebay` never asked
 * which building it was showing, so switching to New York redrew Groveland's
 * listings, Groveland's free stock and Groveland's reserved machines under a New
 * York header. Nothing was mis-stored; it simply read as though New York had
 * Arte Evos on auction.
 *
 * A rule that is written down once and enforced in one place cannot drift
 * between the runner and the screen.
 */
export const EBAY_WAREHOUSE_ID = 1;

/** True only for the building whose stock eBay sells. */
export function sellsOnEbay(w: Pick<Warehouse, "id">): boolean {
  return w.id === EBAY_WAREHOUSE_ID;
}

/* --------------------------------------------------------- combined ------- */

/**
 * **The combined view: every building at once, read-only.**
 *
 * Stored as warehouse id `0` in the same cookie. That is deliberate and it is
 * what makes this safe: `currentWarehouse` looks the cookie up in the list of
 * real buildings and falls back when it finds nothing, so every page that has
 * not been taught about the combined view keeps showing one building instead of
 * showing an empty one. Nothing had to be changed for that to be true.
 *
 * Only screens that opt in by calling `currentView` see it, and only for
 * reading. A page that creates anything must use `currentWarehouse`: "which
 * building did this batch arrive at" has no answer in a combined view, and
 * guessing would put stock in the wrong state.
 */
export const WAREHOUSE_ALL = 0;

/**
 * **Why `0` works everywhere rather than needing a branch per query.**
 *
 * Scoped queries filter with `warehouse_id = COALESCE(NULLIF(?,0), warehouse_id)`.
 * Pass a real id and that is `warehouse_id = 5`. Pass `0` and `NULLIF` makes it
 * NULL, `COALESCE` falls back to the column, and the test becomes
 * `warehouse_id = warehouse_id` — true for every row.
 *
 * One token per query, the same number of parameters, and no function has to
 * know whether it is being asked about one building or all of them. The
 * alternative was sixteen functions each growing a branch, which is sixteen
 * chances to get it wrong and one more thing to forget on the next query.
 */

export type View =
  | { all: true; warehouses: Warehouse[]; label: string }
  | { all: false; warehouses: [Warehouse]; label: string };

/**
 * What this request is looking at: one building, or all of them.
 *
 * Combined is offered only to whoever may switch at all. Everybody else has one
 * building and no choice to make.
 */
export async function currentView(me: Employee): Promise<View> {
  const list = await allWarehouses();
  if (canSwitchWarehouse(me)) {
    const store = await cookies();
    if (Number(store.get(WAREHOUSE_COOKIE)?.value ?? "") === WAREHOUSE_ALL && list.length > 1) {
      return { all: true, warehouses: list, label: "All warehouses" };
    }
  }
  const one = await currentWarehouse(me);
  return { all: false, warehouses: [one], label: one.name };
}

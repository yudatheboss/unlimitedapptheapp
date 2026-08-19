/**
 * What counts as work, in one place.
 *
 * A scan row is either **a job somebody did** or **a note the system wrote about
 * itself**. Every screen that credits a person, counts a stage, times a step or
 * pays out money means the first kind, and until 18 Aug 2026 there was no way to
 * ask for it.
 *
 * The cost of that: the client-sale swap and the reservation swap both write a
 * row saying "the commitment moved to another machine". Both set `accepted` and
 * a `to_state`, because that is all the log could express — so two cleaners
 * appeared on the technicians leaderboard having repaired nothing, and $2,601 of
 * value was credited to people for work they never did.
 *
 * **The note is not wrong and is not deleted.** It belongs in that machine's
 * history; the office needs to be able to see that a commitment moved. It simply
 * is not a job, and this is how a query says so.
 *
 * Use `REAL_WORK` in every query that counts what a person did. Leave it out
 * only when reading a machine's own history, where the notes are the point.
 */

/** Append to a WHERE clause. `alias` is the scans table's alias. */
export function realWork(alias = "s"): string {
  return `${alias}.bookkeeping = 0`;
}

/** The same thing, for queries whose scans table is plain `scans`. */
export const REAL_WORK = "bookkeeping = 0";


/* ------------------------------------------------------------- check-in --- */

/**
 * **Booking a machine in is not testing it.**
 *
 * `createUnits` writes a first scan for every machine so its origin is on the
 * record, and it puts the *batch kind* in `from_state` — SHIPMENT, DELIVERY,
 * EXISTING or RETURNS. Those are not unit states and nothing else ever writes
 * them, which makes them an exact marker for "this row is the machine arriving".
 *
 * They were being counted as work. On 19 Aug 2026, 648 of the 1,061 scans the
 * dashboard chart drew as "tested" were check-ins — **61% of the bar** — so a
 * morning spent printing QR codes read as a morning spent testing, and the
 * tester leaderboard credited whoever ran the labels.
 *
 * Counting them is not wrong everywhere: intake is real work and belongs on a
 * throughput chart. It just belongs in its own colour, never inside testing.
 */
export const INTAKE_ORIGINS = ["SHIPMENT", "DELIVERY", "EXISTING", "RETURNS"] as const;

/** True when this scan is a machine being booked in rather than worked on. */
export function isCheckIn(fromState: string | null | undefined): boolean {
  return fromState != null && (INTAKE_ORIGINS as readonly string[]).includes(fromState);
}

/** SQL form, for queries that must exclude check-ins from real work. */
export function notCheckIn(alias = "s"): string {
  return `${alias}.from_state NOT IN (${INTAKE_ORIGINS.map((o) => `'${o}'`).join(", ")})`;
}

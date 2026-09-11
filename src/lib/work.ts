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


/* ------------------------------------------------------------ qr coded --- */

/**
 * **Printing a QR code is not testing a machine.**
 *
 * `createUnits` writes a first scan for every machine so its origin is on the
 * record, and it puts the *batch kind* in `from_state` — SHIPMENT, DELIVERY,
 * EXISTING or RETURNS. Those are not unit states and nothing else ever writes
 * them, which makes them an exact marker for "this row is the machine arriving".
 *
 * They were being counted as work. On 19 Aug 2026, 648 of the 1,061 scans the
 * dashboard chart drew as "tested" were QR coding — **61% of the bar** — so a
 * morning spent printing QR codes read as a morning spent testing, and the
 * tester leaderboard credited whoever ran the labels.
 *
 * Counting them is not wrong everywhere: QR coding is real work and belongs on a
 * throughput chart. It just belongs in its own colour, never inside testing.
 *
 * **The metric is called QR coded, and there is only one of it.** It was briefly
 * also called "checked in", which was the same number under a second name.
 */
export const QR_ORIGINS = ["SHIPMENT", "DELIVERY", "EXISTING", "RETURNS"] as const;

/** True when this scan is a machine being QR coded rather than worked on. */
export function isQrCoded(fromState: string | null | undefined): boolean {
  return fromState != null && (QR_ORIGINS as readonly string[]).includes(fromState);
}

/** SQL form, for queries that must exclude QR coding from bench work. */
export function notQrCoded(alias = "s"): string {
  return `${alias}.from_state NOT IN (${QR_ORIGINS.map((o) => `'${o}'`).join(", ")})`;
}

/**
 * **Machines handled: the work, not the arrival.**
 *
 * Owner, 10 Sep 2026: *"Machines handled should not include QR code
 * machines."* He is right, and it is a double count rather than a mislabel.
 * `QR_ORIGINS` marks the row `createUnits` writes when a machine is checked in
 * and labelled. Every machine that is later tested, cleaned, packed or thrown
 * out was already counted once at that arrival, so a machine that arrives and
 * is then tested added 2 to the headline. The busier the intake day, the more
 * the number overstated the bench — on 19 Aug 2026 QR coding was 61% of what
 * the chart drew as testing, which is the same defect one layer down.
 *
 * QR coding is still real work and still has its own colour on the processed
 * chart. It is just not a machine handled, because the machine it refers to is
 * counted again the moment somebody actually works on it.
 *
 * Written here, beside the definition of what QR coding is, because the
 * headline figure and the area chart beneath it are computed in two different
 * files and have to agree. They disagreed with the leaderboard for a week the
 * last time this was two expressions.
 */
export function machinesHandled(s: {
  REPAIRED?: number; CLEANED?: number; NEW?: number; FULFILLED?: number; TRASH?: number;
}): number {
  return (s.REPAIRED ?? 0) + (s.CLEANED ?? 0) + (s.NEW ?? 0) + (s.FULFILLED ?? 0) + (s.TRASH ?? 0);
}

/** The same total from a day point, which names the stages in the chart's words. */
export function machinesHandledOnDay(d: {
  tested: number; cleaned: number; packed: number; trashed: number;
}): number {
  return d.tested + d.cleaned + d.packed + d.trashed;
}

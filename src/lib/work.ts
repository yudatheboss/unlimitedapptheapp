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

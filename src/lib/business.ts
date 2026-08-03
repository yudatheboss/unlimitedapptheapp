/**
 * When this business became ours.
 *
 * The Amazon account carries two years of history, but the company was bought on
 * **1 May 2026**. Everything before that date — 7,036 orders, $1.16M of sales,
 * 876 returns, $139,909 of refunds — belonged to the previous owner. It is not
 * our revenue, not our loss, and not our returns to process.
 *
 * This is one constant rather than a date typed into each query, because the
 * cost of getting it wrong in one place is a report that quietly includes
 * somebody else's business. It also explains an earlier misreading: volume
 * jumping from ~305 units a month to ~2,232 in May looked like a step change in
 * performance, and was in fact the acquisition.
 *
 * Airbyte keeps syncing the full history and that is fine — the raw `amazon`
 * schema is Amazon's record, not ours. Everything *we* derive from it starts
 * here.
 */
export const BUSINESS_START = "2026-05-01";

/** For SQL comparisons against a timestamp column. */
export const BUSINESS_START_TS = `${BUSINESS_START}T00:00:00Z`;

/** Whether a date belongs to us or to whoever ran this before. */
export function isOurs(date: string | Date | null | undefined): boolean {
  if (!date) return false;
  const d = typeof date === "string" ? date : date.toISOString();
  return d >= BUSINESS_START;
}

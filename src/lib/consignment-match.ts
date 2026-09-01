/**
 * Match a seller's report line to an open placement line.
 *
 * Exact sku / model / name first, then a fuzzy name score. The preview UI
 * still asks a person to confirm; unmatched stay visible.
 */

/* **Matching was removed on 1 Sep 2026.** `suggestMatch`, `MatchTarget`,
   `MatchSuggestion` and the name-similarity scorer lived here and pointed a
   settlement line at a deal line. It never once ran on real data: it auto-filled
   only on an agreeing SKU or model number, and not one of VIP's 199 settlement
   lines carries a SKU, so every line fell to a name score deliberately capped
   below the auto threshold and waited for a person who was never asked.

   Owner: *"the matching is bullshit, it doesn't work. It's very simple. We're
   gonna have a count of the items that we provide and the items that they
   sell."* The code is in git and the data it produced is exported to
   `2026-09-01-consignment-matching-retired.json`.

   What is left below is the two parsers and the payment allocator, which are
   about reading a spreadsheet and splitting a wire, and were never matching. */

export function parseMoney(v: unknown): number | null {
  const n = Number(String(v ?? "").replace(/[$,\s]/g, ""));
  return Number.isFinite(n) && n > 0 ? n : null;
}

export function parseQty(v: unknown): number | null {
  const n = Number(String(v ?? "").replace(/[, ]/g, ""));
  if (!Number.isFinite(n) || n <= 0 || !Number.isInteger(n)) return null;
  return n;
}

/**
 * Fill the oldest settlements first. Leftover stays unallocated.
 *
 * Their memo is a date range, so a payment usually lines up with one
 * settlement's payout exactly. When it does not, oldest-first is the ordinary
 * reading of "a payment against what is owed", and anything left over is shown
 * rather than forced onto a settlement it may not belong to.
 */
export function allocateFifo(
  amount: number,
  owed: { report_id: number; owed: number }[]
): { reportId: number; amount: number }[] {
  let left = amount;
  const out: { reportId: number; amount: number }[] = [];
  for (const row of owed) {
    if (left <= 0) break;
    const take = Math.min(left, row.owed);
    if (take > 0) {
      out.push({ reportId: row.report_id, amount: Math.round(take * 100) / 100 });
      left -= take;
    }
  }
  return out;
}

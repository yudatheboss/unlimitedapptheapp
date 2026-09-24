/**
 * Money is held in integer cents everywhere: in the database, in arithmetic,
 * in allocation. Dollars exist only at the two edges, a form field coming in
 * and a label going out. A float that has been added to itself a few thousand
 * times is not a number anybody should be paid.
 */

/** "$1,234.56". Whole dollars when `whole` is set, for headline figures. */
export function usd(cents: number, whole = false): string {
  const n = (Number(cents) || 0) / 100;
  return n.toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: whole ? 0 : 2,
  });
}

/** Compact for tight spaces: $1.2M, $784K, $950. */
export function usdShort(cents: number): string {
  const n = (Number(cents) || 0) / 100;
  const abs = Math.abs(n);
  if (abs >= 1_000_000) return `$${(n / 1_000_000).toFixed(abs >= 10_000_000 ? 0 : 1)}M`;
  if (abs >= 10_000) return `$${Math.round(n / 1000)}K`;
  if (abs >= 1_000) return `$${(n / 1000).toFixed(1)}K`;
  return `$${Math.round(n)}`;
}

/**
 * Parse a dollar amount typed by a person into cents. Accepts "$1,250",
 * "1250.5", " 1250 ". Returns null for anything that is not a plain
 * non-negative amount, rather than guessing what was meant.
 */
export function parseCents(input: unknown): number | null {
  if (input === null || input === undefined) return null;
  const s = String(input).trim().replace(/[$,\s]/g, "");
  if (s === "" || !/^\d+(\.\d{0,2})?$/.test(s)) return null;
  const [whole, frac = ""] = s.split(".");
  const cents = Number(whole) * 100 + Number((frac + "00").slice(0, 2));
  return Number.isSafeInteger(cents) ? cents : null;
}

/** "38.5%". Trailing zeros dropped. */
export function pct(n: number, digits = 1): string {
  const v = Number(n) || 0;
  return `${Number(v.toFixed(digits))}%`;
}

/** "4.75x" */
export function multiple(n: number): string {
  return `${(Number(n) || 0).toFixed(2)}x`;
}

/**
 * Divide `totalCents` between parties in proportion to `weights`, so that the
 * parts always add back to the total exactly.
 *
 * Largest remainder: everybody gets the floor of their share, and the cents
 * left over go one each to the largest fractional remainders. Ties break by
 * position, so the same inputs always give the same answer. Negative or
 * non-finite weights count as zero. With no positive weight nothing is handed
 * out, because there is nobody it could honestly belong to.
 */
export function allocate(totalCents: number, weights: number[]): number[] {
  const total = Math.max(0, Math.round(Number(totalCents) || 0));
  const w = weights.map((x) => (Number.isFinite(x) && x > 0 ? x : 0));
  const sum = w.reduce((a, b) => a + b, 0);
  if (sum <= 0 || total === 0) return w.map(() => 0);

  const exact = w.map((x) => (total * x) / sum);
  const out = exact.map((x) => Math.floor(x));
  let left = total - out.reduce((a, b) => a + b, 0);
  const order = exact
    .map((x, i) => ({ i, r: x - Math.floor(x) }))
    .filter(({ i }) => w[i] > 0)
    .sort((a, b) => b.r - a.r || a.i - b.i);
  for (let k = 0; left > 0 && order.length > 0; k = (k + 1) % order.length) {
    out[order[k].i] += 1;
    left -= 1;
  }
  return out;
}

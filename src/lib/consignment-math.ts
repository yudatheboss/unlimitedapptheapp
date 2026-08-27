/**
 * What a consignment line is worth to each party.
 *
 * This is pure arithmetic with no database in it, because it is the part that
 * must be right. The figures used to be computed inside one growing SQL
 * statement; two term regimes, refunds taken before the split and per-line base
 * cost made that unreadable, and an unreadable money query is one nobody can
 * check.
 *
 * **Two regimes, stored per placement, never assumed.** The real agreements
 * changed shape partway through:
 *
 * - `waterfall` (VIP orders #1–5). Unlimited recovers the base cost of the
 *   goods first, a platform fee comes off the gross, and what is left is split
 *   with the seller. A line with no base cost, which is how loose pods
 *   (*sueltas*) are written, simply recovers nothing and splits the rest.
 * - `straight` (VIP orders #6 onward). The whole net is split with the seller.
 *   Quantities only, no unit prices, which is what the app's own Sale &
 *   Profit-Share Agreement prints today.
 *
 * **Refunds come off before anybody's split**, which the settlements state
 * plainly: gross 8,766 less refunds 2,676 is 6,090, and the supplier's half is
 * 3,045.
 */

export type Terms = "straight" | "waterfall";

export type LineTerms = {
  terms: Terms;
  /** Seller's cut of what is left to split. 50 is fifty-fifty. */
  sellerSplitPct: number;
  /** Of OUR remainder, what a third-party provider takes. 0 when it is ours. */
  providerOfRemainderPct: number;
  /** Waterfall only. Comes off the gross before anything is recovered. */
  platformFeePct: number;
};

export type LineMoney = {
  /** qty sold times the price the settlement reported. */
  gross: number;
  /** This line's share of the settlement's refunds, already apportioned. */
  refund: number;
  /** Base cost of the goods on this line, recovered first under waterfall. */
  baseCost: number;
};

export type Split = {
  gross: number;
  refund: number;
  /** gross less refunds. What there is to divide. */
  net: number;
  platformFee: number;
  baseCostRecovered: number;
  /** What was left after fee and cost recovery, before the seller's cut. */
  remainder: number;
  sellerShare: number;
  /** Ours, including any base cost recovered. */
  ourShare: number;
  providerShare: number;
};

const clamp = (n: number) => (Number.isFinite(n) && n > 0 ? n : 0);

/**
 * Split one line's money.
 *
 * Order matters and follows the agreements: refunds, then the platform fee,
 * then cost recovery, then the split. Every step is floored at zero, so a line
 * that refunded more than it sold cannot hand somebody a negative share or
 * recover a cost that was never earned.
 */
export function splitLine(money: LineMoney, terms: LineTerms): Split {
  const gross = clamp(money.gross);
  const refund = Math.min(clamp(money.refund), gross);
  const net = gross - refund;

  const platformFee =
    terms.terms === "waterfall" ? Math.min(net, (gross * clamp(terms.platformFeePct)) / 100) : 0;

  const afterFee = net - platformFee;
  /* Recovered out of what is actually there. A line that did not earn its cost
     back does not get to invent the difference. */
  const baseCostRecovered =
    terms.terms === "waterfall" ? Math.min(clamp(money.baseCost), afterFee) : 0;

  const remainder = afterFee - baseCostRecovered;
  const sellerPct = Math.min(100, clamp(terms.sellerSplitPct));
  const sellerShare = (remainder * sellerPct) / 100;
  const oursBeforeProvider = remainder - sellerShare;
  const providerShare = (oursBeforeProvider * Math.min(100, clamp(terms.providerOfRemainderPct))) / 100;

  return {
    gross,
    refund,
    net,
    platformFee,
    baseCostRecovered,
    remainder,
    sellerShare,
    /* Cost recovery is ours before any split, so it is added back on. */
    ourShare: baseCostRecovered + (oursBeforeProvider - providerShare),
    providerShare,
  };
}

export function emptySplit(): Split {
  return {
    gross: 0, refund: 0, net: 0, platformFee: 0, baseCostRecovered: 0,
    remainder: 0, sellerShare: 0, ourShare: 0, providerShare: 0,
  };
}

export function addSplit(a: Split, b: Split): Split {
  return {
    gross: a.gross + b.gross,
    refund: a.refund + b.refund,
    net: a.net + b.net,
    platformFee: a.platformFee + b.platformFee,
    baseCostRecovered: a.baseCostRecovered + b.baseCostRecovered,
    remainder: a.remainder + b.remainder,
    sellerShare: a.sellerShare + b.sellerShare,
    ourShare: a.ourShare + b.ourShare,
    providerShare: a.providerShare + b.providerShare,
  };
}

/**
 * Spread a settlement's refunds across its lines, in proportion to what each
 * line sold.
 *
 * **Across every line, not only the matched ones.** A settlement can cover "5
 * selected SKUs of 83", and its refund total belongs to the whole document. If
 * only the matched lines absorbed it they would carry refunds that were not
 * theirs, and our share would read low.
 */
export function apportionRefunds(
  refundTotal: number,
  lineGross: number[]
): number[] {
  const total = lineGross.reduce((a, g) => a + clamp(g), 0);
  const refunds = clamp(refundTotal);
  if (total <= 0 || refunds <= 0) return lineGross.map(() => 0);
  return lineGross.map((g) => (clamp(g) * refunds) / total);
}

/** Money rounded the way money is read, so a sum of shares matches the total. */
export function money(n: number): number {
  return Math.round((Number.isFinite(n) ? n : 0) * 100) / 100;
}

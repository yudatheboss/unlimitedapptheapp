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

/* ----------------------------------------------------------- the pie ------
 * Dividing the owners' pool.
 *
 * **This is the whole of the new money model.** `splitLine` above already takes
 * a line from gross down to `remainder` — through refunds, the platform fee,
 * cost recovery and the seller's cut, under two live term regimes. What is left
 * is the pool, and a deal's owners hold percentages of it.
 *
 * A deal stopped being ours: other people's product goes to VIP through us, and
 * each truck has its own funding. See `CONSIGNMENT_SPLITS.md`.
 * ------------------------------------------------------------------------ */

/**
 * The owners' pool: what is left of a line after the seller has taken theirs.
 *
 * **This exists because `remainder` is a trap.** In `Split` above, `remainder`
 * means what there is to divide *before* the seller's cut — the seller's share
 * is then taken out of it. So `remainder` is not the pool, and reading it as one
 * hands every owner twice what they are owed. The first version of
 * `CONSIGNMENT_SPLITS.md` made exactly that mistake and the smoke test caught
 * it; this function exists so nobody can make it again by reaching for the
 * nearest plausible field.
 *
 * `baseCostRecovered` is deliberately not in the pool. It is money coming back
 * to whoever fronted the cost of the goods, not proceeds to be split — which is
 * how `splitLine` already treats it, adding it to our side before any split.
 */
/**
 * What a line leaves to be divided among the deal's parties.
 *
 * **One division, not two.** The money used to come apart in two steps — the
 * seller took a cut, then the owners shared what was left — and the first step
 * had no reason to exist. Owner, 3 Sep 2026: *"VIP is simply part deal owner.
 * It doesn't matter if he sells it or buys it, it's irrelevant."*
 *
 * So this is everything after the deductions that are genuinely costs — refunds
 * off the top, the platform's fee, and any base cost recovered — and it is
 * handed whole to `distributePool` across every party including the seller.
 * Identical arithmetic to the old two-step whenever the seller's percentage is
 * the party row's percentage, which is how the migration set it.
 */
export function distributableOf(split: Split): number {
  return Math.max(0, split.remainder);
}

export function poolOf(split: Split): number {
  return Math.max(0, split.remainder - split.sellerShare);
}

export type Owner = {
  providerId: number;
  /** Share of the pool. The rows on one deal are expected to sum to 100. */
  pct: number;
};

export type OwnerShare = { providerId: number; amount: number };

/**
 * Split a pool across owners so the parts add up to the whole, exactly.
 *
 * **Rounding to cents is done by largest remainder, not by rounding each share
 * on its own.** Three owners on a third each of $100 rounds to 33.33 three
 * times and loses a cent; a partner who is owed money is entitled to notice.
 * So every share is floored to a cent first and the leftover cents are handed
 * out one each, largest fractional part first. The result sums to the pool to
 * the penny for any set of percentages.
 *
 * **Percentages are normalised rather than trusted.** They are expected to sum
 * to 100 and the action that writes them enforces it, but a deal edited to 99
 * or 101 must not silently invent or lose money — dividing by the actual total
 * means the pool is always fully distributed and never over-distributed.
 *
 * An empty owner list returns nothing, which leaves the pool undistributed and
 * visible as such. That is correct for a deal nobody has apportioned yet: the
 * money exists and has no claimant, and inventing one would be worse.
 */
export function distributePool(pool: number, owners: Owner[]): OwnerShare[] {
  const live = owners.filter((o) => Number.isFinite(o.pct) && o.pct > 0);
  const total = live.reduce((a, o) => a + o.pct, 0);
  const cents = Math.round(clamp(pool) * 100);
  if (live.length === 0 || total <= 0 || cents <= 0) {
    return live.map((o) => ({ providerId: o.providerId, amount: 0 }));
  }

  const exact = live.map((o) => ({
    providerId: o.providerId,
    want: (cents * o.pct) / total,
  }));
  const out = exact.map((e) => ({ providerId: e.providerId, cents: Math.floor(e.want) }));
  let left = cents - out.reduce((a, o) => a + o.cents, 0);

  /* The leftover pennies go to the largest fractional parts, which is the
     ordinary apportionment rule and is deterministic: ties break on the order
     the owners were given, so the same deal always splits the same way. */
  const order = exact
    .map((e, i) => ({ i, frac: e.want - Math.floor(e.want) }))
    .sort((a, b) => b.frac - a.frac || a.i - b.i);
  for (const { i } of order) {
    if (left <= 0) break;
    out[i].cents += 1;
    left -= 1;
  }

  return out.map((o) => ({ providerId: o.providerId, amount: o.cents / 100 }));
}

/**
 * What a deal's owners actually divide.
 *
 * The pool is the summed remainder of every line, less the freight when this
 * deal is one where the owners share it. Owner, 3 Sep 2026: *"the freight is
 * part of the pie... in some cases someone will provide free shipping, in some
 * cases they won't."* So the deduction is a per-deal switch, and it is floored
 * at zero: freight larger than the proceeds cannot push a pool negative and
 * hand somebody a debt out of a split.
 */
export function poolForPlacement(
  remainderAcrossLines: number,
  freight: number | null,
  freightFromPool: boolean
): number {
  const pool = clamp(remainderAcrossLines);
  if (!freightFromPool) return pool;
  return Math.max(0, pool - clamp(freight ?? 0));
}

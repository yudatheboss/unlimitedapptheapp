/**
 * Which brand a model is, worked out from its name.
 *
 * **Derived, not stored, and that was the owner's call.** 1 Sep 2026: *"I guess
 * we could derive it from the name."* The alternative was a `brand` column on
 * `catalog` and 317 rows for somebody to fill in before anything worked. This
 * answers today, on every model, including ones added tomorrow.
 *
 * What it costs is the handful of names that carry two brands or none, and
 * those are named below rather than hidden.
 *
 * **A Nespresso machine is a Nespresso machine.** 25 models say both Nespresso
 * and their maker — "Nespresso Vertuo Coffee and Espresso Machine by De'Longhi",
 * "Nespresso Vertuo (Breville)" — because Nespresso licenses the build out. The
 * list is ordered so Nespresso wins, which is how the floor talks about them. It
 * does mean "show me the Breville ones" cannot be asked, and both are in stock.
 * Worth revisiting if that question ever gets asked in earnest.
 *
 * **30 of 317 models match nothing**, and most are one-offs with no stock:
 * AeroGarden, Anova, Blueair, Govee, Margaritaville, Midea, TiVo, TUMI. The ones
 * that do hold stock are All-Clad (25), MSI (15), PetSafe (4) and Sonos (2).
 * They are not in the list because a brand nobody filters by is a row of code
 * that only ever has to be maintained. Add one when somebody asks for it.
 *
 * One name can never be solved here: a model called plainly "Slow Cooker" has no
 * brand in it to find. That is a catalog naming problem, not a matching one.
 */

/** Ordered. First hit wins, which only matters for the Nespresso case above. */
const BRANDS: readonly (readonly [string, RegExp])[] = [
  ["DJI", /\bdji\b|osmo|mavic|\btello\b/i],
  ["Nespresso", /nespresso|vertuo|lattissima|aeroccino|citiz|essenza|pixie/i],
  ["De'Longhi", /de.?longhi|magnifica|specialista|dedica|livenza|pinguino|rapid crisp|true ?brew|eletta|dinamica|stilosa/i],
  ["Braun", /\bbraun\b|multiquick|multimix|pureflavor|brewsense|easyprep|puremix|optibrew|freshset|multiserve|triforce/i],
  ["Dyson", /\bdyson\b|airwrap|supersonic/i],
  ["Theragun", /theragun|therabody/i],
  ["Logitech", /logitech/i],
  ["Shark", /\bshark\b/i],
  ["Kenwood", /kenwood/i],
  ["Hoover", /\bhoover\b/i],
  ["Philips", /philips|\bsenseo\b/i],
  ["Roku", /\broku\b/i],
  ["Motorola", /motorola|\bmoto g\b/i],
  ["Blue Yeti", /blue yeti/i],
  ["Backbone", /backbone/i],
  ["Bosidin", /bosidin/i],
  ["AuraGlow", /auraglow/i],
  ["Honeywell", /honeywell|thermostat/i],
  ["Nintendo", /nintendo|pokemon/i],
];

/** Every brand that can be matched, in the order they are offered. */
export const BRAND_NAMES: readonly string[] = BRANDS.map(([b]) => b);

/** The brand of one product name, or null where the name does not say. */
export function brandOf(itemName: string | null | undefined): string | null {
  const n = String(itemName ?? "");
  if (!n) return null;
  for (const [brand, re] of BRANDS) if (re.test(n)) return brand;
  return null;
}

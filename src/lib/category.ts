/**
 * What kind of thing a model is.
 *
 * **This exists so the scanner can stop offering "throw it out" on a drone.**
 * Scrapping is a coffee-machine idea: a dead Magnifica is worth its parts or
 * nothing. A dead Mavic, a dead Sonos, a returned webcam — none of those go in a
 * skip, they get put aside and dealt with. Until now the catalog had no way to
 * tell them apart, so every model carried the same disposal choices.
 *
 * Four categories, chosen by the owner: coffee, appliance, accessory,
 * electronics.
 *
 * **The guesser is a starting point, not the answer.** It classifies 313 models
 * in one pass so nobody has to, and every one is overridable on the catalog
 * page. Where a rule and a person disagree, the person is right and the stored
 * value is what counts — this function is never consulted again once a model has
 * a category.
 */

export const CATEGORIES = ["coffee", "appliance", "accessory", "electronics"] as const;
export type Category = (typeof CATEGORIES)[number];

export const CATEGORY_LABEL: Record<Category, string> = {
  coffee: "Coffee machine",
  appliance: "Appliance",
  accessory: "Accessory / consumable",
  electronics: "Electronics",
};

/**
 * A part or a consumable — narrow words only.
 *
 * "Blender with plastic jug" is a blender; an earlier version matched the word
 * "jug" and filed it as a spare part. Anything vague enough to appear in
 * marketing copy has to stay out of this list.
 */
const PART =
  /\b(whisk|replacement|spare part|attachment|detail kit|accessory kit|dust brush|descal\w*|cleaning tablet|water filter|capsules?|pods?|carafe only|lid only|snack|cheez|melts|rice ?cakes?|smoothie|blanket)\b/i;

/**
 * The model number, which is a far better signal than the item name.
 *
 * DeLonghi and Nespresso coffee machines have carried these prefixes for
 * decades. `EN520SL` is a Lattissima whatever its description says — and its
 * description says "with Nespresso pods", which is exactly how it got filed as
 * a spare part on the first attempt.
 */
const COFFEE_MODEL = /^(EC|ECAM|ECP|ESAM|EXAM|EM|CAM|EN|ENV|BNV|ETAM|ESM|KG|ICM|EMF)\d/i;

const COFFEE_NAME =
  /\b(espresso|coffee|nespresso|magnifica|dedica|specialista|dinamica|lattissima|vertuo|citiz|pixie|essenza|inissia|eletta|rivelia|stilosa|perfecta|primadonna|truebrew|linea|maestro|aeroccino|frother|latte|brew ?sense|multiserve|pureflavor|drip|percolator|brewer|barista|burr|grinder)\b/i;

const ELECTRONICS =
  /\b(webcam|logitech|c920|msi|geforce|gtx|rtx|nvidia|synology|nas|dji|drone|mavic|osmo|tello|fpv|sonos|roku|tivo|govee|hue|speaker|yeti|camera|monitor|ssd|router|headphone|earbud|laptop|btc|mining|moto mod|stream 4k|sync box)\b/i;

/** First match wins. Order is the whole design; see the notes above. */
export function guessCategory(modelNumber: string, itemName: string | null): Category {
  const m = modelNumber ?? "";
  const n = itemName ?? "";
  if (COFFEE_MODEL.test(m)) return "coffee";     // a machine model number beats any copy
  if (PART.test(n)) return "accessory";          // capsules and whisks, not machines
  if (COFFEE_NAME.test(n)) return "coffee";
  if (ELECTRONICS.test(n)) return "electronics";
  return "appliance";                            // the commonest thing here
}

/**
 * **Only a coffee machine can be scrapped.**
 *
 * Everything else is put aside when it is broken. The owner, 20 Aug 2026: "we
 * are not throwing out, for example, broken drones."
 */
export function canScrap(category: Category | null | undefined): boolean {
  return category === "coffee";
}

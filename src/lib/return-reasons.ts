/**
 * Whose fault a return was, and what the returns desk should do about it.
 *
 * Amazon states a reason code on every return. Until now it was a string nobody
 * read. Sorted by fault it answers a question worth money: **when the customer
 * simply changed their mind, we are entitled to a restocking fee and have never
 * charged one.** That is about a fifth of all returns.
 *
 * Nothing here charges anybody. Amazon does not let a seller deduct a fee
 * through the API, so this only ever *tells the person at the returns desk* to
 * do it in Seller Central. Advice, not an action.
 */

export type Fault = "buyer" | "us" | "carrier" | "claim" | "unknown";

export interface ReasonInfo {
  fault: Fault;
  /** Plain words for the floor — the raw codes read like machine output. */
  label: string;
  /** Whether the desk should charge a restocking fee in Seller Central. */
  restock: boolean;
  /** Why, in one line, so the decision can be argued with. */
  note: string;
}

const R: Record<string, ReasonInfo> = {
  // The buyer changed their mind. Nothing was wrong with the machine.
  "CR-UNWANTED_ITEM":        { fault:"buyer", label:"Didn't want it",        restock:true,  note:"Changed their mind — nothing wrong with the machine." },
  "CR-ORDERED_WRONG_ITEM":   { fault:"buyer", label:"Ordered the wrong one", restock:true,  note:"Buyer's error, not ours." },
  "CR-FOUND_BETTER_PRICE":   { fault:"buyer", label:"Found it cheaper",      restock:true,  note:"Price shopping after the sale." },
  "POOR_FIT":                { fault:"buyer", label:"Didn't fit",            restock:true,  note:"Buyer's choice." },
  "AMZ-PG-MISORDERED":       { fault:"buyer", label:"Mis-ordered",           restock:true,  note:"Buyer's error." },
  "AMZ-PG-APP-TOO-LARGE":    { fault:"buyer", label:"Too large",             restock:true,  note:"Buyer's judgement of size." },
  "AMZ-PG-APP-TOO-SMALL":    { fault:"buyer", label:"Too small",             restock:true,  note:"Buyer's judgement of size." },

  // Ours. Never charge for these — the machine or the listing let them down.
  "CR-DEFECTIVE":            { fault:"us", label:"Doesn't work",          restock:false, note:"Ours. Test it before it goes out again." },
  "AMZ-PG-BAD-DESC":         { fault:"us", label:"Not as described",      restock:false, note:"Our listing was wrong. Worth fixing the listing." },
  "CR-MISSING_PARTS":        { fault:"us", label:"Parts missing",         restock:false, note:"Ours — packed incomplete." },
  "CR-QUALITY_UNACCEPTABLE": { fault:"us", label:"Quality not acceptable",restock:false, note:"Ours. Grading was too generous." },

  // Somebody else broke it or lost it. Claimable, but not from the buyer.
  "CR-DAMAGED_BY_FC":            { fault:"carrier", label:"Damaged in the warehouse", restock:false, note:"Amazon's handling — claimable against Amazon." },
  "CR-DAMAGED_BY_CARRIER":       { fault:"carrier", label:"Damaged in transit",       restock:false, note:"Carrier's fault — claimable against the carrier." },
  "CR-MISSED_ESTIMATED_DELIVERY":{ fault:"carrier", label:"Arrived late",             restock:false, note:"Carrier missed the date." },
  "NEVER_ARRIVED":               { fault:"carrier", label:"Never arrived",            restock:false, note:"Lost in transit — claim it." },

  // Neither a fee nor a write-off. Somebody should look at these by hand.
  "CR-SWITCHEROO":           { fault:"claim", label:"Different item sent back", restock:false, note:"They returned something else. Check the box before refunding." },
  "CR-UNAUTHORIZED_PURCHASE":{ fault:"claim", label:"Disputed as fraud",        restock:false, note:"Card dispute — do not simply refund." },
};

export function reasonInfo(code: string | null): ReasonInfo {
  if (!code) return { fault:"unknown", label:"No reason given", restock:false, note:"Amazon recorded no reason." };
  return R[code.trim().toUpperCase()]
    ?? { fault:"unknown", label:code, restock:false, note:"Unrecognised reason code — treat by hand." };
}

export const FAULT_LABEL: Record<Fault, string> = {
  buyer:   "Buyer changed their mind",
  us:      "Our fault",
  carrier: "Carrier or Amazon",
  claim:   "Needs a person",
  unknown: "Unknown",
};

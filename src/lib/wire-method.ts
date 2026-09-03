/* How a payment arrived.
 *
 * **Its own file because the form needs it and the form runs in the browser.**
 * The receipt module reaches the database; a `"use client"` component importing
 * it drags `better-sqlite3` into the bundle and the build stops. These are
 * plain constants with nothing behind them, so they live where both sides can
 * have them.
 *
 * The list is the rails the book has actually seen plus the obvious two it has
 * not. `other` exists so somebody can record that they know it was none of
 * these, which is a different statement from not having looked — and a receipt
 * names no method for either, because "other" is not a method a document can
 * state.
 *
 * Why any of this exists: the receipt template said "received by wire" on every
 * payment. Only the June and early-July ones were wires. Three arrived as Bank
 * of America P2P pushes, two as internal transfers, and one said "by wire" in
 * its body while its own reference field read "ACH".
 */

export const WIRE_METHODS = [
  "wire", "ach", "p2p", "online_transfer", "mobile_transfer", "check", "cash", "other",
] as const;
export type WireMethod = (typeof WIRE_METHODS)[number];

/** What a person picks it from. */
export const METHOD_LABEL: Record<WireMethod, string> = {
  wire: "Wire transfer",
  ach: "ACH transfer",
  p2p: "Bank P2P transfer",
  online_transfer: "Online transfer",
  mobile_transfer: "Mobile transfer",
  check: "Check",
  cash: "Cash",
  other: "Other",
};

/**
 * How a receipt says it, mid-sentence, or null for no claim at all.
 *
 * `other` and an unrecorded method both return null. "Received by other on
 * 25 Aug" says less than nothing.
 */
export function methodClause(m: WireMethod | null | undefined): string | null {
  switch (m) {
    case "wire": return "by wire transfer";
    case "ach": return "by ACH transfer";
    case "p2p": return "by bank-to-bank (P2P) transfer";
    case "online_transfer": return "by online transfer";
    case "mobile_transfer": return "by mobile transfer";
    case "check": return "by check";
    case "cash": return "in cash";
    default: return null;
  }
}

export function isWireMethod(v: unknown): v is WireMethod {
  return typeof v === "string" && (WIRE_METHODS as readonly string[]).includes(v);
}

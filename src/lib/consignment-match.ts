/**
 * Match a seller's report line to an open placement line.
 *
 * Exact sku / model / name first, then a fuzzy name score. The preview UI
 * still asks a person to confirm; unmatched stay visible.
 */

export type MatchTarget = {
  id: number;
  sku: string | null;
  name: string;
  model_number: string | null;
  remaining: number;
};

export type MatchSuggestion = {
  targetId: number | null;
  confidence: "auto" | "fuzzy" | "none";
  score: number;
};

function norm(s: string | null | undefined): string {
  return String(s ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function tokens(s: string): string[] {
  return s.split(" ").filter((t) => t.length > 1);
}

/**
 * How alike two product names are, 0 to 79.
 *
 * **Capped below the auto threshold on purpose.** The two systems do not use
 * the same names for the same thing: a deal says "Nespresso Vertuo (Chrome)"
 * where the settlement says "Nespresso Vertuo Next (Machine Only)". A name is
 * therefore evidence and never proof, so it can suggest a match and a person
 * confirms it. Only an exact SKU or model number auto-matches.
 *
 * Scored against the SHORTER name. Settlements add qualifiers the manifest
 * never had, and measuring against the longer one buried every real pair: that
 * example shares two of the deal's three words and scored 22 out of 100, below
 * the threshold to be offered at all.
 */
function nameScore(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 79;
  if (a.includes(b) || b.includes(a)) return 70;
  const ta = new Set(tokens(a));
  const tb = new Set(tokens(b));
  if (ta.size === 0 || tb.size === 0) return 0;
  let hit = 0;
  for (const t of tb) if (ta.has(t)) hit++;
  const shorter = Math.min(ta.size, tb.size);
  const overlap = hit / shorter;
  /* Dice keeps a long name from matching a short one on one shared word:
     "Nespresso" alone against "Nespresso Vertuo Next Machine Only" is weak. */
  const dice = (2 * hit) / (ta.size + tb.size);
  return Math.round(Math.min(75, overlap * 55 + dice * 24));
}

export function suggestMatch(line: { sku: string; name: string }, open: MatchTarget[]): MatchSuggestion {
  let best: MatchSuggestion = { targetId: null, confidence: "none", score: 0 };
  const sku = norm(line.sku).replace(/\s/g, "");
  const name = norm(line.name);
  for (const t of open) {
    if (t.remaining <= 0) continue;
    const tSku = norm(t.sku).replace(/\s/g, "");
    const tModel = norm(t.model_number).replace(/\s/g, "");
    let score = 0;
    if (sku && (sku === tSku || sku === tModel)) score = 100;
    else if (sku && tSku && (sku.includes(tSku) || tSku.includes(sku))) score = 88;
    else if (sku && tModel && (sku.includes(tModel) || tModel.includes(sku))) score = 86;
    const ns = nameScore(name, norm(t.name));
    if (ns > score) score = ns;
    if (score > best.score) {
      /* 80 and up is a SKU or model agreeing, which is the only thing solid
         enough to fill in by itself. Everything between 40 and 80 is a name
         resemblance: offered, highlighted, and confirmed by a person. */
      const confidence: MatchSuggestion["confidence"] =
        score >= 80 ? "auto" : score >= 40 ? "fuzzy" : "none";
      best = {
        targetId: confidence === "none" ? null : t.id,
        confidence,
        score,
      };
    }
  }
  return best;
}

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

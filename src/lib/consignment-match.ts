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

function nameScore(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 80;
  if (a.includes(b) || b.includes(a)) return 62;
  const ta = new Set(tokens(a));
  const tb = tokens(b);
  if (ta.size === 0 || tb.length === 0) return 0;
  const hit = tb.filter((t) => ta.has(t)).length;
  return Math.round((hit / Math.max(ta.size, tb.length)) * 55);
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
      const confidence: MatchSuggestion["confidence"] =
        score >= 80 ? "auto" : score >= 50 ? "fuzzy" : "none";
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

/** FIFO onto sold-and-owed. Leftover is unallocated. */
export function allocateFifo(
  amount: number,
  owed: { placement_id: number; owed: number }[]
): { placementId: number; amount: number }[] {
  let left = amount;
  const out: { placementId: number; amount: number }[] = [];
  for (const row of owed) {
    if (left <= 0) break;
    const take = Math.min(left, row.owed);
    if (take > 0) {
      out.push({ placementId: row.placement_id, amount: Math.round(take * 100) / 100 });
      left -= take;
    }
  }
  return out;
}

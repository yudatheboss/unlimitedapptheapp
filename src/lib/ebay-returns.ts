import { db } from "./db";
import { ebayToken } from "./ebay";
import type { ParsedRef, ReturnFacts } from "./return-refs";

/**
 * eBay returns, in the shape the returns bench already understands.
 *
 * **This is not a second returns system.** It is one more place to look up a
 * scanned label. Everything after the lookup — the condition buttons, the
 * returns track, `returned_at`, the fresh QR sticker, `unit_return_ref` — is the
 * machinery Amazon returns already use, untouched. The only thing eBay changes
 * is where the facts come from.
 *
 * ### Why the Post-Order API and not the Sell APIs
 *
 * Returns live in `post-order/v2`, which is the older generation and takes no
 * OAuth scopes — it authenticates with `Authorization: TOKEN <token>` on the
 * same credentials the relister already holds. The modern Sell APIs would have
 * needed `sell.fulfillment`, and a scope cannot be added to a refresh token that
 * already exists, so it would have meant sending the seller through consent a
 * third time. Verified against production: HTTP 200, seven real returns.
 *
 * ### What eBay gives us that Amazon does not
 *
 * Every eBay return arrives at our dock with a carrier label on it. There is no
 * equivalent of Amazon's FBA returns, which are handled at their warehouse and
 * never reach us. So a scanned eBay label is always a machine somebody is
 * physically holding.
 *
 * ### The serial
 *
 * We do not try to work out which machine originally went out, deliberately.
 * Serial numbers matter **inside the building** — where a machine came from,
 * what was done to it, whether it was tested — and stop mattering the moment it
 * ships. A return is a machine arriving, so it is booked in as a returns-track
 * machine of the right model and gets a fresh sticker, exactly as a returns
 * batch already does.
 */

/** eBay's reason codes, said the way the bench would say them. */
const REASONS: Record<string, string> = {
  DEFECTIVE_ITEM: "Defective",
  ARRIVED_DAMAGED: "Arrived damaged",
  MISSING_PARTS: "Missing parts",
  WRONG_ITEM: "Wrong item sent",
  NOT_AS_DESCRIBED: "Not as described",
  ORDERED_ACCIDENTALLY: "Ordered by mistake",
  FOUND_BETTER_PRICE: "Found a better price",
  JUST_DIDNT_LIKE_IT: "Did not want it",
  NO_LONGER_NEEDED: "No longer needed",
  DOES_NOT_FIT: "Does not fit",
  DIFFERENT_FROM_PHOTO: "Different from the photo",
};

export type EbayReturn = {
  returnId: string;
  orderId: string | null;
  state: string | null;
  reason: string | null;
  itemId: string | null;
  itemTitle: string | null;
  quantity: number;
  refunded: number;
  /** Every tracking number the return has ever carried — see below. */
  tracking: string[];
};

/* One search plus one detail call per return. Held briefly so a bench scanning a
   trolley of boxes does not re-fetch the same list for every one of them. */
let cache: { at: number; rows: EbayReturn[] } | null = null;
const CACHE_MS = 3 * 60 * 1000;

async function postOrder(path: string): Promise<unknown> {
  const token = await ebayToken();
  const res = await fetch(`https://api.ebay.com/post-order/v2${path}`, {
    headers: {
      /* Post-Order wants the literal word TOKEN, not Bearer. Bearer returns a
         401 that reads like the credentials are wrong when they are fine. */
      Authorization: `TOKEN ${token}`,
      "X-EBAY-C-MARKETPLACE-ID": "EBAY_US",
      Accept: "application/json",
    },
  });
  if (!res.ok) throw new Error(`eBay returns: HTTP ${res.status}`);
  return res.json();
}

type SearchResp = { members?: { returnId?: string }[] };
type DetailResp = {
  summary?: {
    returnId?: string;
    orderId?: string;
    state?: string;
    buyerTotalRefund?: { amount?: { value?: string } };
    creationInfo?: { reason?: string; item?: { itemId?: string; returnQuantity?: number } };
  };
  detail?: {
    itemDetail?: { itemId?: string; itemTitle?: string; returnQuantity?: number };
    returnShipmentInfo?: { allShipmentTrackings?: { trackingNumber?: string }[] };
  };
};

export async function fetchEbayReturns(): Promise<EbayReturn[]> {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.rows;

  const search = (await postOrder("/return/search?return_role=SELLER&limit=100")) as SearchResp;
  const ids = (search.members ?? []).map((m) => m.returnId).filter(Boolean) as string[];

  const rows: EbayReturn[] = [];
  for (const id of ids) {
    let d: DetailResp;
    try {
      d = (await postOrder(`/return/${id}`)) as DetailResp;
    } catch {
      continue; // one unreadable return must not blind the bench to the rest
    }
    const s = d.summary ?? {};
    const det = d.detail ?? {};
    /* **Every** tracking number, not just the active one. A return can carry two
       labels — one voided and replaced — and whichever is physically stuck to
       the box is the one the worker will scan. Real example on this account: a
       USPS label and a FedEx label on one return. */
    const tracking = [
      ...new Set(
        (det.returnShipmentInfo?.allShipmentTrackings ?? [])
          .map((t) => t.trackingNumber)
          .filter((t): t is string => Boolean(t))
      ),
    ];
    const refund = Number(s.buyerTotalRefund?.amount?.value ?? 0);
    rows.push({
      returnId: id,
      orderId: s.orderId ?? null,
      state: s.state ?? null,
      reason: s.creationInfo?.reason ?? null,
      itemId: det.itemDetail?.itemId ?? s.creationInfo?.item?.itemId ?? null,
      itemTitle: decodeEntities(det.itemDetail?.itemTitle ?? null),
      quantity: Number(det.itemDetail?.returnQuantity ?? s.creationInfo?.item?.returnQuantity ?? 1),
      refunded: Number.isFinite(refund) ? refund : 0,
      tracking,
    });
  }

  cache = { at: Date.now(), rows };
  return rows;
}

/** eBay titles carry HTML entities — "De&#39;Longhi" on the wire. */
function decodeEntities(s: string | null): string | null {
  if (!s) return null;
  return s
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

/**
 * Which of our models this listing is, read out of its title.
 *
 * eBay does not give a SKU on a return, and the item id is no help either: a
 * relist mints a new one every night, so last month's return names a listing
 * that no longer exists. The title does carry the model, and every one of these
 * listings is titled with it.
 *
 * Matched against the catalog rather than a pattern, longest first, so
 * `ECAM29084SB` is never mistaken for `ECAM29084`.
 */
async function modelFromTitle(title: string | null): Promise<{ model: string; name: string | null } | null> {
  if (!title) return null;
  const conn = await db();
  const models = await conn.all<{ model_number: string; item_name: string | null }>(
    "SELECT model_number, item_name FROM catalog"
  );
  const flat = title.toUpperCase().replace(/[^A-Z0-9]/g, "");
  let best: { model: string; name: string | null } | null = null;
  for (const m of models) {
    const key = m.model_number.toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (!key || key.length < 4) continue;
    if (flat.includes(key) && (!best || key.length > best.model.length)) {
      best = { model: m.model_number, name: m.item_name };
    }
  }
  return best;
}

/**
 * What eBay says about a scanned reference, in the same shape Amazon's answer
 * takes — so the bench screen cannot tell the two apart.
 *
 * Returns `null` when nothing matches, which is the signal to keep saying "no
 * return on file" rather than inventing one.
 */
export async function ebayFactsForRef(p: ParsedRef): Promise<ReturnFacts | null> {
  let rows: EbayReturn[];
  try {
    rows = await fetchEbayReturns();
  } catch {
    return null; // eBay unreachable is not "no return" — the caller says so
  }

  const want = p.norm.replace(/[^A-Z0-9]/gi, "").toUpperCase();
  const hits = rows.filter((r) => {
    if (r.tracking.some((t) => t.replace(/[^A-Z0-9]/gi, "").toUpperCase() === want)) return true;
    if (r.orderId && r.orderId.replace(/[^A-Z0-9]/gi, "").toUpperCase() === want) return true;
    return r.returnId === want;
  });
  if (hits.length === 0) return null;

  const r = hits[0];
  const m = await modelFromTitle(r.itemTitle);

  return {
    reason: r.reason ? (REASONS[r.reason] ?? r.reason.toLowerCase().replace(/_/g, " ")) : null,
    refunded: hits.reduce((a, h) => a + h.refunded, 0),
    /* eBay does not bill the seller for the return label through this API, so
       reporting 0 would be a claim we cannot support. It is left at 0 and the
       returns money page counts only what Amazon actually states. */
    labelCost: 0,
    labelPaidBy: null,
    sku: r.itemId,
    itemName: r.itemTitle,
    orderId: r.orderId,
    rmaId: r.returnId,
    model: m?.model ?? null,
    modelName: m?.name ?? null,
    /* More than one match means the same label appears on two returns, which
       the bench must be told about rather than have one picked for it. */
    lines: hits.length,
    soldAs: null,
  };
}

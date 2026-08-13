/**
 * The eBay client. Nothing here decides anything — it only talks.
 *
 * We use the **Trading API**, not the newer Inventory API, for one reason:
 * `RelistItem` is the API form of "Sell similar" and it reuses the original
 * listing's photos, title, item specifics, category, shipping and return policy,
 * returning a fresh ItemID. Rebuilding a listing from scratch every night would
 * mean re-uploading photos and re-picking categories, and would lose the
 * listing's history. The traditional APIs accept our OAuth token through the
 * `X-EBAY-API-IAF-TOKEN` header and take no scopes of their own.
 */

const TOKEN_URL = "https://api.ebay.com/identity/v1/oauth2/token";
const TRADING_URL = "https://api.ebay.com/ws/api.dll";
const COMPAT = "1193";
const SCOPES =
  "https://api.ebay.com/oauth/api_scope/sell.inventory https://api.ebay.com/oauth/api_scope/sell.account";

/** Access tokens last two hours; minting one per call would be silly. */
let cached: { token: string; expires: number } | null = null;

export async function ebayToken(): Promise<string> {
  if (cached && cached.expires > Date.now() + 60_000) return cached.token;

  const id = process.env.EBAY_CLIENT_ID;
  const secret = process.env.EBAY_CLIENT_SECRET;
  const refresh = process.env.EBAY_REFRESH_TOKEN;
  if (!id || !secret || !refresh) throw new Error("eBay credentials are not configured");

  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Authorization: `Basic ${Buffer.from(`${id}:${secret}`).toString("base64")}`,
    },
    body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: refresh, scope: SCOPES }),
  });
  const data = (await res.json()) as { access_token?: string; expires_in?: number; error_description?: string };
  if (!data.access_token) throw new Error(`eBay refused the refresh token: ${data.error_description ?? "no reason given"}`);

  cached = { token: data.access_token, expires: Date.now() + (data.expires_in ?? 7200) * 1000 };
  return cached.token;
}

/** Pull every occurrence of a tag. eBay's XML is shallow enough that this is honest. */
export function xmlTags(xml: string, name: string): string[] {
  const out: string[] = [];
  const re = new RegExp(`<${name}>([\\s\\S]*?)</${name}>`, "g");
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) out.push(m[1]);
  return out;
}
export const xmlTag = (xml: string, name: string): string | null => xmlTags(xml, name)[0] ?? null;

async function trading(call: string, inner: string): Promise<string> {
  const token = await ebayToken();
  const body =
    `<?xml version="1.0" encoding="utf-8"?>` +
    `<${call}Request xmlns="urn:ebay:apis:eBLBaseComponents">` +
    `<ErrorLanguage>en_US</ErrorLanguage><WarningLevel>High</WarningLevel>${inner}` +
    `</${call}Request>`;
  const res = await fetch(TRADING_URL, {
    method: "POST",
    headers: {
      "X-EBAY-API-CALL-NAME": call,
      "X-EBAY-API-SITEID": "0",
      "X-EBAY-API-COMPATIBILITY-LEVEL": COMPAT,
      "X-EBAY-API-IAF-TOKEN": token,
      "Content-Type": "text/xml",
    },
    body,
  });
  return await res.text();
}

export type RelistResult =
  | { ok: true; itemId: string; endsAt: string | null; warning: string | null }
  | { ok: false; error: string };

/**
 * Relist an ended listing, overriding the fields the slot owns.
 *
 * **Duration and price are always sent, never inherited.** The live Opera
 * listing reports `Days_3` while the playbook makes it a one-day auction —
 * inherit that and the daily cadence quietly becomes a three-day one. The SKU
 * is set here too, which is how Goflow comes to map these listings at all: it
 * matches on SKU, and every one of these listings currently has none.
 */
export async function relistItem(opts: {
  itemId: string;
  durationDays: number;
  startPrice: number;
  sku: string;
}): Promise<RelistResult> {
  const inner =
    `<Item>` +
    `<ItemID>${opts.itemId}</ItemID>` +
    `<ListingDuration>Days_${opts.durationDays}</ListingDuration>` +
    `<StartPrice currencyID="USD">${opts.startPrice.toFixed(2)}</StartPrice>` +
    `<Quantity>1</Quantity>` +
    `<SKU>${opts.sku}</SKU>` +
    `</Item>`;

  let xml: string;
  try {
    xml = await trading("RelistItem", inner);
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "network error" };
  }

  const ack = xmlTag(xml, "Ack") ?? "";
  const newId = xmlTag(xml, "ItemID");
  /* Warning is a success with a note — a listing that went up but, say, had a
     recommendation attached. Failure is the only thing that means nothing
     happened. */
  if ((ack === "Success" || ack === "Warning") && newId && newId !== opts.itemId) {
    return { ok: true, itemId: newId, endsAt: xmlTag(xml, "EndTime"), warning: ack === "Warning" ? xmlTag(xml, "LongMessage") : null };
  }
  return { ok: false, error: xmlTag(xml, "LongMessage") ?? xmlTag(xml, "ShortMessage") ?? `eBay said ${ack || "nothing"}` };
}

/** What a listing currently is — used by the poller to see bids and endings. */
export async function getItemState(itemId: string): Promise<{
  ok: boolean;
  status: string | null;
  bidCount: number;
  price: number | null;
  endsAt: string | null;
}> {
  const xml = await trading("GetItem", `<ItemID>${itemId}</ItemID>`);
  const ack = xmlTag(xml, "Ack") ?? "";
  if (ack !== "Success" && ack !== "Warning") return { ok: false, status: null, bidCount: 0, price: null, endsAt: null };
  return {
    ok: true,
    status: xmlTag(xml, "ListingStatus"),
    bidCount: Number(xmlTag(xml, "BidCount") ?? 0),
    price: Number(xmlTag(xml, "CurrentPrice") ?? 0) || null,
    endsAt: xmlTag(xml, "EndTime"),
  };
}

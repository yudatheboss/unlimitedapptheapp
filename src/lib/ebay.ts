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
const SCOPES = [
  "https://api.ebay.com/oauth/api_scope/sell.inventory",
  "https://api.ebay.com/oauth/api_scope/sell.account",
  /* Promoted Listings. Added 13 Aug 2026 — it needed a fresh consent, because
     scopes cannot be granted to a refresh token that already exists. */
  "https://api.ebay.com/oauth/api_scope/sell.marketing",
].join(" ");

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

/**
 * Pull every occurrence of a tag. eBay's XML is shallow enough that this is honest.
 *
 * **The opening tag may carry attributes.** eBay sends every money field as
 * `<CurrentPrice currencyID="USD">399.99</CurrentPrice>`, and a pattern that
 * insisted on a bare `<CurrentPrice>` matched none of them — which is why every
 * `current_price` and `sold_price` in the table is null while `bid_count`, whose
 * tag carries no attribute, was always correct. Widening this can only match
 * more; no tag that matched before stops matching.
 */
export function xmlTags(xml: string, name: string): string[] {
  const out: string[] = [];
  const re = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, "g");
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

/**
 * What a listing currently is — bids, price, and whether it has ended.
 *
 * `QuantitySold` is what separates a sale from a dud: an auction that ends with
 * no bidder is `Completed` exactly like one that sold, and only the quantity
 * tells them apart. Getting that backwards would mark unsold machines as sold
 * and take them out of stock for good.
 */
export async function getItemState(itemId: string): Promise<{
  ok: boolean;
  ended: boolean;
  sold: boolean;
  bidCount: number;
  price: number | null;
  endsAt: string | null;
  error?: string;
}> {
  const xml = await trading("GetItem", `<ItemID>${itemId}</ItemID>`);
  const ack = xmlTag(xml, "Ack") ?? "";
  if (ack !== "Success" && ack !== "Warning") {
    return {
      ok: false,
      ended: false,
      sold: false,
      bidCount: 0,
      price: null,
      endsAt: null,
      error: xmlTag(xml, "LongMessage") ?? `eBay said ${ack || "nothing"}`,
    };
  }
  const status = xmlTag(xml, "ListingStatus");
  const qtySold = Number(xmlTag(xml, "QuantitySold") ?? 0);
  return {
    ok: true,
    ended: status === "Completed" || status === "Ended",
    sold: qtySold > 0,
    bidCount: Number(xmlTag(xml, "BidCount") ?? 0),
    price: Number(xmlTag(xml, "CurrentPrice") ?? 0) || null,
    endsAt: xmlTag(xml, "EndTime"),
  };
}

export type PromoteResult = { ok: true; adId: string | null } | { ok: false; error: string };

/**
 * Put a listing into a Promoted Listings campaign.
 *
 * **This has to happen on every relist.** eBay does not carry an ad across —
 * `RelistItem` returns a new item id, and the campaign has never heard of it, so
 * a relisted auction goes up unpromoted unless something adds it back. That is
 * the single most easily-missed part of automating this, because nothing errors:
 * the listing is live and simply gets less traffic.
 *
 * A listing already in the campaign comes back as a duplicate error, which is
 * success as far as we care — the ad exists either way.
 */
export async function promoteListing(opts: {
  campaignId: string;
  itemId: string;
  bidPercentage: number;
}): Promise<PromoteResult> {
  const token = await ebayToken();
  const res = await fetch(
    `https://api.ebay.com/sell/marketing/v1/ad_campaign/${opts.campaignId}/ad`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        "X-EBAY-C-MARKETPLACE-ID": "EBAY_US",
      },
      body: JSON.stringify({
        listingId: opts.itemId,
        bidPercentage: opts.bidPercentage.toFixed(1),
      }),
    }
  );

  if (res.status === 201 || res.status === 200) {
    const loc = res.headers.get("location");
    return { ok: true, adId: loc ? loc.split("/").pop() ?? null : null };
  }

  const body = (await res.json().catch(() => null)) as
    | { errors?: { errorId?: number; message?: string; longMessage?: string }[] }
    | null;
  const err = body?.errors?.[0];
  // 35025 is "already exists in this campaign", which is the state we wanted.
  if (err?.errorId === 35025) return { ok: true, adId: null };
  return { ok: false, error: err?.longMessage ?? err?.message ?? `HTTP ${res.status}` };
}

export type EbayOrder = {
  orderId: string;
  status: string;
  /** eBay's own cancel state. "NotApplicable" is the normal, healthy value. */
  cancelStatus: string;
  /** Every listing in the order — an auction win is usually one, but buyers combine. */
  itemIds: string[];
  /** When eBay opened the order. Needed to tell two sales of one listing apart. */
  createdAt: string;
  /**
   * When the label was used, per eBay. Empty until the parcel actually moves.
   *
   * **This is what ends a reservation.** A machine is held from the moment its
   * auction sells until the goods are gone, and eBay is the only party that
   * knows the second half. Waiting for a packer to scan the *particular* serial
   * the auction happens to name meant the reservation never ended when he
   * shipped a different machine of the same model — which is every time, since
   * one machine of a model is as good as another.
   */
  shippedTime: string;
  /** The carrier's number. Present exactly when `shippedTime` is. */
  trackingNumber: string;
};

/**
 * The seller's recent orders, via the Trading API.
 *
 * **Deliberately Trading and not the Sell Fulfillment API.** Fulfillment would
 * need the `sell.fulfillment` scope, and scopes cannot be added to a refresh
 * token that already exists — it would mean sending the seller through consent a
 * third time. Trading calls carry no scopes at all, so `GetOrders` answers on the
 * token we already hold. Verified against production: HTTP 200, `Ack: Success`,
 * with `OrderStatus` and `CancelStatus` on every order.
 *
 * `CancelStatus` is the field that matters here: it is what says a buyer backed
 * out of a machine we are holding for them.
 */
export async function getSellerOrders(days: number): Promise<EbayOrder[]> {
  const to = new Date();
  const from = new Date(Date.now() - days * 86_400_000);

  /* **Every page, not just the first.**
     `EntriesPerPage` was set to 200 and read once. eBay caps a page at 100
     however many you ask for, and it returns oldest first — so the moment this
     account passed 100 orders in the window, the NEWEST orders fell off the end
     of page one and became invisible. On 24 Aug 2026 there were 115 orders over
     two pages, and thirteen sold auctions could not be matched to an order that
     was sitting on page two. They are the recent ones, which is to say the ones
     that matter.

     The cap is a runaway guard, not a limit: 20 pages is 2,000 orders in 30
     days, far beyond anything this account does, and stopping is safer than
     looping on a malformed response. */
  const blocks: string[] = [];
  for (let page = 1; page <= 20; page++) {
    const body = await trading(
      "GetOrders",
      `<CreateTimeFrom>${from.toISOString()}</CreateTimeFrom>` +
        `<CreateTimeTo>${to.toISOString()}</CreateTimeTo>` +
        `<OrderRole>Seller</OrderRole><DetailLevel>ReturnAll</DetailLevel>` +
        `<Pagination><EntriesPerPage>100</EntriesPerPage><PageNumber>${page}</PageNumber></Pagination>`
    );
    blocks.push(...body.split("<Order>").slice(1));
    if ((body.match(/<HasMoreOrders>([^<]+)</) ?? [])[1] !== "true") break;
  }

  const orders: EbayOrder[] = [];

  /* One <Order> block at a time. A regex is enough here and avoids a parser
     dependency for four fields, but it must be scoped per order — reading
     OrderID across the whole document would pair the wrong order with the wrong
     item the moment there is more than one. */
  for (const block of blocks) {
    const order = block.split("</Order>")[0];
    const orderId = (order.match(/<OrderID>([^<]+)<\/OrderID>/) ?? [])[1];
    if (!orderId) continue;
    orders.push({
      orderId,
      status: (order.match(/<OrderStatus>([^<]+)</) ?? [])[1] ?? "",
      cancelStatus: (order.match(/<CancelStatus>([^<]+)</) ?? [])[1] ?? "NotApplicable",
      itemIds: [...order.matchAll(/<ItemID>([^<]+)<\/ItemID>/g)].map((m) => m[1]),
      createdAt: (order.match(/<CreatedTime>([^<]+)</) ?? [])[1] ?? "",
      /* Already in the response — `DetailLevel: ReturnAll` has always returned
         these, we simply never read them. Verified against production on
         24 Aug 2026: 60 of 73 orders carried both, carrier FedEx. */
      shippedTime: (order.match(/<ShippedTime>([^<]+)</) ?? [])[1] ?? "",
      trackingNumber: (order.match(/<ShipmentTrackingNumber>([^<]+)</) ?? [])[1] ?? "",
    });
  }
  return orders;
}

export type VerifyResult =
  | { ok: true; fees: { name: string; amount: number }[]; warning: string | null }
  | { ok: false; error: string };

/**
 * Ask eBay whether a relist WOULD work, without listing anything.
 *
 * `VerifyRelistItem` runs the identical call `RelistItem` does — same duration,
 * same price, same SKU, same account, same policies — and returns the errors and
 * the fees it would charge, then throws the listing away. It is the only honest
 * way to answer "does the relister work?" at four in the afternoon.
 *
 * The alternative was waiting until 8:30pm, watching one real auction, and
 * finding out the next morning if it had failed. Nobody should have to run their
 * business that way, and a system that can only be tested by using it is a system
 * nobody tests.
 */
export async function verifyRelistItem(opts: {
  itemId: string;
  durationDays: number;
  startPrice: number;
  sku: string;
}): Promise<VerifyResult> {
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
    xml = await trading("VerifyRelistItem", inner);
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "network error" };
  }

  const ack = xmlTag(xml, "Ack") ?? "";
  if (ack !== "Success" && ack !== "Warning") {
    return { ok: false, error: xmlTag(xml, "LongMessage") ?? xmlTag(xml, "ShortMessage") ?? `eBay said ${ack || "nothing"}` };
  }
  /* The fees are the useful part: they are what this auction will actually cost,
     quoted by eBay for these exact settings. */
  const fees: { name: string; amount: number }[] = [];
  for (const m of xml.matchAll(/<Fee>[\s\S]*?<Name>([^<]+)<\/Name>[\s\S]*?<Fee currencyID="[^"]*">([^<]+)<\/Fee>[\s\S]*?<\/Fee>/g)) {
    const amount = Number(m[2]);
    if (amount > 0) fees.push({ name: m[1], amount });
  }
  return { ok: true, fees, warning: ack === "Warning" ? xmlTag(xml, "LongMessage") : null };
}

export type EndResult = { ok: true } | { ok: false; error: string };

/**
 * End a live auction now.
 *
 * `NotAvailable` is the honest reason for pulling a machine back: it says the
 * item is no longer available for sale, which is what has happened, rather than
 * claiming an error in the listing.
 *
 * **eBay refuses to end an auction that has bids within 12 hours of closing**,
 * and it is right to — somebody is mid-bid. The refusal comes back as a plain
 * message so whoever pressed the button is told why rather than left wondering.
 */
export async function endItem(itemId: string): Promise<EndResult> {
  let xml: string;
  try {
    xml = await trading("EndItem", `<ItemID>${itemId}</ItemID><EndingReason>NotAvailable</EndingReason>`);
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "network error" };
  }
  const ack = xmlTag(xml, "Ack") ?? "";
  if (ack === "Success" || ack === "Warning") return { ok: true };

  const msg = xmlTag(xml, "LongMessage") ?? xmlTag(xml, "ShortMessage") ?? `eBay said ${ack || "nothing"}`;
  /* Already over is not a failure. The auction we were asked to stop is stopped;
     the poller will notice and free the machine on its next pass. */
  if (/ended|not active|cannot be ended/i.test(msg)) return { ok: true };
  return { ok: false, error: msg };
}

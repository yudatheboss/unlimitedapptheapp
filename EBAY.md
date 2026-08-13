# eBay — what the relister needs

Companion to `GOFLOW.md`. Everything required to build the auction relister
(ROADMAP Phase 0), and nothing that is a secret — **no key, token or password
belongs in this file**. It says what each credential *is*, where it comes from,
and the environment variable it lives in.

Started 13 Aug 2026, the night compliance was granted.

---

## 1. Where we are

| | |
|---|---|
| Developer account | `coffee-dev` |
| Production keyset | **relister** — **active**, no longer showing the disabled banner |
| App ID / Client ID | `unlimite-relister-PRD-6f8474de7-8c714996` — identifies the app, not a secret |
| Dev ID | `ec4e4331-0faf-42d6-a948-9541cd3de846` — identifies the developer account |
| Marketplace account deletion endpoint | **done, validated 13 Aug 2026** |
| Cert ID (Client Secret) | exists — **rotate before use**, see below |
| RuName (redirect) | **not yet created** |
| OAuth refresh token | **not yet minted** |
| Business policies | **unknown — check before building** |
| Inventory location | **unknown — check before building** |

The keyset was disabled until the deletion endpoint validated. That gate is now
passed; see `SYSTEM_REFERENCE.md` for how the endpoint works and why the hash
order matters.

> **The Cert ID was exposed in a screenshot on 13 Aug 2026** and should be rotated
> at Application Keys → *Rotate (Reset) Cert ID* before anything uses it. Nothing
> did at the time, so rotating cost nothing. **The replacement goes straight into
> `.env.local` and Vercel — never into a screenshot, a chat, or this file.**

---

## 2. The credentials, and what each is for

Collected from **developer.ebay.com → Application Keys → relister (Production)**.

| Credential | What it is | Secret? | Goes in |
|---|---|---|---|
| App ID / Client ID | identifies our app to eBay | no | `EBAY_CLIENT_ID` |
| Cert ID / Client Secret | proves it is really our app | **yes** | `EBAY_CLIENT_SECRET` |
| RuName | the named redirect target for the consent flow — an eBay-generated name, not a URL | no | `EBAY_RUNAME` |
| Refresh token | long-lived proof the seller consented | **yes** | `EBAY_REFRESH_TOKEN` |
| Verification token | already set — for the deletion endpoint only, unrelated to listing | **yes** | `EBAY_VERIFICATION_TOKEN` |

Secrets go in `.env.local` locally and Vercel's environment in production. Never
in this repo, never in chat.

---

## 3. OAuth — the part that is easy to get wrong

**It is the authorization code grant, not client credentials.** Listing acts *on
behalf of the seller*, so eBay requires a consent flow with a real sign-in, not a
machine-to-machine token. A client-credentials token will authenticate and then
fail on every listing call, which is a confusing way to lose an afternoon.

```
one time, in a browser:
  seller signs in and consents  →  authorization code  →  REFRESH TOKEN

then forever, in code:
  refresh token  →  access token (~2 hours)  →  API calls
```

**The refresh token is the thing to store.** It lasts about 18 months; the access
token is minted from it as needed and never persisted. Renewing before expiry has
to be somebody's job, or the relister silently stops in a year and a half.

### Scopes to request

| Scope | For |
|---|---|
| `https://api.ebay.com/oauth/api_scope/sell.inventory` | inventory items, offers, publishing — the listing itself |
| `https://api.ebay.com/oauth/api_scope/sell.account` | business policies and inventory locations |

Request both at consent time. Adding a scope later means sending the seller
through the consent flow again.

---

## 4. Three things must exist in the eBay account before ANY listing publishes

These are account setup, not code, and each one fails *at publish* rather than at
create — which is the trap. An offer can be created happily and then refuse to go
live.

**1. Business policies must be opted into, and all three must exist.**
Fulfillment (shipping), payment, and return. eBay's docs are explicit that all
three are required to publish through the Inventory API. Set up in Seller Hub or
through the Account API.

**2. An inventory location must exist.** `publishOffer` fails without a
`merchantLocationKey` on the offer. Note the asymmetry that catches people:
> *"a missing `merchantLocationKey` will not cause issues when creating an offer,
> but calling the `publishOffer` method will fail"*

**3. The seller must have consented** — §3 above.

**Check all three before writing relister code.** Building against an account
that cannot publish means debugging our own code for a fault that is not in it.

---

## 5. The listing flow, for one auction

Confirmed against eBay's API docs 12–13 Aug 2026.

```
1. createOrReplaceInventoryItem   SKU = the machine's serial
2. createOffer                    format: AUCTION
                                  availableQuantity: 1        ← eBay enforces this
                                  pricingSummary.auctionStartPrice
                                  listingDuration             ← real durations; only
                                                                fixed-price is forced to GTC
                                  merchantLocationKey
                                  listingPolicies (the three from §4)
3. publishOffer                   → a live auction
```

**SKU = serial number** is the design decision from ROADMAP Phase 0. One auction,
one machine, one string — the listing-to-machine link cannot drift because it is
the same value on both sides.

### Hearing back

| Event | Notification |
|---|---|
| someone bids | `BidReceived` |
| the winner pays | `AuctionCheckoutComplete` |

**Reserve the machine when the auction goes live, not on the first bid** — the
reasoning is in ROADMAP Phase 0. eBay forces quantity 1, so the machine is
committed the moment the listing opens.

---

## 5b. The 15 slots, loaded 13 Aug 2026

Prices, durations and counts are the owner's playbook. **Finish times are ours** —
the playbook asks for a 7:15 / 8:30 split and never assigns it, so slots are
balanced by *auctions per evening* rather than by model count, since a 2-a-day
slot is worth two of a 1-a-day one. Result: 7.3 at 19:15, 7.0 at 20:30.

`min_stock` is **per slot**. Everyday movers sit at 5; the expensive ones at 1.
A blanket five silently starved the Maestro, which sells 6 and holds 4.

Two values are not in the playbook at all and came from the owner directly:
**Cool Touch Fryer $79** and **MACHINE ONLY $379**.

### Two blockers found while loading

**1 — Promoted Listings is out of reach.** The playbook requires *"Promoted
Listings (General) at 7%"* on every listing. `GET /sell/marketing/v1/ad_campaign`
returns **403, "Insufficient permissions"**: our token carries `sell.inventory`
and `sell.account` only. Promoted Listings needs **`sell.marketing`**, which
means **another consent round** — scopes cannot be added to an existing refresh
token. Until then the runner cannot set or verify the 7%, and a relisted auction
may go up unpromoted.

**2 — The live listing's duration disagrees with the slot.** Opera
`278269134219` reports `ListingDuration: Days_3`, while the playbook makes Opera
a **1-day** auction. So `RelistItem` must **override** duration from the slot
rather than inherit it, or every Opera relist silently runs three days and the
daily cadence collapses. The same applies to start price.

What a listing *does* carry safely across a relist: photos, title, item
specifics, category, shipping service and return policy. Those stay out of
`auction_slots` deliberately — the listing owns them.

*Also noted, not a blocker:* the listing's location reads **Clermont, Florida**
while the merchant inventory location created for the Inventory API is
**Groveland**. Trading API listings carry their own location, so nothing breaks;
worth aligning eventually.

## 6. Still to establish

- **Does eBay's own auto-relist cover the 1-and-3-day cycle?** If Seller Hub
  already relists unsold auctions, a large piece of Phase 0 does not need building.
- **Rate limits on listing creation** at ~25 listings every one to three days.
- **How the auction listing maps to a Goflow product.** SKU is the serial, but
  Goflow needs the listing pointed at an ordinary `UVG-<model>` product for orders
  and finances to resolve — a product per serial would explode that catalog. Likely
  a mapping CSV generated by our software. Unsettled.
- **Which existing eBay listings are auctions vs fixed price.** Of 100 sampled,
  79 carry no price and 21 do. Goflow cannot tell them apart — it has no listing
  format field at all — so the split has to come from eBay.

---

## 7. Collecting the credentials — the order that works

1. **Cert ID** — Application Keys → relister → it is on the same row as the App ID.
2. **RuName** — Application Keys → *User Tokens (eBay Sign-in)* → create one. Its
   accept/decline URLs must be real pages that respond.
3. **Consent once**, with both scopes from §3, and keep the refresh token.
4. Put `EBAY_CLIENT_ID`, `EBAY_CLIENT_SECRET`, `EBAY_RUNAME` and
   `EBAY_REFRESH_TOKEN` into `.env.local` and Vercel.
5. **Check the three prerequisites in §4** before writing any relister code.

Step 5 is the one that gets skipped and costs the most.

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
| Cert ID (Client Secret) | exists — **rotate when the page allows it**, see below |
| RuName (redirect) | **created** — accept and decline pages both live |
| OAuth refresh token | **minted**, with `sell.marketing` added in a second consent round |
| Business policies | **18 fulfillment, 3 payment, 5 return** |
| Inventory location | **`GROVELAND`, created** |

All four prerequisites are green. The relister, the poller and the tab are built;
the only thing still holding auctions back is the `EBAY_RELIST_ENABLED` switch,
which is off on purpose.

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
| `https://api.ebay.com/oauth/api_scope/sell.marketing` | Promoted Listings — the 7% |

Request **all three** at consent time. Adding a scope later means sending the
seller through the consent flow again — which is exactly what happened here:
`sell.marketing` was left out of the first round and cost a second one.

### The relisting calls take no scopes at all

`RelistItem`, `GetItem` and `GetMyeBaySelling` are **Trading API** calls. They
authenticate with the same OAuth token passed as `X-EBAY-API-IAF-TOKEN`, but they
are not scoped — the scope table above governs the modern Sell APIs only.

Worth knowing because `GeteBayOfficialTime` now returns **HTTP 410**, which reads
like the whole Trading API has been retired. It has not: `GetMyeBaySelling`,
`RelistItem` and `AddItem` were all tested and return HTTP 200. One dead
call is not a dead API.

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

> **Superseded.** SKU is `<CONDITION>-<MODEL>`, not the serial — see §11.

**SKU = serial number** was the design decision from ROADMAP Phase 0. One auction,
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

## 5b. The 17 slots, loaded 13 Aug 2026

Prices, durations and counts are the owner's playbook. **Start times are ours** —
the playbook asks for a 7:15 / 8:30 split and never assigns it, so slots are
balanced by *auctions per evening* rather than by model count, since a 2-a-day
slot is worth two of a 1-a-day one.

`min_stock` is **per slot**. Everyday movers sit at 5; the expensive ones at 1.
A blanket five silently starved the Maestro, which sells 6 and holds 4.

Two values are not in the playbook at all and came from the owner directly:
**Cool Touch Fryer $79** and **MACHINE ONLY $379**.

**Two models are listed twice, boxed and unboxed** — the Opera (`…4219` with box
at 19:15, `…4216` without at 20:30) and the Magnifica Evo 29084 (`…2820` with box
at 19:15, `…7630` without at 20:30). This is why `ebay_item_id` is unique in
`auction_slots` and **`model_number` deliberately is not**. The pair is always
split across the two hours so the same machine never bids against itself.

**All 17 run Promoted Listings at 7%** against campaign `13886011018`, as the
playbook asks.

### The blocker that is now cleared

**Promoted Listings needed a scope we did not have.** `sell.marketing` is not
addable to an existing refresh token, so it took **another consent round**. Done
— 33 campaigns are visible and the runner promotes every relist. The re-add is
not optional housekeeping: **an eBay ad does not survive a relist.** The relisted
item gets a *new item id*, the campaign never hears about it, and nothing errors
— the auction simply runs unpromoted. `promoteListing` is called on every single
relist, and errorId **35025** ("already in campaign") is treated as success.

A promotion failure is **reported but never rolled back**. The machine is
genuinely on auction by then; unwinding a live listing to fix an ad is the more
expensive mistake.

### The blocker that shaped the runner

**The live listing's duration disagrees with the slot.** Opera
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

---

## 8. The runner, the clock, and "Relist today"

### It only acts within 25 minutes of a slot's hour

The first version of the runner had **no clock at all**. It relisted whenever it
was called — and since an auction **ends at the clock time it began**, a cron
firing at 2am would have put the whole evening's stock up to finish at 2am, in
front of nobody. The owner caught this before it ran.

`runRelister` now reads the current time in `America/New_York` and skips any slot
outside `[start_time, start_time + 25min)`, reporting *"not its hour"*. Called
every fifteen minutes all day, it does nothing 23 hours out of 24. The window is
**wider than the cron cadence on purpose** — a 15-minute cron and a 15-minute
window can drift past each other and miss the evening entirely.

**Dry runs ignore the clock; live runs never do.** The point of previewing is to
see what tonight will do, and nobody is going to sit at the screen at 19:15 to
find out. `?live=1` passes `ignoreClock: false` always.

### "Relist today" queues — it does not list

The button replaces an earlier "Relist now", which was removed for exactly the
reason above: clicking it at 2am would have ended the auction at 2am. It marks
the slot due for tonight; the runner puts it up **at its scheduled hour**.

It appears **only on a slot under its stock minimum** — the single case the rules
hold back and the owner might reasonably overrule, the Maestro holding four and
selling six. On a healthy slot there is nothing to override, so no button.

The override is stored as a **business date** (`relist_today`, v55), not a
boolean. A click that is never acted on **expires at midnight** instead of lying
in wait to bypass the minimum on some future evening. The runner clears it the
moment it is spent, and it buys past `min_stock` **only** — never past the target
count, never past a slot being switched off.

### Reserve before eBay, not after

The runner inserts an `auction_listings` row with a placeholder id
(`PENDING-<slotId>-<ts>`) **before** calling `RelistItem`, then rewrites it with
the real item id. If eBay fails, the row is deleted.

Reserving afterwards leaves a window where the machine is live on eBay and free
in our stock — long enough for a packer to ship it against an Amazon order. The
partial unique index on `(serial) WHERE status='live'` is the backstop.

The poller skips `PENDING-` rows: there is nothing to ask eBay about yet.

### The switch is still off

`EBAY_RELIST_ENABLED` is unset, so `/api/ebay/run` is a **rehearsal** — it reports
what it would do and writes to neither system. The poller is the opposite and
**writes by default**: it creates nothing and sells nothing, it only records what
eBay has already done, and holding that back would mean the screen knowingly
showing stale bids.

### What the poller will and will not conclude

**Sold and unsold are told apart by `QuantitySold`, never by the listing being
over.** An auction nobody bid on ends `Completed` exactly like one that sold for
$400; reading status alone would mark dud auctions sold and delete real machines
from stock.

**A sale does not mark the machine shipped.** It stays reserved, `status='sold'`,
until the packer scans it out — same as an Amazon order.

**An unreadable auction leaves its machine reserved, deliberately.** Releasing on
a failed network read is how a live auction ends up with its machine sold to
somebody else.

---

## 9. Reserved for auction — and where stock actually leaves

The question this answers: *when the machine sells, does it come out of
inventory?*

**No — it comes out when it ships.** A sale is a promise and promises get broken;
a scan is a machine going out of the door. If stock were decremented on the sale,
every cancelled auction would need an inventory correction, and corrections are
how counts drift.

```
auction goes live   -> RESERVED   still on hand, unavailable to every other channel
somebody wins it    -> RESERVED   still on hand, because the buyer may yet cancel
the packer scans it -> FULFILLED  it physically leaves; THIS is the decrement
buyer cancels first -> available  one status change, nothing to unwind
```

This is deliberately the **same rule Amazon orders already follow**: the packer's
scan is the event. One rule, two channels.

### Reserved is a lens, not a place

**A machine on auction is never moved to a new unit state.** It keeps CLEANED,
NEW, or UNPROCESSED, and the `auction_listings` row beside it is what reserves
it.

Rewriting `units.state` to something like RESERVED would destroy the only copy of
where the machine came from — and a cancel would have nothing to put it back to.
Was it CLEANED? NEW? Still UNPROCESSED? The answer was overwritten to create the
reservation. Keeping the reservation in its own row means the machine's real
state is never disturbed and a cancel is a single status change.

It is also the answer to Goflow. `src/lib/reserved.ts` computes
`available = on hand − reserved`; nothing stores it. Two stored counts disagree
the first time anything fails halfway, and then nobody can say which is right.
**Goflow must publish `available`, not on-hand.**

### What this fixed on the way in

- The relister measured its stock minimum against **on-hand**, so five in the
  building with four already on auction read as five — and it listed the last
  machine believing it was keeping a cushion of five. It now measures free stock.
- The machine picker excluded only **live** auctions, so a machine that had
  already been *won* could be put straight back up for sale while it sat waiting
  to be packed. `notReserved()` covers `('live','sold')`.

### The cron

Four crons in `vercel.json`; the two eBay ones run **every 10 and 15 minutes**
rather than at 19:15 and 20:30.

That is not laziness — Vercel crons are UTC, and a fixed UTC time **drifts by an
hour at daylight saving**. The runner's own New York clock would then say "not its
hour" and the evening would silently never fire. Firing often and letting the
runner decide is DST-proof, and it is exactly what the 25-minute window was built
for: 23 hours a day the call is a no-op.

This needs **Vercel Pro**. Hobby caps crons at once per day with ±59 minutes of
precision, which cannot hit a 25-minute window. The account was upgraded on
13 Aug 2026.

---

## 10. Not double-selling the same machine

The owner's requirement, stated plainly: *the inventory has to be accurate, and we
must not sell the same machine on two platforms.* Not serial tracking, not order
linking — just never promising one machine twice.

### There is no sold-to-shipped gap

The worry was the window between an auction being won and the packer shipping it.
**That window carries no risk, because the machine was already unavailable before
it sold.** The reservation is taken when the auction *goes live*, not when it
sells — hours or days earlier. The sale changes nothing about availability; it
was already out of the sellable count.

What the sale does change is that the machine stays reserved rather than being
released, which is what an unsold auction does instead.

### The guard that actually does the work is `min_stock`

Everything else is bookkeeping. The one number that prevents an overcommitment is
the per-slot minimum: it is how many machines of that model must stay free for
every other channel. The relister measures it against **free** stock, so
reservations cannot be spent twice.

Sized against real demand it is comfortable. Sales across all channels over the
30 days to 13 Aug 2026 (Goflow, which sees eBay too):

| Model | sold / 30d | per day | on hand | most ever on auction | left over |
|---|---|---|---|---|---|
| ECAM29084SB | 6 | 0.20 | 126 | 3 | 123 |
| ECAM29063SB | 4 | 0.13 | 140 | 1 | 139 |
| EC9885M Maestro | 3 | 0.10 | 4 | 1 | 3 |
| EC890W | 3 | 0.10 | 39 | 1 | 38 |
| EC9555M | 2 | 0.07 | 55 | 3 | 52 |
| EM450M | 1 | 0.03 | 54 | 1 | 53 |
| every other slot | 0 | 0 | 2–20 | 1 | 1–19 |

The cushion a model needs is roughly **velocity × auction length**. The fastest
mover here sells 0.2 a day against a 1-day auction — 0.2 of a machine. Every slot
holds back at least 1, and most hold back dozens. The margin is two orders of
magnitude.

The thin ones are worth naming: **D677UX** and **ESAM04110S** hold 2 and would
run 1 on auction, leaving 1. Neither has sold anywhere in 30 days, so the risk is
theoretical — but they are the two to watch if demand ever appears.

### The real exposure is not eBay

**Goflow holds no inventory counts at all.** Every one of 500 products returns
`available: null`, so nothing is bounding channel quantity by what is actually on
the shelf. Whatever Amazon offers is not derived from our stock.

That is a larger and older hole than anything the auctions introduce, and it is
where the next work belongs: push `availabilityByModel().available` — on hand
minus auction-reserved — into `POST /v1/inventory/adjustments` as an absolute
adjustment. Goflow then subtracts its own reserved on top, so the two
subtractions do not overlap.

**Blocked on credentials:** no `GOFLOW_*` keys exist in the environment, so the
app cannot push. Nothing else is in the way.


---

## 11. The SKU on a relisted auction

**`<CONDITION>-<MODEL>`, and the condition belongs to the LISTING, not to
whichever machine the runner picks.** `UVG-EC9885M` for a refurbished listing,
`NEW-EC9885M` for a sealed one.

**Every listing today is `UVG`.** It is a setting on each listing — "Sells as",
in Settings — so a new-in-box listing is a dropdown rather than a code change.

It is not a free choice: it must match the item number Goflow computes for the
same machine (`GOFLOW.md` §2), because the SKU is how an eBay order finds the
product it belongs to. Send `UVG-` for a sealed machine and the order resolves to
the refurbished product — wrong price, wrong count, on the wrong line.

Early plans said the SKU would be the machine's **serial**. That was dropped: it
would need a Goflow product per serial, which would mean thousands of products
for machines that are interchangeable.

### The bug this replaced

It was hardcoded to `UVG-` for every listing, which was right only by accident.
The first live auction went up as `UVG-EC890W` on an UNPROCESSED machine, and a
dry run across all seventeen showed the **Maestro** — a sealed, new-in-box machine
at $449 — would have listed as `UVG-EC9885M`.

Nothing would have errored. The listing would have been live, sold, and filed
against the wrong product.

### Why it follows the listing and not the machine

An eBay listing describes a condition — its title, its photos and its description
are a refurbished machine or a sealed one, and that is what somebody is bidding
on. Reading the SKU off whichever machine the runner reached for meant one
listing could send `UVG-` one evening and `NEW-` the next, filing its own sales
against two different products.

A first attempt did exactly that, and the Maestro would have gone up as `NEW-`
because the oldest free machine happened to be sealed — on a listing that sells
refurbished.

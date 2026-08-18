# Goflow — the plan, the findings, and where we stopped

Paused 6 Aug 2026. Picked back up 12 Aug 2026. **Revised 17 Aug 2026 — three
things had changed underneath this document and one of them would have oversold
machines. Corrected below.**

> **The single most important line in this file:** we send **available**, which is
> what is cleaned or new-in-box **minus anything our own eBay auctions are holding**.
> Not on hand. See §2a — it is the correction that the 12 Aug version got wrong,
> because on 12 Aug nothing in this app held a machine back and now it does.

**Why we are doing this:** Goflow lists and delists on twenty channels. Our app
knows what is physically on the shelf. Neither can do the other's job, and the
whole integration is one sentence — *we report a physical count, Goflow does the
commerce.*

---

## 1. Where we stopped

| | |
|---|---|
| Catalog cleaned and named | **done** |
| 164 Goflow products generated and validated | **done** — `goflow/GOFLOW-PRODUCTS-ALL-STOCK.csv` |
| Availability derivation working | **done** — now 61 sellable SKUs, 1,002 machines |
| Products uploaded to Goflow | **done** (by 12 Aug) — 500+ products live, `NEW-`/`UVG-` as designed |
| Goflow warehouse created | **done** — `Default`, `02050cb9-a0ae-4a15-a455-55e13d772f67`, Groveland FL |
| API access | **done** — reachable, read and write |
| Push job — dry run | **done 12 Aug** — 61 of 61 SKUs resolve to a `product_id` |
| Push job — writing on a timer | **built, and deliberately switched OFF** — see §8 |
| Status page | **done** — `/admin/goflow`, a tab beside eBay relisting |
| Stale-order report | **not started** |

**Nothing is being pushed to Goflow.** The wiring is finished and the switches are
off, by the owner's instruction: the channel listing mappings are being reviewed
by hand first. Turning a warehouse on is one switch on the status page.

### State of the account, re-read from the API 17 Aug 2026

| Store | Channel | Status | Imports |
|---|---|---|---|
| coffee-export | eBay | **active** | listings + orders |
| unlimited appliances | Temu | **active** | listings + orders |
| **premium.expresso** | eBay | **active** since 13 Aug | **off** — imports nothing |
| coffee appliances | Amazon USA | **disconnected** since 8 Aug | listings + orders (while it was up) |
| jcpens | JC Penney | **disconnected** | — |

`premium.expresso` is new since the last time this file was written, and it imports
neither listings nor orders — so Goflow holds nothing for it and it maps to nothing.

**Amazon is still down**, and its 436 listings still read `active` in the listings
API. Those are the records from when the store was connected, not a live channel.
A listing being active and its store being connected are different questions, and
the listing endpoint answers only the first.

Every store fulfils from the Groveland warehouse. When New York gets one, each
store has to be told which warehouse supplies which listing — see §4.

### The mappings, 17 Aug 2026

Saved to `goflow/LISTING-MAPPINGS.csv` as a worklist, because the owner is
removing and rebuilding them by hand before any of this is switched on.

| Store | Listings | Mapped to a product |
|---|---|---|
| coffee-export (eBay) | 196 | **100** |
| coffee appliances (Amazon) | 436+ | 284+ *(still paging when this was written)* |
| unlimited appliances (Temu) | 1 | 1 |

**Titles come back empty on 196 of 633 listings**, so an incomplete machine cannot
be spotted by title. The store page URL carries it, and searching that found **7**:

| Mapped to | Channel | Reads |
|---|---|---|
| `UVG-ECAM32070SB` | eBay | MACHINE ONLY |
| `UVG-ECAM32070SB` | eBay | MACHINE ONLY |
| *(unmapped)* | eBay | MACHINE ONLY ×2, FOR PARTS ×3 |

`UVG-ECAM32070SB` has **3 listings on one pool, 2 of them machine-only.** That is
the fault the earlier version of this file described, confirmed and located: an
incomplete machine sharing a complete machine's inventory will eventually ship a
complete one against a machine-only sale. The other five are unmapped, which is
the safe state — they must not be mapped to a complete-machine product either.

**112 eBay listings are mapped to products**, and they are good: the model number
in the eBay description matches the model in the mapped item number on 112 of 112.
**Three are wrong in one specific way** — listings reading *"MACHINE ONLY!"* mapped
to `UVG-ECAM32070SB`, the complete-machine product. An incomplete machine sharing
a complete machine's inventory pool will eventually ship a complete one against a
machine-only sale. Fix is a separate product for the incomplete variant, not a
re-map to something that already exists.

---

## 2. The design, settled

A machine's SKU is **computed, never stored**:

```
prefix(state)  =  'NEW'      → "NEW"
                  'CLEANED'  → "UVG"
                  otherwise  → no SKU, it is not for sale

sku(unit)      =  prefix(unit.state) + "-" + unit.model_number
available(sku, warehouse)
               =  count of units carrying that sku, in that building,
                  MINUS any of them held by one of our own eBay auctions
```

That count is all we ever send. **We do no commercial arithmetic** — no
subtracting Goflow's open orders, no availability maths against channels. Goflow
does all of that, and it is already built and tested there.

---

## 2a. Why it is `available` and not `on_hand` — the 17 Aug correction

The 12 Aug version of this file said to send `on_hand`, full stop, and leaned on
fact 2 below: *Goflow subtracts what its own orders reserve.* That is true, and it
is still true. **It is also not enough any more.**

When that was written, nothing in this app held a machine back. Since then the
eBay relister went live. On 17 Aug: **14 slots switched on, 12 machines reserved,
5 of them CLEANED** — that is, five machines sitting in the sellable count that
are mid-auction on eBay this minute.

**Goflow cannot know about them.** It does not run those auctions and never sees
them. Send it `on_hand` and it will happily sell a machine that is about to be
won by a bidder.

What that looked like on the day it was caught:

| SKU | `on_hand` would say | truth |
|---|---|---|
| `UVG-EC9255M` | 137 | **136** |
| `UVG-ECAM29084SB` | 57 | **55** |
| `UVG-EC9555M` | 34 | **33** |
| `UVG-EC9455M` | 11 | **10** |

Four machines today. Up to **21** once every slot is running its full count.

The reservation itself is a row beside the unit, never a change to it — the
machine is still cleaned, still on the shelf, still in the stock count. See
`SERIALS_AND_STOCK.md`. **Never change a machine's condition to hide it from
Goflow**; the quantity offered is what changes, and that is what this rule does.

### One machine, end to end

1. Truck arrives → kiosk prints a QR sticker → `UNPROCESSED`
2. Tester → `REPAIRED`. Cleaner → `CLEANED`. It now counts under `UVG-EC685M`.
3. Every 15 minutes we send *"`UVG-EC685M`, on hand: 30"*. One fact.
4. Goflow computes `available = on_hand − reserved` and pushes that to Amazon,
   eBay, TikTok, Temu — all channels, every 15 minutes.
5. A sale lands. **Goflow reserves the unit immediately**, so available drops
   across every channel within minutes without us doing anything.
6. The manager buys the label and fulfils **in Goflow**. We build no picking screen.
7. The packer scans the machine out here → `FULFILLED` → our count drops to 29.
8. Next sync: both sides say 29. They moved for the same reason, so they agree.

**`scan.ts` is never touched.** The floor scans exactly as it does today.

---

## 3. What the API actually does

Read from `goflow.com/docs` and the OpenAPI spec at `goflow.com/api-spec`
(ReDoc, 131k characters, OpenAPI 3.0.1). Quoted, not assumed.

```
Base URL   https://{subdomain}.api.goflow.com/v1/
Auth       Authorization: Bearer {token}        Settings › API Tokens
Beta       X-Beta-Contact: contact@mydomain.com  (required on beta endpoints)
```

| Endpoint | State | Rate limit | For |
|---|---|---|---|
| `POST /v1/inventory/adjustments` | stable | 60/min | pushing our counts |
| `GET /v1/orders` | stable | 60/min | what sold |
| `GET /v1/products` | **beta** | — | item number → `product_id` |
| `GET /v1/warehouses` | **beta** | — | finding our `warehouse_id` |
| `GET /v1/reports/inventory/counts` | beta | 6/hour | reconciliation |

### The five facts that decided the design

**1 — Item Numbers are permanent.**
> "Item Numbers cannot be changed. Carefully plan your product naming
> conventions before creating new products."

The only decision here with no undo. It is why the CSV was validated before upload.

**2 — `available = on_hand − reserved`, and Goflow does the subtracting.**
From the inventory report columns:
> `on_hand` — "The count of inventory in the warehouse."
> `available` — "The count of inventory **available (i.e. not reserved)** in the warehouse."
> `on_sales_order` — "The count of inventory in the warehouse **reserved for outstanding orders**."

and from the Order Warehouse resource:
> "If the order is set to reserve inventory, the warehouse's 'reserved
> inventory' **will include the product quantities in this order**."

So setting on-hand to 30 with 3 unshipped orders shows 27. **This is the fact the
whole design rests on, and it is confirmed in writing.** It removes the need for
a reservation table on our side entirely.

**3 — Inventory can be set absolutely, and it is idempotent.**
> "`absolute` adjustments treat the provided `quantity` as *replacing* the
> current 'on hand' inventory number. If the current 'on hand' inventory number
> is the same as the provided `quantity`, that line will be ignored."

No change means no document and a 204. Safe to run on a timer forever.

**4 — There are no webhooks. Goflow never calls us.**
Across the whole spec: `webhook` 0, `callback` 0, `"callbacks"` 0, `pubsub` 0.
Everything we learn, we ask for. `GET /v1/orders` filters on
`filters[status_updated_at][gt]`, so polling keeps a watermark. At 60 requests a
minute, polling every 30 seconds costs 2 of them.

*The founder described it as push-pull, and that is fair — data does move both
ways. The only difference is that we initiate both halves.*

**5 — Goflow does have a condition field.** `product_condition`, "such as New,
Used, Refurbished". It appears only in the API, never in the user guides, which
is why it was missed at first. It does **not** replace the prefix: inventory is
counted per `product_id`, so used and new still need separate Item Numbers. The
field is set as well, so the condition is a value Goflow understands rather than
only a prefix we invented.

### The request we will be sending

```jsonc
POST /v1/inventory/adjustments
{
  "type": "absolute",
  "warehouse_id": "<uuid>",
  "reference_number": "sync-2026-08-06T21:15Z",
  "lines": [                                    // 1..2000
    { "product_id": 12345,                      // Goflow's OWN integer, not our SKU
      "quantity": 30 }
  ]
}
```

**`product_id` is Goflow's internal id.** A sync needs a cached map of
`our SKU → product_id`, from `GET /v1/products`. Getting it wrong writes stock
onto the wrong product, so it is built once and checked.

### How Goflow sends stock to a channel

Our number is not what a marketplace sees. Per store, overridable per listing:

- **Percentage** — send all, or hold a share back
- **Minimum threshold** — a floor shown even when stock is gone
- **Maximum threshold** — a cap, for looking scarce
- **Safety level** — *overrides the minimum*; at or below it the listed quantity
  becomes **0**, to stop rapid successive orders overselling

Cadence: **every 15 minutes** for most marketplaces. Full catalogue feeds one to
three times a day for dropship channels.

**The safety level is Goflow's own oversell guard and it is better placed than
anything we could build** — it sits between our number and the channel. Do not
reinvent it.

---

## 4. New York

**Rewritten 17 Aug 2026.** The old version of this section opened *"New York does
not use our system and does not need to."* That stopped being true on 16 Aug: New
York is warehouse 2 in this app, switched on, and empty.

### How the two buildings stay separate

Goflow counts inventory **per warehouse**, and a product's id is global. So one
`UVG-EC685M` product can hold a Groveland number and a New York number at the same
time, without either touching the other. That is exactly the shape we want, and it
is Goflow's own design rather than anything we invent.

The app already carries the link: `warehouses.goflow_warehouse_id`.

| Building | Goflow warehouse | Pushes |
|---|---|---|
| Groveland, FL | `02050cb9-a0ae-4a15-a455-55e13d772f67` ("Default") | when switched on |
| New York, NY | **none yet** | never, until one exists |

### New York is off by construction, not by a flag somebody has to remember

The sync **skips any building with no `goflow_warehouse_id`**. New York has none,
so it cannot push even if its switch were on. Nothing has to be disabled and
nobody has to remember anything — the connection is the switch.

When New York is ready, it needs a **Goflow warehouse of its own**, created in
Goflow with its real address, because that address is what sets the shipping rates
the owner still has to work out. It does **not** need new products: the products
are already there and are shared.

### The Amazon multi-SKU arrangement still holds

Amazon allows several SKUs on one ASIN, and the account already works this way —
84 ASINs carry both a `UVG-` SKU and another one:

```
ASIN B06XHWQJKN — Nespresso Aeroccino 3
  ├─ FF-AVBT-CNO4   ← a New York offer, managed in Seller Central
  └─ UVG-AERO3      ← ours, managed by Goflow
```

Two offers, one product page, **separate quantity fields**. They have never shared
a number.

**The rule: one SKU, one owner.** Goflow owns the `UVG-`/`NEW-` SKUs and will
overwrite anything typed into Seller Central for them within 15 minutes.

**And one listing is supplied by exactly one warehouse.** If both buildings fed one
listing, Goflow could hold Groveland stock against an order New York ships, the
reservation would never release, and the listing would quietly shrink toward zero.
That failure is *under-selling*, which is the silent kind, so the boundary matters
more than it looks.

## 5. Decisions made, and why

| Decision | Why |
|---|---|
| Two grades only: `UVG` (=CLEANED) and `NEW` (=NEW) | `ULN` — Used Like New — is being retired. 98 such SKUs exist on Amazon today |
| SKU derived, never stored | a stored SKU is wrong the first time someone re-grades; derived cannot be |
| No reservation table **for Goflow's orders** | Goflow already reserves against its own open orders — fact 2 above |
| But we **do** subtract our **own** eBay holds | Goflow does not run those auctions and cannot see them — §2a |
| One Goflow warehouse per building | Goflow counts per warehouse; it is how the two stocks stay apart — §4 |
| A building with no Goflow warehouse never pushes | makes New York off by construction rather than by a flag — §4 |
| The map is built by the scheduled job, never by a page render | 79 lookups against a 60-a-minute limit took the status page down with a 429 the moment a token existed. 40 per run, and it is permanent once built |
| A big swing is **reported, not blocked** | blocking would fire on an ordinary pallet sale — 200 machines off a building holding 916 is a 22% move. And the disaster it guarded against cannot happen: an absolute push only touches the products named in the payload, an empty query sends nothing, and a bad push is undone by the next good one 15 minutes later |
| No picking screen | the manager buys labels and fulfils in Goflow |
| Products for **everything in the building** (164), not just what is sellable (48) | 140 Dedica Duos, 49 Linea Classics and 48 CitiZ Platinums are mid-process. Without a product waiting, they would not list the moment they are cleaned |
| Not the whole catalog (568) | those are speculative names for products that may never return, and Item Numbers are permanent |
| CSV upload rather than the API | `POST /v1/products` is beta, and this is the one irreversible step |
| Price, cost, weights left blank | none affect inventory sync; all can be bulk-updated later |

---

## 6. The files

- `goflow/GOFLOW-PRODUCTS-ALL-STOCK.csv` — **164 rows, the one to upload.**
  82 models × 2 conditions. Validated: 164 unique Item Numbers, no duplicates,
  no blank names or brands. 44 descriptions blank (models that never sold).
  Header: `Item Number,Name,Description,Brand,Condition`
- `goflow/GOFLOW-PRODUCTS.csv` — 48 rows, the smaller option, not chosen.
- `MASTER-MODEL-LIST.csv` (Desktop) — the working catalog sheet.

---

## 7. What was left, and what got built

~~1. Upload the 164.~~ **Done.**
~~2. Create the warehouse.~~ **Done** — `Default`, Groveland FL.
~~3. Credentials.~~ **Done** — the API is reachable.
~~4. Push job dry run.~~ **Done 12 Aug**, and re-checked 17 Aug against the live
account with the §2a correction applied:

```
sellable SKUs in Groveland        79   (was 61 on 12 Aug)
machines behind them             921
held back by a live eBay auction   5
would be sent                    916
resolved to a Goflow product_id   79   ← every one
```

Three of those had never been listed in this file before and were confirmed by
item number on 17 Aug: `UVG-AM06` → 1011, `NEW-AM06` → 1012, `UVG-CGH1020D` → 1065.

**Resolve by item number, never by paging the product list.** The first pass on
12 Aug reported 6 SKUs missing; every one existed, and the report was an artefact
of reading only the first 500 products. The catalog is longer than 500 and the
same trap caught the 17 Aug pass — 9 of 79 were absent from the first page and all
9 resolved by item number.

---

## 8. Where it stands, 17 Aug 2026

**Everything is wired. Nothing is pushing.**

The owner's instruction, and the reason: the channel listing mappings are being
reviewed by hand before any of this is allowed to move a live listing.

> *"I want to create the API. I want to connect everything. I want to wire it all
> up, but I don't want to push yet... I have to first go through those listings.
> I want to delete all the map listings. I want to do it one by one."*

So:

| | |
|---|---|
| Reading Goflow — warehouses, products, orders | **on** |
| Working out what we would send | **on**, and shown on the status page |
| Actually sending it | **off**, per warehouse, until switched on |

`/admin/goflow` — a tab beside eBay relisting — shows, for each building: whether
it is connected, whether its switch is on, when it last pushed, what it would send
right now, and anything that failed to resolve.

### Still to build

- **The stale-order report** — anything shipped in Goflow but never scanned out
  here. Still the one way this drifts, and it should appear on a screen rather
  than quietly shrinking a listing.

### Before the switch is turned on

- **The listing mappings**, by hand. Including the three known-bad ones: listings
  reading *"MACHINE ONLY!"* mapped to `UVG-ECAM32070SB`, the complete-machine
  product. An incomplete machine sharing a complete machine's pool will eventually
  ship a complete one against a machine-only sale. The fix is a separate product,
  not a re-map to something that already exists.
- **Amazon and JC Penney are disconnected stores.** Pushing is harmless while they
  are down, but nothing will list there.

### Still open

- **44 models with stock have no UPC** — Braun and recent Nespresso, in no
  barcode database. Needs a scanner on the shelf, not another search.
- **`ENV120GY` has two valid barcodes** — US `044387012010` vs Canadian
  `044387212014` from VIP's manifest. 34 machines. Whichever is on the carton wins.
- **The Braun hand mixer** — held out of the catalog rather than given an
  invented model code.
- **`ULN` on Amazon** — 98 Used-Like-New listings to retire. Seller Central work.

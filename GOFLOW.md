# Goflow — the plan, the findings, and where we stopped

Paused 6 Aug 2026. **Picked back up 12 Aug 2026 — several steps below had been
done in the meantime and the status table was wrong. Corrected.**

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
| Push job — writing on a timer | **not started** ← *this is the next build* |
| Stale-order report | **not started** |

### State of the account, 12 Aug 2026

| Store | Channel | Status | Imports |
|---|---|---|---|
| coffee-export | eBay | **active** | listings + orders |
| unlimited appliances | Temu | **active** | listings + orders |
| coffee appliances | Amazon USA | **disconnected** | — |
| jcpens | JC Penney | **disconnected** | — |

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
on_hand(sku)   =  count of units carrying that sku
```

That count is all we ever send. **We do no commercial arithmetic** — no
reservations, no subtracting open orders, no availability maths. Goflow does all
of it, and it is already built and tested there.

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

## 4. New York, and why it is not a problem

New York does not use our system and does not need to.

**Amazon allows several SKUs on one ASIN, and the account already works this
way** — 84 ASINs carry both a `UVG-` SKU and another one:

```
ASIN B06XHWQJKN — Nespresso Aeroccino 3
  ├─ FF-AVBT-CNO4   ← New York's offer, their quantity, managed in Seller Central
  └─ UVG-AERO3      ← ours, managed by Goflow
```

Two offers, one product page, **separate quantity fields**. They have never
shared a number.

**The rule: one SKU, one owner.** Goflow owns the `UVG-`/`NEW-` SKUs and will
overwrite anything typed into Seller Central for them within 15 minutes. New
York's SKUs are simply never added to Goflow, so Goflow never touches them.

Nothing needs disabling and New York changes nothing. For a product both
warehouses stock, a **listing is supplied by exactly one warehouse** — otherwise
Goflow could hold stock against an order New York ships, the reservation would
never release, and our listings would quietly shrink toward zero. That failure is
*under-selling*, which is the silent kind, so the boundary matters.

---

## 5. Decisions made, and why

| Decision | Why |
|---|---|
| Two grades only: `UVG` (=CLEANED) and `NEW` (=NEW) | `ULN` — Used Like New — is being retired. 98 such SKUs exist on Amazon today |
| SKU derived, never stored | a stored SKU is wrong the first time someone re-grades; derived cannot be |
| No reservation table | Goflow already reserves against open orders — fact 2 above |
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

## 7. When we come back

~~1. Upload the 164.~~ **Done.**
~~2. Create the warehouse.~~ **Done** — `Default`, Groveland FL.
~~3. Credentials.~~ **Done** — the API is reachable.

**4. Build the push job, read-only first — the dry run is DONE (12 Aug 2026).**

Derived straight from the shelf with the rule in §2, resolved against Goflow's
live product list:

```
sellable SKUs on the shelf        61
machines behind them           1,002
resolved to a Goflow product_id   61   ← every one
would silently fail to list        0
```

Top lines it would send: `UVG-ENV120C` 211, `UVG-EC9255M` 162, `UVG-EC685M` 131,
`UVG-ECAM29084SB` 46, `UVG-EN220M` 44. Nothing was sent.

*A first pass reported 6 SKUs missing from Goflow. That was an artefact of
fetching only the first 500 products — each was then found by item number
(`UVG-CAM51025MB` → 1061, `NEW-AERO3` → 1006, `UVG-CKS1660D` → 1071,
`UVG-CKM1641D` → 1069, `NEW-CAM51025MB` → 1062, `UVG-AERO3` → 1005). **Resolve
by item number, never by paging the product list** — the list is far longer than
the 164 originally planned.*

**5. What is actually left to build:**

- **The scheduled push.** `POST /v1/inventory/adjustments`, `type: absolute`,
  every 15 minutes. Absolute means idempotent — an unchanged line is ignored and
  returns 204, so it is safe on a timer forever (§3 fact 3).
- **The stale-order report** — anything shipped in Goflow but never scanned out
  here. Still the one way this drifts, and it should appear on a screen rather
  than quietly shrinking a listing.

### Reconnect before the push goes live

**Amazon and JC Penney are disconnected stores.** Pushing stock is harmless while
they are down, but nothing will list there. Amazon is the account that matters —
reconnect it before expecting the sync to do anything visible on Amazon.

### Still open

- **44 models with stock have no UPC** — Braun and recent Nespresso, in no
  barcode database. Needs a scanner on the shelf, not another search.
- **`ENV120GY` has two valid barcodes** — US `044387012010` vs Canadian
  `044387212014` from VIP's manifest. 34 machines. Whichever is on the carton wins.
- **The Braun hand mixer** — held out of the catalog rather than given an
  invented model code.
- **`ULN` on Amazon** — 98 Used-Like-New listings to retire. Seller Central work.
- **Ask Goflow:** will they take our CSV as-is, or do they want their own template?

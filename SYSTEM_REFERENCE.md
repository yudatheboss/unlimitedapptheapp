# System reference — complete technical state

**Captured 2026-07-20 directly from the live production database and codebase.**
Not written from memory — every schema line, row count, and file below was
queried or listed at the time of writing.

Companion documents:
- **OWNERS_MANUAL.md** — how to operate, access, back up, and deploy it
- **BUILD_LOG.md** — what was built, in order, and *why*
- **SYSTEM_REFERENCE.md** (this file) — exact schema, files, rules, invariants

---

## Model categories (v63)

`catalog.category` — `coffee` | `appliance` | `accessory` | `electronics`.
Nullable; every existing row was backfilled by `guessCategory()` in
`src/lib/category.ts`, which reads the model number first (DeLonghi and Nespresso
machine prefixes) and the item name second. The guess is a starting point: the
stored value always wins and is editable per model on the catalog page.

`canScrap(category)` is true only for `coffee`. Everything else is put aside when
broken rather than thrown out. Moving a model out of `coffee` clears its
`scrap_route`, since a route on something that cannot be scrapped is a setting
nothing reads.

## An auction belongs to a listing, not just a model

`auction_listings.slot_id` (v64, nullable). Two listings can sell the same model
— "Opera (no box)" and "Opera (with box)" — so counting live auctions by model
made one auction satisfy both. The runner counts
`slot_id = ? OR (slot_id IS NULL AND model_number = ?)`, so pre-v64 rows keep
their old meaning and only where it was ever right: a model with one listing.

## eBay is Groveland's

`EBAY_WAREHOUSE_ID` / `sellsOnEbay()` in `src/lib/warehouse.ts`. Imported by
`relist.ts` (stock queries) and `/admin/ebay` (page + all seven actions). Any
other building sees an explanation, not the relister.

Pages must read `currentWarehouse(me)` and pass the id down. The defaults on
`sellableByModel` and `reservedUnits` are Groveland, so a page that forgets to
ask silently shows Groveland.

## QR-coding scans vs bench work

Every machine gets a first scan at creation recording where it came from.
`createUnits` puts the **batch kind** in `from_state`: `SHIPMENT`, `DELIVERY`,
`EXISTING` or `RETURNS`. These are not unit states and nothing else writes them,
so they identify a QR-coding scan exactly.

Any figure that credits a person or measures bench throughput must exclude them,
via `isQrCoded(from_state)` or `notQrCoded(alias)` in `src/lib/work.ts`.
Applies to: `stageCounts`, `paceByStage`, `scanGroups` + `stationOfScan`,
`tallyScan`, and the JS reference twins `itemsProcessed`, `stageAverages`,
`leaderboard`.

QR coding still counts as throughput. It gets its own amber bar and the
existing "QR codes per hour" tile; it never counts as testing.


## 1. Production state right now

| | |
|---|---|
| Live URL | https://unlimitedapp.net |
| Hosting | Vercel — team `judalapidus-gmailcoms-projects`, project `unlimited-appliances` |
| Database | Supabase Postgres — project ref `aptndtjesdiaezxzeync`, region us-east-1 |
| Domain registrar | Dynadot, nameservers → `ns1.vercel-dns.com` / `ns2.vercel-dns.com` |
| Framework | Next.js 16.2.10, React 19.2.4, App Router |

### Live row counts — 6 Aug 2026

```
employees        8     active
catalog        284     of which 66 carry a UPC, 232 a listing_title
platform_map   268     ASIN → model, Amazon only so far
units        3,514
buyers           1     (VIPLiquidations)  ← "buyers" table = Clients
```

<details><summary>Day-one snapshot, kept for reference</summary>

```
employees        1     (admin / Yehuda67 / role=admin / active)
catalog          0     ← the 60-model sheet has NOT been uploaded yet
sources          0
units            0
scans            0
buyers           1     (VIPLiquidations)  ← "buyers" table = Clients
bulk_moves       0
expenses         0
trash_reasons    3     (Broken beyond repair · Extremely dirty · Missing parts)
sessions         2
```

</details>

**There is no test or demo data in production.** Everything created during
verification was deleted afterward.

---

## 2. Exact database schema (as deployed)

### employees
```
id              serial PK
name            text NOT NULL
email           text
phone           text
username        text NOT NULL UNIQUE
password_hash   text NOT NULL            -- bcrypt
role            text NOT NULL            CHECK IN ('admin','partner','manager','worker')
station         text                     CHECK IN ('tester','cleaner','fulfiller','returns')
stations        text                     -- comma-separated; station = the first
language        text NOT NULL DEFAULT 'en'   CHECK IN ('en','es')
hourly_wage     double precision NOT NULL DEFAULT 0
per_machine     double precision NOT NULL DEFAULT 0   -- piece rate, on top of wage
active          integer NOT NULL DEFAULT 1
is_demo         integer NOT NULL DEFAULT 0
created_at      text NOT NULL            -- ISO-8601 UTC
```

### catalog
```
model_number    text PK                  -- uppercased, whitespace stripped
item_name       text NOT NULL            -- "DeLonghi La Specialista Maestro"
avg_price       double precision NOT NULL DEFAULT 0   -- CLIENT price (bulk buyers only)
price_new       double precision                      -- CLIENT price, new in box
price_amazon    double precision                      -- RETIRED 2026-08-02, unread
price_ebay      double precision                      -- RETIRED 2026-08-02, unread
price_single    double precision                      -- RETIRED 2026-08-02, unread
price_channel   text NOT NULL DEFAULT 'single'        -- RETIRED 2026-08-02, unread
ship_avg        double precision                      -- RETIRED 2026-08-02, unread
upc             text                                  -- reference only; nothing reads it
scrap_route     text                                  -- where a scrapped one goes: null/'trash' | 'salvage' | 'warranty'
is_demo         integer NOT NULL DEFAULT 0
```
**The price columns are mostly retired.** `avg_price` and `price_new` are still
live, and are now specifically **client prices** — what we charge for a machine
going out to a client by the pallet. That is a figure we negotiate and no API
will ever supply.

`price_amazon`, `price_ebay`, `price_single`, `price_channel` and `ship_avg` were
retired on 2026-08-02 and are no longer read or written by anything. Amazon's
ledger supplies the real price, the real commission and the real refund per order
line, and an editable estimate sitting beside a measured figure is how two
numbers start disagreeing. The columns remain (data is added, never destroyed);
see `~/UnlimitedAppBackups/retired-code/README.md`.

The action behind the old editor did something worse than estimate: it pushed
each new price into the `catalog_prices` timeline, which **restamped past
sales** — editing a catalogue price silently rewrote what historical machines had
sold for. Its replacement writes two columns and touches nothing else.

`scrap_route` is what makes a model "advanced": it is set on every Magnifica
(`salvage`) and, since 28 Aug 2026, every La Specialista / Maestro too (`salvage`, was `warranty`). It drives the
disposition routing **and** the two cleaner guardrails in §6. Editable per model
on Catalog ▸ *When scrapped*.
The `fee_pct_amazon` / `fee_pct_ebay` settings rows still exist and are read by
nothing. Amazon's ledger carries the real commission per order line — **14.57%**
effective, of which commission is 99.7%. A typed percentage beside a measured one
is how two numbers start disagreeing.

The catalog holds **284 rows**. Every one carries either a **manufacturer's own
model code** or, where the product genuinely has none, a **house code prefixed
`UA-`** — snacks, blankets, a tumbler. The prefix is the point: a house code must
never be mistakable for a maker's part number. Nine invented codes were added and then removed the same day — products
whose Amazon listings contain no model number anywhere (a tumbler, snacks,
blankets, drone batteries, a pet fence), for which a code had to be made up.
Made-up codes are not identifiers: they cannot be verified against anything, and
two people inventing one for the same product will not agree. They are exported
to `removed-invented-model-codes-*.json`.

**That report will never supply the UPCs.** `GET_MERCHANT_LISTINGS_ALL_DATA`
returns `item_name`, `item_description` and `image_url` empty on all 484 rows,
and `product_id_type` is `1` — ASIN — on every one. The reason is structural:
these are *offers against ASINs somebody else created*, so the title and the
barcode belong to the detail page, not to us. Exactly one listing of 484 has a
description, and that is the one whose content we own. Product names come from
`OrderItems.Title` and the returns report instead (227 of 271 models); UPCs come
from barcode databases keyed on the manufacturer's GS1 prefix, or off the carton.
Nothing on the floor is affected: the
scanner reads exactly one catalog row, looked up from the serial that was
scanned (`scan.ts`), for the item's display name and its `scrap_route`. It never
lists the catalog and has no picker, so extra rows are invisible to every
station. The full list *is* rendered on Intake, Catalog, and the client-move
form — all admin pages.

### platform_map  (what a platform calls our machines)
```
id              serial PK
platform        text NOT NULL DEFAULT 'amazon'   -- amazon | ebay | …
external_id     text NOT NULL                    -- Amazon ASIN, eBay item number
model_number    text REFERENCES catalog(model_number)
external_name   text                             -- the platform's own title
created_at      text NOT NULL
UNIQUE (platform, external_id)
```
The translation layer between a selling platform and our model numbers. **Our
model numbers stay the truth**; a platform is a translation into them, never the
other way round. Amazon mints a new SKU per listing *and* per condition
(`ULN-` = Used Like New → Mint, `UVG-` = Used Very Good), and keeps duplicate
listings for one machine — the two TrueBrew models have two ASINs each, whose
prices agree to within a few dollars. So **many rows point at one model, by
design**. Keyed on the listing (ASIN), not the SKU, because SKUs multiply per
condition and ASINs do not; a new SKU on a known ASIN therefore maps itself.

Condition is never inferred from the SKU prefix — Amazon states it outright in
`OrderItems.ConditionId` / `ConditionSubtypeId`.

Holds **254 Amazon ASINs**, covering **every order line and every return in the
last 60 days**. Codes came from three places, in descending order of trust: printed in
Amazon's own product title (43); our own listing SKUs, exposed by
`GET_MERCHANT_LISTINGS_ALL_DATA` which shows every listing on an ASIN rather than
only the one that sold (52); and manufacturer designations researched online
(66). Thirty were narrowed but not pinned — usually a colour or year variant the
listing does not state — and were published on the owner's judgement. The
remaining unmapped ASINs have never sold. eBay joins as more rows with
`platform='ebay'`, requiring no schema change.

**Resolving a SKU to a model reads two sources, not one.**
`GET_MERCHANT_LISTINGS_ALL_DATA` holds only listings that *still exist*, so a SKU
deleted since it sold resolves to nothing — that alone was dropping 50 SKUs, 1,996
units and $175,021 into an "unmapped" row. `amazon."OrderItems"` remembers every
SKU ever sold and rescues 47 of them. `moneyByModel` unions both. Any future
lookup that resolves a past sale must do the same.

**Every figure on the finance page is one line on one chart.** `financeSeries()`
in `src/lib/finance-series.ts` joins `dailyMoney` (what Amazon booked) to daily
payroll, expenses and client sales, so profit — which Amazon knows nothing about —
can be drawn day by day. Payroll is recomputed there in SQL and matches
`employeeProfit` to the cent: a person's first and last scan of a day bound that
day's shift, never across days. Day keys are cast `::text`, because postgres.js
returns a `date` column as a JS `Date` and slicing its string form yields
`"Sat Aug 0"`.

`?line=` selects which line the chart draws — `profit` (the default), `sold`,
`fees`, `refunds`, `clients`, `payroll`, `expenses`. Every waterfall step is
clickable and every one has a graph; there is no state in which the page shows a
number with no shape behind it.

**The Amazon balance is read, never derived.** `amazonBalance()` sums
`OriginalTotal` over `ListFinancialEventGroups` rows with no `FundTransferDate` —
Amazon's own open settlement periods. It matches Seller Central's Payments page to
the cent and takes **no date range**, because a balance is a fact about now. It
previously subtracted a period's payouts from that period's accrual and read $18,000
against a true $3,070.82.

### unit_order_link  (which order a machine was sold against)
```
id             serial PK
serial         text NOT NULL REFERENCES units(serial)
platform       text NOT NULL DEFAULT 'amazon'
order_id       text NOT NULL          -- AmazonOrderId
order_item_id  text                   -- one order can hold several machines
confidence     text NOT NULL DEFAULT 'inferred'  -- inferred | confirmed
method         text                   -- how the link was arrived at
linked_at      text NOT NULL
superseded_at  text                   -- set when a better link replaces this one
UNIQUE (serial, platform) WHERE superseded_at IS NULL
```
**A separate table on purpose, and `units` is never written to.** The packer
scans a serial and nothing else — he has no idea which order a box is for — so
the pairing is *inferred* afterwards: a fulfilled serial claims the most recent
unclaimed Amazon order of its own model and grade, placed within 21 days before
it shipped. Storing that guess as columns on `units` would make it
indistinguishable from fact and would write speculation into the table the
scanner reads.

The guess is cheap because it is nearly free to get wrong: within one model and
grade, net proceeds vary by about **1–4%** on the machines we refurbish
(`ECP3420` ±1.1%, `ECAM29043SB` ±2.7%), so which of two identical machines
claims which of two identical orders costs a couple of dollars.

`confidence` is the point. `inferred` is our guess; `confirmed` is ground truth —
a returned machine's RMA names its real order, so a return upgrades the link
(`confirmFromReturn`). Nothing is ever overwritten: a correction sets
`superseded_at` on the old row and inserts a new one, so the guess stays
readable beside what replaced it.

The matcher compares **full timestamps**, not dates. Comparing dates let a
machine that shipped at 9am claim an order placed at 6pm the same day; 12 of the
first 81 links were wrong that way, and were superseded rather than deleted.

A serial with no matching order gets **no row at all** rather than a false link —
that is almost always an eBay sale, awaiting the eBay API.

**Holding up under new data.** Three things were added once the first version
worked, because none of them would have announced themselves when they broke:

- `unit_order_link_one_claim` — two machines can never claim the same order line.
  The matcher avoided it in memory; a future bug would have doubled revenue
  silently. The database refuses it now.
- The matcher only loads orders that could **still** be claimed — no earlier than
  21 days before the oldest unlinked fulfilment. It was loading 11,269 rows on
  every run after two years and climbing; bounded, that is 1,029 and stays flat.
- `src/lib/data-health.ts` + `DataHealthBanner` — a stale figure looks exactly
  like a true one, so the money page says out loud when the sync has stopped
  (over 14 hours, i.e. two missed 6-hourly runs), when Amazon listings are
  selling that no model is mapped to, or when a machine carries a `condition`
  the matcher does not understand.

### invoice_files  (the paperwork behind an expense)
```
id             serial PK
expense_id     integer NOT NULL REFERENCES expenses(id)
storage_path   text NOT NULL      -- path inside the private "invoices" bucket
filename       text NOT NULL      -- what it was called when it arrived
content_type   text
size_bytes     integer
uploaded_by    integer NOT NULL REFERENCES employees(id)
uploaded_at    text NOT NULL
archived_at    text               -- removed from the list; file still stored
archived_by    integer REFERENCES employees(id)
INDEX (expense_id)
```
**An invoice is a document *about* an expense, not a second kind of expense.**
That is the whole design decision. Finance already subtracts `expenses` by date,
so filing an invoice records the expense and the deduction works with no new
arithmetic and no second set of money that could disagree with the first. Several
files can hang off one expense (an invoice plus its receipt); an expense can have
none.

The file lives in **Supabase Storage**, not in Postgres — a PDF in a column is
carried in every backup and every dump, and a few hundred would slow the whole
database for nothing. Only the path is stored here.

The bucket is **private**, 25MB limit, PDF and images only. Nothing is reachable
by URL alone: `/api/invoices/[id]` checks the caller on every request and mints a
signed link that expires in five minutes. Verified at build time — an unsigned
public fetch returns 400, and a signed one returns the exact bytes.

Admins file and remove; anyone who may see money may read (so partners can,
managers cannot — the same rule Finance already follows). Removing archives the
row and **leaves the document in place**; the expense is deliberately untouched,
because the money was still spent.

**There is one place to record money going out** — the expense form on Finance,
with the invoice as an *optional* attachment. The first version put uploads on
their own page, which meant two forms that both created expenses, and the one
carrying the document was the one nobody could find. Plenty of what goes out has
no paperwork (petty cash, a reimbursement), so the attachment must never be
required. The Invoices page reads what has been filed; it does not create.

### sources  (shipments and returns batches)
```
id              serial PK
name            text NOT NULL UNIQUE
track           text NOT NULL DEFAULT 'main'  CHECK IN ('main','returns')
kind            text NOT NULL DEFAULT 'shipment'  CHECK IN ('shipment','existing','returns')
excel_filename  text                     -- legacy, unused since intake redesign
created_by      integer → employees(id)  -- who logged the batch (nullable; backfilled to admin)
shipment_id     integer → shipments(id)  -- optional grouping (nullable)
is_demo         integer NOT NULL DEFAULT 0
created_at      text NOT NULL
```

### shipments  (optional grouping over batches)
```
id              serial PK
name            text NOT NULL UNIQUE
created_by      integer → employees(id)
created_at      text NOT NULL
```
Several `sources` can share one `shipment_id`, so a whole shipment can be tracked
together while each batch keeps its own unique name.

### units  (one row per physical machine)
```
serial          text PK                  -- e.g. S1-ECAM46860S-0001-K7QX
model_number    text NOT NULL → catalog(model_number)
source_id       integer NOT NULL → sources(id)
track           text NOT NULL DEFAULT 'main'  CHECK IN ('main','returns')
state           text NOT NULL DEFAULT 'UNPROCESSED'
                CHECK IN ('UNPROCESSED','REPAIRED','CLEANED','NEW','TRASH','FULFILLED','BUYER')
buyer_id        integer → buyers(id)     -- set when sold to a client
untested_at     text                     -- anchors the time-to-ship clock
sold_price      double precision         -- the price in force on the day it shipped
condition       text NOT NULL DEFAULT 'REFURBISHED'  CHECK IN ('REFURBISHED','NEW')
returned_at     text                     -- when it came back from a customer; null = never returned
disposition     text                     -- for a pulled unit: 'trash' | 'parts' | 'salvage' | 'warranty'
created_at      text NOT NULL
```
`disposition` is set when a machine is pulled from stock (state `TRASH`) and is
**kept when it is later sold to a client**, so it stays the record of what
condition the machine left in. NULL means plain trash — that is every unit
pulled before dispositions existed.

### scans  ★ the heart — insert-only, never updated or deleted
```
id              serial PK
serial          text NOT NULL
model_number    text
employee_id     integer NOT NULL → employees(id)
scanned_at      text NOT NULL            -- ISO-8601 UTC, millisecond precision
from_state      text
to_state        text
trash_reason_id integer → trash_reasons(id)
accepted        integer NOT NULL DEFAULT 1   -- 0 = rejected attempt, still logged
message         text
```

### buyers  (**this is the Clients table**)
```
id, name NOT NULL, notes, is_demo, created_at
```

### bulk_moves  (client sales)
```
id              serial PK
buyer_id        integer NOT NULL → buyers(id)
model_number    text NOT NULL
quantity        integer NOT NULL
sale_price      double precision NOT NULL DEFAULT 0   -- CLIENT price per unit
pool            text                     -- which shelf it came off: null/'stock' | 'salvage'
performed_by    integer NOT NULL → employees(id)
performed_at    text NOT NULL            -- backdatable
```
One row per model **per condition** per shipment. A mixed client shipment writes
several rows sharing one `performed_at` — that shared timestamp is what makes
them one shipment.

### expenses
```
id, description NOT NULL, category NOT NULL DEFAULT 'Other',
amount double precision NOT NULL, date text NOT NULL (YYYY-MM-DD),
entered_by → employees(id), is_demo, created_at
```

### Logging a return

Returns are a **mode on the intake page**, not an option in the Type dropdown.
The switch turns the form amber, changes its heading, and replaces the Type
picker — because nothing used to look different once "Returns batch" was picked,
and a mislabelled returns batch is wrong for good (`returned_at` is stamped at
creation and never again).

In returns mode a return-ID box sits on every row and **a blank quantity means
one**: returns arrive one at a time, so typing the ID is the whole gesture.
Above a quantity of one the box steps aside, since an RMA names a single machine.

The ID is validated against Amazon by `previewRef` *before* being written to
`unit_return_ref`. A number matching nothing is dropped, never stored, so a typo
cannot become a link to a return that does not exist. If Amazon is unreachable
the unit is still created and the reference can be added later.

Return batches are listed separately from ordinary batches, with a count of how
many machines carry a reference Amazon recognised.

### Marking a machine new in box

A **cleaner** may reclassify a machine as new-in-box from **UNPROCESSED or
REPAIRED**. It was unprocessed-only, which assumed the cleaner is always the first
to look properly; in practice the tester sometimes passes a sealed machine
straight through as repaired without opening it, and the cleaner is the one who
notices it was never used.

Never from CLEANED, NEW, FULFILLED or TRASH — those are either already there or
already gone, and reopening them would be rewriting history rather than
classifying a machine. Cleaners only; a tester asking is refused.

### `auction_listings` — a machine standing on an eBay auction (v51, 13 Aug 2026)

**A table beside `units`, never a state on it.** An auction is not a place a
machine *is* — it is still on the shelf, still scannable, still ours — so the
scanner never learns a new word, and an auction ending unsold closes a row
rather than needing a state machine to unwind. Same reasoning as
`unit_order_link`, and `scan.ts` is untouched.

```
serial          → the machine, FK to units
model_number    → denormalised: "how many of this model are live?" needs no join
ebay_item_id    → eBay's ItemID for THIS run
relisted_from   → the ItemID it came from; RelistItem returns a new id every
                  time, so this is the only way to walk a slot's history
started_at, ends_at, ended_at
status          → live | sold | shipped | unsold | cancelled
                  'live' and 'sold' reserve the machine; 'shipped' releases it
shipped_at      → eBay's ShippedTime: the label was used, the parcel is moving
tracking_number → the carrier's number, set with shipped_at, never inferred
bid_count, current_price, sold_price
```

**A sale ends when eBay says the goods left, not when a particular serial is
scanned** (v65, 24 Aug 2026). The packer ships whichever machine of the model is
finished, which is almost never the one the auction named, so waiting for that
serial meant the reservation never ended at all — fifteen sold auctions were
holding stock, four of them for orders already shipped. `GetOrders` returns
`ShippedTime` under the `ReturnAll` detail level we already request, and that is
taken as the end of the sale whatever serial went out. One serial is one machine
of that model and they are interchangeable, the same rule the client-sale swap
runs on.

**The machine's own state is deliberately untouched by this.** A machine leaves
stock when somebody scans it out, because that is the only moment anyone
actually saw it go. The listing ends the reservation; the scan ends the machine.

**Reserved at listing, not at first bid.** eBay forces quantity 1, so the
machine is committed the moment the listing opens. Waiting for a bid leaves it
sellable on Amazon, Temu or a client pallet for the whole run, and a bid can
land in the final ten seconds — cancelling an eBay sale is a seller defect.

**Indexes, and what each is for:**

| Index | Why |
|---|---|
**A slot holds exactly one live auction.** `auction_slots.running` is capped to
1 by the runner and the field has been taken off the settings form. A slot owns
one eBay listing and relists that listing; a listing cannot be live twice, so a
slot asking for two spent every window trying to relist the item still running,
eBay refused it, and the slot listed **nothing**. Slots 1, 5 and 6 were set to 2
on 13 Aug 2026 and never once reached it. Two auctions of one model at a time is
two listings, which is two slots — "with box" and "no box".

**The runner stops a finishing auction to hold its hour.** eBay ends an auction
exactly 24 hours after it starts and the next cannot go up until the last has
ended, so each evening's start lands later than the one before — by up to the
cron's cadence. Within three nights the finish falls past `WINDOW_MINUTES` and
the listing goes dark for a full day. So when the only thing holding a slot at
target is its own auction, that auction is within `ENDING_SOON_MINUTES` of
finishing, and **nobody has bid on it**, the runner ends it and relists now. An
auction carrying a bid is never touched, and eBay independently refuses to end
one inside its last 12 hours.

**Intake can log a batch straight onto the salvage shelf.** `START_STAGES` has a
fourth entry, `TRASH` — "Broken — to sell whole" — and `createUnits` takes a
`disposition`, written only when the unit lands in `TRASH`. Intake always passes
`salvage`, because that is what the option means: machines bought broken to be
sold on whole. A client sale with pool `salvage` then drains them.

It is set explicitly rather than read from the model's `scrap_route`, which
answers a different question — where a machine goes when a technician condemns it
at the bench — and is NULL for most models. Inferring it would land a
bought-to-resell pallet in the loss bucket. **The kiosk is untouched**: it has its
own grade picker and sets `disposition` from `scrap_route` after creating, which
is right for a machine that arrived and was found dead.

**Each dock prints its own address.** `warehouses` carries `address1`, `address2`,
`city`, `region`, `postal` (v66). `companyDetails(warehouseId)` returns the
company NAME from `settings.company_name` — one company — with that building's
address, and `sale-document.ts` passes `bulk_moves.warehouse_id`, so an invoice
names the dock the pallet actually left.

**A blank falls back per line, not per block.** An empty field takes the
`company_*` setting, so a site nobody has filled in prints exactly what it
printed before; a site that has typed a street but no ZIP prints its own street
and the shared ZIP, rather than silently reverting the whole address. Groveland
was seeded from the existing settings by the migration, and only where still
NULL, so it can never overwrite something typed since.

**Client-paid shipping is billed on the invoice; ours is not.**
`bulk_moves.client_freight` reaches the document as `DocInput.shipping` and
prints as its own row above TOTAL, counted in it. Freight WE paid stays an
ordinary expense carrying `bulk_move_id` and never appears on the client's
paperwork — invoicing them for our own cost would be wrong twice.

Consignment prints no shipping row: it carries no money at all, so a charge has
no column to sit in. **Freight is written before the document is generated** —
the other order meant the invoice was built from a sale whose shipping did not
exist yet, so no template change could have made it appear.

| `auction_listings_live_serial` UNIQUE on `serial WHERE status='live'` | **the guardrail** — one live auction per machine, enforced by the database rather than by the relister remembering |
| `auction_listings_item` on `ebay_item_id` | the poller reads by eBay's id |
| `auction_listings_open` on `(status, model_number, ends_at)` | the slot logic counts what is live per model, every few minutes |

Verified on a fresh sandbox: a second live row for the same serial is refused
(`SQLITE_CONSTRAINT_UNIQUE`), a status outside the five is refused, and once the
first ends `unsold` the same machine lists again. The release path was verified
separately, 24 Aug 2026: a shipped order clears the reservation and leaves the
unit's state alone, an unshipped one holds it, a cancellation still puts it back,
and a dry run writes nothing.

### eBay's account-deletion endpoint (13 Aug 2026)

`src/app/api/ebay/notifications/route.ts`. **eBay will not grant production API
access until this exists and passes validation**, so it gates the whole auto-relister.

```
GET  ?challenge_code=<code>   → { "challengeResponse": sha256(code + token + endpoint) }
POST <notification body>      → 204, logged, nothing stored
GET  (no challenge code)      → 200, a plain health response
```

**The hash order is the one thing that silently fails:** `challengeCode`, then
`verificationToken`, then `endpoint`. Any other order yields a valid-looking hash
that eBay rejects with only "validation failed" to explain it. There is a test for
this in the build log's entry — the wrong order was computed alongside the right
one to prove they differ.

**The endpoint string must match the registered URL byte for byte.** It comes from
`EBAY_NOTIFICATION_ENDPOINT`, not from the incoming request: Vercel sits behind a
proxy and a reconstructed host is not reliably the one eBay called.

`export const dynamic = "force-dynamic"` is not decoration — a cached challenge
response is a wrong challenge response on every validation after the first.

**Nothing is written.** We hold no eBay user data — this system stores machines,
serials and our own staff, and an eBay buyer never appears in it — so a deletion
notification is acknowledged and logged. Storing it would create a table of
deleted users' identifiers, which is precisely what the notification asks us not
to have.

Environment: `EBAY_VERIFICATION_TOKEN` (32–80 chars, `A-Za-z0-9_-` only) and
`EBAY_NOTIFICATION_ENDPOINT`.

### The sold-swap: BUYER → back on the shelf (12 Aug 2026)

**New transition: `BUYER → CLEANED / NEW / TRASH`, always paired with another
unit going the other way.** In `processScan`, before the track and station logic.

A client sale is a **quantity**: `bulk_moves` carries `buyer_id`,
`model_number`, `quantity`, `sale_price` and **no serial**. `bulkMoveToBuyer`
tags the oldest N units BUYER, which is a guess about which machines physically
left — nobody scanned the pallet. Scanning a BUYER unit proves the guess wrong
for that one, so the tag moves to a machine still on the shelf.

```
scan a BUYER unit (any station but returns)
  ├─ read its own BUYER scan  → pre-sale state + ORIGINAL sale timestamp
  ├─ find a replacement       → same model, same pre-sale state,
  │                             same disposition if that state is TRASH,
  │                             oldest first, track='main'
  ├─ none found               → SOLD_NO_SWAP, nothing written at all
  └─ found →  release scanned unit  BUYER → pre-sale state, buyer_id NULL
              promote replacement   pre-sale state → BUYER, same buyer_id
              assert 1 row each, assert the model's BUYER count is unchanged
              log both; the promoted unit's scan carries the ORIGINAL sale date
```

**Stock is invariant by construction.** One out, one in, one transaction, both
counts asserted; any deviation throws and the scan rolls back. Sell 50 of 100 and
50 remain no matter which serials wear the tag. Releasing a unit *without* a
replacement is the one forbidden outcome — it would add one to stock and take one
off the sale — so it is refused rather than half-done.

**The date is inherited deliberately.** `intakeReturn` prices a refund from the
unit's latest `to_state='BUYER'` scan, then the `bulk_moves` row at-or-before it.
Stamping the promoted unit with *now* would refund a May machine at July's price,
which is the exact defect already commented there.

**Convergence.** Each correction is permanent, so as a model's shelf is worked the
assignment sharpens; when the shelf empties it is exact. A machine nobody touches
again stays a guess — which is the honest state of it — and corrects the moment
anyone scans it. Same shape as `unit_order_link`: an inference superseded by
observation, never overwritten.

**The swap is silent.** It does not return a code of its own and does not end the
scan: the unit is put back to its pre-sale state in memory and `processScan`
carries straight on, so the worker gets the ordinary result for their station and
never scans twice. Which serial hangs off a client invoice is bookkeeping, and
the person holding the machine has no action to take. The correction is in the
`scans` log, which is where the office reads it.

One code exists, `SOLD_NO_SWAP`, for the refusal — the only case the floor must
act on. No schema change, no migration, no `SCHEMA_VERSION` bump.

### Where every machine came from

**Every unit has a first `scans` row naming the doorway it came through** —
`SHIPMENT`, `DELIVERY`, `EXISTING` or `RETURNS` — to whatever state it started
in. These are not states a machine can be in; they are how it entered, and it
passes through exactly one, once.

Before this a unit simply appeared in a state and `scans` only knew about it once
somebody moved it, so a machine scrapped on arrival was indistinguishable from
one that had always been scrap, and nothing recorded that it had ever been on a
truck. The history started mid-sentence.

`createUnits` writes it, so every path gets it at once — intake, the truck page
and the kiosk — and the author is the person, or the station where a station did
it. 2,034 rows were backfilled for machines already in the database on 4 Aug
2026, reconstructed from the earliest scan's `from_state` where one existed and
the current state where the machine had never moved.

Reading a machine's history in time order now starts somewhere real:

```
RETURNS     -> UNPROCESSED   by the returns station
UNPROCESSED -> TRASH         by the returns station
```

### Kiosks  (a station, not a person)

**QR coding is a metric.** `labellingRate` (in `metrics.ts`) counts *origin
scans* — the rows reading SHIPMENT/EXISTING/RETURNS/DELIVERY → starting stage,
one per sticker, which is why the count equals `units` exactly (2,060 = 2,060 at
the time of writing). The rate is measured **per day and summed**, never
first-to-last across the range: a seven-day span is 169 hours of wall clock,
mostly overnight, and reported 6/hour for a bench doing 77. Days holding a
single label have no stretch to measure and are excluded from both sides. Shown
on the dashboard beside the three paces, broken down per station.

**A station is functionally an employee.** It scans, it moves machines, it
authors rows, and its work is answerable for in exactly the places a person's
is. Anything listing who did something joins to the actor with a **LEFT JOIN**
and names the employee *or* the station — never an inner join on `employee_id`,
which drops every station row without saying so (LESSONS #23).

**Stock may be logged at the state it is already in.** `StockGrade` is
`REFURBISHED | CLEANED | NEW | BROKEN`, mapping to the starting stage
UNPROCESSED / CLEANED / NEW / TRASH. **CLEANED is offered on the `existing`
capability only** — a pallet does not arrive cleaned, and the button on the
truck would only invite a mis-tap that puts untested stock in the ready pile.
A `delivery` follows the truck here rather than the shelf, for the same reason:
it arrived from outside this morning, so nobody here has cleaned it.
Switching modes drops a grade the new mode does not offer.

**A batch may be logged as broken.** `BROKEN` — deliberately *not* a `UnitCondition`, because broken is not a state a
machine is stocked in, it is one that never joins stock. `BROKEN` creates the
units at `state='TRASH'` with the *origin scan itself* reading
`SHIPMENT → TRASH`, carrying the "Broken beyond repair" reason, and the
disposition set from the model's `scrap_route` exactly as at the tester's bench.
One row, no pass through stock. The batch name is suffixed `— BROKEN`.

Offered on **every stock capability** (`existing`, `delivery` and `shipment`). On a truck it
counts a machine that arrived dead against the load; on existing stock it writes
off something already in the building without labelling it into inventory first
and scrapping it afterwards. Decided **per line**, so one dead machine on a
mixed pallet does not condemn the batch, and the batch name records the count
(`— 1 broken`, or `— BROKEN` when the whole sheet is).

**A return shows what it was sold as.** `soldNew` on the lookup result, from
`units.condition` when the machine carries our sticker and from Amazon's
`OrderItems.ConditionId` when it does not. **Read at lookup, never stored** —
receiving a return overwrites `units.condition` with the bench's grade, so this
is the one moment the original is still on the row, and taking it then avoids a
schema change entirely. Screen only; the printed label is untouched.

**A return may arrive on its own sticker.** `kioskScanReturnAction` tries
`ourSticker()` *before* the carrier formats: if the scanned code is one of our
serials the machine already exists, so `kioskReceiveReturnAction` moves that
record instead of creating a second one, and prints nothing. Refused unless the
unit is `FULFILLED` — anything else is a label scanned off the shelf. The Amazon
order is read, never created: it was linked when the machine sold, and the
return upgrades it through `confirmFromReturn` (inferred → confirmed, the guess
superseded, not overwritten).

The employees' scanner reaches the same event by its own route (`processScan`,
`FULFILLED` + station `returns`). **That path was broken from v35 until 4 Aug
2026** — it still wrote to the dropped `returns` table and threw on every scan.
LESSONS #27.

**Mark-new accepts a CLEANED machine** (6 Aug 2026). A cleaner opens the box,
finds the machine untouched inside, and says so — but if they had already
scanned it clean, the old rule refused them and it shipped as refurbished at a
refurbished price. Still refused from FULFILLED, TRASH and BUYER: those have
left, and calling one of them new would rewrite where it went rather than say
what it is.

**Mark-new is the technician's as well as the cleaner's** (5 Aug 2026). He sees
sealed boxes on the same pallets and is usually the first to open one. Packers
and returns workers still cannot: by their point the box has been handled, so
"new in box" would be a claim about a box somebody else opened.

It asks first, the same shape as removing a machine: slide arms it, the scan
returns `CONFIRM_MARK_NEW` writing nothing, and one tap commits. Marking new
skips cleaning and prices the machine as sealed, so it is worth a deliberate tap
rather than a scan that cannot be taken back. `confirmMarkNew` is what separates
the question from the answer.

**Scrapping at the kiosk asks why.** Choosing *Trash* on a return opens the
reason list before it commits; nothing is created until a reason is chosen, the
same "no reason, no trash" rule `moveUnit` holds every station to. The reason is
written onto the origin scan itself — the row that puts the machine in TRASH is
the row that says why — and it decides the pile when it names one
(`disposition`), falling back to the model's `scrap_route`. The kiosk is offered
**every active reason, de-duplicated by label**, not the subset visible to a
given person: most reasons are pinned to named employees, so filtering by
visibility leaves almost nothing (LESSONS #24).

It signs in at `/login` like a person and is simply sent to `/kiosk` instead of
the dashboard — the credential decides where you land, not which page you start
from. The station lookup runs only after the staff lookup fails, so a person's
login is never slowed by it, and both share the same failure counter.

A labelling PC is signed in all day and used by whoever walks up to it. Borrowing
a staff login was wrong twice over: every batch was attributed to somebody who
might have been at lunch, and narrowing the station meant editing that person's
account.

So a kiosk signs in at **`/login`**, the same door as everyone else, with its own username and password — the same
way a person does, because it is typed once a year and there is no reason to
invent a second kind of credential — and holds its own
`capabilities` — `returns`, `existing`, `delivery`, `shipment` — toggled by an
admin at `/admin/kiosks`. Every kiosk action re-reads them, so removing one takes
effect on the station's next press rather than at its next restart.

`delivery` arrived last (10 Aug 2026) and added no concept: `sources.kind` has
permitted `'delivery'` since v26, `createUnits` has always written the
`DELIVERY → starting stage` origin scan, and Intake and the Batches drawers have
always shown one. The kiosk was the only surface that could not log one, so a
delivery had to be entered on the admin side by somebody who was not holding it.
`kioskDeliveryAction` is `kioskStockAction` with a different `kind` — no schema
change, no migration, and nothing in `scan.ts` touched.

The password is bcrypt-hashed like any other. What protects the business beyond
that is the ceiling: a kiosk reaches no money, no staff records and no
scanner, cannot move a machine, and its print page will only show a batch that
same station created. It creates stock and prints labels.

Returns offer three grades, because those are the three states a box is in when
it is opened: **unprocessed** (Enter — the scanner presses it by itself),
**used** (CLEANED, ready to sell, skipping testing and cleaning for a machine
that came back working), and **new in box**.

### Shipments  (admin only)

**A tab under Inventory**, not a rival to it — a truck *is* inventory: the whole
question is what came in on it and what left. Managers see two tabs; admins see
three, and both routes call `requireAdmin` regardless.

**A truck is closed when it is fully QR-coded** — not sold, not cleaned. A closed
truck takes no more machines and its invoice is settled; the standing keeps
moving, because the machines keep selling and that is the point of the page. The
screen hides those controls and the server refuses them, since a hidden control
is not a rule. Reopening is allowed: closing early is an ordinary mistake and
being stuck with a truck missing half its machines is worse than the risk.

**A truck can exist with nothing on it.** It is booked and paid for long before
anyone stands at a bench logging what came off it, so "Start a truck" creates an
empty one and its cost can be recorded straight away. Numbered, never named.

A truck is a **lens plus one fact**. The machines are already in inventory;
`/admin/shipments` reads the ones whose batch carries its tag. Nothing in this
feature writes to `units`.

The one thing a shipment owns is its cost: ordinary rows in `expenses` carrying
`shipment_id` (v37), invoices attached exactly as any expense's are. Money keeps
one home, so a truck's cost cannot disagree with the Finance page, and untagging
a cost never deletes the expense.

**Standing = earned + still here − paid.** Earned is real, from
`unit_order_link` to Amazon's order lines. Paid is real, off the invoices. Only
*still here* is projected, from each unsold model's real Amazon sales in the last
90 days, and it is labelled as projected everywhere it appears.

**A scrapped machine is not charged against its truck.** It contributes no
earned and no projected, and is deliberately not subtracted again — the load
already paid for it once, in the cost. The scrap count is shown so a truck that
arrived half-broken is still visible.

**Admin only, three deep:** the nav item is hidden, both routes call
`requireAdmin`, and `createShipmentAction` rejects `kind='shipment'` from a
non-admin rather than quietly filing it as existing stock — which would lose the
tag the whole view rests on.

### Who may move a machine

**Your stations decide what you can move.** One rule, and since 3 Aug 2026 it
really is one rule — admin used to be a special case rejected at
`/api/scan` whatever it held, so the owner could not process a return on his own
warehouse without borrowing a worker's login.

| Role | May move machines? |
|---|---|
| worker | for each station they hold |
| manager | for each station they hold |
| **admin** | **for each station they hold** — none by default |
| partner | never |

Nothing was loosened. An account holding no station still moves nothing:
`stationsOf` returns nothing, `stationOverride` stays null, and `NO_STATION` is
raised. An admin therefore behaves exactly as before **until a station is ticked
for them on the employee page**. The station a phone claims is checked against the
account server-side, so a scanner asking for `returns` gets nowhere unless the
account really holds Returns.

**The scanner opens in verify-only for admins**, with a switch to go live that
states which of the two it is on screen. An admin at the scanner is usually
checking where a machine is, and a scan meant to look must never advance a real
unit.

Verified by scanning, not by inspection: an admin holding Returns moved a unit
UNPROCESSED -> CLEANED with `accepted=1` in the log; an admin holding nothing got
`NO_STATION`, the unit unchanged, `accepted=0`.

### Returns  (there is no returns table)

A returned machine is **ordinary stock carrying a date**. It comes in as an
intake batch whose source `kind` is `returns`; `createUnits` stamps
`units.returned_at`, the machine gets a serial and a QR label like any other, and
it walks the normal path — UNPROCESSED, tested, cleaned, sold again. The Returns
page is a **lens on Inventory** (`/admin/inventory?view=returns`), not a place of
its own.

There was a `return_requests` queue fed from Amazon, and a `returns` table that
was never written to. Both were dropped in v35. The queue tracked what Amazon
said was *coming back*, which is not a fact anyone on the floor can act on: the
box either arrives or it does not, and when it does somebody scans it in.

**The refund money still comes from Amazon and did not move.** `refundsByReason`
and `returnLabelCosts` read
`amazon."GET_FLAT_FILE_RETURNS_DATA_BY_RETURN_DATE"` straight out of the Airbyte
schema, and never read either dropped table. `return-reasons.ts` and its fault
classification are unchanged.


### sessions / settings / trash_reasons
```
returns:        id PK, serial, model_number, returned_at, logged_by, refund,
                sold_as, buyer_id, tested_by, cleaned_by, packed_by, reason
catalog_prices: (model_number, effective_from) PK, price, set_by, set_at
print_runs:     id PK, source_id, model_number, format, since, all_units, page,
                unit_count, first_serial, last_serial, printed_by, printed_at
sessions:       token PK, employee_id, created_at, expires_at   (30-day cookie)
password_resets: token_hash PK (sha256), employee_id, created_at, expires_at, used_at
settings:       key PK, value                                    (demo seed flag)

### consignment (v67)
```
consignment_providers: id PK, name, is_us (exactly one row with 1), notes, created_at
consignment_placements: id PK, seller_id → buyers, provider_id, placed_on,
  freight, bulk_move_buyer_id + bulk_move_at (optional link to a Clients
  consignment that already left), seller_split_pct DEFAULT 50,
  provider_of_remainder_pct DEFAULT 0, note, warehouse_id, created_by, created_at
consignment_placement_lines: id PK, placement_id, sku, name, model_number, qty, cost
consignment_reports: id PK, seller_id, period_start/end, reported_on,
  status ('draft'|'confirmed'), warehouse_id, created_by, created_at
consignment_report_lines: id PK, report_id, sku, name, qty_sold, avg_price,
  placement_line_id (NULL = unmatched, stays visible), match_confidence
consignment_wires: id PK, seller_id (incoming), provider_id (outgoing),
  direction ('in'|'out'), amount, wired_on, warehouse_id, created_by, created_at
consignment_wire_allocations: id PK, wire_id, placement_id, amount
consignment_files: id PK, kind ('placement'|'report'|'wire'), exactly one parent
  id, storage_path, filename, uploaded_by, uploaded_at
```
A placement is a manifest, not a truck and not a scan. Creating one never
touches `units`. Report prices never land on `bulk_moves.sale_price`. Wires are
not expenses. Live outstanding is grouped by provider.

**Three things reconcile, matching the three folders in the live Drive:** Deals
(Consignment Orders) are placements, Settlements (Sales Breakdowns) are reports,
Payments (Wires) are wires. A shipping invoice is proof and a cost on a
placement, never a fourth leg; `freight` is recorded and deliberately not netted
off any share.

**A placement arrives one of two ways.** *From Clients* imports a grouped
`bulk_moves` consignment: quantities read off the group, provider forced to us,
and the Sale & Profit-Share Agreement linked where it already lives on
`invoice_files` rather than copied. `importedLotFor()` resolves the anchor line
id that `/api/sale-document/[id]` wants. *Manifest* is for pre-software lots and
third-party goods, which have no Clients order and must never be given one.
`recognizeOurSheet()` matches an uploaded filename against generated documents
so our own agreement, re-uploaded, offers the import instead of being parsed.

**The money is computed in one place.** `src/lib/consignment-math.ts` holds
`splitLine()` and `apportionRefunds()`, pure and tested; `loadBook()` fetches
the rows in five sequential queries and applies them. Nothing computes a share
in SQL any more, because the placement list held a second copy of that
arithmetic and would now disagree with the totals on every waterfall deal.

**Reconciliation is product against product, by quantity.** No `consignment_*`
table holds a serial and none may gain one: a report line matches a placement
line on sku / model / name, and consumes quantity. Unmatched is leftover
quantity of a product. A match cannot exceed what is still out of that product
(`createReportAction`), because the overshoot silently reduced other placements'
outstanding stock. Owner's rule, 26 Aug 2026.

---
trash_reasons:  id PK, label NOT NULL, station, label_es, disposition,
                employee_ids, active DEFAULT 1
                -- Who may pick it, most specific first:
                --   employee_ids  comma-separated ids -> only those people
                --   station       -> people who work that station
                --   neither       -> everyone
                -- Naming people matters because two technicians can have
                --   genuinely different options: one keeps machines for the
                --   parts pile, another's scrap is only ever thrown out.
                -- disposition: forces the pulled unit's pile, overriding the
                --   model route. "For parts" carries 'parts'. null = model decides.
```

### Indexes
```
idx_units_state     (state, model_number)
idx_units_source    (source_id)
idx_scans_employee  (employee_id, scanned_at)
idx_scans_serial    (serial, scanned_at)
idx_scans_time      (scanned_at)
```

---

## 3. Migrations, in order

All live in `migrate()` in `src/lib/db.ts`, all idempotent (wrapped in
try/catch), all run automatically on first boot after a deploy. Every one was
also run manually against production and inspected before deploying.

| # | Change |
|---|---|
| v2 | `catalog.avg_net_profit` → `avg_price` (money runs on sale price, not profit) |
| v3 | `bulk_moves.sale_price` added (per-client pricing) |
| v4 | `employees_role_check` widened to include `'partner'` |
| v5 | `expenses.category` added, default `'Other'` |
| v6 | `LABELED` + `UNTESTED` → `UNPROCESSED`; `units_state_check` rewritten; default changed |
| v7 | `catalog.skip_testing` and `catalog.avg_shipping_cost` dropped |
| v8 | `units.sold_price` added; existing FULFILLED units backfilled from the catalog |
| v9 | `password_resets` table added for emailed reset links |
| v10 | `units.condition` + `catalog.price_new`; condition chosen per shipment at intake |
| v11 | `catalog_prices` — the price timeline (model, effective_from, price) |
| v12 | `sources.kind` — shipment / existing / returns; existing rows backfilled from `track` |
| v13 | `print_runs` — a log of every sticker run, for reprint and audit |
| v14 | `units_state_check` widened with `NEW` — the new-in-box track |
| v15 | `employees.stations` — comma-separated; `station` kept as the first of them |
| v16 | `returns` — refund amount + who tested/cleaned/packed the machine |
| v17 | state CHECK declared once and applied last; `TZ` pinned to America/New_York |
| v18 | `catalog.upc` — reference data, no behaviour attached |
| v19 | `employees.per_machine` — piece-rate pay |
| v20 | channel pricing: `catalog.price_amazon` / `price_ebay` / `price_single` / `price_channel`; `price_single` seeded from `avg_price` |
| v21 | `catalog.ship_avg` — average shipping cost per unit (reporting only) |
| v22 | `employees_role_check` widened to include `'manager'`; `sources.created_by` + `sources.shipment_id`; new `shipments` table |
| v23 | `units.returned_at` — a returned machine sits in normal stock carrying one extra fact |
| v24 | `trash_reasons.station` — a reason can belong to one station (null = everyone) |
| v25 | `trash_reasons.label_es` — Spanish wording; null falls back to the English label |
| v26 | `sources_kind_check` widened with `'delivery'` — stock bought in to resell |
| v27 | **Dispositions**: `catalog.scrap_route`, `trash_reasons.disposition`, `units.disposition`. All nullable, all meaning "plain trash" when null, so nothing already scrapped changed meaning |
| v28 | `bulk_moves.pool` — which shelf a client sale came off; null = working stock, which is what every earlier move was |
| v29 | `employees_role_check` and `sources_kind_check` rewritten as `DROP … IF EXISTS` + a separately-guarded `ADD`. The old two-pair form destroyed the role constraint on Postgres and could never restore it — production was found with no role CHECK at all |
| v30 | `return_requests` — the Amazon returns queue: what Amazon has told us is coming back, upserted from the Reports API |
| v31 | `trash_reasons.employee_ids` — a reason can be aimed at named people, not just a station. Nullable, so every existing reason keeps its current audience |
| v32 | `platform_map` — what a selling platform calls a machine we already have a model number for, plus a unique index on `(platform, external_id)` so re-importing cannot double the table. Additive only: no existing row was read or written by the migration |
| v34 | `unit_order_link_one_claim` — a partial unique index so two machines can never claim the same order line. The matcher already avoided it in memory; the database enforces it now. Plus `invoice_files` — the document behind an expense, with the file itself in Supabase Storage |
| v35 | `return_requests` and `returns` **dropped**. The Amazon returns queue is retired: it recorded returns Amazon said were *coming*, which the floor cannot act on. Neither table held money — every refund figure reads Airbyte's copy of Amazon's returns report — so no reported number changed. Both exported to `~/UnlimitedAppBackups/retired-tables/` first: `return_requests-2026-08-03.json` (664 rows, ids 6..1554) and `returns-2026-08-03.json` (0 rows, never written to) |
| v36 | `unit_return_ref` — the order id or RMA off the slip that came back in the box, keyed by serial (tracking added in v39). Optional and additive: a separate table because most boxes have no slip, so this would be a mostly-empty column on the scanner's own table, and a corrected reference supersedes rather than overwrites. `ref_norm` is upper-cased and is the only column matched against Amazon — checked against all 1,561 RMAs on file, no two differ only by case. Plus a partial unique index so one machine has one live reference |
| v37 | `expenses.shipment_id` — a truck's cost is ordinary expenses tagged to it, not a second money table. Invoices already hang off `expenses` and upload to Supabase Storage, so a truck's paperwork comes free and counts on Finance like any other spend. One nullable column; every existing expense untouched |
| v38 | `shipments.closed_at` / `closed_by` — a truck is closed once it is fully QR-coded. Closing is *done*, not security: nothing more is added and the paperwork is settled, while the standing keeps moving because the machines keep selling. Nullable, so every existing truck is open. Reopening clears both, because closing early is an ordinary mistake |
| v39 | `unit_return_ref.ref_type` widened to include `tracking`. The tracking number was added as a third way to link a return and its shape rules, case folding and lookup were all verified — but never its **insert**, so the CHECK still read `('order','rma')` and the first real save failed |
| v40 | `kiosks` — a labelling station as its own principal: a name, a short sign-in code, and comma-separated `capabilities` an admin toggles. Plus `sources.kiosk_id`, nullable, so a batch records the station that made it rather than borrowing a person's name |
| v41 | `kiosks.username` / `password_hash` — a station signs in like every other account. The six-character code it replaced was justified by "typed on a shared warehouse keyboard", which does not survive the fact that it is typed once a year. Any kiosk made before this keeps its old code as a username so none is stranded |
| v42 | `scans.kiosk_id`, and `scans.employee_id` made nullable — one or the other, never both. A station could not author anything before this, so a return scrapped at the kiosk left no trace that it had ever been a return or who decided. Every existing row keeps its employee |
| v52 | `auction_slots` — **the listing playbook, made editable.** One row per standing instruction: which eBay listing, start price, auction length, how many should be live (**always one in practice — see below**), what time it **starts** in New York, how often it repeats, and **a minimum stock per slot** — a blanket five starved the Maestro, which sells 6 and holds 4. Model is deliberately NOT unique: one model can be two products, which is exactly what the "MACHINE ONLY" variant of `ECAM32070SB` is. The unique index is on `ebay_item_id`, because two slots on one listing would relist it twice the same evening and bid against themselves. Shipping is **not** a column here — it rides on the eBay listing and `RelistItem` carries it |
| v53 | `auction_slots.finish_time` renamed to **`start_time`**. The column always held the hour the auction *goes up*; calling it the finish time invited somebody to set 20:00 meaning "ends at eight" and get an auction that ends at eight the following evening |
| v54 | `auction_slots.promo_campaign_id`, `promo_percent` — **Promoted Listings, per slot.** Moved into the table once `sell.marketing` consent landed, because **an eBay ad does not survive a relist**: the relisted item gets a new item id, the campaign never hears of it, and nothing errors — the auction just runs unpromoted. The runner re-adds it every time. All-or-nothing: a campaign with no percentage cannot be acted on and a percentage with no campaign has nowhere to go |
| v55 | `auction_slots.relist_today` — **the "Relist today" override.** Holds a business date, not a flag, so a click nobody acted on expires at midnight instead of waiting to bypass the stock minimum on a future evening. It buys past `min_stock` and nothing else, and the runner clears it the moment it is spent. It does **not** list: an auction ends at the clock time it began, so listing on click at 2am would end the auction at 2am |
| v58 | `warehouses`, and `warehouse_id` on **units, sources, shipments, employees, kiosks, expenses, bulk_moves, buyers** — every existing row backfilled to Groveland, which is a statement of fact rather than a guess, because there has only ever been one building. Nothing changes on screen; this step only gives every row an answer to "which building?" so the queries can start asking. `warehouses.refurbishes` is the whole difference between the two sites: a building that does not refurbish has no tester, no cleaner and no scrapping, which is what keeps New York a fulfilment centre instead of a second workshop that drifted into existence — and it is a property of the BUILDING, so a Groveland cleaner standing in New York still cannot clean there. Deliberately **not** given a warehouse: `catalog` (a model is a model), `trash_reasons` and `settings` (business rules, not building rules), and the auction tables — eBay is Groveland-only by decision, and a column there would be a lie somebody would eventually try to use. `buyers.warehouse_id` is nullable on purpose: clients are separate per building today, and clearing that one field is what "shared" would mean, where a second buyers table could not be undone. See `WAREHOUSES.md` |
| v59 | `warehouse_id` **defaults to Groveland** on all eight tables. Fifteen places insert into them, and trusting every one to be found and updated is how a row ends up with no building at all — which makes it invisible on every screen, the worst available failure. Anything written by a path nobody remembered lands in the building that has existed all along. Postgres only; SQLite cannot change a default after the fact and does not need to, because every code path supplies one |
| v57 | `invoice_files.generated` — **a generated document is stored, not re-rendered.** It used to be built fresh on every request, so a later correction to a client's address silently rewrote paperwork somebody already held and no two prints of "the same" document were guaranteed to match. Written once at sale time into the same bucket and table as an uploaded invoice, because it is the same kind of object. `generated` tells them apart: only a generated one may be replaced, since a file a person uploaded is theirs. Regenerating archives the previous row rather than deleting it — one current document, and what it replaced still on the record |
| v56 | **Re-runs the v51 client-paperwork columns.** They never reached production: another change landed v55 first, production migrated to 55, and the gate `stored === SCHEMA_VERSION` then matched and skipped the entire pass, so the `ALTER`s sat in the file doing nothing while `/admin/clients` crashed on `column m.deal_kind does not exist`. **A migration added under a version number production has already reached will never run — adding one always means bumping the number**, especially with two people working at once. Every `ALTER` there is idempotent, so re-running costs nothing |
| v51 | `auction_listings` — **a machine standing on an eBay auction.** A table beside `units`, never a state on it: an auction is not a place a machine *is* (it is still on the shelf and still scannable), so `scan.ts` is untouched and an auction ending unsold closes a row rather than needing a state machine to unwind. Carries `relisted_from` because eBay's `RelistItem` returns a **new** ItemID every run, and that column is the only way to see that tonight's listing is the tenth run of the same slot. Guarded by a unique index on `serial WHERE status='live'` — one live auction per machine, enforced by the database rather than by the relister remembering. Created by the table list on both drivers, so there is no `ALTER` in the migration block |
| v51 | **Client paperwork.** `buyers` gains `address_line1/2`, `city`, `region`, `postal_code`, `email`, `phone` — the address belongs to the client, not to each document, because one typed per invoice disagrees with itself by the third. Our own details are ordinary `settings` rows (`company_*`), seeded from the supplied invoice, because there is exactly one of us and a single-row table forever is one nobody should have to read. `bulk_moves` gains `deal_kind` (`sale`\|`consignment`), `order_number`, `document_date`, `split_pct`, `sale_note`. The document is rendered on demand at `/api/sale-document/[id]` and never stored, so a corrected address or price is right on the next print rather than frozen in a file |
| v50 | `units.state` gains **`VOID`**, plus `units.voided_by`. A label printed by mistake is cancelled rather than deleted — the serial is never reused, the intake scan stays, and it can be restored. Deliberately a state rather than a `voided_at` flag: 16 queries already name the states they want so a new state is excluded automatically, where a flag needed a filter in 41 queries and the one that got missed would have counted a cancelled label as stock. The 5 `state NOT IN ('FULFILLED','TRASH')` exclusion lists were updated by hand. Postgres migrates by DROP/ADD CONSTRAINT; **SQLite cannot alter a CHECK, so a sandbox predating v50 must be deleted and rebuilt** |
| v49 | `bulk_move_notes` — **a client sale can carry notes.** Mirrors `shipment_notes` exactly: a table rather than a column, so several remarks accumulate over time and each keeps its author and date instead of overwriting the one before. What forced it: two Magnifica Plus went to a client at $50 because they had already been stripped for parts, and nothing in the sale row could say so — in six months the $50 is the only thing still visible. Created by the table list on both drivers, so there is no `ALTER` in the migration block; the version moved to record why |
| v48 | `trash_reasons.requires_disposition` — **the strip pile gets an exit.** A machine the technician has taken parts off cannot be sold (a machine with its lid off is not sellable, which is why the sale form deliberately never offered that pile), so until now it had nowhere left to go and sat in the building indefinitely — 5 machines, oldest since 29 July. A reason carrying this column is only offered when the machine is *already* on that shelf, which makes it a way **off** a shelf rather than onto one. Deliberately a column rather than a second hardcoded id beside `STRIP_REASON_ID`: that constant is the reason routing could not be changed from the admin page, and repeating it to fix the symptom would have been the wrong trade. `disposition` and `requires_disposition` are both editable on `/admin/trash-reasons` now. `STRIP_REASON_ID` lives in `src/lib/types.ts`, not `scan.ts` — the admin page has to show the same option the scanner offers, and while the constant was private to the scanner that page could not see it at all |
| v47 | `expenses.bulk_move_id` and `bulk_moves.client_freight` — what shipping a pallet cost, and whose money it was. **Freight we paid is an ordinary expense tagged to the sale**, exactly as `shipment_id` tags a truck's cost, so every finance figure counts it without one query being changed. **Freight the client paid is not an expense** — it is recorded on the sale and nothing sums it, because booking somebody else's payment as our cost would understate the profit on the deal. The rejected alternative was a single expense row with a `paid_by` flag: ten query sites across eight files read `expenses`, every one would have had to exclude client-paid rows, and the one that got missed would have overstated costs silently and forever |
| v46 | `shipment_notes`, and `invoice_files.bulk_move_id`. **Notes are a table, not a column** — they accumulate (condition on arrival, a short count, a credit promised) and a single editable field would mean each note destroys the last, which is exactly the one that settles an argument months later. **A sales invoice reuses the documents table rather than getting its own** — `expense_id` gives up NOT NULL, `bulk_move_id` joins it, and a CHECK keeps exactly one of the two set, so a file can never belong to both or to nothing. A sale is several `bulk_moves` sharing a moment; the file hangs off the earliest line and every line of that moment finds it |
| v45 | `buyers_name_unique` — a unique index on `LOWER(TRIM(name))`. "Dan Heisler" was created twice 1.26 seconds apart by a double-clicked Save button. The button now disables while submitting and the action checks first, but neither survives a retried request, so the rule that actually holds is in the database. Case- and whitespace-insensitive, because a rule a trailing space defeats is not one |
| v44 | `catalog.listing_title` — a second name, for the marketplace. `item_name` is the short name the floor reads ("Vertuo Next Chrome"); a listing needs the long keyword-heavy title that ranks in search. One column cannot be both, and the kiosk showing a 70-word Amazon title is what settled it. **Deliberately inert: nothing in this app reads it.** Written once from the model list, handed to the listing tool, and dropping it would break no query. 227 of 271 models filled from Amazon's own order data |
| v43 | `'verify'` added to the `employees.station` CHECK. **Verify only became a station somebody holds** rather than the absence of one — it used to be inferred from having no station at all, which meant the rule lived in the UI and an account could not say what it was. Purely additive; no existing account changed |
| v33 | `unit_order_link` — which order a machine was sold against, in its own table rather than as columns on `units`. Partial unique index keeps one live link per serial per platform while superseded rows are kept. `units` is not touched by this migration or by the matcher |
| v85 | **A settlement can take goods back off an invoice.** `consignment_placement_lines.from_report_id`. A return is a **negative placement line** on the invoice, against the same model, linked and confirmed — because placed quantity is summed in eight places (units, pods, open lines, cost, FIFO supply) and every one is a SUM, so one negative row deducts in all of them at once. A returns table would need that subtraction repeated in each, and the first miss would count returned goods as still out. `from_report_id` names the settlement that raised it, so it lists and undoes there. Refuses more than is net out on the line |
| v84 | **A refund is a line, not a rate.** `consignment_refund_lines` (report_id, deal_id, sku, name, qty, amount, note). A settlement's refunds were one document total spread across its lines in proportion to gross, which had already moved money between deals — a shoe line belonging to one deal absorbed part of a refund raised against another. A stated line names the product, the money and the deal, so nothing is spread. **Deliberately its own table rather than a `kind` column on `consignment_report_lines`**, which fifty-three sites read: a refund among sales would be counted as revenue by the first reader that was missed. A report with stated lines has its apportionment rate zeroed so the document total is not subtracted twice |
| v83 | **The reader names its own people.** `device_users` (sn, pin, name, privilege, card, raw) UNIQUE(sn, pin) and `device_commands` (sn, cmd, delivered_at, result). The `USER PIN=5 Name=Domingo` lines arrive **inside OPERLOG batches**, not a table of their own, which is why they went unread while the app asked somebody to type PINs by hand. `syncDeviceUsers()` reads them and links a device user to an employee **only when the name identifies exactly one person** — a name matching two or none is left for a human, and a PIN already assigned is never overwritten. `/iclock/getrequest` now hands out queued commands as `C:<id>:<CMD>`; it previously always answered with nothing, which is why the device was never asked anything, and `/iclock/devicecmd` records what came of them |
| v82 | **The fingerprint reader becomes payroll.** `time_punches` (sn, pin, punched_at, status, verify, push_id) with UNIQUE(sn, pin, punched_at), `employees.device_pin`, `device_pushes.parsed_at`. `lib/timeclock.ts` parses ATTLOG bodies out of the captures and pairs punches into shifts. **The unique key is the punch itself**, so ingestion is an upsert and re-parsing the whole history is always safe — which is what lets the parser be corrected later. **A PIN is not an employee id**: the reader numbers its own users as they are enrolled, so the mapping is typed in and a punch on an unclaimed PIN is reported rather than attached to whoever shares the number. Hours come from pairing punches in time order, not from the device's in/out flag, and an odd punch leaves the day open and uncounted rather than closing it at a guess |
| v80 | **What the settlement states beats what we would compute.** `consignment_report_lines.supplier_amount` holds the Supplier figure VIP prints against every SKU. Where it is filled in it is the answer: the seller's cut is the difference from gross, no fee or refund is applied on top, and the rest is divided among the **supply-side parties only** — sharing it with the seller's stake as well would pay them twice for one sale. NULL keeps the computed split. **A priced line is also out of the refund apportionment**, which previously spread a document-level refund total across every line including ones belonging to other deals with other owners. Nullable, additive, deliberately not backfilled  **Routes:** `/admin/consignment/providers/[id]` is deleted — it repeated the People card — and every reference repointed to `/admin/consignment/people` or `/admin/consignment/pay` |
| v79 | **The seller is a party, not a stage in the maths.** `consignment_providers.is_seller` marks the party goods are consigned to, and the seller is inserted as a party holding its own percentage of every deal. This collapses a layer: money used to come apart in two steps — the seller took a cut, then the owners divided the rest — and **`distributableOf(split)` is now handed whole to `distributePool` across every party including the seller.** One rule instead of two, and it generalises the day goods go to somebody other than VIP. **Figures do not move**: an owner on 40% of the pool held 40% of the half that was left, so every slice is scaled by (100 − sellerSplitPct) and the seller added at their own split. Also: `ledger()` now reads `dealBook()` instead of distributing again — the two rounded independently and drifted 13c apart on the real book, which is two answers to "what is this person owed"  **Corrected the same day:** a stake and a contribution are separate facts — `pct` is typed and `invested` is recorded beside it, nothing derives one from the other; `dealCosts()` returns `deals.size` only and never sums invoice line costs; the seller's share is `owed = 0` because it never reaches us; and provider pickers exclude `is_seller`  **Base-cost recovery turned on, same day:** `dealBook` passes the real base cost per attributed chunk (per unit, per invoice and model) instead of 0, and the recovered amount is returned to the supply-side parties by stake before the rest is divided. Five of eleven invoices are waterfall with $44,033 of base cost, and running the split with 0 was giving that away — it is the whole of the $56,856-versus-$77,528 gap. `dealCosts` falls back to the summed base price when no size is typed  **4 Sep:** `Attribution.placementId` is nullable — a settlement line may name a deal that has no invoice yet, and that answer stands (terms fall back to straight, no base cost). `dealCosts` groups base price by `COALESCE(line.deal_id, invoice.deal_id)` like everything else. `createPlacementAction` takes `dealId` so an invoice can join an existing agreement instead of always making its own; the seller-split and provider-share inputs are removed, since every share is now a stake on the deal  **4 Sep, later:** `DealRow` reports `refunds`, `platformFee` and `freight` so every deduction between gross and what was shared out is named on screen; `setFreightAction` makes an invoice's freight and its `freight_from_pool` switch editable from the deal page, which is the only place its effect is visible |
| v78 | **A deal is an agreement, not an invoice.** New `consignment_deals` (`name`, `note`, `size`) and `consignment_deal_owners`; `consignment_placements.deal_id` says which agreement an invoice belongs to, and `consignment_report_lines.deal_id` which agreement a sale came off. Corrects the v76/v77 model, where ownership hung off one invoice and a 50-50 partnership across eleven shipments had to be typed eleven times. **The backfill collapses rather than multiplies, and only when safe**: identical owner sets across every invoice mean one agreement, so production's eleven become one deal with every figure unchanged; differing owner sets keep one deal each, because merging two agreements would pay somebody out of a truck they were never in. `deals.size` overrides the sum of the invoices' line costs, for the common case of a consignment invoice carrying no cost. `consignment_placement_owners` is left in place and no longer read — it is the only record of what ownership was before. Terms stay on the invoice: VIP's split is agreed per shipment, so each attributed chunk is still split under its own invoice's terms and the deal only divides the result  **Line-level from 3 Sep 2026 evening:** `consignment_placement_lines.deal_id` and `consignment_report_lines.deal_id` are the primary assignment on both sides, the invoice's own `deal_id` being only the fallback for lines that name none. Supply, placed counts and attribution all group by `COALESCE(l.deal_id, p.deal_id)`, so one invoice can be split across deals — a mixed truck — without any of it counting twice  **An invoice no longer mints a deal (10 Sep 2026):** `insertPlacement` used to create a `consignment_deals` row per invoice, named after the order number and owned 100% by the invoice's provider, whenever no deal was chosen. That put "VIP ORDER #12" on the deals page beside Coffee Appliances, PSUDO and FANATICS as though it were a standing partnership. Owner: *"Why is order #12 a deal? It shouldn't be, and it shouldn't happen in the future."* An order is a shipment; a deal is who shares in it, and only a person knows which one a shipment belongs to, so an invoice with no deal chosen is now left unassigned. Deals are made by hand on `/admin/consignment/deals` and an invoice joins one. **The same edit fixed a live bug**: the lines were written *after* the deal block, and the branch joining an existing deal returned early, so from 3 Sep 2026 every invoice created against an existing deal was saved with no lines at all. Lines are now written first, before anything to do with agreements. Production checked: 13 placements, 0 without lines, so nothing was lost. Data: the "VIP ORDER #12" deal was deleted, its placement and its one orphan line moved to Coffee Appliances, backed up to `2026-09-10-order-12-autodeal-before.json` |
| v77 | **The deal becomes the thing everything hangs off.** Three nullable columns, no backfill. `consignment_placement_lines.provider_id` — whose goods a line is, because a percentage of a whole deal cannot describe a mixed truck. `consignment_report_lines.placement_id` — which deal a sale came off, **stated by a person and never second-guessed**; NULL keeps the oldest-deal-first inference for the 199 lines nobody will relabel. `consignment_placement_owners.invested` — what each partner actually paid, from which `dealSlices()` derives the percentages, **and whatever nobody funded becomes the house's slice**. Storing money rather than a percentage is the point: $15,000 of a $115,000 truck is checkable against a bank transfer, where 13.04% goes silently wrong the day the cost is corrected. No backfill because all eleven existing deals are ours outright at 100%, which every NULL already says |
| v76 | **A deal has owners.** `consignment_placement_owners` (`placement_id`, `provider_id`, `pct`, `note`, UNIQUE on `(placement_id, provider_id)`) and `consignment_placements.freight_from_pool` (default 1, so freight keeps coming off the pool as it did before). Backfills one owner row at 100% per existing deal with `INSERT ... WHERE NOT EXISTS`, so re-running changes nothing. `insertPlacement` seeds the same row for new deals — without it a new deal's money is attributed to a deal nobody owns and then divided across an empty pie, which is to say it disappears. **Nothing is stored that can be derived**: attribution of settlement money to deals and the earned/paid/owed ledger are computed on read in `consignment-owners.ts` from confirmed model links, oldest deal first. `providerBook()` weights every tab figure by the share held, so narrowing to a provider is honest; refunds, unlinked lines and money in from the seller cannot be split by owner and the screen says so |
| v75 | **A receipt may only state what the record holds.** New `consignment_deposit_accounts` (`entity_name` NOT NULL, `bank_name`, `account_hint`, `notes`, `active`), unique on the lowered trio; `consignment_wires` gains `method` (CHECK in `wire`\|`ach`\|`p2p`\|`online_transfer`\|`mobile_transfer`\|`check`\|`cash`\|`other`) and `deposit_account_id`; `buyers` gains `legal_name`; `employees` gains `title`. Thirteen receipts were reviewed against the bank on 2 Sep 2026 and two faults were structural, not cosmetic. **"received by wire" was a constant in the PDF** and most payments were not wires — three were Bank of America P2P pushes, two internal transfers, and one printed "by wire" in its body while its own reference field read "ACH". **"RECEIVED BY: Unlimited Appliances Corp" was also a constant**, and two payments went into Torch12 Corp's Bank of America account: a document asserting an entity received funds the bank says it did not. Both were the same bug — the template supplying a fact the database never held. So: the method is recorded per payment and a receipt with none **names none**; the deposit account is recorded per payment and a receipt with none **does not issue at all**, because naming the wrong entity is worse than issuing nothing. **`account_hint` is the last four digits and there is deliberately no column that could hold a whole account number** — the action strips non-digits and keeps four. `legal_name` prints beside the trade name so a receipt ties back to a statement (we say VIPLiquidations, the bank says KEMAZ GROUP INC); `title` prints after the issuer's name, because `role` is an access level and "Admin" under a signature line says nothing. **No backfill**: which rail a payment took and which account it reached are facts only a person with the statement can supply, and a default here would repeat the mistake exactly |
| v98 | `shipment_prices` — **a truck's shipped machines carry a price the owner types.** Owner, 6 Oct 2026: *"when I'm looking at a truck, there should be an option to click shipped... set the prices right there... a final number of profit."* (`shipment_id`, `model_number`, `price` per machine, `set_by`, `set_at`, `superseded_at`), one live row per truck and model by the partial unique index `shipment_prices_live`. **A price supersedes, it never overwrites**: changing one stamps the old row and adds a new one. Read only through `truckMoney()` in `shipments.ts`, which both the truck list and the truck page use: a model's earned figure is the typed price times what left, or, with no price, what the app knows (Amazon's linked order price for `FULFILLED`, the client's sale price for `BUYER`). Written only by `setShipmentPriceAction`, one box at a time as the owner types (the Shipped tab is a live calculator with no Save button), admin only, allowed on a closed truck because what machines fetched is known after the load is counted in. Same day and read-only: **`BUYER` counts as sold on a truck** and is never projected; it used to read as still here |
| v97 | **A used listing may keep going past its cleaned machines.** Owner, 28 Sep 2026: *"give me the option to switch them on even if there's no ready stock, only if there's unclean stock... keep them going until the unclean stock runs out... if there's no stock at all it shouldn't work."* He chose to include untested machines, not only tested ones. `auction_slots.sell_uncleaned` (INTEGER, default 0). 0 is the rule every listing had: a used listing sells a CLEANED machine and nothing else. 1 lets `runRelister` draw from REPAIRED and then UNPROCESSED once no cleaned machine is free, and the listing switches itself off only when none of the model is left in Groveland. `shelvesFor()` in `relist.ts` is the one definition; `toggleSlotAction` and the eBay page's free count read it, so the switch, the count and the runner answer the same question. **Cleaned stays oldest first; past it the runner takes the newest machine**, because the floor works oldest first and an auction on the newest unfinished machine is the least likely to be picked up and made to hop. **The scanner is unchanged and already safe**: a reserved machine scanned for anything but its own sale moves its hold to another machine of the model, cleaned first. The one gap is the last machine of a model sold while still unfinished, where there is nothing to move the hold to and the scan refuses with *tell the office*. A new-in-box listing ignores the setting and sells sealed machines only. The card shows an **Uncleaned too** badge and splits its free count into cleaned, tested and untested |
| v94 | **Colours of one machine, grouped by hand.** Owner, 10 Sep 2026: *"We should combine all these Vertuo Pops and Pluses into the same model families, not generally, but just for these two models, because I know that we mixed a lot of colours in and they might have just sold whatever."* `consignment_skus` gains a nullable `family`. NULL means the model stands alone, which is nearly every row; three Vertuo families are seeded by SKU code. **Display only, and deliberately so.** The owner: *"I don't want to break any logic, I just want them to display like that on the page."* The grouping happens inside `dealBySku`, which feeds the deal page's chart and nothing else. `attribute()` still matches sold to provided by exact SKU, so no payout moves: `dealBook` and `ledger` were run against a copy of the live book before and after and every figure is identical to the cent. **Why it is set by hand.** Both automatic rules were tried against the live list and both are wrong. Grouping by product name merges the four Magnifica Evo models, which share a name and are different machines. Grouping by SKU prefix splits the Vertuo Pops, whose codes do not share one. **What it fixes.** We ship a Liquorice Black and they report selling a Beige. By exact code that was a Beige row with 9 sold and nothing provided — excluded from the chart by the sold-with-no-invoice rule — beside a Black row with 108 provided and 14 apparently outstanding. As a family it is 110 sent, 104 sold, 6 still out, which is the truth. Vertuo Next likewise reads 3,094 against 2,220 across three colours. `out` is taken on the family total rather than summed per colour, or an over-sold colour would floor at zero and hide the under-sold one beside it. The chart's provided and sold totals still reconcile with `dealBook` exactly |
| v94 | **A deal's headline was short by the seller's stated cut, on every deal that had one.** Owner, 10 Sep 2026: *"PSUDO says $20,269 when it should be more."* It was short by exactly $4,484.15, and the card's own party rows said so — they added to $24,753.31 under a headline of $20,269.16. No schema change. `dealBook` builds a seller's `earned` from three parts: their share of the pool, their share of what the settlements stated, and `statedSellerCut` — the portion of a stated line the counterparty had already kept before the money reached us. The reported `pool` added `statedPool` and stopped, so any deal with a supplier figure printed on any settlement paid out more than it claimed to. Live: Coffee Appliances $5,490.89 short, PSUDO $4,484.15, VIP PODS $487.00. Fixed by `pool: money(pool + statedPool + statedSellerCut)`, which touches the reported field only — `shares` is still distributed from the pool alone, so no payout moves. **And the money column disagreed with both.** The deal page subtracted `${seller} kept` as a step while listing the seller in the pie below, showing the same money leaving and arriving; `dealBook`'s own comment already said *"the shop's take is its party's share, not a separate step"*. It also added `Cost back`, which is money already inside the sale being handed to whoever paid for the goods, not something arriving on top — that alone overshot Coffee Appliances by $34,214.76. The column is now what sold, less refunds, less the platform's fee, and that equals the headline on all four live deals to the cent. The freight row went with them (v93 stopped deducting shipping), as did the sheet's `less X freight` line. **Guarded rather than fixed once:** `check:consignment` now asserts over EVERY deal in the book, not a fixture, that the party rows add to what the deal handed out and that the money column adds to the same figure. The shape of this bug is that it hides on the deals nobody is looking at |
| v93 | **A deal is two stated costs and their proof, and shipping stops being a deduction.** Owner, 10 Sep 2026: *"We have the product total cost, and then we have the shipping total cost... one button that has the total deal size, let's say a hundred k. We have to have all the proof for where the hundred k is going."* `consignment_deals` gains `product_cost` and `shipping_cost`, both **stated rather than summed** — he chose that over adding up the filed papers, because the figure is known the day the deal is agreed and the paperwork arrives over the following weeks. The filed total prints beside the stated one, so a gap is visible without either number pretending to be the other. Backfilled from the papers already filed, and from any per-invoice freight. **Shipping is no longer taken off the pool, and that is the more important half.** Owner, same day, correcting the first draft of this change: *"It doesn't really matter who paid for the shipping, because it's factored into the deal size. It's not about who paid for shipping. It's about who owns what percent of the deal size. The shipping is just a metric we have to track."* A party on 40% of a deal is on 40% of what it cost to acquire, shipping included; taking it off the sales as well charged them twice. The per-invoice `freight` / `freight_from_pool` columns are **left in place and stop being read** — data is added, never replaced. **Measured before it was removed:** exactly one invoice in the live book carries freight (PSUDO's 7,000) and its switch was off, so freight into every deal's pool was already 0.00 and this moves no payout by a cent. The switch was never a decision anybody made — *"no one said we absorb it. I have yet to set who paid for it."* `DealRow.freight` is kept at 0 so nothing reading it breaks. The three smoke assertions that asserted the old rule are **inverted rather than deleted**, because the rule that freight moved the owners' money must not come back by accident. v92's `paid_by` / `paid_shared` on `consignment_deal_docs` are superseded by the same reasoning and no longer collected; the columns stay, unread. **Also: `/api/consignment-files/[id]` streams instead of redirecting**, which is what fixed *"when I choose the manifests, nothing actually, I can't see anything."* The 307 to `supabase.co` made the document cross-origin to the page framing it, and Chrome will not run its PDF viewer in a cross-origin iframe: the request succeeded, the redirect was followed, the frame stayed white, and nothing logged an error. Serving the bytes ourselves also keeps the signed URL out of the address bar, history and referrers, removes the five-minute expiry, and states `Content-Disposition: inline`. The filename needs RFC 5987 — a manifest here is called `2026-08-27 — Consignment Order #10.pdf` and that em-dash is U+2014, which threw `Cannot convert argument to a ByteString` and 500'd the route until `filename*=UTF-8''` was used |
| v92 | **Who pays for it, and the sales sheet stops disagreeing with the deal page.** Owner, 10 Sep 2026: *"You can add files like bills, a bill of lading and invoices for the shipment, and they can select who pays for it."* `consignment_deal_docs` gains `paid_by` (a `consignment_providers` id) and `paid_shared` (1 when the parties carry it between them, by stake). NULL and 0 together mean nobody has said, which is what every row filed before today honestly is. `addDealDocAction` accepts one `paid_by` field with three answers — a party's id, the word `shared`, or empty — and **verifies an id against `consignment_deal_owners` for that deal**, because somebody who is not in the deal cannot be the one bearing its costs. **Neither column reaches the split**: nothing that divides money reads this table, and that stays true. **No schema change behind the second half, but it is the more important half.** `dealSales()` filtered `consignment_report_lines.deal_id`, a column written only when a person states the deal by hand — per line on the linking screen, or per document. The deal page's Sold figure has never read that column directly: it reads `attribute()`, which takes a stated deal as final and works the rest out by walking each model's supply oldest invoice first. So a settlement nobody had annotated counted on the page and was invisible on the sheet, and the sheet stopped wherever the annotating had stopped — *"when I click on the coffee appliances tab I only see through invoice number 10"*. `dealSales` moved to `consignment-owners.ts` and now reads attribution, plus the stated lines attribution cannot see (no confirmed model link) so nothing is lost, and it dedupes by report line because a line matched to two models came back from that join twice with the whole line's money against each. Measured on the sandbox book: VIP ORDER #003 read $0.00 over 0 settlements and now reads $8,039.85 over 1, matching the page to the cent |
| v91 | **One cost, several documents.** Owner, 10 Sep 2026: *"There were 2 shipments, each $2,400. I want to be able to attach both invoices and BOLs."* A shipment bills once and ships on a bill of lading, so money-to-paper is one-to-many and v90's single `consignment_deal_docs.file_id` could not say so. **The arrow is reversed**: `consignment_files.deal_doc_id` names the cost a paper belongs to, `deal_id` stays set beside it so the exactly-one-parent CHECK is untouched, and `doc_type` gains `bol`. The old `file_id` column is left in place, unread, as the record of what the first version pointed at, and the migration backfills `deal_doc_id` from whatever it said. `dealDocs()` returns each cost with its `files[]`, read in one query rather than one per row. **Two migration traps, both found by running it:** (1) **SQLite cannot alter a CHECK**, so `ALTER TABLE ... DROP CONSTRAINT` fails silently there and `CREATE TABLE IF NOT EXISTS` leaves an existing table alone — the sandbox went on refusing `kind='deal'` while production accepted it, which is two databases disagreeing about what is legal. The v91 block rebuilds the table from the definition in `TABLES` when the old narrow CHECK is still in `sqlite_master`, copying whatever columns the table currently has. (2) **Detect the old rule, not the new one.** The first guard looked for the word `deal` and matched a second, wider CHECK that had been appended beside the original narrow one, so it concluded the work was done while every insert still failed. It now tests for the refusing text itself. Related: the v90 block no longer re-adds the `doc_type` CHECK, because it was rewriting v91's wider list back to the narrower one in the same pass and making `bol` illegal on a database that had just been migrated to allow it. One constraint, one owner. **Also:** the deal page shows the deal's unit total above sent and sold, summed from the `qty` on its purchase invoices, so the block reads as a funnel — what the deal covers, what has gone out, what has come back. A deal with no purchase invoice shows no line rather than a zero, because zero would be a claim and the truth is that nobody has said yet. FANATICS: 254,831 in the deal, and the single stated $4,800 freight is now two rows of $2,400, each waiting for its invoice and BOL |
| v90 | **A deal can hold documents of its own.** Owner, 10 Sep 2026: *"There is no way to update the deal right now with an invoice. There should be a way to add these documents to the deal after."* `consignment_files` gains a nullable `deal_id` as a fourth parent, with `kind` widened to admit `deal` and `doc_type` widened with `purchase_invoice` and `freight_invoice`; the exactly-one-parent CHECK now counts four columns. New `consignment_deal_docs` (`deal_id`, nullable `file_id`, `doc_type`, `supplier`, `doc_number`, `doc_date`, `qty`, `unit_price`, `amount`, `description`, `note`) holds **what the paper says**, because a PDF filed against a deal answers nothing until somebody opens it and the figure people want is the one on the front page. **`file_id` is nullable on purpose**: the freight was stated before its invoices arrived, and a figure waiting for its paper is an ordinary state here rather than a reason to refuse the fact. **Nothing in this table reaches the split** — owner, same day: *"No base cost, the percentages are already set."* No query that divides money reads it. **There is no delete action, deliberately**: *"There should not be a delete option, to be honest. Delete it from the back end if necessary."* An earlier draft had one behind a type-the-invoice-number confirmation; it was removed rather than hidden, because a server action that exists is reachable whether or not a button points at it. Adding is admin-only — `requireAdmin` on the action, and the control is not rendered for anybody else — behind a disclosure that is closed by default. **A trap worth knowing:** `INDEXES` runs before `migrate()` on both drivers, so an index on a column the migration has yet to add fails on every database that already exists; `consignment_files_deal` is created inside the v90 block instead. Additive throughout: a nullable column and three CHECKs widened to admit values they previously refused, so no existing row changes and none could fail the new checks. **Filed on FANATICS**: ReallyTech Corporation invoice 04538, 1 Sep 2026, 254,831 pieces at $0.50 = $127,415.50, plus $4,800 of stated freight awaiting its invoices |
| v88 | **A pods deal, and a line that remembers where it came from.** `consignment_placement_lines.moved_from_placement_id` (nullable). Owner, 10 Sep 2026: *"Make a new deal for pods, 50/50, and reassign every single pod we have ever placed to it so we can keep everything separate."* Placement **VIP PODS** (`straight`, 0% fee, 50/50, dated 2026-06-08) now holds all **11 pod lines** — 6,378 VERTPOD and 120 OLPOD — pulled from seven orders. **The move records the origin rather than erasing it**, because five of those orders have a filed PDF that still lists the line: the link screen prints "1 line from this document now sits on VIP PODS" so a screen short of its paper is explained rather than discovered, and putting a line back is one column. Selected by `consignment_skus.category = 'PODS'`, not by name: "Box of loose pods" and "Nespresso Vertuo Capsules — Sampler Pack (12)" share nothing in their wording. **This restates the June pods**: eight of the eleven sat on `waterfall` deals at a 20% platform fee with $712 of base cost recovered first, and a straight 50/50 deal has neither. Line count and link count were asserted equal either side of the move, 107 and 87, with zero orphaned links |
| v87 | **An invoice line that never became stock.** `bulk_moves.description` (nullable). Owner, 10 Sep 2026: *"I want to be able to add a product that I did not add to my inventory yet, so if I get a shipment and I want to send it right back out."* A pallet that arrives and leaves the same day has no serials to drain and no model to name, but it is still sold and still owed for. **It is an ordinary `bulk_moves` row**, not a second table, so it shares the invoice's `performed_at` grouping and Finance counts the money without being taught anything — the alternative would have needed every revenue query to learn about a second source, and the first one missed would understate what a client owes. `description` set is the only thing that marks a line as free text; such a row **never reaches `bulkMoveToBuyer`**, which is the safety property: a line somebody typed cannot move the stock count. `model_number` is the reserved word `CUSTOM` so nothing joins it to the catalog and no real model can be shadowed. The document prints the description with no model beside it; the client page shows it badged "not from stock". Verified in the sandbox: 54 units before, 54 after, zero scans written |
| v86 | **The reader's heartbeat stops being 36,000 rows.** `device_seen` (`sn` unique, `last_seen_at`, `last_body_at`, `polls`), one row per terminal, overwritten forever. An ADMS terminal polls `/iclock/getrequest` every few seconds and `device_pushes` was recording every one, headers included: by 10 Sep 2026 that was **36,205 empty rows and 142MB**, the largest table in the database, bigger than orders, scans and units together, to hold **66 rows of actual content**. It pushed the nightly dump past GitHub's 100MB per-file limit and the off-site backup silently stopped working for a day. **Every request carrying a body or a named table is still written to `device_pushes` in full** — the punch log, the roster, the raw evidence behind a payroll figure, none of it thinned. What is no longer filed is the content-free ask, because all of those rows ever answered was one question: when did we last hear from the box. `readerHealth` reads contact from `device_seen` (guarded on `last_body_at IS NOT NULL`, so a stranger hitting the public endpoint with an invented serial still cannot mark a dead reader alive) and the punch figure from `device_pushes`, which is the only place that knows an ATTLOG from an OPERLOG. Pruned and `VACUUM FULL`ed: 142MB to 352kB |
| v74 | **A document line that is not consignment goods.** `consignment_line_dropped` (`side` = `placed`\|`sold`, `line_id`, `reason` NOT NULL, `dropped_by`, `dropped_at`), unique on `(side, line_id)`. Owner, 2 Sep 2026: *"order number 8 has replacement water tanks, that is not a consignment sell, it was for damaged product, so I should be able to delete that box and not have it count as items sent out."* **It is a row beside the line, never a DELETE** — the invoice still lists the line and the PDF is still open beside it on the link screen, so removing the row would leave the screen disagreeing with the paper somebody is holding. What changes is that nothing counts it: units placed, units sold, the model totals, the unlinked counts and the "3 of 24 linked" denominator all filter on it. **This is `scans.bookkeeping` in another corner of the app**, and that one went wrong by being fixed query by query from memory, so there is exactly one fragment — `droppedSql(alias, side)` in `consignment-skus.ts` — and all fourteen counting queries paste it rather than each remembering for itself. Dropping a line also removes its link, in one transaction: a model total must never keep counting a line that no longer counts. `reason` is required by the schema, the helper and the action, because a figure that fell by twenty with nothing attached cannot be defended a year later. **`money` deliberately still reads every line**: that figure is the document's own total and a tab disagreeing with the invoice is the worse bug. No backfill; nothing is dropped until a person says so and says why. Reversible with **Put back** |
| v73 | **The master model list, and the link that hangs off it.** `consignment_skus` (`sku` unique on `LOWER(TRIM(sku))`, `product`, `category`, `notes`, `active`, `sort_order`) and `consignment_line_sku` (`side` = `placed`\|`sold`, `line_id`, `sku_id`, `qty`, `confirmed_by`, `confirmed_at`), unique on `(side, line_id)`. The third attempt at reconciliation and the first that can work: **both sides link to a list a person wrote, and neither side ever links to the other.** Pointing a settlement line at a deal line needed an identifier the two sides do not share (0 of 199 lines ever linked); grouping names into families by score worked and nobody trusted it, because nobody had chosen the groups. `qty` is deliberately separate from the document line's own quantity: "45 x 10 CT Vertuo Pods" is 450 capsules of VERTPOD. **`confirmed_at IS NULL` means nobody has said so yet and nothing counts it** — a suggestion can be wrong all day without moving a number. Suggestions are derived, never stored in a third table: the most recent confirmed link whose line's normalised name matches, same side, normalised in JavaScript because `regexp_replace` does not exist on SQLite. Neither line table is written, ever. No backfill: every link is a person's decision, so an empty table is the correct starting state. **Seeded** on boot into an empty table from `src/lib/consignment-sku-seed.ts`, which is the owner's "model standardization" sheet: 44 models in his order under his nine headings. A second pre-selection source is the model CODE: our manifests print `model_number` on every line and the list is keyed on that number, so our own deals identify themselves. That is an equality between identifiers, not a resemblance between names, and it sits below a confirmed name in precedence |
| v72 | **An order can carry a manifest.** `invoice_files` gains `doc_type` (`invoice`\|`manifest`\|`other`), defaulting to `invoice`, which is what every existing row is. The invoice says what was sold and for how much; the manifest says which pallet each machine went on. Same sale, same private bucket, a second row rather than a second table, because `invoice_files` already owns the upload, the signed download and the archiving. Uploaded on a signed URL straight to storage, so a large scan does not hit the 4.5MB request ceiling |
| v71 | **Buckets.** `consignment_buckets` (seller, name, `kind` = `machine`\|`consumable`) and `consignment_bucket_names` (bucket, `side` = `placed`\|`sold`, `name_key`, `name`, `confidence` = `suggested`\|`confirmed`). Reconciliation moves from line-to-line matching, which never ran once in three months because VIP sends no SKUs and nothing could reach the auto threshold, to mapping the product NAME. A name repeats across settlements, so mapping it once maps every document that uses it. `kind` separates machines, which subtract, from pods, which cannot: a pod leaves as an uncounted box and returns as a 10-pack. Neither line table is ever written; the mapping is joined at read time. Unique on `(side, name_key)` and on `(seller_id, name)` |
| v70 | **The real documents.** `consignment_placements` gains `terms` (`straight`\|`waterfall`), `platform_fee_pct` and `order_number`: two regimes are live and neither may be assumed, so 50/50 is never hardcoded. `consignment_reports` gains `refunds` (taken off before any split, as the settlements state), `event_ids` (`live-xxxxxxxx`, one or several or none), `channel` (VIP / KEMAZ / Whatnot) and `partial` (a settlement can cover "5 selected SKUs of 83"). `consignment_wires` gains `confirmation_no`; the memo is a date range, not an order number. `consignment_wire_allocations` gains `report_id` and `placement_id` becomes nullable, because **a wire settles a settlement, not a placement**. All share arithmetic moved out of SQL into `src/lib/consignment-math.ts`, which is pure and tested |
| v69 | `consignment_files.doc_type` (`manifest` \| `shipping_invoice` \| `report` \| `wire` \| `other`). `kind` says what a document hangs off; this says what it *is*, because a placement can carry both the goods manifest and, on a brokered pickup, the shipping invoice. Shipping is **not** a fourth reconciliation leg: it is proof and a cost, and it appears in no figure. Existing rows default to `other`, which is honest — nobody said what they were |
| v68 | `consignment_placements_one_import` — a partial unique index on `(bulk_move_buyer_id, bulk_move_at)`. A Clients consignment is imported into the Consignment tab once. The picker already hides imported lots, but a stale tab or a double-clicked Save never reads the picker again, and a second import would place the same machines twice and double what is out. The import also forces `provider_id` to the `is_us` row server-side: the goods came off our own shelves, and a posted provider id would otherwise pay a third party a share of our own stock |
| v67 | **Consignment books.** New tables beside the existing ones: `consignment_providers` (one well-known `is_us` row for the company), `consignment_placements` + lines, `consignment_reports` + lines, `consignment_wires` + allocations, `consignment_files`. Seller is a `buyers` row. Splits live on the placement (`seller_split_pct`, `provider_of_remainder_pct`). Optional link to a grouped Clients consignment is `bulk_move_buyer_id` + `bulk_move_at` and never rewrites those rows. **Does not move units, does not write report prices onto `bulk_moves.sale_price`, does not put wires in `expenses`, does not reuse `shipments`.** Remaining is placed minus sold. Consignment money stays off `clientRevenueInRange`. SCHEMA_VERSION bumped even though 66 looked current |

---

## 4. Business rules and invariants

These are the things that must stay true. Breaking one is a bug.

1. **A scan is the only thing that moves a machine.** State is always the last
   accepted scan.
2. **Scans are insert-only.** No code path updates or deletes a scan row. The
   sole deletion path is the demo purge, hard-disabled on production.
3. **Movement is one-way.** Out-of-order scans are rejected *and logged* with
   `accepted = 0`, preserving who tried what and when.
4. **Rejections explain themselves** — e.g. "This item is already CLEANED. Move
   it to the clean section."
5. **Condition picks the track.** `condition='NEW'` runs UNPROCESSED → NEW →
   FULFILLED; `REFURBISHED` runs UNPROCESSED → REPAIRED → CLEANED → FULFILLED.
   A new unit can never enter REPAIRED or CLEANED, and the cleaner station
   rejects it outright. `STATE_ORDER` ranks NEW alongside CLEANED — both mean
   "ready to leave" — so bulk moves to clients take either.
6. **A worker may hold several stations, and says which one each session.**
   The scanner will not open the camera until a multi-station worker chooses.
   `/api/scan` validates the choice against `stationsOf(user)` — a station they
   do not hold is discarded, never trusted. The leaderboard groups by the move
   performed (`STATION_OF_MOVE`), not by the person's assigned station.
   Every rejection carries `nextStation` — the station that *would* accept the
   machine now — so the scanner can name the fix and offer a one-tap switch.
   The retry passes the station explicitly rather than reading it back from
   state, which would still hold the station just left.
7. **Anything in UNPROCESSED genuinely needs a tester.** There is no per-model
   testing exemption; skipping is decided per shipment at intake.
8. **`kind` is provenance, `track` is behaviour.** A batch's kind records where
   it came from; only `returns` changes how it is scanned, and it does that by
   setting `track`. `shipment` and `existing` are identical to the state machine.
9. **Returns are a separate track.** A returns-station worker cannot scan main
   machines and vice versa.
10. **Trash requires a reason.** No reason, no trash. Only tester/returns, and
   only from UNPROCESSED or REPAIRED.
11. **Every write requires admin.** All server actions call `requireAdmin()`.
12. **Workers never reach the admin area**; partners never reach the scanner.
13. **The last active admin cannot be demoted or deactivated.**
14. **Hours = first scan → last scan of a day.** No separate time clock.
15. **Two prices exist** — see §5. Never conflate them.
16. **A sale is priced once, at the moment it happens.** Fulfilling a unit
    stamps `units.sold_price` from the catalog. Revenue reads
    `COALESCE(units.sold_price, catalog.avg_price)`, so editing a catalog price
    never moves a month that has already closed. `catalog.avg_price` is only the
    default for sales that have not happened yet.
17. **A price holds from its day until the next one supersedes it.**
    `catalog_prices` is the timeline; `units.sold_price` is a cache of it.
    Setting any price triggers a full recompute of every fulfilled unit of that
    model from the timeline, so entering prices out of order can never corrupt
    it, and `catalog.avg_price` is resynced to the price in force today so new
    fulfil scans stamp correctly. The earliest price additionally back-fills
    sales that predate it **only where `sold_price` is 0** — a sale that already
    recorded a real number is never rewritten by a later price entry.
18. **Condition lives on the unit, never in the model number.** It is picked
    once per shipment at intake and defaults to REFURBISHED. There is exactly
    one catalog row per product; a product is never duplicated to represent a
    condition. A NEW unit is priced at `catalog.price_new` when that is set,
    otherwise at `avg_price`.
19. **A blank or $0 price in an uploaded sheet means "unknown", not "zero".**
    The catalog importer updates the name but leaves a stored price untouched,
    so the master list stays safe to re-upload while prices are filled in.
20. **The dashboard averages are pace, not journey time.** `stageAverages()`
    measures the gap between consecutive scans of the same stage, grouped per
    employee per day, discarding gaps over one hour as breaks. It is pure
    computation over the scans already loaded — no extra queries.
21. **Only workers move machines; admin + manager are verify-only and locked.**
    Their scanner has no move mode, and `POST /api/scan` rejects `admin`/`manager`
    (403) as a server backstop — they read via `/api/verify` (SELECTs only, no
    unit update, no `scans` row). Checking thousands of fresh stickers cannot
    advance a unit or distort hours/leaderboards. (The old admin move-toggle and
    the fulfiller "send back"/demote NEW→UNPROCESSED path were both removed.)
22. **A serial is generated once and never changes.** Reprinting is therefore
    always safe: the same run regenerates the same codes, so a replacement
    sticker is the same machine, not a duplicate. `print_runs` stores the query
    (source, model, since/all, page) rather than the serial list, and the
    recorded first/last serial confirms a reprint covers the same set.
23. **Serial format:** `S{sourceId}-{MODEL}-{seq:0000}-{4 random chars}`, using
    an unambiguous alphabet (no O/0/I/1 confusion): `ABCDEFGHJKMNPQRSTUVWXYZ23456789`.

---

### Who gets paid by the hour is a role, written once

**Who is on the payroll is a role, in one place.** `PAYROLL_ROLES` and
`isPayrollRole()` in `lib/timeclock.ts` are the only definition: `worker` and
`manager` are paid by the hour, `admin` and `partner` are not. The team page
splits its two sections on it, the person page gates its hours and pay stats on
it, and `metrics.ts` and `finance-series.ts` select on `role IN ('worker',
'manager')`. Before this, Finance selected `role = 'worker'` alone and **left a
manager on $17/hr out of payroll entirely** — the cost of writing the same rule
in four places.

**The duplicate-PIN check is deliberately cross-building.** A fingerprint reader
is one physical device with one numbering space, so two people on one PIN is a
collision wherever they work. Scoping that check to a warehouse would let a
Florida and a New York account both claim PIN 5 and both read the same punches.
It carries a `scope-ok:` note in `admin/employees/actions.ts` saying so.

### A punch has no label; the order is the only truth

The reader is set to record a press and nothing else (owner, 6 Sep 2026: *"no
more labeling punches"*), and to drop a repeat inside four minutes. `status` and
`verify` are still stored for the record and **nothing decides on them** — the
same person's presses on 4 Sep carry 0, 4 and 255 for identical events. Which
press opens a shift and which closes it comes from sorting the day and taking
them in twos, and only from that. An odd count leaves the day **open, worth
zero, and flagged**, because with no labels there is no way to tell whether the
missing press was the in or the out, and guessing would put fiction in payroll.

`DEDUPE_SECONDS` (240) in `lib/timeclock.ts` matches the device's own filter and
is the default for both callers, so the timesheet and Finance cannot drift. Ours
is kept alongside the device's because history recorded before the change still
holds repeats, and a re-flashed reader returns to factory settings.

**Connection is not payroll.** The device polls `/iclock/getrequest` every few
seconds whether or not it has anything to say; on 6 Sep it had polled 11,943
times and not uploaded a punch since the 4th. `readerHealth()` reads both facts
and the team page states the silence, because no punches and nobody working are
the same empty timesheet.

**Team is gated by `requireFinanceView()`** — admins and partners, the same
helper Finance uses — on both `/admin/employees` and `/admin/employees/[id]`,
with `money: true` on its nav entry so a manager is never shown a tab that would
bounce them. It used to be `requireView()` with the wage and pay columns hidden,
which left a manager everybody's attendance with the point cut out of it.

**Off the network is a third state, and it reads differently.** `readerHealth()`
returns `offlineHours` beside `quietHours`: hours since the device said anything
at all, at a **2-hour** threshold rather than 24, because it polls every ten
seconds and there is no evening or weekend that explains a gap away. The banner
prefers it — on 8 Sep the reader had been silent since Sunday 18:19 local, a
clean stop with no gaps before it, and the page still read *"it is still
connected"*, which was hardcoded. It sent somebody to check an upload setting on
a box that was not on the network. Punches taken while it is offline are held in
the device and upload on reconnect, so the message says so.

**Contact counts only from a serial that has POSTed a named table.** `/iclock/*`
is public and unauthenticated — ADMS carries no credential — so anything on the
internet can GET `getrequest` with an invented serial. Reading `MAX(received_at)`
across every row let one stray request mark a dead reader alive; two diagnostic
calls on 8 Sep flipped the page from "silent for 37 hours" to "fine" without the
device moving. A passer-by does not POST ATTLOG or OPERLOG, so that is the test.

### A refund is a stated line, and it belongs to one deal

`consignment_refund_lines` (v84): report_id, deal_id, sku, name, qty, amount,
note. **Its own table, not a `kind` column on `consignment_report_lines`** —
fifty-three sites read that table, and a refund sitting among sales would be
counted as revenue by whichever one was missed first. Nothing that reads sales
can see these rows.

`dealBook` subtracts a deal's stated refunds from `rawPool` before the split, so
every party carries their share in proportion to their stake. **A report with any
stated refund line has its `refundRate` set to zero**, so the document-level
`refunds` total is not also apportioned across its lines; two sources for one
fact subtract it twice. `poolForPlacement` clamps at zero, so a refund larger
than the pool caps rather than inverting a payout, while the deal's `refunds`
figure still reports the full amount.

A refund line with a NULL `deal_id` deducts from nothing and the settlement page
says so in amber, rather than swallowing it.

## 5. The money model — the part people get wrong

There are **two distinct prices**:

| | Where it lives | When it applies |
|---|---|---|
| **Amazon** | `amazon."ListFinancialEvents"` — real principal, real commission, real refund per order line | Amazon settles, a median of 12 days after the sale |
| **Client price** | `bulk_moves.sale_price` | A machine is **moved to a client** in bulk — set per move, pre-filled from `catalog.avg_price` but editable |

```
Amazon net = principal − commission − refunds + commission credited back
Profit     = Amazon net + client sales − payroll − expenses
```

**Rewritten 2026-08-02.** The old formula multiplied fulfilment scans by a typed
catalogue price and applied a typed fee percentage. Both are gone: Amazon reports
what it actually paid and what it actually kept. Finance offers the same money on
two bases — **accrual** (dated when the customer bought, what a P&L uses) and
**cash** (dated when Amazon settled) — because a business can be profitable and
still miss payroll.

Still absent from profit, and stated on the page: what the machines cost to buy,
and what they cost to ship. FedEx labels are bought directly, so Amazon has no
record of them.

- Client moves are **backdatable** — the date defaults to today, is capped at
  today, and stored at 12:00 local (converted to UTC) to avoid timezone drift.
  Backdated revenue lands in the correct chart period; the scan rows are backdated
  to match so unit history stays coherent.
- **Losses** = trashed units × `catalog.avg_price`, grouped by shipment.
- **Employee "value produced" = value of machines FIXED (REPAIRED) or CLEANED
  only** — a refurbishing business, so shipping (FULFILLED) and new-in-box (NEW)
  add no value. `employeeProfit.produced` and `valueProducedByPerson` share this
  definition. **Profit** = value produced − (hourly wage × hours + per-machine
  bonus). *(Before v-this-session, produced counted every forward scan at full
  price — ~3× overstated; corrected.)*
- **Net** = revenue − fees − shipping − payroll − expenses.
- Models with `avg_price = 0` contribute $0 to a **client bulk move** until
  priced. Amazon sales are unaffected — they carry their own price from the
  ledger. This is **no longer surfaced anywhere**: the Catalog banner counting
  them was removed on 12 Aug 2026, because 245 of 289 rows sit at 0 and a blank
  client price is the normal state of a row, not a fault.
- **Managers never see any of this** — every money figure is gated on
  `canSeeFinance()` (admin/partner only); the Finance route redirects managers.

---

## 6. The state machine — the full train track (`src/lib/scan.ts`)

This is **every possible worker scan** and exactly what it does. A scan is the
only thing that moves a machine; nothing here can be undone. Two conditions run
on **different tracks of the same rails**:

```
REFURBISHED   UNPROCESSED ─tester→ REPAIRED ─cleaner→ CLEANED ─fulfiller→ FULFILLED
                   │                                      │
                   └──────────── cleaner ────────────────┘   (mug: skips the technician)

NEW-IN-BOX    UNPROCESSED ─tester OR cleaner→ NEW ─fulfiller→ FULFILLED
                                                    (never repaired, never cleaned)

Off-ramps     UNPROCESSED / REPAIRED / NEW ─trash→ TRASH      (reason required)
              CLEANED / NEW ─admin bulk move→ BUYER           (not via scanner)
              FULFILLED / BUYER ─admin return intake→ UNPROCESSED on the RETURNS track
```

Every scan runs inside **one transaction**: look up the unit, resolve the
actor's station, validate, update `units.state`, insert the scan row. **Accept
or reject, a row is always written** — the log is the complete history.

Every state write re-asserts the state it validated against
(`… WHERE serial = ? AND state = ?`) and refuses if it matched nothing. Two
phones reading the same sticker in the same second — routine on a pallet of
identical machines — previously both succeeded, so one machine counted twice on
the leaderboard and paid a piece-rate worker twice. The same guard on
`bulkMoveToBuyer` stops two admins selling the same units.

### 6a. The truth table — station × unit state × condition

`✅ = moves` · `⛔ = rejected` (unit unchanged, rejection logged). The station is
the worker's role (admins pick one in Test Lab). Only the **main** track here;
returns is §6c.

| Unit is → | tester 🔧 | cleaner 🧼 | fulfiller 📦 |
|---|---|---|---|
| **UNPROCESSED**, refurb, ordinary model | ✅ → REPAIRED | ✅ → CLEANED | ⛔ NOT_READY (needs cleaning first) |
| **UNPROCESSED**, refurb, **advanced model** (has a `scrap_route`) | ✅ → REPAIRED | ⛔ NEEDS_TESTING — must be tested first | ⛔ NOT_READY |
| **UNPROCESSED**, new-in-box | ✅ → NEW | ✅ → NEW | ⛔ NOT_READY |
| **REPAIRED** | ⛔ ALREADY_PAST (tested; needs cleaning) | ✅ → CLEANED | ⛔ NOT_READY (not cleaned yet) |
| **CLEANED** | ⛔ ALREADY_PAST | ⛔ ALREADY_PAST (needs shipping) | ✅ → FULFILLED |
| **NEW** (in box) | ⛔ ALREADY_PAST | ⛔ ALREADY_PAST (needs shipping) | ✅ → FULFILLED |
| **FULFILLED** | ⛔ ALREADY_PAST (already shipped) | ⛔ ALREADY_PAST | ⛔ ALREADY_PAST |
| **TRASH** | ⛔ ALREADY_PAST | ⛔ ALREADY_PAST | ⛔ ALREADY_PAST |
| **BUYER** (sold) | ⛔ ALREADY_PAST | ⛔ ALREADY_PAST | ⛔ ALREADY_PAST |

Key facts the table encodes:
- **Cleaning is mandatory; repair is optional.** A cleaner may take an
  UNPROCESSED refurb straight to CLEANED (the coffee-mug case) — the technician
  is never a required gate.
- **New-in-box skips both work stages.** Tester *or* cleaner checks it in as
  NEW; nobody is credited for repair/clean it never had. New-in-box is never
  held back by the advanced-model guardrail — a sealed box needs no testing.
- **Advanced machines must be tested before they are cleaned.** A cleaner never
  tests a Magnifica or a Specialista; they only ever handle the cheap machines.
  So an untested advanced machine is refused with NEEDS_TESTING and left for the
  technician. Once tested (REPAIRED) the cleaner takes it normally.
- On FULFILLED, the sale price is stamped onto the unit (`price_new` for
  new-in-box, else `avg_price`). Correcting a catalog price later never rewrites
  a sale already made.

### 6b. Pulling a machine from stock (scanner in Remove mode)

State `TRASH` no longer means "thrown out" — it means **pulled off the resale
line**. Where it actually went is `units.disposition`, one of four piles:

| Disposition | Shown as | Meaning |
|---|---|---|
| `parts` | **For parts** | the technician is stripping it — off the buyer's pallet, because a machine missing a lid cannot be sold whole. A staging state: the carcass is rubbish once he has finished |
| `salvage` | **Sell broken** | broken, set aside to be sold whole to a client |
| `warranty` | **Warranty** | set aside to attempt a warranty claim |
| `trash` (or NULL) | **Thrown out** | genuinely thrown out — the only real write-off |

**Who may pull what:**

| Guardrail | Result |
|---|---|
| Station is **fulfiller** | ⛔ TRASH_NOT_ALLOWED — packers never pull |
| **Advanced model** (has a `scrap_route`) and station is not tester | ⛔ TRASH_NOT_ALLOWED — "Only the technician can scrap X" |
| Unit is CLEANED / FULFILLED / BUYER / TRASH | ⛔ ALREADY_PAST — too far along |
| No reason given | ⛔ TRASH_REASON_REQUIRED — unreachable from the scanner since 4 Aug 2026: choosing the reason is what arms the mode, so there is no armed-without-a-reason state. The guard stays, because the API is reachable without the UI |
| tester/cleaner/returns · state UNPROCESSED/REPAIRED/NEW · reason given | ✅ → TRASH |
| the worker who cleaned it · state CLEANED · within 15 min · reason given | ✅ → TRASH (self-clean undo) |
| **the machine is standing at your own stop, untouched since** | ✅ → TRASH, **replacing that stop** rather than adding one (see below) |

**How the pile is chosen — the model decides, unless the reason names a
destination:**

```
disposition = station is 'tester'
                ? reason.disposition ?? model.scrap_route ?? 'trash'
                : 'trash'
```

Exactly one reason carries a `disposition`: **"I'm taking parts off it"**
(id 4, `disposition='parts'`). It is held `active=0` so it never appears in a
general list — the scan itself offers it, and only on a machine with a
`scrap_route`, scrapped by a **tester**. Re-checked on commit, because the phone
is not the only way in.

It overrides the model because it is a fact about the machine rather than an
opinion of it: a machine is only worth selling whole, so once a lid is off it
must leave the buyer's pallet.

**The reason is asked *after* the scan.** Remove mode arms on the slide alone;
scanning with no reason returns `CHOOSE_REASON` carrying the machine and the
reasons that fit *it* — writing nothing, logging nothing, with every guardrail
(station, protected model, how far along) already applied. The worker taps one
and it commits. One tap, and the list is never longer than that machine needs.
See HANDOFF §0c.

**Remove mode is never sticky.** It arms on the slide and returns to ordinary
scanning on a completed removal or a cancel — never halfway. The `CHOOSE_REASON`
scan does *not* disarm it, because the removal has not happened yet.

**A machine already pulled may be re-classified.** Re-scanning it in remove mode
asks again, and choosing a different reason moves it between piles — the buyer's
pallet to the parts shelf, say, when the technician decides to strip one after
all. This is a **new event, not a correction**: the machine really did move, so
the row is added beside the original and the piles read from the most recent.
Bounded by the same station rules — a cleaner cannot re-classify a Magnifica,
because a cleaner could never have scrapped it.

Anything counting removals must therefore take the **latest** removal scan only;
`lossPerSource` and `trashedUnits` use a LATERAL for this. Joining every removal
row would count a re-classified machine once per pile it has ever been in.

**The reason says why the machine is dead. It never says where it goes.** A
`disposition` column still exists on `trash_reasons` and is now ignored by the
scanner; the retired "I will use for parts" reason (id 4, `active=0`) is the
only row that ever carried one.

That reason was retired on 4 Aug 2026 because it described nothing real: a
technician strips the parts he wants and throws the shell out either way, so a
separate "parts" pile was a distinction nobody acted on. `disposition='parts'`
therefore no longer occurs — the 6 machines that carried it were re-routed by
their model. A Magnifica sells for parts whoever scraps it and whatever they say
about it; a Specialista or Maestro was worth a warranty claim on the same terms until 28 Aug 2026, and now takes the same salvage route as a Magnifica.

Only the technician can *save* a machine, because he is the one who judges it.
A cleaner or returns worker pulling something always produces plain trash — they
handle the cheap machines we are not saving.

**Correcting your own stop.** If the machine is standing at a stop *this worker
made*, and nobody has touched it since, trashing it **rewrites that scan row**
instead of adding a second one — so a tester who marks a machine tested and then
finds it is scrap leaves `UNPROCESSED → TRASH`, not `UNPROCESSED → REPAIRED →
TRASH`. One decision, one row.

Both conditions are required: the last accepted scan must be *his*, and it must
be the one that put the machine where it is. The moment the next station touches
it the stop is no longer his to change. This is the same permission he already
has going forward — he sets his stop, so he may correct it — and it exists
because a mis-scan is an ordinary mistake, not because history is negotiable.
Replacing somebody *else's* stop is never allowed, partly because it would
silently remove the per-machine credit they earned.

**This is being watched.** It should be rare. ROADMAP carries the query and the
review — if the rate is high, something else is wrong.

Only real trash counts as a loss. Parts / salvage / warranty are held goods and
are excluded from `lossPerSource`, so they never inflate the Losses number.

**And held goods still ship.** A fulfiller may take a machine straight from
`TRASH` to `FULFILLED` when its disposition is one of `salvage`, `parts` or
`warranty` (`HELD_DISPOSITIONS` in `scan.ts`) — pulled off the resale line is
not the same as gone, and a Magnifica sold to the broken-machine buyer leaves
the building like anything else. Plain `trash` is refused: that one really was
thrown out, so a sticker scanned off it is a mistake, not an order.

The machine keeps its disposition after shipping, so the record still says what
kind of sale it was. It stops counting as scrap the moment it ships, because
`lossPerSource` and the shipment counts key on `state = 'TRASH'`.

A unit can be pulled **before it is cleaned** (UNPROCESSED, REPAIRED, or
new-in-box NEW). Once CLEANED it can no longer be pulled by scan — **with one
exception**: the worker who *just* cleaned it may still scrap it for **15
minutes** (`SELF_CLEAN_UNDO_MS` in `scan.ts`), to undo a clean that was meant to
be a pull. After the window it is locked; only an admin editing the database can
change it. When a worker re-scans a unit they cleaned inside that window and the
scan is rejected, the result carries `canScrap` so the scanner offers a one-tap
"you just cleaned this — remove it instead?" recovery (with a reason).

The scan confirmation names the destination — "set aside to sell for parts",
"set aside for a warranty claim", or "thrown out" — so the worker can see the
machine was saved rather than binned.

> Every refusal in this section is catalogued in **`GUARDRAILS.md`** alongside
> the rest of the system's rules, including the per-model technician permission
> that has deliberately *not* been built.

### 6b-i. The full removal truth table

Generated from the live rules, 4 Aug 2026. "not shown" means the button is
absent from that worker's list on that machine; "refused" means the scan never
gets as far as asking.

| Station | Model route | Button tapped | Lands on |
|---|---|---|---|
| tester | salvage | Broken beyond repair | `salvage` |
| tester | salvage | Extremely dirty | `salvage` |
| tester | salvage | I'm taking parts off it | `parts` |
| tester | warranty | Broken beyond repair | `warranty` |
| tester | warranty | Extremely dirty | `warranty` |
| tester | warranty | I'm taking parts off it | `parts` |
| | | *(no model carries `warranty` since 28 Aug 2026 — rows kept, the route still works if one is pointed back at it)* | |
| tester | *(none)* | Broken beyond repair | `trash` |
| tester | *(none)* | Extremely dirty | `trash` |
| tester | *(none)* | I'm taking parts off it | **not shown** |
| cleaner / returns | salvage or warranty | *(anything)* | **refused** — TRASH_NOT_ALLOWED |
| cleaner / returns | *(none)* | Broken beyond repair | `trash` |
| cleaner / returns | *(none)* | Extremely dirty | `trash` |
| cleaner / returns | *(none)* | I'm taking parts off it | **not shown** |
| fulfiller | *(any)* | *(anything)* | **refused** — packers never pull |

**12 models route to `salvage`** (the Magnifica/ECAM family), **6 to
`salvage`** (Specialista and Maestro, the EC9xxx family, moved off `warranty` on 28 Aug 2026), and the remaining
**247 have no route** and go to the bin. So the third button exists on 18 models
out of 264 — and only for a tester.

### 6c. Returns track

A returned machine (see §return-intake) re-enters on the **returns** track and
is worked start-to-finish by the single **returns** station, which does every
transition itself: UNPROCESSED→REPAIRED (or →NEW), REPAIRED→CLEANED,
CLEANED/NEW→FULFILLED. The track guard runs in **one direction only**:

- Returns-track unit scanned by tester / cleaner / fulfiller → ⛔ WRONG_TRACK.
- Main-track unit scanned by **returns** → ✅ **allowed.**

The second line used to say WRONG_TRACK here and that was never true of the
code (`scan.ts`, the `unit.track === "returns" && station !== "returns"` guard —
it tests the unit's track, not the worker's). Verified 4 Aug 2026 by running the
matrix; corrected in favour of what the scanner actually does.

It is allowed on purpose: a returns worker's station covers the whole journey,
so there is no transition he could make that another station would not also be
allowed to make. Whether he *should* be working machines that never came back is
a floor question, not a code one — see ROADMAP.

### 6d. Guardrails that fire before any transition

1. **Serial not in DB** → ⛔ UNKNOWN_CODE (logged with no unit).
2. **Account has no station** → ⛔ NO_STATION.
3. **Track mismatch** (§6c) → ⛔ WRONG_TRACK.
4. Then trash mode (§6b) or the normal move (§6a) is evaluated.

Complete rejection-code set actually emitted by `scan.ts`: `UNKNOWN_CODE`,
`NO_STATION`, `WRONG_TRACK`, `TRASH_NOT_ALLOWED`, `TRASH_REASON_REQUIRED`,
`ALREADY_PAST`, `NOT_READY`, `NEEDS_TESTING`, `TOO_SOON`, `CONFIRM_NEW`,
`MARK_NEW_BAD`. Accept codes: `MOVED`, `TRASHED`. Each maps to a
localized EN/ES message in `src/lib/i18n.ts`. On any rejection the result also
carries `nextStation` — the station that *would* accept the unit — so the
scanner can offer to switch modes.

### 6e. Moves that are NOT worker scans (admin only)

- **Bulk sale to a client:** units on the main track → BUYER, at a per-line
  price (`bulkMoveToBuyer`). Never happens on the scanner. A sale draws from one
  of three shelves, and taking the units out of their shelf is what deducts them:
  | Shelf | Source rows | Notes |
  |---|---|---|
  | Working stock · **Refurbished** | `state='CLEANED'` | price pre-fills from `avg_price` |
  | Working stock · **New in box** | `state='NEW'` | price pre-fills from `price_new` |
  | **Sell broken** | `state='TRASH' AND disposition='salvage'` | priced by hand; retail is meaningless here |

  Refurbished and new-in-box are always **separate lines** — they are different
  products at different prices. The technician's **For parts** pile is
  deliberately not sellable: it is absent from `STOCK_POOLS`, from the page
  query and therefore from the form, and a crafted post falls back to working
  stock rather than draining it. Real thrown-out machines are never sellable.

  One shipment may carry many lines; each books its own `bulk_moves` row and
  they share one `performed_at`. The unit keeps its `disposition` after the
  sale, so "sold broken" stays distinguishable from "sold working" forever.
- **Return intake:** a FULFILLED or BUYER unit → back to UNPROCESSED, stamped
  with `returned_at` and **staying on the main track** so it sits in normal stock
  and anyone may work it. A `returns` row records the refund and who
  tested/cleaned/packed it. Both routes — the returns worker's scan and
  `intakeReturn` — now write that row identically; the scan path used to write
  none, so the same physical event produced two different sets of books. Only FULFILLED or BUYER
  units can be returned — nothing still in the building can be "returned" (this
  guard is what stops a loss being booked twice).
- **Verify-only lookup** (`/api/verify`): reports state + last mover, **writes
  nothing**. This is the **only** scanner mode admins and managers get — locked,
  with `/api/scan` rejecting them server-side. Only workers move machines.

**Entry stages** (`START_STAGES` in `types.ts`), chosen at intake:
`UNPROCESSED` (default) · `REPAIRED` ("Already tested") · `CLEANED` ("Already
cleaned"). Non-default choices show an amber warning noting that no worker earns
leaderboard credit for the skipped steps.

**New-in-box enters at NEW.** Choosing the "New in box" *condition* at intake
overrides the start-stage entirely — the units are created directly in the
**NEW** state, ready to fulfill, with no check-in scan (`entryState()` in
`admin/intake/actions.ts`). A sealed box needs no work, so the only remaining
scan is the packer shipping it (NEW → FULFILLED). The start-stage radios only
apply to refurbished stock.

---

## 7. Routes

**eBay (creates real auctions — see `EBAY_RELISTER.md`):**
- `GET /api/ebay/run` — the relister. Vercel cron every 10 min (Bearer
  `CRON_SECRET`) or an admin. **Dry run unless `EBAY_RELIST_ENABLED=true` AND
  `?live=1`.** Acts only within 25 minutes of a slot's `start_time` in New York;
  dry runs ignore the clock so the page can preview tonight, live runs never do.
- `GET /api/ebay/poll` — the watcher. Cron every 15 min. **Writes by default**
  (`?dry=1` to look only): it creates nothing and sells nothing, it only records
  what eBay already did. Also reconciles orders — links the sale and releases a
  machine whose buyer cancelled.
- `GET /api/ebay/notifications` — eBay's marketplace-account-deletion compliance
  endpoint. **Public by design**; GET answers the challenge, POST returns 204.
- `GET /api/ebay/oauth/callback` and `/declined` — the one-time consent flow. The
  refresh token is shown once and never stored.

**Amazon (read-only against Amazon; nothing here can change the seller account):**
- `GET /api/amazon/test` — admin only. Exchanges the refresh token for an access
  token and says in words whether the credentials work.
- `GET /api/amazon/sync` — hourly Vercel cron (Bearer `CRON_SECRET`), or an
  admin/manager on demand. Pulls `GET_FLAT_FILE_RETURNS_DATA_BY_RETURN_DATE` for

Credentials live in three env vars — `SPAPI_CLIENT_ID`, `SPAPI_CLIENT_SECRET`,
`SPAPI_REFRESH_TOKEN`. Without them the app runs exactly as before; the Amazon
routes simply report "not connected". Auth is LWA only — AWS SigV4 and IAM were
dropped by Amazon in October 2023, so there is no AWS account and no signing.


| Route | Purpose | Access |
|---|---|---|
| `/` | Redirects by role | any |
| `/login` | Username + password | public |
| `/scan` | **The scanner** — workers move; admin/manager verify-only (locked) | worker, admin, manager |
| `/admin` | Dashboard: sales hero, charts, leaderboard, KPI tiles | admin, partner |
| `/admin/inventory` | Stock (+ `?track=returns`), with **on auction / free to sell** per model | admin, partner |
| `/admin/ebay` | **eBay relisting** — the 17 slots, reserved machines, release button | admin |
| `/admin/intake` | New shipment, one screen | admin, partner |
| `/admin/intake/[id]` | Shipment detail, add more machines | admin, partner |
| `/admin/intake/[id]/print` | QR sticker packs (`?since=` batch, `?all=1`) | admin, partner |
| `/admin/clients` | Clients, bulk move w/ price + date, history | admin, partner |
| `/admin/employees` · `/[id]` | Team list; per-person timeline, hours, profit | admin, partner |
| `/admin/finance` | Profit, the waterfall, one chart per line (`?line=`), expenses | admin, partner |
| `/admin/consignment` | Consignment outstanding by provider | admin, partner |
| `/admin/consignment/providers/[id]` | Placements, reports, wires for one provider | admin, partner |
| `/admin/consignment/placements/new` · `/[id]` | Create / view a placement (manifest vs sold vs remaining); **delete** on `[id]` if unmatched (PR #5) | admin (write), partner (view) |
| `/admin/consignment/reports/new` · `/[id]` | Upload a seller report, preview matches, confirm | admin (write), partner (view) |
| `/admin/consignment/wires/new` | Incoming wire, allocated onto sold-and-owed | admin (write), partner (view) |
| `/admin/consignment/skus` | The master model list. Add, rename, reorder, retire, import a CSV | admin (write), partner (view) |
| `/admin/consignment/link/[side]/[id]` | **The link screen.** The document's PDF beside its lines, one model and one quantity per line, confirmed by a person. `side` is `placed` (a deal) or `sold` (a settlement). Reachable from every deal and every settlement, however old | admin (write), partner (view) |
| `/admin/consignment/by-sku` | Provided, sold and outstanding per model, counting confirmed links only, printed beside the count of lines nobody has linked | admin, partner |
| `/api/consignment-files/[id]` | Signed download of a consignment PDF | admin, partner |
| `/api/consignment-receipt/[id]` | The payment receipt for one incoming wire, rendered as a PDF on demand and never stored | admin, partner |
| `/admin/consignment/wires/[id]` | One payment: the method and deposit account read off the statement, its proof and its receipt | admin, partner |
| `/admin/consignment/settings` | Deposit accounts and providers. Moved off the tab on 3 Sep 2026: a dashboard is not a settings screen | admin, partner |
| `/api/consignment-export/[side]` | Every filed document on one side of the consignment book (`deals`\|`settlements`\|`payments`) as a zip, built on request. Payments also carry their receipts under `Receipts/`. The building is read from the signed-in user, never from the request | admin, partner |
| `/admin/scans` | Raw scan log, filterable | admin, partner |
| `/admin/losses` | Loss per shipment + reasons | admin, partner |
| `/admin/processed` | Stage drill-down per model / per person | admin, partner |
| `/admin/catalog` · `/trash-reasons` · `/test` | Settings tabs | admin, partner |
| `/admin/settings (redirects to /admin/catalog); /admin/settings/company` | Redirects to catalog | admin, partner |
| `/admin/returns` | Redirects to inventory?track=returns | admin, partner |
| `/api/scan` | POST — the move endpoint phones call | **worker only** (admin/manager 403) |
| `/api/verify` | POST — **read-only** lookup: state + last mover, writes nothing | admin, manager |
| `/api/labels` | GET — ZPL download for Zebra (`?source=&model=&since=&all=&dpi=`) | admin, partner |
| `/api/backup` | GET — nightly cron or admin-triggered | cron secret or admin |
| `/api/ebay/notifications` | GET `?challenge_code=` — answers eBay's ownership challenge. POST — an account-deletion notification, acknowledged 204 | **public, by design** — eBay calls it with no credentials of ours. Reads nothing, writes nothing |
| `/admin/processed?stage=FULFILLED` | what shipped, by model and by person. The day-price editor was removed 2026-08-02 | admin (view: partner) |
| `/forgot` | request a password reset link by email | public |
| `/reset/[token]` | set a new password from a link | one-time token |

**Managers** (`requireView` admits them) have the same admin-area *view* access as
partners on every row above **except `/admin/finance` and `/admin/consignment`,
which redirect them out**
(`requireFinanceView`) — and every dollar figure is stripped from the pages they
can see (`canSeeFinance`). They also get `/scan` (verify-only) and can do batch
intake writes (`requireInventoryWrite`). Partners get no `/scan`.

Nav shows **Dashboard · Inventory · Clients · Team · Consignment · Finance**.
Consignment sits immediately left of Finance and is hidden from managers the
same way Finance is (`canSeeFinance` / `requireFinanceView`). Scan log, Settings,
Scanner and Log out live in the account menu.

---

## 8. File map (~60 files, ~5,400 lines)

### Core library
| File | Lines | Role |
|---|---|---|
| `src/lib/db.ts` | 322 | Dual driver (Postgres/SQLite), schema, **all migrations** |
| `src/lib/scan.ts` | 323 | **The state machine**, createUnits, bulkMoveToBuyer, intakeReturn |
| `src/lib/metrics.ts` | 448 | Every dashboard number, computed from scans |
| `src/lib/seed.ts` | 281 | Demo data — practice DB only, disabled on production |
| `src/lib/types.ts` | 151 | Shared types, START_STAGES, EXPENSE_CATEGORIES |
| `src/lib/auth.ts` | 91 | Sessions, bcrypt, requireAdmin / requireView / canWrite |
| `src/lib/i18n.ts` | 91 | EN/ES scanner strings |
| `src/lib/format.ts` | 74 | money, dates, durations, periodRange |

### Notable pages
`src/app/scan/ScannerClient.tsx` (296) — camera + type-it-in fallback + trash mode ·
`src/app/admin/employees/[id]/page.tsx` (221) — per-employee dot timeline ·
`src/app/admin/finance/page.tsx` (211) · `src/app/admin/page.tsx` (204) —
dashboard · `src/app/admin/scans/page.tsx` (195) · `src/app/admin/inventory/page.tsx` (181)

### Shared components
`ui.tsx` (Card, Stat, KpiCard, StateBadge, PeriodToggle, STATE_LABEL) ·
`AdminNav.tsx` · `AccountMenu.tsx` · `icons.tsx` (inline SVG, no icon library) ·
`InventoryTabs.tsx` · `SettingsTabs.tsx` · `StartStagePicker.tsx` ·
`ModelQuantityGrid.tsx` · `RoleStationFields.tsx` · `NavFilters.tsx`

### Scripts
`scripts/download-backup.js` (51) · `scripts/restore-backup.js` (93)

### Dependencies (production)
`next 16.2.10` · `react 19.2.4` · `postgres ^3.4.9` · `better-sqlite3 ^12.11.1` ·
`bcryptjs ^3.0.3` · `qrcode ^1.5.4` · `@zxing/browser ^0.2.1` · `xlsx ^0.18.5` ·
`recharts ^3.9.2`

---

## 9. Commit history

```
97f3fc6  Add comprehensive owner's manual and build log
1b8b2d5  Client sale price feeds the sales chart; backdate option on client moves
d7f9afb  Remove per-model skip_testing; stage is chosen at intake only
ad2e5bc  Merge LABELED+UNTESTED into UNPROCESSED; add starting-stage option
d427297  Fix expense and shipment form layouts
b6e5637  Streamline admin: new header, 5-tab nav, inventory split, one-screen intake, finance rebuild
5775c70  Add view-only partner role; station applies to workers only
98698b3  Per-client sale price on bulk moves; client revenue tracking
765f476  Rename Buyers to Clients across UI; DB internals unchanged
43a199d  Catalog runs on avg sale price; catalog Excel upload; intake quantity picker to print
d6e18f5  Production lock for Test Lab, deploy scripts/docs, Vercel config
9e3d202  Inventory scanning system v1: scanner, state machine, dashboard, Supabase, backups
ee0fe16  Initial commit from Create Next App
```

---

## 10. The catalog file (ready, not yet uploaded)

**`~/Downloads/unlimited-catalog-upload.xlsx`** (and `.csv`) — 60 models,
columns `item name · model number · avg sale price`.

Built from `~/Downloads/inventory pricing and model numbers.xlsx` (69 rows).
Decisions applied:

- **Colors collapsed** into one entry per model — justified by the source data
  (Rivelia W/B/G all $799; same for Vertuo Next and Pop+). The "Color exceptions"
  column described *routing*, not price.
- **Brand + item merged**; "Delonghi" normalized to "DeLonghi".
- **Dropped**: NEW/USED/BROKEN goes-to (routing isn't in this app), Color
  exceptions, Notes.
- **Multi-model cells** collapsed to the first number; split only on ` / `
  (spaced) so `FH2133/1.BK` survives intact.
- **Capsules added** with invented numbers: `VRTSAMP12` (sampler 12-pack),
  `VRTASST10` (assorted 10-pack).
- **Aeroccino split by condition**: `AERO3NEW` / `AERO3USED` — different buyers,
  different prices. Done as two catalog rows rather than adding a condition
  field to every machine, since it's the only product needing it.

**26 models have no price** and will import at $0 (this was flagged amber in the
app at the time; the banner was removed on 12 Aug 2026 — a missing client price
is the normal case, not a fault):
all Nespresso machines, both Braun drips, both grinders, four Kenwood items,
Braun hand blender + TriForce, Hoover, DJI drone, Logitech webcam, ECP3220,
3-in-1 brewer, Livenza fryer, both Aeroccinos, both capsule packs.

**Three collapsed rows are feature variants, not colors** — split them if they
sell for different amounts: La Specialista Maestro (`EC9885M` adds cold brew),
Magnifica Start (frother vs LatteCrema), Magnifica classic (generations).

---

## 11. What was verified against production (not assumed)

- **Worker lockout** — traced in code: workers land on `/scan`; `/admin` bounces
  them back via `requireView()`.
- **Partner read-only** — audited all 8 action files: 17 write actions, 17
  `requireAdmin()` guards, zero gaps.
- **Every migration** — run against the live DB and the resulting constraint or
  column list inspected before deploying.
- **Backup → download → restore** — full loop executed against production.
- **Per-client pricing** — moved 5 units at a custom $195 (vs $220 catalog),
  confirmed $975 revenue on the client row.
- **Starting stage** — created 4 machines as "Already tested", confirmed they
  landed in Repaired (0 in Unprocessed).
- **Partner role** — inserted a partner row inside a transaction to prove the
  constraint accepts it, then rolled back.
- **Finance categories** — added a $1,234 Rent expense, confirmed the breakdown
  bar and click-to-filter, then deleted it.
- **All test data deleted afterward** — production holds only the admin account
  and VIPLiquidations.

---

## 12. Known gaps / open decisions

1. **Hours for non-scanning staff.** Hours derive purely from scans, so anyone
   who never does a *moving* scan shows **0 hours** — including a **Manager**
   (verify-only scanner) or an office role. Options: a clock in/out for
   non-scanning roles (recommended), or handle their pay outside the system.
   **Not built — awaiting a decision.**
2. **Catalog not yet uploaded** — the 60-model file is ready; 26 prices missing.
3. **Admin password** — still `admin123` unless changed.
4. **Deploy token expires 2026-08-18.** Fix properly by pushing to a private
   GitHub repo and connecting it in Vercel, so deploys need no token.
5. **`excel_filename` on `sources`** is a legacy column, unused since the intake
   redesign. Harmless; drop whenever convenient.
6. Deferred from the original spec: photo capture at scan time, automatic profit
   deduction on returns, period-vs-period dashboard comparisons.

---

## 13. Conventions worth knowing before editing

- **All timestamps are ISO-8601 UTC strings**, not native date types — this
  keeps SQLite and Postgres behaving identically. Dates on expenses are
  `YYYY-MM-DD` local calendar days.
- **Booleans are integers** (0/1) for the same reason.
- **SQL is written once** in a shared dialect: `?` placeholders (rewritten to
  `$n` for Postgres), `ON CONFLICT` upserts, `RETURNING id` for inserts.
- **No SQL lives in pages** — everything goes through `src/lib/{db,scan,metrics,seed}.ts`.
- **Server actions are the only write path.** Financial/config writes begin with
  `requireAdmin()`; batch-intake writes use `requireInventoryWrite()` (admin +
  manager). Money-bearing pages gate display on `canSeeFinance()`; the Finance
  route uses `requireFinanceView()`.
- **The `buyers` table is the Clients feature.** The `BUYER` unit state displays
  as `CLIENT` via `STATE_LABEL` in `ui.tsx`.
- **Tailwind width conflicts:** `inputCls` includes `w-full`; adding `w-32`
  alongside it does *not* reliably win. Use a grid/flex wrapper instead — this
  caused a real layout bug in the expense form.
- Run `npm run build` (typecheck) and `npx eslint src` before every deploy.

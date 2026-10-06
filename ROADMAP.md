# Roadmap

## 144 sold machines earn nothing  `BIGGEST OPEN HOLE`

**129 on 4 Aug, 144 on 6 Aug.** It grows every week, and their money counts
nowhere on the Finance page.

Two causes, and the second is bigger than it first looked:

**1. eBay is not connected at all.** Anything sold there can never match,
because there is nothing to match against. `platform_map` already takes
`platform='ebay'` with no schema change.

**2. A model sells on one listing while its stock is labelled under another.**
No machine can ever match, because the ASIN resolves to a model that has no
machines. Two examples found on 5 Aug:

    EN124S   Pixie aluminium     130 sales   0 machines ever labelled
    BCO430   BCO430 manual wand   89 sales   0 machines until one was moved

This one is **fixable without eBay**, and it is a mapping problem rather than an
integration problem: either the ASIN belongs on the model that holds the stock,
or the stock is being labelled under the wrong model. Both are one-row changes
once the pair is identified.

**The first step is still to split the 144 into those two piles** — the fix for
each is different, and only the eBay half needs an integration.

Related, and the reason this keeps appearing: **one row holds the stock, another
holds the listing.** The Vertuo Up, the CitiZ Platinum and the Rapid Crisp were
all merged for exactly this. See HANDOFF §0 for the check to run before deleting
any catalog row.

**See also LOOSE ENDS §A — "The double scan".** Decided 25 Aug 2026 and the
largest piece of work now open: bind every order to a serial at the packing bench
through Goflow, so nothing ships unmatched and sales break down by platform
against real machines. It is blocked on Goflow listing mapping, which is also
Phase 1 §4 — the same job unlocks both.

## Shipped 6 Oct 2026 — a truck prices what it shipped (v98)

- Truck page **Shipped** tab: every model that left, a price box beside each, and what the truck has made (shipped value less cost).
- **What it cost** is named lines again (load, shipping, duty) with their PDFs, in place of the single corner box.
- A machine sold to a client counts as sold on its truck, not as still here.
- A truck's Returns view shows only that truck's returns.
- The kiosk opens in the last mode and truck it used.
- **Export** on Stock: the inventory as a spreadsheet, a tab per condition.

## Shipped 10 Sep 2026, later — two buttons, and shipping stops being a deduction (v93)

The right side is `$132,216 Deal` and `$13,040 Sales`, and each label is its own
figure rather than a name for a drawer. Every paper — product invoice, shipping
invoice, bill of lading, manifest — is in one picker behind one **Add a file**.
Sales opens **consolidated**, one row per model, with **by date** a click away.
Editing a deal is one form beside its name.

**Shipping is tracked, never deducted.** A deal is product cost plus shipping
cost and a party owns a percentage of that whole, so taking shipping off the
sales as well charged them twice. Measured before removing: freight into every
deal's pool was already 0.00, so no payout moved.

**And the viewer showed manifests at last.** It was redirecting to the storage
bucket, which made the PDF cross-origin, and Chrome will not run its PDF viewer
in a cross-origin iframe. It streams the bytes now, which also keeps the signed
URL out of the browser's address bar and history.

## Shipped 10 Sep 2026 — the deal page's right side, bulldozed (v92)

One card where there were four boxes and a scroll. The document picker is a
dropdown with the sales sheet open; **Files and costs** and **Invoices** are
buttons on the same row that open above the frame; filing a cost now asks **who
pays for it**, and an invoice's freight asks the same question in one line
instead of a checkbox and its own Save button.

The bug underneath it: `dealSales()` read the hand-written `deal_id` on
settlement lines while the deal page read attribution, so the sales sheet stopped
wherever somebody's annotating had stopped — *"on the coffee appliances tab I
only see through invoice number 10"*. Both read attribution now. And the sheet's
price column has a heading at last, to the cent.

Fixed in the same pass: **SQLite was refusing every deal-paperwork type.** v91
rebuilt the table only when the old `kind` CHECK was found, so a database whose
`kind` had already been widened kept a stale narrow `doc_type` CHECK beside the
new wide one, and SQLite requires all of them to pass. The guard now reads every
CHECK list the stored definition carries and rebuilds if any one of them refuses
a value the current definition allows. The rebuild is a real transaction now
too: it claimed to be one and was not, so a failure between `DROP TABLE` and the
`RENAME` would have left no `consignment_files` at all.

## Shipped 2 Sep 2026 — consignment SKU linking

The third attempt at reconciliation, and the first shaped so it can work: a
master model list a person writes, with **both sides linking to it and neither
side linking to the other**. Line-to-line matching needed an identifier the two
sides do not share; automatic name families worked and nobody trusted them
because nobody had chosen the groups.

What landed: `consignment_skus` and `consignment_line_sku` (v73); a model list
under Consignment with add, rename, reorder, retire and CSV import; a link screen
at `/admin/consignment/link/[side]/[id]` with the document PDF beside its lines;
and `/admin/consignment/by-sku` for provided, sold and outstanding per model.
**Nothing counts until a person confirms it**, suggestions come only from an
exact previously-confirmed name, and every deal and settlement already in the
book is linkable today.

The owner's "model standardization" sheet is the list, seeded on boot: 44 models
under his nine headings. Our own deals now pre-select themselves from the model
code printed on each manifest line, so linking an invoice is mostly agreeing.
Their settlements still start empty, which is the honest state until a wording
has been confirmed once.

Still open, and neither is a software problem: **our side does not state pod
counts** ("Box of loose pods" has no number because nobody counted it), and
**replacements and write-offs have nowhere to be recorded**. Both were named in
OWNERS_MANUAL long before this and both still cap how exact the count can be.

## Shipped 2 Sep 2026 — pods apart, the tab redesigned, and payment receipts

**Pods stopped being units.** Every consignment figure comes back twice, units
and capsules, and never as one number. The heading on the model list decides
which a model is. It made the machine count legible again and it left the Vertuo
shortfall visible on **By model** rather than buried inside a total.

**The tab was then redesigned, because the first version of that was decorated
and unreadable.** One figure per pane on a shared baseline, colour reserved for
links, one grey line under each figure, three equal panes across. The rules are
in the doc comment on `src/app/admin/consignment/page.tsx` and apply to anything
added there next.

**A payment now carries both halves of its paperwork.** Their bank confirmation
says the money left; a **Receipt** link on every payment row renders ours saying
it arrived, as a PDF built from the wire row with nothing stored.

**Then the receipts were checked against the bank, and the template was found to
be asserting things the database never held** — "received by wire" on payments
that were not wires, and our own company as the receiver on two that went into
Torch12 Corp's account. Schema v75 gives a payment a method and a deposit
account; the receipt now names neither unless the record does, and refuses to
issue at all without the account.

**Open, and it is data entry rather than software:** the thirteen payments
entered before v75 have neither recorded, so their receipts will not issue until
somebody opens each one with the bank statement to hand. Deliberately not
backfilled.

**Still open and still needing a yes:** an archived receipt frozen at the moment
it was sent, for a dispute. It wants `consignment_files.doc_type` widened plus
`generated` and `archived_at` columns, so it is a schema change.

Captured from the owner's braindump. Ordered by **cost of not fixing it**, not by
how interesting it is to build. This file is the backlog: a fresh session should
read `HANDOFF.md` for the system as it exists, and this for where it's going.

**Status key:** `NOT STARTED` · `IN PROGRESS` · `DONE` · `DEFERRED`

---

# THE PLAN FROM HERE — braindump of 12 Aug 2026

Captured verbatim in intent, ordered by **what unlocks the most**, not by size.
Everything below is either owner-stated or a fact checked against the eBay and
Goflow APIs on the night. Nothing here is invented.

**The shape of it in one line:** the eBay auto-relister is the keystone — it fixes
eBay *and* makes Goflow useful, because once auction orders land in Goflow the
labels and the finances come with them. Almost everything else is waiting behind
it or is a loose end that can be picked up in any order.

---

## PHASE 0 — The eBay auto-relister  `SHIPPED 13 Aug 2026` · **the keystone**

> **Built and live.** 17 slots loaded, the relister runs on a 10-minute schedule
> and acts only inside each slot's hour, machines are reserved the moment an
> auction opens and released if it ends unsold, cancellations come back from
> eBay automatically, and Inventory shows *on auction* and *free to sell* beside
> the shelf count. One slot is switched on while the write path proves itself;
> the other sixteen are off by choice. **See `EBAY_RELISTER.md`.**
>
> Built on the **Trading API** (`RelistItem`), not `createOffer` as planned
> below — relisting reuses the existing listing's photos, title, category and
> policies, where creating an offer from scratch would have meant re-uploading
> photos every night and losing each listing's history.
>
> Still open from this phase: **Goflow does not know about auctions.** It holds no
> stock counts at all, so nothing limits what other channels offer by what is
> actually free. That is the next piece, and it is blocked on Goflow credentials.

<details>
<summary>The original plan, kept for the reasoning</summary>

A tab in our software. It relists the ~25 auction models on a **1-day or 3-day
cycle depending on the model**, and before it relists anything it **asks our own
stock whether another auction may run at all**. No stock, no relist.

Once this works: eBay sells again, and because the orders land in Goflow, **the
label buying and the finances come for free**. That is why it is first.

### What the eBay API allows — checked 12 Aug 2026, not assumed

| Question | Answer |
|---|---|
| Can the modern REST API create auctions? | **Yes.** `createOffer` with `format: AUCTION` |
| Start price / reserve | `pricingSummary.auctionStartPrice`, plus a reserve price |
| Quantity | **Must be 1.** eBay enforces one listing = one machine |
| Duration | Auctions take real durations; only fixed-price is forced to GTC |
| Do we learn about bids? | **Yes** — `BidReceived` fires on every bid |
| Do we learn about the sale? | **Yes** — `AuctionCheckoutComplete` when the winner pays |

**Still to check before building:** whether eBay's own auto-relist (Seller Hub)
covers the relist cycle for us, which would delete a chunk of this work; and the
API rate limits on listing creation at our volume.

### The gate on API access — `BUILT 13 Aug 2026, needs registering`

eBay hands out no production API access until a **marketplace account
deletion/closure endpoint** exists and passes their ownership challenge. Built
and verified at `/api/ebay/notifications`; see `SYSTEM_REFERENCE.md`.

**Three things left, all on the owner's side:**

1. Generate a verification token (32–80 chars, `A-Za-z0-9_-` only) —
   `openssl rand -hex 24` produces a valid one.
2. Set `EBAY_VERIFICATION_TOKEN` and `EBAY_NOTIFICATION_ENDPOINT` in Vercel's
   environment, then redeploy so they exist in production.
3. In the eBay developer portal, register the endpoint
   `https://unlimitedapp.net/api/ebay/notifications` and the same token. eBay
   sends the challenge immediately and validates on the spot.

Order matters: the environment variables must be live **before** registering, or
the challenge arrives at an endpoint that cannot answer it and eBay marks the
validation failed.

### The design decision that matters most

**Reserve the machine when the auction goes LIVE, not when it gets a bid.**

Because eBay forces quantity 1, the machine is committed the moment the auction
opens. Waiting for a bid leaves it sellable on Amazon, Temu or a client pallet
for the whole run of the auction, and a bid can land in the final ten seconds.
If it sold elsewhere first we must cancel an eBay sale, which is a seller defect
and costs us visibility. A bid tells us it will *probably* sell; it does not
change whether it is available, because it already was not.

Cost of doing it right: the machine sits idle for the auction's duration. That is
the real price of auctioning one-of-a-kind stock and there is no way around it.

- Auction ends **unsold** → release it back to stock.
- Auction **cancelled** → release it back to stock.
- Auction **sold** → it follows the normal fulfilment path.

### Put the serial in the eBay SKU

An auction is one physical machine, so make the listing's SKU **be the serial**.
The listing-to-machine link then needs no maintaining and cannot be wrong — it is
the same string. This is the structural answer to the mapping problem that has
been costing us hours.

*Open question:* the auction listing still has to map to a Goflow **product** for
orders and finances to resolve, and a product per serial would explode the
catalog. Likely answer: eBay SKU = serial, mapped to the ordinary `UVG-<model>`
product, with the mapping CSV generated by our software. Needs settling before
building.

### This is where our own API gets born

The relister needs to ask our software about stock, and Goflow needs to be fed
by it too. **Build one API, serve both.** Do not build a private hook for the
relister and a second one for Goflow.

---

</details>

## PHASE 1 — Make Goflow worth having  `NOT STARTED`

Goflow is currently near-useless because there is almost nothing in it to sell.

1. **Temu: list far more items.** Only three to five items are listed today.
   Goflow cannot earn its keep against that.
   **And Temu's orders arrive with no money on them** (checked 25 Aug 2026: 11
   orders in 30 days, $0.00 net sales, against Amazon's $17,832 and eBay's
   $14,409). Real orders, no prices, so Temu is invisible in every profit figure
   Goflow produces. Worth diagnosing before listing more into it.
2. **The second eBay account, buy-it-now only.** Auctions on one account,
   fixed-price on the other. `coffee-export` has had inventory updates switched
   **off** (12 Aug) — it is the auction account now. The buy-it-now account is
   new and keeps normal allocation.
3. **TikTok Shop** — create the account, create the listings.
4. **Review every Goflow listing mapping for eligibility.** Not for accuracy —
   they are largely accurate; 112 of 112 eBay links checked matched their model.
   For **eligibility**: a listing that says *"machine only"*, *"missing parts"*,
   *"needs X"* must not share a pool with a complete machine.
   **Three known bad today**: listings reading `"MACHINE ONLY!"` mapped to
   `UVG-ECAM32070SB`. Fix is a separate product for the incomplete variant.
   *Owner's call, recorded:* multiple listings per condition can all stay up and
   each be fed, since Goflow shares one pool — that is fine, **provided each
   listing is eligible**. Eligibility is the whole review.

---

## PHASE 2 — The cutover  `NOT STARTED`

**This one needs the stores down for a few hours and everything connected at
once.** It is the only step with real downtime, so it happens when the phases
above are proven, not before.

5. **Empty the Amazon store's inventory and run it off our software.** Amazon is
   currently a **disconnected** store in Goflow. Reconnect, zero its own stock,
   let the sync own the numbers.
6. **New York as a second warehouse.** The sync only knows Florida. The moment
   inventory runs off our software, New York's stock cannot be updated — so
   either New York enters our software as a second warehouse (QR codes, scanning,
   the lot, mirrored to a second Goflow warehouse) or it stays entirely outside
   with its own SKUs.
   *Already settled and still true (see GOFLOW.md §4):* **one SKU, one owner**,
   and a listing is supplied by exactly one warehouse. Breaking that makes Goflow
   hold stock against orders New York ships, the reservation never releases, and
   our listings quietly shrink toward zero. That failure is *under-selling* — the
   silent kind.

---

## PHASE 3 — More channels  `NOT STARTED`

7. **JC Penney** — a disconnected store in Goflow already.
8. **Mercado Libre.**

Each new channel multiplies whatever mess exists underneath it. Get one channel
clean end to end first; the second is then a copy rather than a project.

---

# LOOSE ENDS — none of these are channel work, all must not be forgotten

## A. Serial numbers and orders — `THE ONE THAT MAKES THE REST WORTH IT`

**Right now the pairing is a guess, and the owner is right that guessing is
stupid.** If an order never resolves to a serial, the serial system has no point.

- `unit_order_link` already holds the Amazon pairing as an **inference** that a
  later observation can supersede — the correct pattern, already built.
- Client bulk sales got the same treatment on 12 Aug: the **sold-swap** corrects
  a wrong serial the moment anyone scans the machine, and stock cannot move while
  it happens. See `GUARDRAILS.md` §6b.
- **eBay orders have no serial link at all.** With the serial as the auction SKU
  (Phase 0) this solves itself for auctions.
- **Decided, 25 Aug 2026: the truth lives in OUR software, and Goflow is the
  single source of orders.** Goflow does not track serials, so it cannot hold the
  pairing. What it can hold is every order from every channel, which is the half
  we should never build ourselves.

### The double scan — close parity at the bench  `NOT STARTED` · **major**

**The owner's design, and it is the right one:** the packer scans the machine,
then scans the shipping label. Two scans, and the order is bound to a serial at
the moment the box leaves. No order ships unmatched, and every sale can be broken
down by platform because the order carries its channel.

**Why through Goflow and not the channels directly:** five-plus platforms are
coming. Integrating and then maintaining an API per channel, and being broken by
each of them in turn, is not a business we are in. Goflow maintains those
integrations. One connection, every channel. *(Owner, 25 Aug 2026: "I am not
going to integrate an API of every single platform and wait for them to break.")*

**What the API actually supports — checked against the spec, 25 Aug 2026:**

- **Tracking is there.** Every order carries `shipment.boxes[]`, each box with a
  `tracking_number`. Order → tracking is a fact Goflow holds.
- **There is NO tracking filter on `GET /v1/orders`.** You cannot ask "which
  order has this tracking number". The filters are id, order_number, date,
  status, status_updated_at, source, fulfilled_by, store.id, warehouse.id,
  invoice_number, pick_list_number, purchase_order_number, original_order_id and
  tags. So the lookup is **ours**: sync orders in, index tracking locally, resolve
  the scan against our own table. Instant, and it still works when Goflow does
  not.
- **The sync is incremental and cheap.** `status_updated_at` takes `gt`, and the
  endpoint sorts by it, so each pass pulls only what changed. Volume is 150 orders
  in 90 days — about fifty a month. This is not a data problem.
- **There is a push path, and it is better.** `POST /v1/orders/{id}/shipment/boxes`
  ("Pack box") takes a `tracking_number` and the exact lines packed. The scan
  becomes the shipment event rather than something reconciled afterwards, and
  Goflow notifies the channel. Our scanner is then the authority, which is what it
  already is for everything else.

**Two things block it, and the first one blocks everything:**

1. **Nothing is mapped in Goflow.** Every order line comes back with an empty
   `itemNumber` — Goflow receives the orders and does not know which of our
   products they are, only the channel's own SKU string, which is not a key. So
   "does the model match the order" cannot be answered at all yet. **This is the
   first job**, and it is configuration in Goflow rather than code. It is the same
   mapping work Phase 1 §4 already calls for.
2. **Nothing ships through Goflow.** 0 of 150 orders in 90 days reached a shipped
   status, because labels are printed from Amazon. Goflow never hears about the
   shipment, so every `trackingNumbers` is empty. Either shipping moves into
   Goflow — supported: shipping accounts per warehouse, documents, a printer app —
   or we push pack events with the endpoint above. *Owner: "if I have to use
   shipping within GoFlow, that's fine."*

**Order of work:** map the listings → move shipping (or push pack events) → then
the second scan and the `unit_order_link` write. Building the scanner first would
produce links nobody can verify.

**What it settles beyond parity:** sales broken down by platform against real
machines, a model check at the point of packing, and the end of the guessing that
this whole section exists to complain about.

**Note the doctrine this touches.** `AGENTS.md` says serials stop mattering once a
machine ships, and rules out *inferring* which machine a packer picked. Scanning
the label is not inference, it is a record — which is exactly what that section
asks for instead. It also says "this is expected to change." This is that
change, and the section should be revisited when this ships.

## B. Returns

- **eBay returns cannot be processed at all today.** We pull Amazon's returns
  API; there is no eBay equivalent wired up. Every eBay return is currently
  invisible to the system.
- **Keep our own returns flow** — the owner's instinct, and it is right: ours is
  serial-level and Goflow's is not. But look at what Goflow's return system does
  before finalising.

## C. Money

- **Where do expenses live** — ours or Goflow's? Credit-card statements, bills,
  the ordinary run of them. We already hold expenses tied to shipments and client
  sales, so there is an argument for keeping them; Goflow may do it better.
  **Undecided — decide before building either.**
- **Consignment buckets.** `SHIPPED 28 Aug 2026` — schema **v71**. Product names map
  into owner-named buckets; placed minus sold is per bucket, machines subtract and pods
  do not. Replaces line-to-line matching, which never ran once. 1,148 machines held.
  See `HANDOFF.md` for the two things still open.
- **Consignment.** `SHIPPED 27 Aug 2026` — `/admin/consignment`, schema **v70**.
  Outstanding by provider; placements (imported from a Clients lot, or typed and
  uploaded as a manifest); sales reports parsed with a preview and human confirm;
  incoming wires that settle a settlement. Both VIP term regimes are stored per
  placement: the old waterfall (cost back, 20% fee, then 50/50) and the newer
  straight 50/50. Matching is product and quantity, never serial.

  **Still open on it, all deliberate:**
  - Consignment money is **off** the Finance page (`clientRevenueInRange` does
    not read it) until the owner says otherwise.
  - **Freight is recorded and not netted** off any share. Whose cost a brokered
    pickup is has not been decided.
  - **Outgoing wires to providers** are schema-ready with no UI; the first one
    built is incoming.
  - The report parser keys on column headings, so real settlement files may need
    it widened. The preview means a bad parse is visible before anything saves.
  - A later AI pass can sit behind the same confirm UI without changing it.

  **`OPEN — Consignment UX rebuild` (26 Aug 2026 night).** Yehuda cancelled
  Head Developer's redesign and handed the screen to **Claude in Cursor**. The
  tab ships and reconciles correctly; the UI does not. Pain: Seller defaults to
  Dan Heisler (clients list reused as sellers); From Clients vs Manifest is
  unclear; Placement/report/wire wording vs Drive Deal/Settlement/Payment;
  split terms not taught on screen. Direction: real seller entity, Settings →
  Companies with multiple addresses, clients stay clients, simplify ingest UX.
  **File map and hard nos:** `HANDOFF.md` → OPEN + "Where the Consignment tab
  lives". **Do not implement in a docs PR.**
- **EDI** — Goflow has it. Worth understanding what it would let us reach.

## D. The warehouse itself

- **Locations for machines.** There is no location at all today: a machine is
  "somewhere on the floor". Already on this roadmap as P3 and deferred — it stops
  being deferrable as volume grows.
- **What happens on a bulk client sale** — do we scan each machine or not?
  **Partly answered on 12 Aug**: no, you do not scan; the sold-swap corrects the
  serials as machines are handled. Remaining question is whether we ever want a
  deliberate scan-to-pallet flow for exactness at dispatch.

## E. Hardware and integrations

- **Punch clock via API (ADMS)** straight into our software, for employee hours.
  Ties into the existing "hours for people who don't scan" gap.
- **Cameras streaming into the software** — needs API-capable cameras. Separate
  from the Ring research done 12 Aug, which concluded: no live stream can be
  hosted on Vercel, an always-on box or VPS is required.

## F. What should move to Goflow, and what should not

Deliberate review, not drift. **Goflow has a picking section** — maybe picking
belongs there rather than in our software. The rule already written in
`GOFLOW.md` still holds: *we report a physical count, Goflow does the commerce.*
Anything that is commerce is a candidate to move; anything that is a fact about a
physical machine is not.

---

## The honest summary of the order

**Phase 0 alone changes the business.** Everything in Phase 1 is preparation for
Goflow to be worth its subscription. Phase 2 is the risky one and needs the rest
proven. Phase 3 is copies of Phase 1.

Of the loose ends, **A (serials to orders)** is the one that decides whether any
of this was worth building, and **B (eBay returns)** is quietly costing money
every week it is not done.

---

## Design principles the owner set (apply to everything below)

1. **Minimum variance.** New areas (returns especially) must be a *miniature of
   the existing system*, not a parallel one. Same states, same scans, same
   vocabulary. Every extra condition is more code, more training, more confusion.
2. **No manual data entry where a byproduct will do.** Cleaners' hours exist
   because they scan. Anything we add should throw off its data as a side effect
   of work already being done.
3. **Everything is accountable.** A machine stripped for parts is not sellable,
   but it must still land *somewhere* in the books. Nothing evaporates.
4. **The serial is the spine.** One physical machine, one code, forever.

---

## Open work, as of 2 Aug 2026

Tracked in the session task list; restated here because that list does not
survive the conversation.

1. **Accrual / cash slider on Finance.** Today the page is cash-basis — dates are
   when Amazon posted. Accrual (sale date) answers "how is the business
   performing" and is what GAAP requires for a P&L. Both are legitimate and real
   companies keep both. Accrual can use `OrderItems.ItemPrice` by
   `Orders.PurchaseDate`, which is complete with no settlement lag, but fees only
   exist after settlement so they must be marked "settled so far".

2. **Admin station options.** The owner wants to tick stations on himself to see
   each station's screens. `ScannerClient` already holds an `adminStation`
   variable but renders no picker. Safe: `scan/page.tsx` sets
   `verifyOnly = role === "admin" || no stations`, so an admin holding stations
   still cannot move a machine — the safety property is on role, not stations.

3. **Standardise restocking fees per reason.** `return-reasons.ts` already
   classifies fault and flags which reasons qualify (21% of returns, ~$11k/yr
   never charged). Needs an amount per reason. Amazon gives sellers no API to
   charge it, so it stays advice the desk acts on in Seller Central.

4. **UPS delivery dates.** Would let the refund countdown start from real
   delivery instead of first-seen. See the connector defect in HANDOFF §6b.

5. **eBay.** 38 of the original 87 models sell there, not on Amazon; 94 of 176
   fulfilments correctly show no money. Joins through the same `platform_map`.

6. **FedEx export → real shipping per machine.** The last estimate. Amazon's own
   `PostageBilling` covers only the ~45% labelled through them ($79,252).

7. ~~**The 24% "unmapped".**~~ **Done, 2 Aug 2026.** The listings report only
   holds listings that still exist; a SKU deleted since it sold appears nowhere in
   it. `moneyByModel` now reads the SKU→ASIN map from the listings report *and*
   the order history, which remembers every SKU ever sold. 47 of the 50 missing
   SKUs came back — the model breakdown is now 100% attributed. The last 3 sold
   under SKUs whose ASIN we have never listed.

8. **Settlement report syncs 0 rows.** Unresolved, and no longer blocking —
   `ListFinancialEvents` turned out to carry everything needed.

---

## P0.5 — Amazon is mapped, but not yet joined  `IN PROGRESS`

**Done (2026-08-02).** `platform_map` translates Amazon's ASINs into our model
numbers — 60 listings covering **84% of orders and 84% of returns** — and 30
missing products were added to the catalog. Amazon's own data now lands in the
`amazon` schema via Airbyte: 14,421 orders back to Aug 2024, 1,562 returns.

**The vision:** move from a *blind* system that ships boxes into the dark, to a
**mapped** one where every fulfilment carries its order number, every return
knows the sale it came from, and every dollar is Amazon's own figure rather than
ours.

**Done since:** `unit_order_link` (v33) — 82 of 176 fulfilments now carry the
Amazon order they were sold against, in a table beside `units` rather than on it.
Airbyte moved to a 6-hour sync (was 24h), which matters because the refund clock
starts when we first *see* a return.

**Next, in order:**

1. ~~**Join fulfilments to orders.**~~ **DONE** — `unit_order_link`, additive,
   `units` untouched. 82 links; the other 94 fulfilments have no Amazon order to
   claim (eBay / New York) and correctly carry no row.
2. **Returns queue.** Scan the box's tracking label → the machine, its order,
   its price, the reason, and the refund deadline. The refund clock runs from
   first-seen (see caveat below).
3. **Shipping cost per machine — waiting on the FedEx export.** The one figure
   Amazon cannot supply, because the labels are bought on FedEx directly. Amazon
   does know its own postage ($79,252 of `PostageBilling`), but that only covers
   orders labelled through Amazon — about 45%. Once the owner supplies the FedEx
   export, shipping becomes real per machine instead of an average, and "you
   kept" becomes actual profit rather than money after Amazon's cut.

4. **Finances from Amazon.** Price, tax, and promotion read per order line.
   Refunds **negate** the original payment — a separate offsetting entry, never
   an edit to the original. A refund includes tax ($320.99 refunded on a $299.99
   sale), so ignoring that books every return as a loss.
4. **Retire our pricing math.** Day-price inheritance and the fee/net
   calculations go once Amazon's numbers are proven side by side. Not before.
5. **eBay**, into the same `platform_map`. No schema change needed.

**Known caveats:**

- Amazon's four date columns on the returns report arrive **NULL** — Airbyte's
  Postgres destination cannot serialise `DD-MMM-YYYY` and nulls them, and Airbyte
  Cloud offers no field-type override for a pre-built connector. The clock
  therefore runs off `_airbyte_extracted_at` (first seen), accurate to within the
  24-hour sync. Historical rows have no usable return date.
- **The settlement report syncs 0 rows.** Blocks the finance pillar.
- 194 ASINs (16%) are unmapped; 38 of our 87 models sell on eBay, not Amazon, so
  ~145 units will correctly show no Amazon order.

---

## P0 — Returns (the single most expensive gap)

**Why it's first:** 20–30% of shipped product comes back, every day — thousands
of dollars. Right now a return is booked as a **100% loss**, and refund deadlines
force money out the door before we know what we're holding. In reality a returned
unit recovers **50–80%** of its value resold as used, or something as parts. Two
returns can eat the margin on thirty sales, so recovering that money is not a
nice-to-have — it *is* the business model.

### R0. Amazon SP-API — what is actually possible `RESEARCHED 2026-07-30`

Verified against Amazon's live developer docs. **The seller is FBM
(merchant-fulfilled)**, which is the good case: returns arrive at our own dock.

**The finding that shapes the design:** FBA customer returns never reach us —
they go to an Amazon fulfillment centre and come back later as a bulk *removal
order* with no link to any customer order. Being FBM, that whole problem is
avoided.

| Question | Answer |
|---|---|
| Get return requests | `GET_FLAT_FILE_RETURNS_DATA_BY_RETURN_DATE` (Reports API, poll — 60-day window) |
| Tracking number → order ID | **Yes** — same row carries Order ID, RMA and the return-leg Tracking ID |
| Queue populated before the box lands | **Yes** — rows appear at label creation, days ahead |
| Push notification for returns | **No such notification type exists.** Polling only |
| Issue a refund | **Yes** — Feeds API `POST_PAYMENT_ADJUSTMENT_DATA`, full or partial |
| Authorise / deny / close a return | **No API.** Seller Central only, within 24h for manual ones |
| Grade item, restocking fee, damage evidence, SAFE-T | **No API.** Seller Central only |
| Create a replacement | **No API.** It arrives as a normal order; we can ship it, not grant it |

**The binding operational constraint:** roughly **4 calendar days** from the
return delivery scan to process the refund before Amazon auto-refunds — and an
Amazon auto-refund generally forfeits SAFE-T eligibility. So the returns queue
must be a **deadline countdown sorted by what expires next**, not a flat list.
Note also *Refund at First Scan*: on Amazon-issued prepaid labels the buyer is
often refunded at the first carrier scan, before the box arrives.

**Access:** request only the **unrestricted** roles (Inventory and Order
Tracking, Amazon Fulfillment, Pricing) — approval in ~1–3 days. Avoid the
restricted PII roles entirely; they demand an annual penetration test and 30-day
vulnerability scans. **Tracking numbers are explicitly not PII**, so they can be
stored freely. AWS SigV4 is no longer required (LWA only). Registration is via
the Solution Provider Portal and includes an identity check with a **live video
call**.

**Traps to design around:** tracking is blank when Amazon didn't issue the label
(need an RMA fallback — not rare); one tracking number can match several return
rows (disambiguate, never auto-pick); rows mutate retroactively (**upsert, never
append**, and re-pull a trailing window); the sandbox cannot serve returns data
at all; flat-file dates are `DD-MMM-YYYY`; column sets are unstable (**parse by
header name, never index**); an empty report can mean "not ready", not "none".

**Unverified — confirm before relying on:** whether an API-issued refund stops
the 4-day auto-refund clock; whether an API under-refund counts as a
policy-compliant restocking fee (suspect not); the exact 2026 policy dates,
which came from forum/trade press rather than a logged-in policy page.

### R0a. The API connection `BUILT — WAITING ON CREDENTIALS`

`src/lib/amazon.ts` (LWA auth + Reports API) and `src/lib/returns-sync.ts`
(upsert into `return_requests`) are written and unit-tested, with an hourly cron
at `/api/amazon/sync` and a credentials check at `/api/amazon/test`. The parser
is covered by 20 tests including the cases that actually bite: `DD-MMM-YYYY`
dates, blank tracking on returnless refunds, one tracking number covering two
items of an order, shuffled columns and missing columns.

**Blocked only on Solution Provider Portal registration** — identity
verification (including a live video call) plus role approval, which is on the
seller and takes a few days. The moment three env vars are set it starts
pulling; nothing else changes.

### R0b. The processing workflow `AGREED, NOT BUILT`

Recommended build order — **Phase 0 first, deliberately without the API**, since
the sandbox can't serve real returns data and access needs the video-call
verification anyway:

1. **Phase 0** — build the whole workflow against a CSV exported from Seller
   Central: countdown queue, tracking-number match, condition pick, unit
   created, QR label printed. Real workflow, zero Amazon dependency.
2. **Phase 1** — replace the CSV with the hourly report poll. Same screens.
3. **Phase 2** — FBA/removal handling via LPN scanning, only if ever needed.

The processing step **is** the scan: one action creates the unit, logs who did
it, and moves it. The condition picked decides where it lands — good → Cleaned,
needs work → Unprocessed, broken → straight into the disposition routing that
already exists. QR prints after processing, one machine at a time, so ten labels
never get mixed up. Refunded / Not refunded / Replaced is recorded on our side
regardless of what the API can do.

### R1. The matching problem — which buyer's unit is this? `NOT STARTED`

**The problem.** We ship two Theraguns to two different buyers. Both come back;
one is broken. **Nothing in the system says which unit went to which buyer.** All
we know is "fulfilled on Monday." Matching by name/eyeball is not a system.

**The cause.** Fulfilment currently records *that* a unit shipped (state,
`sold_price`, a scan row) but never *who to*. The order lives on
Amazon/eBay/GoFlow; the serial lives here; nothing joins them.

**The fix — bind the serial to the order at pack time.** One extra scan closes
the loop permanently:

    packer scans the ORDER (packing slip / label barcode)
    packer scans the UNIT  (existing fulfil scan)
    -> a permanent bond: serial <-> order <-> buyer <-> marketplace <-> date

Then a return is trivial: **scan the returned unit's QR and the buyer, order,
price and ship date are already known.** No guessing, no name matching. This also
means refunds can be issued against the right order, and per-buyer/per-channel
return rates become real numbers.

Shape of the data: a new `orders` table (marketplace, external order id, buyer,
ordered_at) and `units.order_id`. Additive and nullable — nothing existing breaks.

**Fallbacks, in order:**
1. Unit comes back with its QR sticker → instant match. (Most cases: we ship with
   our stickers on.)
2. Sticker destroyed/missing → look up open returns for that model from the
   marketplace/GoFlow, operator picks the order.
3. Unit predates the system entirely (sold months ago) → treat as new intake:
   give it a catalog entry + fresh QR, log it as a return with no origin order.

**Open questions:** Does the packing slip carry a scannable order barcode today?
Does GoFlow expose shipments so we can ingest the binding automatically instead of
scanning? (See P2.)

### R2. Returns economics — a return is not a 100% loss `NOT STARTED`

**Today:** a return takes the full sale price back off revenue. That is the
worst-case assumption and it is wrong most of the time.

**Wanted:** track **recovery** against each return.

    refund out        -$200   (what the buyer got back)
    recovery in       +$140   (resold used on eBay)
    ------------------------
    real loss          -$60

Recovery routes: resold as used · sold for parts · warranty claim honoured ·
returned to sellable stock (recovery = full value). Finance should show
**refunds, recovered, and net loss** — not just refunds. That number is the whole
justification for the returns operation.

### R3. The returns flow itself — full circle, minimum variance `NOT STARTED`

A returned unit **re-enters the top of the existing funnel** and runs the normal
states. No special condition ladder, no parallel vocabulary.

    return arrives -> scan QR -> back to UNPROCESSED -> normal flow -> sellable again

The returns *rail* already exists in the system (`track='returns'`, a returns
station). This work is mostly about wiring the front of it (arrival, matching,
disposition) and the back of it (recovery, relisting), **not** inventing new
states.

**Disposition after assessment** — the fork every returned unit takes:
- **Good** → back into normal sellable stock for that model.
- **Used but working** → relist as used (see R5).
- **Broken, cheap** → parts (P1) or trash with a reason.
- **Broken, expensive** → warranty queue (P1).

### R4. Specialist / niche items `NOT STARTED`

A returned DJI Mini 3, Sonos Amp ($900) or Theragun **cannot** be thrown onto the
Vertuo pile — nobody on the floor can test them. These need a **specialist
assignee**, and the system should route them there rather than letting them
disappear into a coffee-machine queue.

Likely shape: flag a model (or a return) as *specialist*, and route it to a named
person's queue. Physically this pairs with a **walled-off returns area** in the
warehouse.

### R5. Photos + relist SKU `NOT STARTED`

Damaged/odd items can't be one-click relisted — they need **photos** taken in
house, attached to the unit.

**Critical:** when a returned unit is relisted (eBay etc.), the listing's **SKU
must carry our serial**, so that when it sells we know exactly which physical unit
left the building. Same principle as R1 — the serial is the spine — applied to the
resale side.

---

## P0 — Get the code off this Mac (private cloud git) `DONE`

Was the single largest existential risk: the database had three backups, the
**code had one location — this Mac**.

**Done:** private GitHub repo **`yudatheboss/unlimitedapptheapp`** holds all
history (verified `PRIVATE`; no `.env`, secrets, `data/` or `node_modules` in it —
secrets remain only in local `.env.local`). The repo is **connected to Vercel**,
production branch `main`, so **`git push` deploys automatically** and the expiring
deploy token (2026-08-18) is no longer a dependency.

Remaining nice-to-have: mirror `~/UnlimitedAppBackups` (the DB dumps) to
iCloud/Dropbox so the *data* backups are also off-machine.

---

## P1 — How we run Claude (working practices) `PARTIALLY IN PLACE`

Goal: the *best* work with the most context, not the fastest. What's already true
and what's missing:

- **Docs as long-term memory** ✅ — `OWNERS_MANUAL` / `SYSTEM_REFERENCE` /
  `HANDOFF` / `BUILD_LOG` / this file are the durable state. A fresh session reads
  them and is current. **Chat is short-term memory; files are permanent.**
- **Docs kept current as part of the work, not after it** — treat "update the
  docs" as part of finishing a feature, the same as deploying it. Consider a
  standing project instruction so it happens by default rather than on request.
- **One feature = one focused session** — start fresh per feature so each begins
  with a full, sharp context window; the docs carry the continuity.
- **Agents / parallel work** — useful for wide, independent research or sweeps
  (e.g. reading a large API's docs). Worth using deliberately, not by default.
- **Project instructions** (`AGENTS.md` / `CLAUDE.md`) — the place to encode
  standing rules so every session inherits them (e.g. the hard rules already in
  force: never test against production data, back up before any write, delete only
  exactly what was named).

**Open:** which standing rules to promote into project instructions, and whether
doc-updating should be automatic on every change or batched per session.

---

## P0 — QR-code and assess the existing ~3,000 units `IN PROGRESS (manual)`

Manual floor work; the software side (batches, bulk label printing, 250-per-page
caps, ZPL export) already exists. **Nothing to build unless the volume exposes a
bottleneck.** Until this is done the inventory picture is incomplete, which is why
it sits at P0 despite needing no engineering.

*If it drags:* consider a fast-entry mode for assessing many units at once.

---

## P1 — Warranty claims `ROUTING DONE · CLAIM TRACKING NOT STARTED`

**Done:** every La Specialista / Maestro pulled from stock now files itself into
the **Warranty** pile automatically — the technician just marks it broken. The
pile is visible on Inventory ▸ Pulled from stock, broken down by model, and is
excluded from losses because it is a pending asset, not a write-off.

**Answered:** warranty is a `disposition` on a pulled unit, not a unit state.
The unit keeps its serial and its whole scan history, and the disposition
survives even if the machine is later sold — so nothing is lost by not making it
a state.

**Still to build:** an export of pending claims for whoever phones the
manufacturer, and somewhere to record the outcome (replaced / credited /
refused), which feeds R2's recovery number. The *calling* is outsourced labour,
not software.

---

## P1 — Strip for parts `DONE`

The technician — **testers only**; cleaners are blocked at the scanner — picks
**For parts** and the machine lands in its own pile, keeping its serial and its
full history. It shows on Inventory ▸ Pulled from stock with a count and value
per model, so it is accounted for rather than a black hole, and it is excluded
from losses because it is not a write-off.

**Answered:** it keeps its serial and appears in a parts bucket, as recommended.
It is deliberately **not sellable to clients** — those machines exist so the
technician can build complete units out of them.

---

## P1 — Hours for people who don't scan (the manager) `NOT STARTED`

The manager's scanner is verify-only, so he generates no scans and therefore **no
hours**. Manual clock-in is explicitly rejected (principle 2).

**Approach:** derive hours from activity the person already generates — verify
lookups and admin page activity — recorded as lightweight **activity events in
their own table**, never as `scans` rows (so production metrics, leaderboards and
pay-per-machine stay untouched). Hours = first to last activity of the day, the
same rule cleaners already use.

**Open:** is admin-page activity enough signal, or does the manager do enough
verify-scanning on the floor to carry it alone?

---

## P2 — Finance: GoFlow (or equivalent) integration `RESEARCH NEEDED`

**The split the owner wants:**

    THIS system:  intake -> refurb -> ready to ship
    GoFlow:       ready to ship -> shipped -> money in the bank -> finance reports

Building marketplace finance (Amazon/eBay fees, settlements, payouts) from scratch
is deep and largely solved by existing tools. The intent is to **connect via API**
rather than rebuild it — and possibly to solve R1's order binding at the same time
if GoFlow exposes shipments and returns.

**Not committed to GoFlow.** Next step is research, not building: read the API
docs, confirm whether it exposes (a) orders/shipments per SKU or serial, (b)
returns with the originating order, (c) settlement/fee data. Then decide.

---

## P3 — Warehouse zones / locations `DEFERRED`

Knowing *where* a machine physically sits. Explicitly parked by the owner — not
now.

---

## Suggested build order

0. ~~Private GitHub repo~~ — **DONE.**
1. **R1 order binding** — everything in returns depends on knowing whose unit it
   is, and it's cheap: one table, one column, one extra scan at pack time.
2. **R3 returns flow + R2 recovery** — the money. Turns returns from pure loss
   into a recovery operation with a number attached.
3. **R4 specialist routing + R5 photos/relist SKU** — makes the returns desk
   actually workable for niche and damaged goods.
4. **P1 warranty + parts** — stops throwing away real value; both are small once
   the disposition fork in R3 exists.
5. **P1 manager hours** — self-contained, no dependencies; can slot in anywhere.
6. **P2 GoFlow research** — do the reading before committing to a direction.

---

## Goflow — notes before we build anything  `NOT STARTED`

Researched 3 Aug 2026 against Goflow's own API spec and docs. Nothing built yet.

**What works.** `POST /v1/inventory/adjustments` accepts inventory levels, so we
can send a count per model and Goflow lists it on Amazon and eBay. Their docs say
outright: *"You may want to create adjustment automatically through the API."*
Goflow pushes to channels every 15 minutes and drops the count itself when
something sells — *"When a sale is made on one store, reducing the available
inventory, Goflow promptly updates the inventory availability on all other
stores."* We push; Goflow never pulls.

**Confirm with Goflow before writing code:**

1. Is the adjustment quantity an **absolute on-hand count or a delta**? The
   public spec does not say. A delta that gets retried sends stock twice.
2. Do they have **webhooks**? None appear anywhere in the API spec. If there are
   none we have to poll `GET /v1/orders`.

**Two things that will bite:**

- **No serial tracking.** Goflow counts SKU x warehouse. It can never say *which*
  machine sold — only "one ECP3220 Refurbished". Serial/lot tracking has sat on
  their roadmap marked "planned" since **November 2021**. Treat it as not coming.
  Pairing a serial to a Goflow order is the same guess `order-linking.ts` already
  makes for Amazon.
- **Shipments have to be sent back.** Goflow reserves stock for open orders. For
  orders fulfilled outside it: *"If you use an external system integrated through
  the Goflow API, use the API to return shipments."* If a FULFILLED scan never
  reaches Goflow the order stays open forever, the reservation never releases,
  and our available count bleeds down.

**Shape if we do it.** Ours owns what physically exists (serials, states);
Goflow owns listings and orders. Push counts per model+grade one way, poll orders
the other, never let Goflow write to `units`. Set Goflow's **safety level** — it
sends zero to the channel at a floor and overrides the minimum threshold — as the
guard against our counts being briefly wrong.

**Cadence problem.** Goflow refreshes every 15 minutes. `vercel.json` has two
crons, both daily, which is the Hobby limit. A useful push needs a paid plan or
an outside scheduler. Price it before committing.

---

## Shipments as a first-class view  `GROUNDWORK DONE, PAGES TO BUILD`

Decided 3 Aug 2026 with the owner. The library and schema are committed; the two
pages are not built.

**What a shipment is.** A lens plus one fact. The machines are already in
inventory — a shipment reads the ones carrying its tag, it does not copy or move
anything. The only thing it *owns* is its cost, and that is ordinary expenses
tagged to it via `expenses.shipment_id` (v37), with invoices attached exactly as
any expense's are. One home for money, so a truck's cost cannot disagree with the
finance page.

**Done already:** `SCHEMA_VERSION` 37 adds `expenses.shipment_id`;
`src/lib/shipments.ts` has `shipmentStandings()` and `shipmentModels()`, reading
cost, earned (real, from the order links) and still-on-the-floor (projected from
that model's real Amazon sales in the last 90 days).

**To build:**

1. `/admin/shipments` — one row per truck: paid, machines, sold, still here,
   standing (earned + still-here − paid), green or red.
2. `/admin/shipments/[id]` — standing, then what it cost (expense lines with
   invoices, and an add-cost form), then where the machines are (model x state),
   then what it earned per model.
3. Both pages `requireAdmin`.
4. The **Shipment** card disappears from intake for non-admins, and the server
   rejects `kind='shipment'` from a non-admin so the hidden card is not the only
   guard.

**Two rules the owner settled:**

- **A scrapped machine is not a loss against its truck.** It simply stops being
  profit — no earned, no projected, and *not* subtracted again. The load already
  paid for it once in the cost; charging it twice would double-count. The scrap
  count is still shown, so a truck that arrived half-broken is visible.
- **Only admins touch shipments at all** — not creating one, not adding to one.
  If a truck lands while the owner is away it goes in as existing stock and gets
  retagged later.

---

## One upload still posts through a server action  `KNOWN BUG`

Found 3 Aug 2026 while fixing the truck invoice. Vercel caps a serverless request
body at **4.5MB** — the platform's ceiling, which `serverActions.bodySizeLimit`
cannot lift — so any file bigger than that never reaches our code and the page
dies with a **413** and no message.

The fix each time is the same: sign, upload direct from the browser, post only
the path. Done for the truck's invoice (`CostBox.tsx`) and, on 4 Aug 2026, for
the expense invoice on Finance (`ExpenseFiler.tsx`) — which also gained
multi-page upload, since a paper invoice is rarely one sheet.

**Still on the old shape:** `src/app/admin/catalog/CatalogUpload.tsx`, the
catalog sheet. Lower risk — a spreadsheet of a few thousand rows is well under
the cap, and it is uploaded by an admin once in a while rather than daily — but
it will fail the same way on a large enough file, and the failure looks like a
crash rather than an error.

---

## Watch the self-correction rate  `REVIEW — set 4 Aug 2026`

A worker may now correct **his own** stop: if a machine is standing where he put
it and nobody has touched it since, trashing it rewrites that scan row instead of
adding a second one. It exists because a mis-scan is an ordinary mistake — a
tester marks a machine tested, then finds the fault.

**It should be rare.** If it is common, the cause is not clumsiness, it is
something else: a confusing scanner, a station scanning before testing, or
someone gaming per-machine pay by logging a test and undoing it. Check it:

```sql
-- corrections: a trash scan whose row started life as another stop
SELECT e.name, COUNT(*) AS corrections,
       COUNT(*) FILTER (WHERE s.from_state = 'UNPROCESSED') AS from_unprocessed
  FROM scans s JOIN employees e ON e.id = s.employee_id
 WHERE s.to_state = 'TRASH' AND s.scanned_at >= now() - interval '30 days'
 GROUP BY 1 ORDER BY 2 DESC;
```

A correction is invisible by design — the rewritten row looks like an ordinary
one — so this cannot be measured directly from the row. Compare instead: the
count of trash scans whose `from_state` is `UNPROCESSED` against how many
machines a tester actually handled. A tester whose trash scans are nearly all
`UNPROCESSED → TRASH` is either correcting constantly or scrapping without
testing, and both are worth asking about.

**If it turns out to be abused**, the fix is not to remove it but to record it:
keep the original row and mark it superseded, the way `unit_order_link` already
does. That was deliberately not done now because the owner asked for the history
to read as one stop.

---

## Should a returns worker be able to scan machines that never came back?  `DECISION`

Found 4 Aug 2026 while testing the trash guardrails. The track guard is
one-directional and always has been (`scan.ts`, unchanged since 28 Jul):

- A **returns-track** machine scanned by tester/cleaner/fulfiller → refused.
- A **main-track** machine scanned by the **returns** worker → **allowed**.

`SYSTEM_REFERENCE` claimed both directions were refused; the doc was wrong and
has been corrected to match the code.

The code's reasoning is sound — a returns worker's station covers the whole
journey, so every transition he can make is one some other station could make
too, and nothing illegal gets through. But it does mean the returns bench can
test, clean and pack ordinary stock that never came back, and that is a floor
decision the owner has not been asked about.

**No code change without that decision.** If the answer is "no", the guard
becomes `unit.track !== stationTrack` in both directions, which is a two-line
change and needs its own truth-table update.


---

## Technicians should hold model families, not one flat "tester" role  `DESIGN`

Raised 4 Aug 2026, deliberately not built.

Today "tester" is a single role: **any technician may scrap any model.** In
practice only Domingo touches Magnificas and Specialistas and jancinto never
does — but nothing enforces it, and one of those machines scrapped by the wrong
person lands in the bin instead of on the buyer's pallet, which is real money
gone silently.

The narrow fix — naming a person against a model family — was considered and
rejected. It encodes one man into the schema and will be wrong the day he
changes job.

**The right shape:** technicians hold **model families the way they already hold
stations.** A "Magnifica technician" and a general technician are different jobs
with different judgement behind them, and the system should say so. Models
assigned to people, checked exactly as stations are checked now.

Until then the risk is carried knowingly: every saveable machine ever scrapped —
all 30 — was scrapped by Domingo. Recorded in `GUARDRAILS.md` §3 so it is not
rediscovered as a surprise.


---

## VIP charges a dollar a unit, and the model cannot say so  `FOUND 10 Sep 2026`

Chasing *"why is VIP 52% on PSUDO?"* turned up something worth its own entry.

Every settlement line VIP has priced itself — eight of them, across Coffee
Appliances, PSUDO and VIP PODS, **all dated 24 August 2026** — returns exactly
one dollar per unit less than half the gross:

    Braun BrewSense        1 unit      gap $1.00     $1.00/unit
    Vertuo Next          198 units     gap $198.00   $1.00/unit
    La Specialista         6 units     gap $6.00     $1.00/unit
    Nespresso 12ct        12 units     gap $12.00    $1.00/unit
    Dedica                 3 units     gap $3.00     $1.00/unit
    Classic Espresso       3 units     gap $3.00     $1.00/unit
    PSUDO Shoes          465 units     gap $465.00   $1.00/unit
    Vertuo pods 10CT      67 units     gap $67.00    $1.00/unit
    ─────────────────────────────────────────────────────────
                         755 units     gap $755.00   $1.00/unit

That is a **per-item fee taken before the split**, not a short payment, and the
first reading of it as VIP keeping more than their stake was wrong.

**The model has nowhere to put it.** `consignment_placements.platform_fee_pct`
is a percentage of gross; this is a rate per unit. So it cannot be expressed,
and it surfaces instead as the seller appearing to take 51.9% of a 50% deal.

**What to decide.** A `platform_fee_per_unit` column beside the percentage would
let a deal state the charge, and then the split arithmetic could take it off the
top openly instead of it arriving as an unexplained bulge in the seller's share.
That is a money-logic change and wants the usual before-and-after measurement.

**Worth confirming with VIP first**, because everything here is inferred from
eight lines on one date. If the fee is real and agreed, it should be written on
the deal. If it is not, it is $755.

## The consignment page is the deals, and a deal is two bars per model  `SHIPPED 10 Sep 2026`

Owner's vision, stated 10 Sep 2026, and built the same day. What follows is the
design as it was recorded; the differences between it and what shipped are noted
inline. **The four columns did not change at all — they moved to
`/admin/consignment/records` and every upload still goes through them.**

**Settled while building:** the sort is a control rather than a chosen order
(*"there should obviously be a filter as to which bar chart, sort by gap,
quantity, sold"*); bars measure units with the money underneath; pods get their
own section because packs and capsules are not the same unit; goods no model
names yet are stated under the chart rather than drawn as a bar; and a model
sold with no invoice behind it says so rather than reading "0 still out".

**Not yet built from this note:** clicking a bar to filter down to the exact
settlement or invoice lines behind it (the bars link to the settlements sheet
for now), a page per person, and payments shown per deal.

> "I had a vision for what the consignment page should look like. It's very
> simple. The only real thing you need to see on that page is the deals."

### What stays exactly as it is

The four columns on `/admin/consignment` — deals, settlements, payments in,
payments out — **are not going anywhere.**

> "The four columns that we have currently are obviously very important because
> that data needs to be there no matter what. We can backtrack everything, and
> it's also proof of everything. So that's extremely important."

Every invoice and every settlement stays saved, whole, and reachable. This is a
change to what the front page *leads with*, not to what the system keeps. The
columns become the record you go to when you need to prove something; they stop
being the first thing somebody has to read to find out how a deal is doing.

**Open: where they live afterwards.** A tab, a second page, a link off each
deal, or all three. Not decided.

### What the consignment page becomes

Deals. That is the whole page.

> "When you click the consignment page, you only see the deals."

Nothing else competing for the top of the screen. A deal is the unit that
answers the question people actually arrive with, which is how a partnership is
doing, and every other figure on that page today is a step on the way to it.

### What a deal page shows

Three things, in this order down the page:

1. **Who owns it.** The pie chart, which already exists.
2. **A horizontal bar chart across the middle: every model provided against
   every model sold, in pairs.**

   > "A horizontal bar chart of every model provided and every model sold on
   > that deal. I'm thinking pairs of two. So, for example, DJI Mini 3
   > provided, DJI Mini 3 sold. You get what I'm saying?"

   One pair per model. The provided bar and the sold bar sit next to each other
   so the gap between them is the thing you see first, because that gap is the
   question: what went out and has not come back as money.
3. **The owners, clickable.** Each one leads to that person's page.

And every bar is a way in to the paperwork behind it:

> "Obviously, we can click on any one of those to see the exact data from the
> settlements or the invoices or whatever."

So a bar is a filter, not a picture. Click the sold bar on a model and you get
the settlement lines that make it up; click the provided bar and you get the
invoice lines.

### Why this is a lens, not a new thing

Per `AGENTS.md`, the first question is which existing thing this is a view of,
and the answer is clean: **the bars are `consignment_line_sku` grouped by model,
split by side, filtered to one deal.** That is what `settlementBySku` and
`dealBook` already compute. No new table, no stored chart, no second count that
could disagree with the columns it replaces on screen.

That matters more than it sounds: the whole point of keeping the four columns is
that they are the proof. A chart that stored its own numbers would be a second
answer to the same question, and the day the two disagreed nobody could say
which was right.

### Questions to settle before building

None of these are blockers; all of them change what gets drawn.

- **Pods and machines do not share a unit.** VIP PODS is 6,498 capsules provided
  against 14,424 sold, and both numbers are correct — the sold side counts
  capsules out of packs that were counted as packs. Two bars of wildly different
  length that are both right need either separate scales, a note, or a separate
  section for pods.
- **A model only appears once somebody confirms its link.** 52 of 107 placement
  lines still have no cost and some lines have no model at all. Does the chart
  show an "not linked yet" bar so the missing goods are visible, or does it show
  only what is known and say how much it is leaving out?
- **Quantity or money on the bars?** Units answer "what is still out there";
  dollars answer "what is this worth". Probably quantity, with money on hover or
  underneath, but that is his call.
- **Sort order of the pairs.** Biggest gap first would put the problems at the
  top, which is probably the useful answer, but alphabetical is what a person
  scanning for one model wants.
- **A deal with no invoice** has sold bars and no provided bars, and should read
  as a known state rather than an empty chart. **No deal is in that state
  today** — PSUDO has invoice #13 (9,000 shoes at $1.50, 24 Aug), FANATICS and
  VIP PODS both hold lines that name them directly, and Coffee Appliances has
  twelve invoices. It is worth designing for because the code deliberately
  allows it: `Attribution.placementId` is nullable so a settlement can arrive
  before the paperwork for the goods, which is the ordinary order of events with
  a new supplier.
- **Returns.** A settlement return is a negative on the sold side. Whether that
  shortens the sold bar or draws its own mark is a design question.

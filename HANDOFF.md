# Handoff — Unlimited Appliances Inventory System

**Live: https://unlimitedapp.net** · Next.js 16 · Supabase Postgres · Vercel Hobby

Read this first, then the docs in §8. It is the whole system in one page.

| | |
|---|---|
| Hosting | Vercel — team `judalapidus-gmailcoms-projects`, project `unlimited-appliances`, **Hobby** |
| Database | Supabase Postgres — ref `aptndtjesdiaezxzeync`, us-east-1 |
| Domain | unlimitedapp.net (Dynadot → Vercel nameservers) |
| Timezone | **America/New_York** for every date, hour, and day boundary. Timestamps are stored UTC; display/grouping convert to ET explicitly (`src/lib/format.ts`). Never store local time. |
| Source code | **private GitHub repo** `yudatheboss/unlimitedapptheapp` (+ this Mac, + `~/UnlimitedAppBackups/unlimitedapp-code.bundle`) |
| Deploy | **`git push`** — the repo is connected to Vercel, so every push to `main` deploys itself. (Manual fallback: `npx vercel deploy --prod --token <VERCEL_TOKEN>`.) |

---

## A truck prices what it shipped (v98, 6 Oct 2026)

A truck page has **Overview** and **Shipped** tabs. Overview carries *What it
cost* as named lines with their PDFs (load, shipping, duty). Shipped lists every
model that left with a price box that saves itself as you type, and adds up live: items, got, paid, made.
Prices are in `shipment_prices`, read only through `truckMoney()`. A machine
sold to a client now counts as sold on its truck. The kiosk remembers its last
mode and truck.

## A paused database no longer strands the site (30 Sep 2026)

If Supabase is ever paused or restarted, the site now reconnects on the first
request after it is back. Before this fix a warm server kept the failure and the
site stayed down until a redeploy. See LESSONS.md.

## eBay listings can sell uncleaned stock, per listing (v97, 28 Sep 2026)

A used listing's Settings has *Keep going when cleaned ones run out*. Ticked,
the runner lists cleaned machines first, then tested, then untested, and stops
only when none of the model is left in Groveland. Default is off. Also: 44 of
the last 88 eBay listings were copies made outside the app with nothing
reserved; whatever made them should stay off. Relister slots 22 to 35 were
added on 28 Sep to replace them.

## Cash payments get receipts (23 Sep 2026)

An account with an entity and no bank means cash that company holds. Choose it
on the payment and the receipt reads "received in cash by". Payment #15
($6,500 cash, 22 Sep) is waiting on the owner to say which company took the
cash. Details in `GUARDRAILS.md` under the receipt rule.

## A deal's headline was short by the seller's stated cut (10 Sep 2026)

*"PSUDO says $20,269 when it should be more."* It should have said **$24,753**,
and the card was arguing with itself: the party rows added to $24,753.31 under a
headline of $20,269.16, and the money column made it a third figure, $11,911.66.

**Two causes, both now fixed and both guarded.**

`dealBook` pays a seller three things — their share of the pool, their share of
what the settlements stated, and `statedSellerCut`, the part of a stated line the
counterparty kept before the money reached us. The reported `pool` counted the
first two. So **every deal with a supplier figure on any settlement** handed out
more than it claimed:

| deal | was | is |
|---|---|---|
| Coffee Appliances | 136,724.12 | 142,215.01 |
| PSUDO | 20,269.16 | 24,753.31 |
| VIP PODS | 12,874.72 | 13,361.72 |

**No payout moved.** The fix touches the reported field only; shares are still
distributed from the pool alone.

The money column was subtracting `VIPLiquidations kept` and then listing
VIPLiquidations in the pie getting the same money, and adding `Cost back`, which
is already inside the sale. It is now **what sold, less refunds, less the
platform's fee** — equal to the headline and the rows on every live deal.

**`npm run check:consignment` now asserts both invariants over every deal in the
book**, not a fixture. This bug hid on the deals nobody happened to open.

**Open, not fixed:** production reports `schema_version = 86` while its columns
are at 93. The migrations ran; the marker did not advance, so the whole pass
re-runs on every cold start. Everything in it is idempotent, so nothing is wrong
today, but the guard cannot tell a finished pass from a failed one. Needs the
deployment's logs to pin down.

---

## Consignment opens on the deals (10 Sep 2026)

`/admin/consignment` **is the deals.** Cards with the money, the pie, who owns
what, sent and sold. Nothing else competes for the top of the screen.

The four columns — invoices, settlements, payments in, paid out — moved whole to
**`/admin/consignment/records`**, linked under the deals. Nothing about them
changed: every upload still goes through them and they are still the proof of
everything. `/admin/consignment/deals` redirects to the front page.

**Opening a deal shows provided against sold, model by model.** Two bars per
model on one scale, sorted by what is still out, with Provided / Sold / A–Z as
alternatives. It replaces a single percentage across the deal that could not be
right: Coffee Appliances reads 2,943 of 4,111 sold, while three of its models
have sold three units between them out of 233.

Pods sit in their own section, because packs go out and capsules come back and
the two bars are not comparable. Goods no model names yet are stated under the
chart, not drawn. A model sold with no invoice behind it says so.

Both sides come from where every other figure comes from — provided from the
confirmed placed links, sold from `attribute()` — so a bar cannot disagree with
the Sold figure above it. Verified against all four live deals.

---

## The deal page's right side: two buttons (v93, 10 Sep 2026)

`/admin/consignment/deals/[id]` is **one card with two buttons, and each button
is a number.**

| button | what it holds |
|---|---|
| **$132,216 · Deal** | product cost and shipping cost, the filed total beside each, every paper in one picker, and **Add a file** |
| **$13,040 · Sales** | **Consolidated** (one row per model, opens by default) or **By date** (settlement by settlement) |

The names used to be *Files and costs* and *Invoices*. Owner: *"the name is just
confusing and stupid. It doesn't fucking do anything for me"* and *"the invoices
button, I don't know what the fuck that does."* He was right twice — the first
named a drawer instead of a thing, and the second was deal *editing* sitting
inside a document viewer. **The label is the figure now**, and editing moved to
**Edit deal** beside the heading, which holds the name, the two costs, and which
invoices the deal covers.

**Every paper is in one picker**, because he worked out mid-sentence that they
are one kind of thing: *"the manifest and the invoices and the product documents
are the same thing. So that should be in one file."* Product invoice, shipping
invoice, bill of lading, manifest, other — one **Add a file** control, one
dropdown, and a new upload attaches to the deal rather than to an invoice.

### Shipping is tracked, never deducted

Owner: *"It doesn't really matter who paid for the shipping, because it's
factored into the deal size. It's not about who paid for shipping. It's about
who owns what percent of the deal size."*

So **a deal is product cost plus shipping cost**, and a party on 40% owns 40% of
that whole. Nothing is taken off what the sales divide. The old per-invoice
freight box and its shared checkbox are gone from every screen; the columns stay
in the database, unread. Measured first: one invoice in the book had freight and
its switch was off, so no payout moves by a cent.

**Both costs are typed, not summed.** He knows the deal is a hundred thousand the
day it is agreed; the paperwork arrives over the following weeks. What the filed
papers come to prints beside the stated figure in grey, so a gap is visible
without an alarm about the ordinary state of a new deal.

### The viewer went blank on manifests, and this is why

*"When I choose the manifests, nothing actually, I can't see anything."*

`/api/consignment-files/[id]` redirected to the storage bucket. That made the
document **cross-origin to the page framing it, and Chrome will not run its PDF
viewer in a cross-origin iframe** — the request succeeded, the redirect was
followed, and the frame stayed white with no error anywhere. It streams the
bytes now. Three things fall out of it: the signed URL never reaches the browser
(it was in the address bar, history and referrers), there is no five-minute
expiry to trip over, and `Content-Disposition: inline` is stated rather than
guessed.

---

## Refunded units come off the provided side (v85, 7 Sep 2026)

Settlement page → **Refunded units**: pick the model and type how many came back.
Stored as a **negative `consignment_placement_lines` row** on the invoice that
supplied it, same model, linked and confirmed, with `from_report_id` naming the
settlement. Repeatable — add a line per model per settlement, as many as there
are refunds.

**Units only. No money moves.** Owner, 7 Sep 2026: *"I'm not trying to deduct the
money from the refund, because that money was never sent in a wire — it was
deducted before we received it, so the money is not a variable."* The settlement
already states its own net payout and the books already agree with it. What was
wrong is the count: *"how did 50% of my items disappear? They did not
disappear."* A machine that came back defective is not stock sitting with the
seller, so it stops being counted as provided.

**Why negative rather than a returns table:** placed quantity is summed in eight
places (units, pods, open lines, cost, FIFO supply) and all eight are a SUM, so
one negative row deducts everywhere at once. A table would need the subtraction
repeated in each.

Draws oldest invoice first and **spreads across several** when no single one has
enough. Refuses rather than half-doing it. Both writes are in one transaction.
Undo deletes **one** row by its own id, never everything the settlement raised.

Refuses more than is net out on that line. Undo from the settlement only.


## The invoice page is one list (6 Sep 2026)

`/admin/consignment/link/placed/<id>` — the PDF on the left, one list of lines on
the right. No duplicate table above it. **+ Add a line** in the pane header
(`AddLineButton`). A confirmed row collapses to model · units · deal with one
**Edit**; the model select, deal select, units box and *Not goods* all live
inside that open state. No bulk confirm.


## Consignment pages cleaned up (6 Sep 2026)

- **Invoices sort by id** (upload order), not `placed_on`.
- **A confirmed link collapses** to model · units · deal with one Edit button.
- **No invoice-level deal** — `COALESCE(l.deal_id, p.deal_id)` means the line is
  the only place it is said.
- **No bulk "assign every unassigned line"** on settlements.
- **No line items on the deal page.**
- Add-a-line folds behind a button; the "What this invoice covers" caption is
  gone; PDFs open `#view=FitH&navpanes=0`.
- **Partner = read-only** on all of it, via existing `canWrite`/`canSeeFinance`.


## Invoice lines: model list only, no returns (6 Sep 2026)

- **The item is a dropdown of `consignment_skus`, never typed.** Choosing it
  writes the line *and* the confirmed `consignment_line_sku` row, so the badge
  goes straight to `1/1` instead of `0/1`. Active models only.
- **No returns on the invoice side.** An invoice is what left the building.
  Deductions live on the settlement as `consignment_refund_lines`.

`PlacedLines` takes a `skus` prop and renders on the linking screen, the invoice
page and the deal page.


## The Invoices column opens the LINKING screen (6 Sep 2026)

`const to = linkHref?.(d) ?? recordHref?.(d)` in `consignment/page.tsx` — the
Invoices column supplies both and `linkHref` wins, so clicking an invoice lands
on `/admin/consignment/link/placed/<id>`, not on the invoice page. The `0/0`
beside the row is that screen's confirmed-of-total badge.

`PlacedLines` therefore renders on **three** pages: the linking screen (the one
the column actually opens), the invoice page, and the deal page. Adding it to
only the first two cost four rounds of "it's shipped" against "it's not there".

**When a control is reported missing, establish the URL first** — by reading the
link that leads there, not by re-reading the page you believe in.


## Refunds are line items on a settlement (6 Sep 2026)

Open a settlement and there is a **Refunds** card: name the product, the amount,
and the deal it comes off. It deducts from that deal's pool and nobody else's.
`consignment_refund_lines` (v84) is its own table on purpose — 53 places read
`consignment_report_lines`, and a refund hiding among sales there would be
counted as revenue by the first one anybody missed.

**While a settlement has stated refund lines, its document-level `refunds` total
is no longer apportioned across its lines.** Two sources for one fact subtract
it twice. A refund with no deal shows in amber as deducting from nothing.

Known and deliberate: the pool floors at zero, so a refund larger than a deal's
pool caps rather than going negative. The deal's `refunds` figure still shows
the full amount.

## Invoice lines are editable ON THE DEAL PAGE (6 Sep 2026)

`PlacedLines` renders on both the deal page (under each invoice, headed "What
<invoice> covers") and the invoice page. **The deal page is the one that
matters** — the editor lived only on the invoice page for three rounds while the
owner looked at the deal and correctly reported it missing.

## An invoice's lines are editable (6 Sep 2026)

On any invoice, above the document viewer: **add a line, remove a line, mark a
line as a return, and set which deal each line belongs to.**

- A **return is a negative `qty`** on `consignment_placement_lines`. Every count
  of what an invoice covers is `SUM(l.qty)`, so it deducts everywhere at once.
  Shown with a badge and a red quantity; the footer gives the covered total.
- **Per-line `deal_id`** has existed since v77 and attribution always read
  `COALESCE(l.deal_id, p.deal_id)`; it simply had no UI. Blank = same as the
  invoice, which is not the same as no deal.
- **Remove is refused** once a sold line points at the line.

The lines sit **above** the document viewer on purpose: they were below a 70vh
PDF frame and were reported twice as missing.

## An invoice's manifest can be typed (6 Sep 2026)

**Add a line** under Placed on any invoice: item, qty, optional SKU and cost.
Previously a manifest could only arrive whole at creation from a parsed
document, which is why the pseudo deal — raised to hold shoes that exist only on
a settlement — could never be given its line. The row is identical to a parsed
one and links to a model the same way. Remove is refused once a sold line points
at it.

## Why the pseudo shoes placement said "0 of 0" (6 Sep 2026)

Placement 13 is the only one of the twelve with **no manifest lines at all**. It
was raised to hold shoes that exist solely as a settlement line, so nothing was
ever booked in against it. "0 of 0 confirmed" described a linking task that does
not exist; the page now says the invoice has no manifest and that what it sells
is attributed through its deal.


## Punch log at /admin/devices (6 Sep 2026)

Every press the reader recorded, the days they pair into, the repeats that were
ignored (struck through) and the hours that come out — over the raw traffic,
byte for byte. The empty `getrequest` polls are hidden by default; they were
11,943 of 11,979 rows and had made the old page unreadable. Reached from Team
via "See every press".

Owners and admins are their own section on Team with no explanatory copy, and a
name there links to their party card on the consignment People page rather than
to an employee page holding a wage they are not paid.


## The reader no longer labels punches (6 Sep 2026)

The device is set to record a press and nothing else, and to ignore a repeat
inside four minutes. The pairing never read the in/out flag anyway — it sorts a
day's presses and takes them in twos — so a shift is worked out the same way.
`DEDUPE_SECONDS` is 240 to match the hardware.

**Watch this:** the reader had not uploaded a punch since 4 Sep while polling
continuously, straight through a working Friday. The team page now says in red
when it has been quiet over a day, because no punches and nobody working are the
same empty timesheet. `npm run reader` prints the same from the terminal.


## The team page splits owners from the pay run (4 Sep 2026)

Two sections. **Owners and admins** at the top — no clock, no payroll line,
because partners and administrators are not paid by the hour. **Hours and pay**
below it, one row per worker and manager, sourced from the fingerprint reader,
totalling the payroll for the chosen dates.

`isPayrollRole()` in `lib/timeclock.ts` is the only place that says which roles
those are. Finance reads the same rule; it used to say `role = 'worker'` on its
own and had silently left a manager out of payroll altogether.

Hours, pay and days worked now also appear on a person's own page, with a
day-by-day clock table, and are absent from an owner's page by the same test. A
matched PIN shows as "✓ on the reader" rather than a number.


## Every machine has a starting point

A unit is created with a first `scans` row naming where it came from — SHIPMENT,
DELIVERY, EXISTING or RETURNS — so the log is a complete history rather than
starting at the first time somebody moved something. 2,034 existing machines were
backfilled on 4 Aug 2026; none is without one.

A station can be the author of a movement (`scans.kiosk_id`), because a labelling
kiosk is used by whoever walks up to it and naming a person there would be a
guess dressed as a record.

## A client sale is a quantity, and it corrects itself (12 Aug 2026)

**`bulk_moves` holds no serial.** A client sale is `buyer_id + model + quantity +
price`. `bulkMoveToBuyer` tags the oldest N units BUYER, which is a **guess**
about which machines physically went on the pallet — twelve pallets go out with
nobody scanning a single machine.

**Scanning a BUYER unit proves that guess wrong for that machine**, so
`processScan` moves the sale onto another unit of the same model: the scanned one
goes back on the shelf, a shelf machine takes its place. Each correction is
permanent, so the assignment sharpens as the shelf is worked and is exact once
the model sells out. Same shape as `unit_order_link` — inference superseded by
observation, the original left visible in the log.

**The invariant, which is the whole point:** one out, one in, one transaction,
both counts asserted and rolled back on any deviation. **Sell 50 of 100 and 50
remain, whichever serials wear the tag.** If nothing can take a unit's place the
scan is refused and *nothing* is written — releasing one alone would add to stock
and subtract from the sale, the single outcome that must never happen. Full rules
in `GUARDRAILS.md` §6b; the flow in `SYSTEM_REFERENCE.md`.

**The swap is silent.** It returns no code and does not end the scan — the unit
is put back to its pre-sale state and `processScan` carries on, so the packer who
scanned it just sees `CLEANED → FULFILLED` and gets on with the box. Which serial
sits on a client's invoice is bookkeeping; the floor has nothing to do about it,
and being made to read a notice or scan twice would charge the warehouse for an
office problem. The correction lives in the scan log. `SOLD_NO_SWAP` is the only
thing said out loud, because it is the only case the floor must act on.

**Two sharp edges to know about.** The promoted unit inherits the **original sale
date** — restamping it with today refunds a May machine at July's price, the
defect already commented in `intakeReturn`. And the replacement must come off the
**same shelf**: same model *and* same pre-sale state, so a refurb sale cannot
silently become a new-in-box one.

Built the night before a twelve-pallet pickup, because the alternative was
scanning several thousand machines by morning. No schema change.

## eBay relisting — where it stands (13 Aug 2026)

**The eBay account is fully unblocked.** Keyset live, RuName configured with
OAuth enabled, refresh token working, business policies all three present, and a
`GROVELAND` inventory location created. `RelistItem` — the API form of "Sell
similar" — is reachable with our OAuth token via `X-EBAY-API-IAF-TOKEN`.

**The account holds** 56 active listings, 415 unsold and directly relistable, 71
sold. Auction sales beat fixed price **59 to 12**: auctions are the business.

**Two tables carry it.** `auction_slots` (v52) is the playbook — one row per
standing instruction, every field editable at **Inventory → eBay relisting**.
`auction_listings` (v51) is what is currently on auction, one row per run,
guarded so a machine cannot be on two live auctions at once.

**17 slots are loaded**, nine starting at 19:15 and eight at 20:30, all promoted
at 7% against campaign `13886011018`. Two models appear twice, boxed and
unboxed — the Opera and the Magnifica Evo 29084 — always split across the two
hours so a model never bids against itself.

### It only acts within 25 minutes of a slot's hour

An auction **ends at the clock time it began**. The first runner had no clock, so
a 2am cron would have put the evening's stock up to finish at 2am, in front of
nobody. It now checks New York time and does nothing 23 hours a day.

**Dry runs ignore the clock deliberately** so the page can preview tonight; live
runs never do.

### "Relist today" queues, it does not list

It marks the slot due for tonight and the runner puts it up **at its scheduled
hour**. It shows **only on a slot under its stock minimum** — the one case worth
overruling, the Maestro holding four and selling six — and buys past `min_stock`
only, never past the target count or a switched-off slot.

Stored as a date, so an unused click **expires at midnight** rather than waiting
to bypass the minimum on a future evening.

### Reserved for auction — where stock actually leaves

**A machine on auction is not moved to a new state.** It keeps CLEANED / NEW /
whatever it was, and the `auction_listings` row beside it is what reserves it.
Reserved is a *lens*, not a place.

That is what makes a cancelled sale cheap. If listing rewrote the unit's state,
the state it came from would be gone, and on a cancel there would be nothing to
put it back to. Instead the machine's real state is never disturbed:

```
auction goes live   -> RESERVED   still on hand, unavailable to every other channel
somebody wins it    -> RESERVED   still on hand, because the buyer may yet cancel
the packer scans it -> FULFILLED  it physically leaves; THIS is the decrement
buyer cancels first -> available  one status change, nothing to unwind
```

**Stock leaves when the machine ships, not when it sells.** The packer's scan is
the event, exactly as it already is for an Amazon order. A sale is a promise and
promises get broken; a scan is a machine going out of the door. Decrementing on
the sale would mean every cancelled auction needed an inventory correction, and
corrections are how counts drift.

`src/lib/reserved.ts` is the single definition — `available = on hand − reserved`,
computed, never stored, so the two cannot disagree. This is also the answer to
Goflow: it must publish **available**, not on-hand.

The eBay page lists every reserved machine with a **"Buyer cancelled — release"**
button. The auction row is kept, marked `cancelled`, with its bid history intact.

### The switch is ON, with one slot behind it

`EBAY_RELIST_ENABLED=true` as of the evening of 13 Aug 2026. `/api/ebay/run` is
live and will create real auctions.

**Sixteen of the seventeen slots are switched off**, deliberately, because until
that evening the write path had never executed once. The one running is the
Dedica Duo white at 8:30 PM. Full account in `EBAY_RELISTER.md` §9, original
settings backed up.

**To stop everything at once:** remove `EBAY_RELIST_ENABLED`. Every run reverts
to a rehearsal without touching a single slot's settings.

The crons run **every 10 minutes** rather than at 19:15 and 20:30, because Vercel
schedules in UTC and a fixed UTC time drifts an hour at daylight saving; the
runner's own New York clock would then say "not its hour" and the evening would
silently never fire. This needs **Vercel Pro** (Hobby is once a day, ±59 min).
Upgraded 13 Aug 2026.

The poller is the opposite and **writes by default** — it creates nothing and
sells nothing, it only records what eBay already did, and withholding that would
mean the screen knowingly showing stale bids.

## The rule behind most of it

**A new feature is almost always a lens on an old one.** A returns batch is an
intake batch. The returns page is a lens on Inventory. A shipment is the machines
already in inventory that carry its tag. A truck's invoice is an ordinary expense
with a `shipment_id` — it counts on Finance like any other, and the truck page is
a viewer for it.

The test: **if the same fact can be reached from two screens, it must be one
row.** Two rows kept in step always drift, and the day they disagree nobody can
say which is right. Written up in `AGENTS.md`; check it before building anything
that looks new.

## 0-Z. Goflow: the plan is in `GOFLOW.md`

Paused part-way through on 6 Aug 2026, deliberately, with the catalog finished
and 164 products generated but not yet uploaded. **`GOFLOW.md` holds all of it**
— the API findings quoted from the spec, the design, every decision and why, and
the five steps to resume. The CSVs are in `goflow/`.

The one-line version: **we report a physical count, Goflow does the commerce.**
Our app sends `on_hand` per SKU; Goflow subtracts its own reservations, applies
its safety level, and pushes to twenty channels every 15 minutes. `scan.ts` is
never touched.

---

## 0-B. A scrapped machine is on a track, and it only runs one way

This is the rule the owner spent a week getting across, written down so it does
not have to be explained again.

**A machine that leaves the selling flow is not "trash". It is on one of four
shelves, and three of them are alive.**

```
                        a machine comes off the line
                                    │
        ┌───────────────────┬───────┴────────┬──────────────────┐
        ▼                   ▼                ▼                  ▼
   Sell broken          Strip pile       Warranty            Thrown out
   (salvage)            (parts)          (warranty)          (trash)
        │                   │                │                  │
  sold whole to a     Domingo takes      a claim on         ●  THE END
  refurbisher or      parts off it       the maker             nothing
  a technician             │                                   moves from
        │                  ▼                                   here
        ▼             Thrown out
      BUYER                ●
    money in
```

**The two names that were being confused.** "Sell broken" and "strip pile" both
used to be described as "for parts", and they are opposites:

| shelf | what happens | is there a buyer? |
|---|---|---|
| **Sell broken** (`salvage`) | sold **whole** to a refurbisher or a tech, who repairs it or makes one good machine out of two | **yes — this is a sale** |
| **Strip pile** (`parts`) | Domingo takes parts off it for his own repairs | **never. It is consumption, then the bin** |

People buy the first kind *to repair them*. That is why "for parts" was the wrong
name for it and why the shelf is called **Sell broken**.

### Stripping is one-way, and that is the whole point

**A machine with its lid off cannot be sold.** So the moment Domingo strips one,
it leaves the buyer's pallet and can never return to it. Its only remaining stop
is the bin. This is enforced in three places, not one:

1. The sale form has never offered the strip pile — only working stock and
   *Sell broken*.
2. A stripped machine is offered **no reason that leads anywhere but the bin**.
3. The bin is terminal: a machine marked thrown out is offered nothing at all.

### What Domingo is actually offered, shelf by shelf

His account is Spanish, so these are his words:

| the machine is… | what he can pick |
|---|---|
| a cheap machine, still working | *Roto, sin reparación* · *Demasiado sucio* |
| a Magnifica or Specialista, still working | the two above, **plus** *Lo usaré para piezas* |
| already on the **buyer's pallet** | *Lo usaré para piezas* — taking it off the pallet is the only move left |
| already in the **strip pile** | *Le saqué piezas, ahora la tiro* — the only move left |
| already **thrown out** | nothing. *"There is nothing left to do with it."* |

Every list contains only moves that can actually happen. An option whose only
outcome is an error is never drawn.

### Who decides where a machine goes

**Two things, both of them data. Never a person's opinion, and never code.**

1. **The station may offer the exit.** A cleaner or the kiosk produces plain
   trash — they handle the cheap stock nothing was recoverable from. Only the
   technician's judgement routes a machine.
2. **The model decides where it leads.** `catalog.scrap_route`: 12 models are
   worth selling broken, 6 are worth a warranty claim, the rest go in the bin.
   A worker never has to know which is which — he says the machine is dead and
   the system files it.

The single exception is stripping, which **overrides the model**, because a
missing lid is a fact about the machine rather than an opinion about it.

### Everything is editable from `/admin/trash-reasons`

Per reason: the wording in both languages, who gets it (a station **or** named
people), **where it sends the machine**, and **which shelf it may be picked
from**. That last pair is what makes a new stage in a machine's life something
the owner adds rather than something an engineer deploys.

A reason carrying `requires_disposition` is a way *off* a shelf. That is how
*"I took parts off it, now I'm throwing it out"* is built, and it is how an
escape hatch out of the bin would be built if one is ever wanted.

The page states **when** each option appears, not just that it exists. It used
to list a person's reasons flat, which made the way out of the strip pile look
permanently available and hid the strip option itself — that row is `active = 0`
and the scanner appends it by hand, so filtering on `active` dropped the
technician's most important move. Both are shown now, each with the condition
the scanner actually applies, and the model routing is counted from the catalog
on every render rather than written out as prose that quietly goes stale.

---

## 0-E. Client paperwork — invoices and consignment agreements (13 Aug 2026)

**Read this before touching `/admin/clients` or `src/lib/document.ts`.**

A client deal now produces a document. Two shapes from one set of facts:

| | Sale | Consignment |
|---|---|---|
| Document title | **Invoice** | **Sale & Profit-Share Agreement** |
| Other party labelled | BILL TO | SALES PARTNER |
| Per-unit price | shown, with Amount and a money total | **none at all** — the price is not known yet, which is what consignment means |
| Split clause | none | *"50/50 split. All proceeds… split fifty-fifty…"* |

Chosen on the sale form before shipping, along with **order number**, **document
date**, **our share %** (consignment only) and a **note**. All of those are typed,
not derived: the order number belongs to the client's own numbering, and the day
paperwork is dated is not always the day it was keyed in.

### Where the addresses live

- **The client's** is on `buyers` (`address_line1/2`, `city`, `region`,
  `postal_code`, `email`, `phone`), edited at **`/admin/clients/[id]`**. It is on
  the client and not on each document because an address typed per invoice
  disagrees with itself by the third one, and the disagreement is only ever found
  by whoever it was posted to.
- **Ours** is in `settings` under `company_*`, seeded from the owner's own
  invoice. There is exactly one of us, and a table with a single row forever is a
  table nobody should have to read. **The editor for these is not built yet** —
  see Still open below.

### Notes moved, deliberately

The after-the-fact note box under each Move-history row is **gone**, and
`addSaleNoteAction` with it. A note is now written **with the deal**
(`bulk_moves.sale_note`) and printed on the document the client receives. A note
added afterwards could not be dated to what was agreed, and it never reached the
paperwork — the only place it would have mattered.

`bulk_move_notes` (v49) still exists and is unread. It was built for
after-the-fact notes an hour before that turned out to be the wrong idea.

### The document is stored, not re-rendered

**An invoice is set in stone when it is generated.** It is built once — at the
moment the sale is made — written into the private bucket and recorded in
`invoice_files` with `generated = 1`. `/api/sale-document/[id]` serves *that
file*, never a fresh render, so a later correction to a client's address cannot
rewrite paperwork somebody already holds.

It lives in `invoice_files` rather than a new table because a generated document
is the same kind of object as an invoice somebody scanned in: same bucket, same
archiving, same download path. `generated` tells them apart, and only a generated
one may be replaced — a file a person uploaded is theirs and the app does not get
to overwrite it.

**Regenerate replaces.** The previous row is archived, never deleted: the client
has exactly one current document, and the one it replaced is still there for
whoever asks why a number moved. The button is on each sale line, admin only.

A sale made before documents existed has none; the first click generates and
stores one rather than 404-ing at somebody. After that, only regenerate changes
it.

### Still open — do not assume these are done

- **The company-details editor.** `updateCompanyAction` exists in
  `src/app/admin/clients/[id]/actions.ts` with no form calling it. The values are
  seeded (`company_*` in `settings`) and correct, so documents are right — they
  just cannot be changed from the UI yet.
- **The tally opens what it names.** A row's label opens the record and its
  green PDF badge opens the document; payments have no page, so their label
  opens the document. `TallyDoc.fileId` is what makes that possible — it used to
  be a count, which could say a document existed but not where.
- **The seller is a party (3 Sep 2026, late).** `consignment_providers.is_seller`
  marks VIP, who now holds an ordinary percentage of every deal. The two-step
  split — seller cut, then owners divide the rest — is gone: `distributableOf()`
  is handed whole to `distributePool` across all parties. Same figures to the
  cent, one rule instead of two, and it generalises when goods go somewhere
  other than VIP.

  `ledger()` reads `dealBook()` rather than distributing again. They used to
  round independently and drifted 13c apart, which is two answers to "what is
  this person owed".

  The tab's provider dropdown is gone; Deals and People are buttons at the top.

- **A deal is an agreement, not an invoice (3 Sep 2026, night).** `consignment_deals`
  has the name, the worth and the owners; invoices carry `deal_id` and settlement
  lines carry `deal_id`. One 50-50 partnership can hold twenty shipments and the
  split is typed once. Everything about a deal is edited on
  `/admin/consignment/deals/[id]`: name, worth, owners, and which invoices are in
  it. An invoice page asks only which deal it belongs to.

  **The v78 backfill collapses production's eleven invoices into one deal**
  because their owner sets are identical; it would have kept them separate had
  they differed. The deal is called "VIP — everything so far" and should be
  renamed to whatever the agreement actually is.

  Terms stay on the invoice — VIP's split is agreed per shipment — so a chunk is
  split under its own invoice's terms and the deal only divides the result.

- **The week's hours export (11 Sep 2026).** Team page, dark block, **Export
  this week's hours**. Always drawn, greyed until Friday 4pm with nobody on the
  clock; the reason prints under it. Sunday to Friday, Saturday still counts as
  that week. Admin and partner. `/api/hours-pdf` re-checks the gate itself.
  `payrollWeek()` / `weekExportGate()` in `timeclock.ts`, `buildHoursPdf()` in
  `pdf.ts`. Hours only, no pay, principals excluded. Beside each name, what
  they did: `workByEmployee()` in `metrics.ts` inverts `leaderboardFromGroups`
  so the sheet and the dashboard share one rule for what a scan counts as.

- **A deal holds its own paperwork (10 Sep 2026).** Behind **Files and costs** in
  the header of the deal page's viewer: what we paid for the goods and what we
  paid to move them, and **who pays for it** — a party of the deal, or the
  parties sharing it by stake. Admin only, and there is no delete button by
  request — *"Delete it from the back end if necessary."*

  **These figures do not touch the split.** *"No base cost, the percentages are
  already set."* They are a record filed where somebody looking at the deal will
  find it.

  FANATICS now carries ReallyTech invoice 04538: 254,831 pieces at $0.50,
  $127,415.50, with the PDF attached, plus $4,800 of freight recorded with no
  invoice yet. A figure can be entered before its paper arrives; attaching the
  paper later fills the column in.

- **An order is not a deal (10 Sep 2026).** Creating an invoice used to create a
  deal alongside it, named after the order number and owned by us outright, if
  no deal was picked. "VIP ORDER #12" duly appeared on the deals page next to
  Coffee Appliances, PSUDO and FANATICS. Owner: *"Why is order #12 a deal? It
  shouldn't be, and it shouldn't happen in the future."*

  It no longer happens. Deals are made by hand on `/admin/consignment/deals`,
  and an invoice either joins one or stays unassigned until somebody says which
  one it belongs to. An unassigned invoice is a question on a screen; an
  invented deal was a wrong answer on the deals page.

  The same edit fixed a bug nobody had noticed: the invoice's lines were written
  after the deal block, and the branch that joins an existing deal returned
  early, so since 3 Sep an invoice created against an existing deal was saved
  with no lines. Production has 13 placements and none of them are empty, so
  nothing was lost, but the ordering is now the other way round.

- **Four columns, and the deal is the unit of account (3 Sep 2026, evening).**
  Deals, settlements, payments in, payments out. Above them a reconciliation
  strip, because a derived "earned" figure sat $20,672 below the bank and read
  as an error when it was really the 14% of settlements nobody has linked yet.
  The owners table at the bottom is gone.

  Ownership is now **money, not percentages**: `consignment_placement_owners
  .invested` holds what each partner paid and `dealSlices()` derives the pie,
  with the unfunded rest falling to us automatically. A deal's **lines** carry
  `provider_id` for a mixed truck, and a settlement **line** carries
  `placement_id` for "this sale came off that deal", which overrides the
  oldest-first inference. `dealBook()` is the one function every screen reads,
  so no two screens can disagree about a deal.

  **A refund's money is still not attributed and that is deliberate** — see the
  end of the 3 Sep evening entry in `BUILD_LOG.md`. Its **units** are, since
  7 Sep: the Refunded units control takes them off the provided side, which was
  the half that had an answer.

- **The provider is the selector; the seller is stated.** There is one seller and
  it is not expected to change. Choosing a provider narrows **every** figure,
  weighted by the share they own of each deal: a partner on 40% of a truck placed
  40% of it and sold 40% of what came off it. `providerBook()` in
  `consignment-owners.ts` computes it, and it agrees with that provider's ledger
  row to the cent.

  Three figures deliberately do not narrow, because nothing in the data supports
  it, and the screen says which rather than showing the book's version under one
  name: **refunds** (a refund names no deal), **unlinked settlement lines** (a
  line with no model belongs to nobody yet), and **money in from the seller** (a
  wire names no deal either). Narrowed, the payments pane switches to money
  *out* to that provider and its noun changes to "paid to them".

  Sold counts only what traced back to a deal, so the narrowed and unnarrowed
  totals differ by whatever traced to nothing. The still-out card prints that
  figure, so the gap reads as a linking job rather than a discrepancy.
- **Nothing renders the document inline.** The link opens the stored PDF via a
  five-minute signed URL, which is right for a private bucket but means the link
  cannot be forwarded.

## 0-G. Settings is a page, not a menu of itself (13 Aug 2026)

**What was wrong.** `/admin/settings` listed Catalog, Trash reasons and Stations
as cards — the same destinations already in the tab bar directly above them. One
list of links is a menu; the same list twice on one screen is noise, and it made
Settings look like it had no content of its own.

**What it is now.**

- **No `Settings` tab.** Settings is the page you are on when you arrive, and a
  tab pointing at the page you are looking at does nothing. The **heading is the
  link back**, which is what a heading is for.
- **No `Stations` tab, and no Stations card.** A station is a team member that is
  not a person, so it lives under **Team**. Listing it here meant two routes to
  one screen and a tab that took you out of Settings entirely.
- **Tabs are `Catalog` and `Trash reasons`.** Test Lab still appears on a
  practice database only — never on production.
- **Settings itself now holds the company details** — the SUPPLIER block printed
  at the top of every invoice and consignment agreement.

`SettingsTabs` no longer needs `isAdmin`; the prop is accepted and ignored so the
four callers did not all have to change at once.

**Changing the company details does not alter a document already generated.**
Those are stored files, fixed when they were made. The new details apply to the
next one. That is the point of storing them and it is worth knowing before
somebody "fixes" an address expecting old paperwork to follow.

---

## 0-F. The migration gate: bumping the number is not optional (13 Aug 2026)

**This cost a live crash on `/admin/clients` and it will happen again.**

`src/lib/db.ts` runs its schema pass only when the stored version differs:

```
if (stored === SCHEMA_VERSION) { bootstrap(); return; }   // skips EVERYTHING
```

Client-paperwork columns were written under **v51**. Meanwhile another change
landed **v55**, production migrated to 55, and the gate then matched — so the
whole pass was skipped and those `ALTER`s never ran. The code was correct and
present; production simply never executed it, and the page crashed on
`column m.deal_kind does not exist`.

**The rule: a migration added under a version number production has already
reached will never run.** Adding an `ALTER` always means bumping
`SCHEMA_VERSION`, even when the number looks current — especially when two people
are working at once, because the other one may have bumped past you.

Every `ALTER` in that file is idempotent, so re-running the pass is free. When in
doubt, bump.

Recovered by moving to **56** and running the pass; verified live that no column
is missing on `bulk_moves` or `buyers`, and the query that was crashing returns
rows.

---

## 0-A. Back up before every write. No exceptions.

**Every iteration that touches data backs it up first, to a named file, before
the first `UPDATE`.** Not at the end of the session, not "if it looks risky" —
before. The rule exists because a backup taken after the fact is not a backup,
it is a copy of the damage.

What that means in practice:

- Export the affected rows to `~/UnlimitedAppBackups/deletions/<date>-<what>.json`
  **before** the transaction opens. Full rows, not the columns being changed —
  the column you did not think to save is the one you will need.
- Run the write **inside a transaction** with a count check that rolls back if
  the number of affected rows is not exactly what was expected.
- **Verify afterwards against the backup**, not against expectation: re-read the
  table and diff it, and assert that the fields you did *not* mean to touch are
  byte-identical. "Names changed: 0" is a real check; "it looked fine" is not.
- Push the backups repo when the session ends (`~/UnlimitedAppBackups/push-backups.sh`).
  A backup on one laptop is one spilled drink from being no backup.

This applies to catalog edits and model renames exactly as much as it does to
deleting serials. The catalog is the source of truth for every selling channel
now, so a bad write there is wider than a bad scan.

---

## 0. What changed on 6 Aug 2026 — the model list becomes the source of truth

The decision behind everything below: **the catalog, not Amazon, is the master
product list.** Amazon is one channel of twenty (TikTok and Temu are coming), so
it is a *source* of data and a poor *authority*. Nothing in the catalog may
contain a string a channel invented.

**Four CA suffixes left the model numbers.** `ENV120BCA → ENV120B`,
`ENV120WGCA → ENV120WG`, `ENV200WCA → ENV200W`, `ENV92SBCA → ENV92SB`. CA means
Canada — where the pallet was bought, not what the machine is. 105 units, 3
prices and 5 platform rows moved with them in one transaction; none of the four
target names existed, so nothing was merged and no row was lost. **The serials
still say `CA` and always will** — they are printed on stickers in the building.
Nothing reads a model out of a serial (the scanner looks a machine up by the
whole string), so those labels scan exactly as before. It also fixed money:
`UVG-ENV120B` is an Active Amazon listing, and 56 Vertuo Next had been
generating `UVG-ENV120BCA`, which matched nothing.

**`catalog.listing_title` (schema v44).** A second name, for the marketplace.
`item_name` is what Domingo reads; `listing_title` is the long keyword-heavy
title that ranks in search. One column could not be both — the kiosk was showing
70-word Amazon titles. **Nothing in the app reads it.** 227 of 271 filled from
`OrderItems.Title` and the returns report.

**73 UPCs, verified three ways.** Each one has to pass: a valid GTIN check digit,
a **registered GS1 company prefix for that manufacturer**, and — for De'Longhi,
who embed it — the model's own digits inside the code (`ECAM29043SB` →
`044387`**`29043`**`2`). 65 are now on catalog rows. Four candidate codes were
**rejected** by the prefix test: `KF6050WH → 313018394345`, `KF5650BK →
7445002446471`, `D24527DZ → 781147980454`, `KMC011 → 672773756943`. All four are
check-digit valid and belong to nobody — reseller inventions that would have
gone straight into live listings.

**Barcode standardisation: analysed, built, pulled before shipping (12 Aug
2026).** Owner asked for "the UPC standardised — it's a standard number of
digits", then asked for it to be held. Keep the finding, because the ask will
come back: **UPC-A is 12 and EAN-13 is 13, and both are real.** Of the 77
barcodes on catalog rows, 62 are 12-digit, 14 are 13-digit and one is 14-digit.
The 13s are genuine European codes — `8021098…` is De'Longhi's own prefix — so
squeezing one into 12 would destroy it. Only *leading zeros* are padding
(`00885609001548` is `885609001548`). **There is therefore no single length to
standardise to**; the workable version is display and validation only — collapse
padding, label each row UPC-A or EAN-13, recompute the check digit on render,
write nothing. **Nothing in the app does any of this today.**

**Two barcodes fail their check digit right now**: `HM5100` and `MQ5000`, both
stored as `00210987…`. They predate the three-way verification above. A failing
check digit means the number is internally wrong, so no reformatting rescues
them — they need the real barcode off the box. Not corrected: inventing a
plausible barcode is exactly the failure mode the prefix test was built to
catch. **Nothing in the app flags these** — this paragraph is the only record.

**Settings has a front door (12 Aug 2026).** `/admin/settings` was
`redirect("/admin/catalog")` — clicking Settings dropped you into the model list
with no way to see what else was in there, and `/admin/kiosks` was reachable only
through a link on the Team page. It is now an index of its four sections, and
`SettingsTabs` carries them all: Settings · Catalog · Trash reasons · Stations ·
Test Lab. **Stations is gated on `isAdmin`** because `/admin/kiosks` calls
`requireAdmin` — a tab that bounces its clicker is worse than no tab — and Test
Lab still hides itself when `DATABASE_URL` is set. Stations keeps its own Team
heading: one page, reachable from two menus, rather than two pages that drift.

**The Catalog tab was rebuilt (12 Aug 2026).** Add / edit a model is first, and
the model list is a **native `<select>`**: choosing a model loads it into the
fields to be edited. Reaching an existing model previously meant scrolling the
table and retyping its model number exactly, where a typo silently upserted a
second model. The upload card is second; the full table is folded into
`All N models`.

The banner counting models with no client price is **gone** — a blank client
price is the normal state of a row, since nearly everything sells on Amazon,
which carries its own price. It also listed every unpriced model by name, which
at 257 of them was a wall of text across the top of the page. This is the second
nag of that species to be removed; the first was the `avg_price` one on 3 Aug.

**What the Amazon reports can and cannot give.** `GET_MERCHANT_LISTINGS_ALL_DATA`
has `item_name`, `item_description` and `image_url` **empty on all 484 rows**,
and `product_id_type = 1` (ASIN) on every one. Not a sync fault — Airbyte's
metadata shows `changes: []`. These are offers against ASINs somebody else
created, so the title and barcode belong to the detail page. Titles come from
`OrderItems.Title` instead. **No Amazon report carries a UPC**; only the Catalog
Items API does, and Airbyte does not expose it.

**Coverage.** 201 of the 204 products sold since 1 May reach a catalog model —
7,523 of 7,550 units, 99.6%. The three gaps (DJI Mini 3 Pro, Dyson Cyclone V10
Animal, Braun hand mixer) are named and waiting in the model sheet.

**`ULN` decoded.** The 98 `ULN-` SKUs on Amazon are *Used Like New* — a third
condition grade. **Being retired.** Two grades only: `UVG` (= our CLEANED) and
`NEW` (= our NEW).

**13 models added, and the last sales gap closed.** `ECP3620`, `ECP3220R/W`,
`EC685BK/W`, `EN85L`, `ENV120WAE`, `ENV135S/T`, `EN750M`, `EO141150`,
`V10ANIMAL`, `DJIMINI3PRORC` — every name taken from what the catalog already
calls its sibling (`ECP3220` is "DeLonghi Pump espresso", so `ECP3220R` is
"DeLonghi Pump espresso, red"), not from a web search. 15 ASIN mappings went in
with them, including two for models that already existed and had simply never
been mapped (`ECP3420`, `CKS1660D` — both were in the catalog the whole time).
**Products sold since 1 May that reach no model: 3 → 1.** The one left is a
Braun hand mixer whose model number could not be verified, held back on purpose
rather than guessed at.

**Still open:** 44 models with machines on the floor have no UPC, concentrated in
Braun (~148 machines) and recent Nespresso (~196) — neither is in any barcode
database. Those need a scanner on the floor, not another search. 14 new models
are named in the sheet but **not inserted**; `item_name` is `NOT NULL` and the
names are the owner's call.

---

## 0b-0. What changed on 5–6 Aug 2026

### Removing a machine: the question moved to after the scan

Remove mode used to ask *why* before the machine was known, so the list had to
cover every machine and was chosen blind. Now: **slide → scan → tap**. The scan
returns the reasons that fit *that* machine, writing nothing and logging
nothing, with every guardrail already applied.

That reordering is what made the scrap-destination problem cost nothing. On a
machine worth money whole, the list carries a third button — **"I'm taking parts
off it"** — which takes it off the buyer's pallet, because a machine missing a
lid cannot be sold. Not a second question and not a second screen: one more
button in the same list, shown only where it can be true. **§0d has the full
truth table of what each tap does.**

**It shipped broken.** A client-side guard from the old order survived the move
and returned *before the request was sent*, so the server was never asked and
the technician sat on "select a reason first" with no way to select one. Dead
from the moment it shipped, and it built cleanly. **LESSONS #29.**

### Machines that were pulled from stock can still be shipped

Magaly scanned a Magnifica set aside for the broken-machine buyer and was
stopped: *"it's in the trash."* It was not in the trash — it was sold, as parts.
A fulfiller now takes a machine straight from `TRASH` to `FULFILLED` when its
disposition is `salvage`, `parts` or `warranty`. Plain `trash` stays refused.

### Broken and Cleaned as grades at the kiosk

**Broken** on both stock modes: the machine is labelled and written off in one
motion, `→ TRASH` on the origin scan itself, never entering stock. On a truck it
still counts against the load, which is the number that goes back to the
supplier. **Cleaned** on existing stock only: a shelf of finished machines is
logged at the state it is already in rather than walking back through testing
and cleaning.

Both are **per line**. Marking one line broken on a mixed pallet condemned the
whole sheet until that was fixed — five machines written off to record one.

### Verify only is a station (schema v43)

It used to be the *absence* of a station, which made read-only an inference
nobody had chosen and put the rule in the UI. It is now selected like any other
station, shown on the account, and enforced in `processScan` with `VERIFY_ONLY`.
The owner's account holds it. An account with no station is still verify-only as
a fallback.

### Mark-new: the technician's too, and from a cleaned machine

The technician opens the pallets and is usually first to see a sealed box, so he
has it as well as the cleaner. It asks once before committing, the same shape as
removing a machine.

**And a CLEANED machine can now be marked new.** The old rule refused it, which
was not rare: **brenda 9 refusals, Iris 4, Magaly 1** — one Maestro refused three
times over ten days by two people who each knew it was new. Every one of those
shipped as refurbished, at a refurbished price.

### QR codes per hour is a rate again

The tile read **973 an hour** off five minutes of work. It divided by
first-sticker-to-last, which is right for a full day and absurd for a short one.
LESSONS #25 had already fixed this once by narrowing the span to a day; a span
was still in the denominator, so it broke again at a smaller window. It now
divides by **clock hours that had labelling in them**, and opens
`/admin/labelling` — by the hour, by who, by where the machines came from.
**LESSONS #31.**

### Smaller things that were wrong

- **One language switch.** Removal reasons were selected *with* their Spanish
  column and returned in English. Then a sweep of everything else written inline
  in the scanner. **LESSONS #30, GUARDRAILS §8b.**
- **The print dialog opens itself** after a batch. Scoped to the fresh flow;
  reprints wait to be asked.
- **The returns screen shows what a machine was sold as** — "Sold new" / "Sold
  used" in the corner, read at lookup because receiving a return overwrites the
  condition. 1,595 of 1,610 returns resolve.
- **The kiosk's automatic catalog re-check was removed** at the owner's request:
  the case is rare, refreshing is obvious, and the panel took space.

### The backups now have a second copy

`~/UnlimitedAppBackups/` was 45MB on one Mac and nowhere else — every "backed up
first" pointed into it. It is now also a **private GitHub repo**,
`yudatheboss/unlimitedapp-backups`, updated with
`~/UnlimitedAppBackups/push-backups.sh`. A repo rather than iCloud because sync
propagates a deletion, and these files exist to recover from exactly that.

### The catalog work, and the pattern behind it

Four merges of rows that were one product: **Vertuo Up**, **CitiZ Platinum**,
**Rapid Crisp**, and one machine moved between the two **BCO430** variants —
which turned out **not** to be duplicates and were renamed instead.

The shape repeats: **one row holds the stock, another holds the Amazon listing
and its sales.** Before deleting any catalog row, check `platform_map`, `units`,
`scans` **and the orders on its ASIN** — machines held is not evidence of
disuse. The Rapid Crisp merge also hit a foreign key from `catalog_prices`,
which would have dropped a $69 price silently on a database without it.

Three colours turned out to already exist under names that did not say the
colour — Vertuo Pop Pacific Blue, Pixie Dark Blue, Dedica Maestro Plus. **Check
before adding: the answer has been "it is already there" more often than not.**

---

## 0a. What changed on 4 Aug 2026

### The kiosk became a first-class actor

The labelling station could already scan, but the rest of the system did not
believe in it. **A station is functionally an employee** — it scans, it moves
machines, it authors rows — and everywhere that showed "who did this" was
joining `employees` with an **inner join** on `employee_id`. A station has none,
so every scan the kiosk had ever made was silently absent:

- **The scan log** — 129 rows, the kiosk's entire history, missing from the page
  whose only job is who did what.
- **`scansInRange`**, which feeds the *whole dashboard* — so machines the kiosk
  checked in never counted in "New checked in" or "Pulled from stock".

Both were correct until **v42** made `employee_id` nullable, and silent from that
moment. The root cause was in `types.ts`: `Scan` still declared
`employee_id: number` and had no `kiosk_id`, so the type said the actor was
always a person and both joins looked right. Fixed at the root; the scan log now
LEFT JOINs, names either actor, tags stations, and offers them in the filter
beside people. Per-person figures (leaderboard, pace) already skipped
non-workers, so a station stays off the leaderboard while its work counts in the
totals. **LESSONS #23.**

### Scrapping a return now says why

Choosing **Trash** at the kiosk used to create the machine immediately with no
reason, so the one return it had scrapped sat in Losses as an unexplained
write-off. It now opens the reason list first and creates nothing until one is
chosen — the same "no reason, no trash" rule `moveUnit` holds every other station
to. The reason is written **onto the origin scan itself**: the row that puts the
machine in TRASH is the row that says why, rather than a second row explaining
the first. If the reason names a destination (`disposition`, e.g. "I will use for
parts") it wins; otherwise the model's `scrap_route` decides, exactly as at the
tester's bench.

The list offered is **every active reason, de-duplicated by label** — not the
subset visible to a given person. The first attempt filtered to "reasons aimed at
nobody in particular", on the reasoning that a station is nobody in particular.
That returned one reason out of four: "Broken beyond repair" is pinned to five
named cleaners, so a visibility filter removed the reason the bench needs most.
**LESSONS #24.**

The **Returns** page gained a third column. *What the customer said* comes from
Amazon and is theirs; *what we found* is the bench's verdict; *what we did with
it* is where it went. A box can arrive marked "defective" and work perfectly, or
arrive marked "didn't want it" and be dead — so none of the three explains
another, and the station's name is on the finding.

### QR coding is a dashboard metric

Labels per hour, beside the three paces, broken down per station
(`labellingRate` in `metrics.ts`). It counts **origin scans** — one row per
sticker printed — which is why the count equals `units` exactly.

Measured **per day and then summed**, never first-to-last across the range: a
seven-day span is 169 hours of wall clock, mostly overnight, and reported *6 an
hour for a bench doing 77*. Days holding a single label have no stretch to
measure and are excluded from both sides. **LESSONS #25.**

### Expense invoices upload straight to storage

The second of the three forms that posted files through a server action. Vercel
caps a serverless request body at **4.5MB** — the platform's ceiling, which
`serverActions.bodySizeLimit` cannot lift — so a scanned invoice never reached
our code and the page died with a 413 and no message. Now signed direct upload
to Supabase (`ExpenseFiler.tsx`), several pages at a time, since a paper invoice
is rarely one sheet. **Only `admin/catalog/CatalogUpload.tsx` still has the old
shape** — low risk, recorded in ROADMAP.

### The parts pile is gone; the model alone decides where scrap goes

There used to be a trash reason "I will use for parts" that routed a machine to
its own pile. It described nothing real — a technician strips the parts he wants
and throws the shell out either way — so the pile was a distinction nobody acted
on. **The reason now says only why the machine is dead. The model says where it
goes**: a Magnifica sells for parts, a Specialista or Maestro goes to a warranty
claim, everything else is thrown out.

The reason was **retired, not deleted** (`active=0`), so the six machines
scrapped under it still read correctly. All 65 trashed machines were re-routed by
their model — 38 changed, 32 of which had no disposition at all — leaving 36
`trash` and 29 `salvage`, and nothing on `parts`.

### A worker may correct his own stop, until the machine moves on

A tester marks a machine tested, then finds it is scrap. Logging REPAIRED and
then TRASH made one decision look like two, and read as though the machine had
been passed as good and condemned afterwards.

Now, **if the machine is standing at a stop that worker made and nobody has
touched it since, trashing it rewrites that scan row** instead of adding a
second. History reads `UNPROCESSED → TRASH`. Both conditions are required — the
last accepted scan must be his, and it must be the one that put the machine
where it is. Replacing somebody else's stop is never allowed, partly because it
would silently remove the per-machine credit they earned for that machine.

This is the one place in the system where a `scans` row is rewritten rather than
appended. It was done this way because the owner asked for the history to read
as a single stop, and **it is explicitly under review** — ROADMAP carries the
query and what to do if it is being overused (keep the original row and mark it
superseded, the way `unit_order_link` already does).

### The scrap piles, and why they kept going wrong

The longest-running confusion of the day, worth reading in full because it was
solved twice and got worse the first time.

**The symptom.** The owner counted **25 machines** on the broken-machine buyer's
pallet. The app said **30**.

**The cause.** Domingo does two different things with a machine he pulls, and
both were landing in one pile:

- **Sells it whole** to the buyer who takes broken machines — 25 of them.
- **Keeps it and strips it for parts** — 5. Once he has taken a lid off, the
  machine is *no longer sellable*, so it must come off the pallet.

**Why the first fix made it worse.** Earlier the same day the "I will use for
parts" reason was retired, on the reasoning that a technician strips what he
wants and throws the shell out either way. That is true of **jancinto** — he
takes a lid off a machine that was going in the bin regardless, so recording it
buys nothing. It is **not** true of Domingo, whose machines are worth money
whole. Retiring the reason collapsed "sell it" and "strip it" into one pile.

The five were still identifiable afterwards only because **reasons are retired,
never deleted** — the historical rows still name them. That is the rule from
`AGENTS.md` paying for itself.

**The real distinction, which is not about people.** The question is never *who
is holding it*. It is **was this machine worth something whole?** The catalog
already answers that: 18 models out of 264 carry a `scrap_route`. Stripping a
machine that would have sold costs money and must be recorded; stripping one
that was already rubbish costs nothing and needs no record. The data agrees —
**only Domingo has ever scrapped a saveable machine**, all 30 of them, while
every other worker has only ever scrapped bin-bound stock.

**The solution, at zero extra taps.** Because the reason is asked *after* the
scan, the machine is known, so the buttons can differ:

    bin-bound machine            saveable machine
    Broken beyond repair         Broken beyond repair      -> pallet / warranty
    Extremely dirty              Extremely dirty           -> pallet / warranty
    Missing parts                I'm taking parts off it   -> stripping

One tap either way. The destination is not a second question — on a machine
worth saving it *is* one of the reasons, which is rule 4 in §0c. Nobody working
cheap stock ever sees the stripping option, and Domingo never sees a second
screen.

**Stripping is not a final home.** Once he has taken what he wants, the carcass
is rubbish. Those machines sit on a stripping shelf and are closed out to the
bin afterwards — unlike the old "parts pile", which pretended to be permanent
and quietly held stock that would never sell.

### Every problem hit on 4 Aug, and what fixed it

| Problem | Cause | Fix |
|---|---|---|
| Kiosk work invisible in the scan log and the whole dashboard | `JOIN employees` on a column that became nullable at v42 | LEFT JOIN, name either actor. **LESSONS #23** |
| Kiosk offered one trash reason | Filtered to reasons "aimed at nobody"; almost every reason names people | Every active reason, de-duplicated. **LESSONS #24** |
| Labels/hour read 6 for a bench doing 77 | Span measured first-to-last across the range — 169 hours, mostly overnight | Measure per day, sum. **LESSONS #25** |
| Expense invoices died with no message | Vercel's 4.5MB body ceiling, not liftable in code | Signed upload straight to storage |
| A sold machine could not be booked back in | `INSERT INTO returns`, a table dropped at v35, threw on every scan | Removed. **LESSONS #27** |
| A return booked in on its own sticker vanished from the returns list | The list was built from batches; that route creates no batch | List machines, not batches. **LESSONS #28** |
| A newly added model was missing at the kiosk | The station holds the catalog from page load and is never refreshed | Re-reads when a search finds nothing |
| A search for "espresso" hid the product wanted | 99 matches, capped at 8, alphabetical, cap never stated | Rank by relevance, state the cap. **LESSONS #26** |
| A serial typed by hand was refused | Exact match only | Case, dashes, spaces ignored; near misses suggested |
| Removing a machine cost three touches | A `<select>` under the slider, plus a half-armed state | Reasons open with the slide. **§0c rules 2 and 3** |
| Buyer's pallet said 30, the pallet held 25 | "Sell whole" and "strip for parts" collapsed into one pile | Destination folded into the reason list. **§0c rule 4** |
| Two catalog rows for one white Vertuo Up | One held the machines, the other the Amazon listing | Merged onto the one carrying the serials |
| A return with no order read as a fault | It is not one — the label names the order | Read it off the label, record as confirmed |
| The reason prompt never appeared | A client-side guard from the old order returned before the request was sent | Deleted it. **LESSONS #29** |
| Labels/hour read 973 off five minutes | A span in the denominator, again | Divide by hours that had work in them. **LESSONS #31** |
| Spanish speakers got an English reason list | `label_es` was selected and then discarded | Server sends the right language. **LESSONS #30** |
| A cleaner could not mark a cleaned machine new | The state guard stopped at REPAIRED | CLEANED accepted; 14 refusals on record |
| One dead machine condemned a whole sheet | The grade was per batch | Per line |
| A merge nearly dropped a price | `catalog_prices` foreign key | Move every referencing row before deleting a catalog row |

### Production data corrected (all backed up, none annotated)

The owner's standing rule: **a corrected row must read exactly like a normal
one.** No "[corrected]" notes, no movement records for a fix. Every change below
was backed up to `~/UnlimitedAppBackups/row-level-safety-copies/` first, made
inside a transaction with a row-count assertion, and verified after.

| What | Change |
|---|---|
| Batches **172, 173** | Logged as existing stock; they came off **Shipment 1**. Retagged to the truck, renamed to its convention, and the 8 machines' origin scans rewritten `EXISTING → SHIPMENT`. **Deliberately no record of the move** — the owner asked for the data to read as though it had always been right. |
| **EC9155M / EC9155MB** | Already in the catalog from Amazon's listing feed, with names truncated at 70 chars that did not say which machine they were. Renamed **"DeLonghi La Specialista Arte OLD MODEL"** and **"…Arte Black OLD MODEL"**, so nobody confuses them with the **EC9255M Arte Evo**. |
| **S17-EC9255M-0001-FZA3** | Physically the old Arte, labelled as an Evo. Model changed to **EC9155MB**; the serial still says `EC9255M` and is untouched, because the sticker is already on the box and must keep scanning. Its scan row follows the corrected model. |
| **S175-AERO3-0001-8Y37** | The Aeroccino scrapped from returns by the kiosk, with no reason on it. Set to **"Broken beyond repair"** (id 1, the cleaners' own reason). Zero trash scans now lack a reason. |
| **ENV120WGCA** | Renamed **"Nespresso Vertuo Next White Gold"**, and every stale mention renamed with it: batches **95** and **182**, and 4 scan messages. Serials untouched. |

**ENV120W was NOT deleted, and must not be.** It looks like a duplicate white
Vertuo Next and holds zero machines, but it is a **different product** —
ASIN `B084GY7284`, plain white, **5 real sales at ~$85**. `ENV120WGCA` is the
*White Gold*, ASIN `B0GLFSV2XD`, 141 sales at ~$117. Deleting the empty-looking
one would orphan those 5 sales back into the unmapped pile.

---

## 0b. What changed on 3 Aug 2026

A long day. In order:

**Finance** — the page was crashing on every load: a subquery aliased `both`, a
reserved word in Postgres. Fixed. `settledShare` was taking 10.5s on wide ranges,
past Vercel's limit, and the query kept running after the function gave up, so
each reload made it worse — rewritten as a semi-join, **10,577ms → 148ms**,
identical results. The "Amazon is holding" figure was `net − payouts`, an accrual
minus a cash figure, reading **$18,000** against a true **$3,070.82**; it now
reads Amazon's own open settlement period. Every figure is one chart line now,
profit included.

**Returns** — the Amazon returns *queue* is gone (`return_requests`, the desk,
the import, the sync). The **money** still comes from Amazon and did not move. A
return is now an intake batch: QR labels, `returned_at`, the ordinary flow. A slip
in the box can be linked by **tracking number, order id or RMA** — one box, told
apart by shape, checked against Amazon when the bench moves on so a typo cannot
become a phantom link. Every return is valued at what its model actually fetches
on Amazon, whether or not it carries a slip.

**Intake** — rebuilt. Four cards instead of a backwards switch and a dropdown;
model **search** instead of 260 number boxes; trucks numbered not named; batches
name themselves from their contents; four separate batch drawers.

**The scanner camera** — workers were spending longer scanning than cleaning. It
was opening the camera with **no constraints at all**, so Android gave 640x480
fixed-focus. Now high resolution, continuous autofocus, tap-to-focus, torch, zoom
and a lens switcher that can reach every camera including the front one.

**Shipments** — a new Inventory tab, admin only. A truck can be started empty,
carries its own invoices, and shows what it cost, what it earned, what is still
on the floor and where that work is stuck.

**Permissions** — stations decide who may move a machine, admins included; an
admin holding a station gets a live/verify switch. Cleaners can mark a *tested*
machine new-in-box.

## 0b-i. What a kiosk *is*: a team member that is not a person

**Read this before building anything kiosk-shaped.** It is the definition, and
almost every question about kiosks answers itself from it.

A station is **an altered version of a team member** — that is the whole model,
not an analogy. It has a name. It signs in at `/login` with its own username and
password, the same door as everybody else. It holds a **role**. It does work,
and that work is answerable for in the scan log under its own name. It appears
under **Team**, in the same shape as people, because it is the same kind of
thing.

The single difference is that anybody may walk up and use it, which is exactly
why it signs in as *itself* rather than borrowing somebody's account. Otherwise
every batch it made would be attributed to whoever happened to log it in, and
narrowing what it may do would mean editing that person's permissions.

Everything follows from the definition:

| A person has | A station has |
|---|---|
| a name | a name |
| a username and password | a username and password |
| a role and stations | **capabilities — returns, existing stock, deliveries, truck stock. These are its role** |
| a page listing what they did | a page listing what it did |
| work attributed to them in the log | work attributed to it in the log, tagged *station* |
| pay | *nothing* — a station is not paid, and appears in no payroll figure |
| a scanner | *nothing* — it labels machines, it never moves them |

**What it does not get, ever:** money, staff records, the scanner. That ceiling
is what makes it safe to leave signed in all day on a shared PC in a corner.

**Where it differs in code, and why:** its trash-reason list ignores
`reasonVisibleTo`, because that helper narrows a list to *one person* and a
station is not one. Filtering by visibility left it with a single option
(LESSONS #24). Two reason-selection rules exist and they are not
interchangeable.

**The Team pages match on purpose** (rebuilt 4 Aug 2026). People and Stations
are two tabs of one screen; both are a table you scan down, both open a detail
page, and both have "+ Add …" at the foot. A station's row shows its role and
**QR coded today**, which is its equivalent of a person's output. Anything added
to one tab should be asked of the other.

## 0c-i. Every guardrail is in `GUARDRAILS.md`

Added 4 Aug 2026. Every rule that stops somebody doing something — role guards,
station gating, protected models, the one-shot return label, the unique indexes
that stop double-counting, what may and may not be undone — is listed in one
place, with what it refuses and why it exists.

**Adding a guardrail means adding a row there. Removing one means saying so,
with the reason.** A guardrail deleted by accident does not fail loudly; it
fails the first time somebody makes the mistake it existed to catch, which may
be months later.

It also records the guardrails deliberately **not** built, and why — most
importantly that technicians should eventually hold **model families** the way
they hold stations, rather than one flat "tester" role that lets any technician
scrap any machine.

## 0c. The scanner's design rule: count the taps

**Every tap is multiplied by six thousand.** A control that costs one extra
touch costs a day of somebody's life across a warehouse this size, and the
workers pay it, not the person who added it. So the scanner is designed by
counting taps, and a feature that cannot be added without adding a tap is
usually the wrong shape.

Four rules fall out of that, and they are worth applying before writing any
scanner UI:

**1. Ask after the scan, not before.** The machine identifies itself. Anything
asked beforehand has to be answered blind, which means it must cover every
case, which means it is longer than it needs to be. Asked afterwards, the
question can be narrowed to the machine actually in their hands — and the
worker sees which machine they scanned, which is a free confirmation.

**2. A dropdown is two touches.** Open, then choose. A list of two or three
options should be on screen already; a `<select>` is only worth it past about
six. Removing a machine went from three touches to two on this basis alone.

**3. Never leave a half-armed state.** If a mode needs two things set, the
second one should *be* what arms it. Trash mode used to arm on the slide and
then wait for a reason, so a scan in between was refused and wasted. Choosing
the reason now arms it, and backing out turns it off.

**4. Fold a second question into the first when the answer set allows it.**
Two questions with three and two answers is two taps. One question with three
answers — where the third answer implies the second question — is one tap.
This is how the scrap destination is captured without a second screen: on a
machine worth saving, "I'm taking parts off it" simply *is* one of the reasons.

The test for any new control: **how many touches does the common case cost, and
how many does the rare one?** If the rare case makes the common one slower, it
is in the wrong place.

## 0d. Removing a machine: what the worker sees vs what actually happens

**Read this before touching `scan.ts`.** Almost all of the logic here is
invisible to the person holding the phone, deliberately, and it is not
recoverable by reading the screen.

### What the worker sees

Three things, in order: **slide → scan → tap**. After the scan a short list
appears — usually two buttons, sometimes three. They tap one. Done, back to
ordinary scanning.

That is the entire surface. The worker is never told which pile the machine went
to, never chooses one, and never learns that the same button does different
things on different machines.

### What actually happens behind each tap

The destination is `units.disposition`, and it is computed, never chosen:

```
disposition = station is 'tester'
                ? reason.disposition ?? model.scrap_route ?? 'trash'
                : 'trash'
```

So **the same button lands in three different places depending on the machine**:

| Worker taps | on a Magnifica | on a Specialista | on an Aeroccino |
|---|---|---|---|
| Broken beyond repair | `salvage` — buyer's pallet | `warranty` — claim pile | `trash` — the bin |
| Extremely dirty | `salvage` | `warranty` | `trash` |
| I'm taking parts off it | `parts` — stripping shelf | `parts` | *button not shown* |

Nobody on the floor knows this and nobody needs to. The technician judges the
machine; the catalog knows what the machine is worth.

### Which buttons appear, and why

The list is built **server-side, per scan**, in the `CHOOSE_REASON` branch of
`scan.ts` — never fixed on the phone, because it depends on the machine:

1. Start with `trash_reasons WHERE active = 1`.
2. Filter by `reasonVisibleTo(reason, employee)` — **most specific rule first**:
   a reason naming `employee_ids` shows only to those people; otherwise one with
   a `station` shows only to that station; otherwise it belongs to everyone.
3. De-duplicate by label. Two rows read "Broken beyond repair" (ids 1 and 6),
   aimed at different people; showing the same words twice at a bench is a coin
   toss, not a choice.
4. **Append the strip option** (id 4) only when the model has a `scrap_route`
   **and** the station is `tester`.

Step 4 is the whole Domingo feature. It is one extra button in the same list —
not a second question, not a second screen — which is why capturing the scrap
destination costs zero extra taps. See §0c rule 4.

### Nuances that will bite whoever touches this next

- **Reason id 4 is `active = 0` on purpose.** It must never appear in a general
  list. The scan fetches it *by id* and appends it. Anything that lists reasons
  by `active = 1` will correctly not see it. Do not "fix" this.
- **The commit re-checks it.** `trashReasonId === 4` is rejected unless the model
  is saveable and the station is tester. The phone is not the only way in.
- **The `CHOOSE_REASON` scan writes nothing** — no unit change, no `scans` row.
  It is a question, not a rejected scan, and must not litter the log with one.
  Every guardrail (station, protected model, how far along) has already run
  before the worker is asked anything, so a question on screen means the removal
  is already known to be allowed.
- **Remove mode stays armed through the question.** It disarms on a completed
  removal or a cancel, never halfway. `asked` in `ScannerClient` is what holds
  it open.
- **The kiosk uses a different rule.** `kioskTrashReasons()` returns *every*
  active reason de-duplicated, ignoring `reasonVisibleTo`, because a station is
  not a person and filtering by visibility left it with one option (LESSONS
  #24). Two reason-selection rules exist in this codebase and they are not
  interchangeable.
- **Cleaners and returns workers always produce plain `trash`**, whatever the
  model — but they can never reach a saveable machine anyway, because the
  protected-model guard refuses them first. The `: 'trash'` branch is a
  belt-and-braces default, not a live path.
- **Re-classification adds a row, it does not edit one.** A machine moved from
  the pallet to the parts shelf gets a second `TRASH → TRASH` scan. **Anything
  counting removals must take the latest one only** — `lossPerSource` and
  `trashedUnits` use a LATERAL for exactly this. A plain join counts a
  re-classified machine once per pile it has ever been in.
- **Re-classification is bounded by station, not by authorship.** Any tester may
  revise any tester-level decision; a cleaner may revise nothing a cleaner could
  not have made. This is different from the self-correction rule below, which is
  about *your own* scan.

### A live inconsistency, unresolved

**Reason id 6 carries `disposition = 'trash'`** and is pinned to employee 13
(jancinto). Under the rule above, a reason's disposition beats the model — so if
jancinto ever scrapped a Magnifica with it, the machine would go in the **bin
instead of the buyer's pallet**, losing its value silently.

It has never happened: jancinto has only ever scrapped bin-bound stock, and
Domingo is the only person who has ever scrapped a saveable machine. But the
mine is laid. **Only the strip reason should carry a disposition**; id 6's looks
like a leftover from before the model decided routing. Clearing it to `NULL`
would make his scraps follow the model like everybody else's. Raised with the
owner, not yet actioned.

## 1. The idea in one paragraph

Every appliance gets a QR sticker carrying its own serial. From then on the
machine's whole life is **scans**: workers scan it on their phones as they test,
clean, and ship it. A scan is the only thing that moves a machine, and every
scan is kept forever. Everything else — inventory counts, who did what, hours,
sales, losses, returns, payroll — is derived from that one `scans` table.
Nothing is entered twice.

---

## 2. The QR / scan system (the core — understand this)

**The serial** is generated at intake: `S{batch}-{MODEL}-{seq}-{rand}`, e.g.
`S19-ECP3220-0001-DE6Q` (uppercased). The QR image encodes that plain serial
string — nothing else. `src/lib/scan.ts:308`.

**The label** is generated per unit in `admin/intake/[id]/print` using the
`qrcode` package. Two layouts (see §5):
- **4×6 cut-out sheet** — many stickers on one page, cut with scissors.
- **2×1 roll** (`?layout=roll`) — one sticker per physical label, `@page 2in 1in`.

**Scanning** happens on `/scan` (`ScannerClient.tsx`, camera via `@zxing/browser`).
Two paths, and the difference is everything:
- **`POST /api/scan`** — the real move. Writes a `scans` row and updates the
  unit's `state`. All state-machine logic is in `src/lib/scan.ts`.
- **`POST /api/verify`** — **read-only, zero writes.** Just reports where a unit
  is. This is the **only** scanner path admins and managers get: their scanner is
  **verify-only and locked** (no toggle to a moving mode), and `/api/scan`
  rejects admin/manager server-side. **Only workers move machines.** (Earlier an
  admin toggle could switch into move mode; it was removed after it let new-in-box
  units get knocked back and re-cleaned.)

**A worker's `station` decides what a scan does.** A scan never asks "what
next?" — the worker's role fixes the transition, and any illegal move is refused
with a message. This is the rulebook (§3). Workers only ever see the scanner;
they cannot reach `/admin`.

**Four account types.** `worker` (scanner only, the one role that *moves*),
`manager` (floor ops + verify-only scanner, **no money anywhere** — Finance
hidden/blocked, all dollar figures stripped; can do inventory writes), `partner`
(view-only, money included), `admin` (everything; verify-only scanner). Guards:
`requireView` (admin/partner/manager), `requireInventoryWrite` (admin/manager),
`requireFinanceView` + `canSeeFinance` (admin/partner). Role shows as a badge by
the name (top-right).

**Nothing can be undone.** There is no reverse-scan, no unit delete, no batch
delete in the UI. A wrong scan or a wrong intake is permanent without direct
database access. This is the single largest gap — see *Risks*.

---

## 3. The flow (state machine)

**Refurbished** — cleaning is the only mandatory step; repair is a detour:

    a mug          UNPROCESSED → CLEANED → FULFILLED
                                cleaner    packer
    broken         UNPROCESSED → REPAIRED → CLEANED → FULFILLED
                                technician  cleaner   packer

**New in box** — sealed, sold as-is, never repaired or cleaned. Choosing "New in
box" at intake creates it **already in the NEW state, ready to fulfill** — no
check-in scan; the only scan left is the packer shipping it:

    (intake as New in box) → NEW → FULFILLED   (packer)

Cleaners are also testers: a cleaner may take an **unprocessed** unit straight to
CLEANED (or NEW, if new-in-box). Only what the table allows is accepted:

| unit is | technician 🔧 | cleaner 🧼 | packer 📦 |
|---|---|---|---|
| Unprocessed, ordinary model | → Repaired | → Cleaned (or → New) | blocked |
| Unprocessed, **advanced model** | → Repaired | **blocked — must be tested first** | blocked |
| Repaired | blocked | → Cleaned | blocked |
| Cleaned | blocked | blocked | → Fulfilled |
| New (in box) | blocked | blocked | → Fulfilled |
| Fulfilled / Trash / Sold | blocked | blocked | blocked |

**"Advanced model" = any model with a scrap route set** — every Magnifica and
every La Specialista / Maestro. Cleaners never test these, so they may neither
clean an untested one nor pull one from stock. Cheap machines are unaffected.

Either track can be **pulled from stock** (reason required; technician / cleaner
/ returns only, and only *before* cleaning — except the cleaner who just cleaned
a machine has a 15-minute window to still scrap it, to undo a misclick) or be
sold in bulk to a **Client/buyer**. A machine that comes back becomes a
**Return**, re-runs its track from UNPROCESSED on the returns rail, and its sale
price comes back off the books.

**Pulled from stock is four piles, not one bin.** The technician marks a machine
broken and the *model* files it: Magnifica → **Sell broken**, Specialista →
**Warranty**, everything else → **Thrown out**; and his own **For parts** pick
overrides all of it. Only *Thrown out* is a loss. Clients can buy the Sell-broken
pile; the For-parts pile is never for sale.

**The complete train track — every station × every unit state × every
condition, plus trash and the guardrails — is enumerated in
`SYSTEM_REFERENCE.md` §6 ("the full train track").** That is the exact,
code-accurate rulebook; read it to know precisely what each scan does and where
every guardrail sits.

---

## 4. Features, screen by screen

Top nav: **Dashboard · Inventory · Clients · Team · Consignment · Finance**
(**managers don't see Consignment or Finance**). Account menu: **Scans ·
Settings** (admin) **· Scanner** (admin/manager) — plus a role badge by the
name.

- **Dashboard** (`/admin`) — throughput charts, tiles, quick links. Every tile
  and the date picker share one range; the tiles drill into the same window they
  count. "Pulled from stock" counts all four scrap piles; genuine write-offs live
  on Losses.
- **Inventory** (`/admin/inventory`) — sub-tabs **Stock / Intake**. The Stock tab
  is **one main area that swaps between three lenses** — *In the building ·
  Pulled from stock · Returns* — so opening one never appends to the page.
  - *In the building* — clickable stage tiles, chart and per-model table; shows
    **UPC** and **inventory value on hand** (hidden from managers).
  - *Pulled from stock* — the four piles (**For parts · Sell broken · Warranty ·
    Thrown out**), each opening a by-model breakdown and then every serial.
  - *Returns* — machines that came back, with the returns ledger.
  - *Intake* — create a batch → generates serials + units → print labels.
    **Type defaults to "Existing stock"** (trucks are the exception). Each batch
    records **who created it** (name · role) and an optional **shipment** it rolls
    up under (`shipments` table). **No quantity cap:** typing `99999` makes 99,999
    permanent units. Opening a batch is **view-only** — no add-units/re-select
    form; it shows shipment, creator, sticker history, and machine breakdown.
  - *Returns* — log a returned machine; re-enters the flow, reverses its sale.
- **Clients** (`/admin/clients`) — buyers; sell a shipment of many models at
  once. Pick the shelf first: **Working stock** (refurbished and new-in-box as
  separate lines, priced from the matching catalog price) or **Sell broken**
  (priced by hand). The technician's For-parts pile is never offered.
- **Team** (`/admin/employees`, `/[id]`) — workers, stations, and pay. Each
  worker has an **hourly wage** and a **per-machine bonus**. **Wages read
  backwards**: set a wage today and it values all past work retroactively.
  **"Value produced" = machines fixed or cleaned only** (refurb business —
  shipping and new-in-box don't count); a **"Value produced by person" graph**
  (fix+clean, names click through) sits at the bottom, tying out to each person's
  page. Both Team pages use the **same date picker as the dashboard**, and every
  figure on them follows it — including "This week" / "Last week", which run
  Sunday–Saturday rather than as a rolling seven days. The per-person scan timeline is
  **colour-coded by job**. Money on this page is hidden from managers.
- **Finance** (`/admin/finance`) — one page, one ledger, rebuilt 2026-08-02.
  Five figures from Amazon's own ledger, each clickable into its meaning, a
  day-by-day graph, the models that matter to that line, and the raw entries:
  **Sold · Amazon's cut · Refunded · Fees credited back · Amazon net.** Then
  Profit (Amazon net + client sales − payroll − expenses), Paid into the bank
  (what Amazon actually transferred vs what it still holds), Payroll derived
  from scans, and Expenses with their invoices.

  A slider top-right switches **accrual** (dated when the customer bought — what
  a P&L uses) and **cash** (dated when Amazon settled, a median of 12 days
  later). Neither is the true one; real companies keep both.

  Everything estimate-based was removed: the typed sale price, the platform-fee
  percentage, the per-model shipping average, and the day-price editor that
  rewrote historical sale prices. Amazon reports what it actually paid.
- **Scans** (`/admin/scans`) — full immutable scan log.
- **Processed** (`/admin/processed`) — the drill-down behind each stage tile.
  Shows **only the stage you clicked**: a bar chart by model, then that stage per
  model and per person. (It used to end in an all-stages matrix that repeated the
  other four stages on every page — removed.)
- **Pace** (`/admin/pace`) — the page behind the three average-time tiles. Team
  average to repair / clean / ship, then the same per person as bars and a table.
  Pace = the gap between one machine and the next at the same station, ignoring
  breaks over an hour.
- **Losses** — machines genuinely thrown out.
- **Settings** (`/admin/settings`) — sub-tabs **Catalog / Trash reasons / Test Lab**.
  - *Catalog* — the model master list. Upload via spreadsheet (SheetJS); the
    price column is no longer read. The only prices here are CLIENT prices, for
    bulk buyers. A blank
    cell **never overwrites** an existing value; UPCs and prices can be added in
    separate uploads. UPC is reference-only (for looking a model up online).
- **Hours & lunch** — a worker's hours are first-scan-to-last-scan of the day.
  **Lunch is currently paid** (no break is subtracted from pay; the 1-hour
  `BREAK_MS` only affects the pace metric, not wages). *Open question the owner
  flagged for later: whether/how to handle breaks.*

---

## 5. Printing labels (Zebra ZD450, from Windows)

Print from the browser — **no ZPL files**. On the intake print page, a toggle
picks the layout:
- **✂️ Cut-out sheet (4×6)** — default; many stickers per page, cut by hand.
- **🏷 2×1 labels** (`?layout=roll`) — one sticker per physical label for the
  2×1 roll. `@page { size: 2in 1in; margin: 0 }`, one label per page.

Fixed bug (shipped): the first 2×1 label used to split across two stickers,
because the admin layout's `<main>` padding printed as a lead-in. Roll-mode
print CSS now zeroes `html/body/main` and pins the first label to y=0. If labels
slowly *drift* instead, that's the printer — hold its feed button until it
double-flashes to recalibrate to the gaps.

---

## 6. Current state (production)

Snapshot, **6 Aug 2026, 14:20 ET** (grows through the day — check the DB for
live figures):

    catalog        271 products
    platform_map   253 listings  Amazon ASIN -> our model. eBay joins as
                                 platform='ebay', no schema change needed.
    shipments      1 truck       "Shipment 1", id **5** (not 1 — the id and the
                                 name are unrelated). 846 machines, $5,135 cost,
                                 still open.
    units          3,323         every one carries an origin scan
      UNPROCESSED  2,019
      CLEANED        718
      FULFILLED      267
      REPAIRED       147
      NEW             95
      TRASH           77         48 bin · 24 salvage · 5 parts
    sources        284 batches
    scans          4,685
      by a station 1,400         kiosk-authored
    kiosks         1             "returns/existing inventory", user `qrmonster`
    returns        31 units      ordinary stock carrying returned_at
    unit_order_link 124 live
    employees      8 active      the owner's account holds the `verify` station
    schema         **v43**       `SCHEMA_VERSION` in `src/lib/db.ts`

**Labelling is the work right now.** 320 machines labelled today alone; the
kiosk has authored 1,400 scans. `/admin/labelling` is the page for it.

**144 fulfilled machines carry no order link** — up from 129 on 4 Aug, so it is
still growing. Two causes, unseparated: eBay is not connected at all, and some
models sell on a listing while the stock is labelled under a *different* model,
so no machine can ever match. `EN124S` (Pixie aluminium) has **130 sales and
zero machines ever**; `BCO430` has **89 sales and zero machines**. That second
cause is fixable without eBay and is the larger share.

### THE DATE THAT GOVERNS EVERYTHING

**The business was bought on 1 May 2026.** `src/lib/business.ts` holds
`BUSINESS_START`. The Amazon account carries two years, but everything before
that date — 7,036 orders, $1.16M of sales, 876 returns — belongs to the previous
owner. Every derived figure starts at the acquisition. Airbyte keeps syncing the
full history and that is correct; the raw `amazon` schema is Amazon's record, not
ours.

This also explains a trap: volume jumping from ~305 units a month to ~2,232 in
May was **the acquisition**, not growth.

### Money, as of 1 May → 2 Aug

    sold        6,697 units   $835,024
    Amazon fees              −$122,026     14.57% effective, 99.7% commission
    refunds       711         −$117,176     14% of sales — costs more than fees
    credited back              +$15,021
    net                        $610,843
    paid to bank               $531,941     91 transfers, daily

### What is live, and what lags

    money pages       live. force-dynamic, no cache, no mirror table. They
                      query the amazon schema directly on every load.
    Amazon settlement ~12 days median. Unavoidable, and Amazon's own pace.

**Finance dates are when Amazon POSTED the money, not when the sale happened.**
A day's figure is final the moment it appears — it does not fill in later.
Today's sales surface on a row about a fortnight from now. This is stated on the
page because it is invisible otherwise and silently changes what every number
means.

## 6b. Traps that have already bitten, in this codebase

**The full list with reasoning is in `LESSONS.md`.** What follows is the short
form.

Each of these was a real bug, found and fixed. They are listed because the next
person will otherwise find them again.

**`day` is not a usable bare column alias in Postgres.** `SELECT x::date day`
throws a syntax error. Use `AS d` or quote it. Cost three separate debugging
rounds.

**Backticks inside a SQL template literal terminate the string.** A comment
mentioning `` `invoices` `` inside `db.ts` broke the build twice, months apart.

**Joining two aggregates on a shared key fans out.** Sales joined to refunds on
SKU produced a cartesian product and reported **$23.6M of gross against a true
$835k** — 28× inflated, on a page that looked entirely plausible. Total each side
*before* they meet, and always reconcile a breakdown against a total computed a
different way.

**Amazon records sales tax twice** — as a `Tax` charge and again as a negative
`MarketplaceFacilitatorTax` withholding, because Amazon collects and remits it.
Counting the charge without the withholding inflates every machine by its own
sales tax (~$18 on a $299 sale, $138k across the ledger).

**`units.track` is effectively always `'main'`.** The Inventory page defaults to
it. Setting `track='returns'` on a recovered machine makes it *invisible in
stock* — the one place it most needs to appear. Returns are identified by
`returned_at`, not by track.

**Airbyte nulls four date columns on the returns report** —
`DESTINATION_SERIALIZATION_ERROR`, because Amazon sends `DD-MMM-YYYY` and the
fields were declared as timestamps. Airbyte Cloud offers no type override for a
pre-built connector. The refund clock therefore runs from first-seen. The real
fix is UPS tracking: 1,511 of 1,567 returns ship UPS and we hold every number.

**A hardcoded date in derived logic is a slow-acting bug.** The returns import
briefly carried a fixed `2026-05-01` cutoff for what to queue; a year later that
would have meant "everything". Rules that age must be expressed as rules, not
dates.

**Anything reading the `amazon` schema breaks the SQLite sandbox.** That schema
is Airbyte's and exists only on production Postgres. A page that queries it
inline cannot open on a fresh install — fetch separately and tolerate failure.

**Two catalog rows that look like duplicates may be two products.** `ENV120W`
and `ENV120WGCA` are both "white Vertuo Next"; one is plain white, the other is
White Gold, and they carry different ASINs and separate sales. The empty-looking
one held **zero machines but five real sales** — deleting it would have orphaned
that money. **Before deleting any catalog row, check `platform_map`, `units`,
`scans` *and the orders on its ASIN*.** Machines held is not evidence of
disuse. Names are also unreliable evidence: Amazon's feed truncates them at 70
characters, so two genuinely different products can arrive with identical names.

**A shipment's id is not its number.** "Shipment 1" is row **id 5**. The name is
a label the owner chose; the id is whatever the sequence gave. Never assume
`shipments.id = 1` for truck 1 — resolve by name, and note that a query joining
on the wrong one silently returns zero machines rather than erroring.

**An inner join on the actor is a row filter in disguise.** See §0 — it removed
129 scans from the log and the whole dashboard without a word. The moment a
column becomes nullable, every inner join on it changes meaning. Grep for them
in the same change as the migration, not later.

**Never write an invented model code.** Nine were added and removed the same day.
A made-up identifier cannot be verified, will not match what the next person
invents, and looks exactly as authoritative as a real one. Where a product
genuinely has no manufacturer code, use the `UA-` prefix so it can never be
mistaken for one.

---

## 7. Risks worth knowing

- ~~**Code is on one disk**~~ — **RESOLVED.** The code now lives in a private
  GitHub repo (`yudatheboss/unlimitedapptheapp`) with full history, connected to
  Vercel for automatic deploys. A dead Mac no longer means a frozen system.
- **No undo** — see §2. Largest gap.
- **Intake has no quantity cap.**
- **Partners can write to scan/print logs** despite being documented view-only.
- **Known-soft numbers** — "machines handled" counts scans, not machines; one
  scan in a day reads as zero hours (so a verify-only manager shows 0 hours).
  *(Resolved this session: "value produced" no longer counts the full sale price
  at every stage — it now counts only machines fixed or cleaned.)*

---

## 8. Backups & docs

**Three copies.** DB dump → Supabase Storage `backups` bucket, daily 6pm ET.
Local DB dump → `~/UnlimitedAppBackups` every 4h — **now enabled** (launchd job
`com.unlimitedapp.backup` loaded; check `launchctl list | grep unlimitedapp`).
Code bundle → `~/UnlimitedAppBackups/unlimitedapp-code.bundle`, manual.

Re-enable local backups if ever unloaded:
```bash
cp scripts/com.unlimitedapp.backup.plist ~/Library/LaunchAgents/
launchctl load ~/Library/LaunchAgents/com.unlimitedapp.backup.plist
```
Why it matters: the nightly dump lives *inside the same Supabase project*; if
that project is deleted or suspended, the DB and its backups go together — the
local copy is the only one that survives. Run by hand: `node scripts/backup-local.js`.
Restore: `node scripts/restore-backup.js <file.json>` (type `restore` to confirm;
one transaction). Refresh bundle after real work:
`git bundle create ~/UnlimitedAppBackups/unlimitedapp-code.bundle --all`.

Hobby plan = one cron/day; the 4-hourly local job covers the gap for free while
the Mac is on.

| Doc | What's in it |
|---|---|
| **OWNERS_MANUAL.md** | Day-to-day: every screen, workflow, credentials, roles, printing, pricing, returns |
| **SYSTEM_REFERENCE.md** | Exact schema, migrations, invariants, file map |
| **BUILD_LOG.md** | Every decision and why, in order |

---

## 9. Getting in

Admin at `unlimitedapp.net` → username **`Yehuda67`**. (A fresh database still
bootstraps `admin` / `admin123`; rename it immediately.) Forgot password → link
on login (needs **Resend** connected to actually send). Locked out with email
down: a developer mints a one-time link into `password_resets` — see the manual.
Workers only ever see the scanner.

---

## The eBay relister — full state, 13 Aug 2026

> **`EBAY_RELISTER.md` is the full account** — purpose, every step of the evening,
> where a machine goes when it is auctioned, what each button does, and what to do
> when something looks wrong. Read that first; this section is the summary.

Everything below was checked end to end on this date, not assumed.

### Working and verified

| | |
|---|---|
| Credentials | keyset active, RuName created, refresh token minted with all three scopes |
| Compliance endpoint | validated; still answering the challenge correctly in production |
| Business policies | 18 fulfillment, 3 payment, 5 return |
| Inventory location | `GROVELAND` |
| Slots | **17**, nine at 7:15 PM and eight at 8:30 PM, all promoted at 7% (campaign `13886011018`) |
| Relister | dry run puts up 16 of 17 — one is switched off, one genuinely has no stock |
| Poller | runs clean; nothing to poll until something lists |
| Crons | `/api/ebay/run` every 10 min, `/api/ebay/poll` every 15 min (Vercel **Pro**) |
| Every route | all 25 respond; every internal `/admin` link resolves |

### Faults the audit found and fixed

**The stock minimum counted machines already on auction.** Five in the building
with four listed read as five, so the slot listed the last machine believing it
was keeping a cushion of five. Now measured against free stock.

**A sold machine could be relisted.** The picker excluded only *live* auctions, so
a machine that had already been won could go back up for sale while it waited on
the shelf to be packed.

**The preview offered one machine to two slots.** Boxed and unboxed draw on the
same shelf; a live run is safe because each slot writes its reservation before the
next looks, but the dry run writes nothing and so showed one serial twice. A
preview that looks like a double-listing is worse than no preview.

**The runner had no clock at all** — see above. This was the serious one.

### It is running

**`EBAY_RELIST_ENABLED=true` was set on 13 Aug 2026** and one slot is live — see
`EBAY_RELISTER.md` §9 for what to check after the first listing goes up, and why
the other sixteen are off.

### Still open

- **Goflow must publish `available`, not on-hand** — `availabilityByModel()` in
  `src/lib/reserved.ts` is the number it needs. Until that lands, Goflow can offer
  a machine that is already on auction.
- The Goflow scheduled push job (dry run passes 61/61) and the stale-order report.
- The eBay listing's location reads **Clermont**, the inventory location is
  **Groveland**. Harmless — Trading API listings carry their own location — but
  worth aligning.
- The Cert ID should still be rotated when eBay's page allows it.

### First live night — 13 Aug 2026

`EBAY_RELIST_ENABLED=true` is **set**. The relister is no longer a rehearsal.

**Fifteen slots were switched off and one left on**, because until tonight
`RelistItem` had never actually created a listing — every run to that point was a
dry run. The logic was verified; the write path was not. Sixteen auctions going up
at once on an untested write path is an evening spent unwinding listings that
already have bids on them.

The one left on: **Dedica Duo white (EC890W)**, item `287518522821`, 8:30 PM New
York, 1-day auction, $94, one at a time, 39 in the building. Cheap, deep stock,
and a one-day auction so the whole cycle — list, run, end, poll, relist — proves
itself by the following evening.

Every slot's original `active` value is backed up to
`~/UnlimitedAppBackups/deletions/2026-08-13-auction-slots-before-first-live-night.json`.
Nothing but the `active` flag was touched; verified field by field against the
backup.

**What to check after 8:30 PM:** that the listing carries the slot's duration and
price rather than the old listing's (the Opera listing claims 3 days where the
playbook says 1 — if the override does not take, every auction quietly runs three
days), that the SKU is set, that the ad attached to the *new* item id, and that
Inventory reads 39 → 38 with one machine reserved.

**To turn the rest back on** once the loop is proven: restore `active` from the
backup file above.

---

## eBay returns — 13 Aug 2026

**The returns bench now accepts eBay labels as well as Amazon ones.** Same
screen, same buttons, same result: scan the label, the machine and reason come
up, pick a condition, it goes onto the returns track and prints a fresh sticker.

**It is not a second returns system.** `unit_return_ref`, the returns track,
`returned_at`, `intakeReturn` and the kiosk are all untouched. The only new thing
is a second place to look up a scanned reference: Amazon is asked first (a
database read, no network call), and eBay only when Amazon has no answer. Two
marketplaces cannot own one tracking number, so there is no contest to settle.

### The blocker that was actually stopping it

**eBay's return labels are FedEx, and FedEx tracking numbers are 12 digits.** The
scanner's pattern demanded 18 to 22, so a real eBay label was rejected as "not
recognised" before any lookup happened. 12- and 15-digit forms are now accepted;
there is no collision with the 17-digit bare Amazon order id.

eBay order ids are also 2-5-5 digits where Amazon's are 3-7-7, so a typed eBay
packing slip works too.

### Where the data comes from

The **Post-Order API** (`post-order/v2/return`), not the modern Sell APIs. It
takes **no OAuth scopes** — same credentials the relister already holds. Sell
would have needed `sell.fulfillment`, and a scope cannot be added to an existing
refresh token, so it would have meant a third consent round.

Verified against production: 7 real returns, 6 carrying tracking numbers, each
with the item, order, listing title, reason, quantity and buyer.

**The model is read out of the listing title**, matched against the catalog
longest-first. eBay gives no SKU on a return, and the item id is useless here
because a relist mints a new one every night — last month's return names a
listing that no longer exists. Titles carry the model, and these listings are all
titled with it. Confirmed live on three returns: ECAM29084SB, ECAM29084SB,
EC9555M.

**Every tracking number is matched, not just the current one.** A return can
carry two labels — one voided, one live — and whichever is physically on the box
is the one the worker will scan. There is a real example on the account: a USPS
label and a FedEx label on one return.

### Deliberately not done

**Nothing tries to work out which machine originally shipped.** See the serial
principle in `AGENTS.md`: serials matter inside the building and stop mattering
once a machine leaves. A return is a machine *arriving*, so it is booked in as a
returns-track machine of the right model with a fresh sticker.

The owner has flagged this area will change — *"we're going to change some
things"* — so that principle is the first thing to revisit when it does.

### Not yet exercised

No eBay return has been booked in through the bench yet. Return `5326183741`
(ECAM29084SB, arrived damaged, FedEx `875547875160`) was **in transit to the
dock** when this shipped, and is the natural first test.


---

## A second warehouse (New York) — designed, not built

`WAREHOUSES.md` is the full plan. The short version:

**A warehouse is a column, not a second system.** One units table, one catalog,
one clients table, with a `warehouse_id` and a switch in the header. Two of
anything that holds a count is how two counts of one model start disagreeing.

**New York is Groveland with two stations missing.** It holds only NEW and
CLEANED — no tester, no cleaner, no scrapping. Same state machine, fewer doors.

**A transfer is a shipment out and an intake in.** The machine keeps its serial
and its history, so one machine reads as one story across two buildings. It is
never a delete in Florida and a create in New York.

Goflow has exactly one warehouse today (Groveland). New York needs creating there
and mapping before anything can be pushed.

**Three of the four decisions are settled** (17 Aug):

- **eBay is Groveland only.** The relister, `auction_slots` and `auction_listings`
  need no warehouse column at all — just one clause pinning their stock to
  Groveland so a New York machine can never be auctioned.
- **All returns go to Groveland.** This removes a contradiction as well as work: a
  return arrives untested, and a returns bench in New York would have created the
  very unprocessed stock the site exists not to hold. New York runs exactly two
  stations — fulfiller and verify.
- **Clients are per warehouse for now**, built as a *nullable* column on the one
  `buyers` table rather than two tables, so "shared" later is clearing a field
  rather than a migration.

- **New York buys its own new stock; we never move stock between buildings.** So
  transfers are **not built**. But stock does flow one way through the customer:
  **a machine New York ships is returned to Groveland**, arrives untested on the
  returns track, and is Florida's stock from then on. Nothing special is needed —
  the returns bench already books in a machine of the right model without caring
  which building shipped it. New York's stock only ever goes down; Groveland
  slowly gains the machines New York sold.

**All four decisions are settled and the design is complete.** Six build steps
remain, the first two of which touch the scanner and need an explicit go-ahead.

---

## The second warehouse — BUILT, 17 Aug 2026

`WAREHOUSES.md` is the design. This is what actually exists now.

### What is live

| | |
|---|---|
| Buildings | **Groveland, FL** (refurbishes) and **New York, NY** (ships only) |
| Switch | a slider in the admin header — **admins and partners only** |
| Scoped by building | inventory, dashboard, charts, clients, team, scrap piles |
| Schema | v58 columns, v59 defaults |
| Florida | **unchanged** — 5,775 units, 592 batches, 8 staff, 1 station, 11 sales, 2 clients, all tagged Groveland, nothing unassigned |
| New York | empty, which is correct — it has no stock yet |

### Nothing was moved, deleted or rewritten

Every row got a **tag**. No data was altered beyond gaining a building, and the
building it gained is the one it has always been in. Verified table by table:
zero rows unassigned, zero rows in New York.

### How a record learns its building

It is **inherited, never asked for**, so two facts cannot disagree:

- a **machine** takes it from the batch it arrived on
- a **sale** takes it from the client, because the pallet left that client's building
- **staff and stations** take it from the view the admin created them in
- everything else **defaults to Groveland in the database itself** (v59)

That last one matters. Fifteen places insert into these tables. Trusting every
one of them to be found is how a row ends up with no building at all — and a row
with no building shows up on no screen, which is worse than one filed in the
wrong place.

### The rules New York carries

- **Two stations only: fulfiller and verify.** No tester, no cleaner, no
  scrapping. It sits on the *building*, so a Groveland cleaner standing in New
  York still cannot clean.
- **Only CLEANED, NEW, BUYER, FULFILLED.** With returns going to Groveland there
  is no route by which a machine can be UNPROCESSED there.
- **A scan cannot cross buildings.** Deliberately fail-safe: it refuses only when
  both buildings are known and differ, so anything unknown passes and nothing
  that worked yesterday starts failing today. Verified — a Florida scan is still
  accepted, a cross-building scan is refused by name, and a worker with no
  building recorded is still let through.

### Not done, on purpose

- **Goflow** — untouched. The mapping column exists and Groveland's Goflow id is
  filled in, but nothing pushes or pulls. That integration has not been done yet.
- **eBay** — Groveland-only by decision, so the auction tables have no warehouse
  column at all. A column there would be a lie somebody would eventually use.
- **Transfers** — not built. New York buys its own stock. The only way a machine
  crosses is a customer returning it to Groveland, which the returns bench
  already handles without knowing where it shipped from.

### Watch for

The migration runs on the **first request that touches the database**. Redirects
to the login page do not, so after a deploy the schema can read one version
behind until something real hits it. It is not stuck — it just has not run yet.

---

## Two warehouses — finished, 17 Aug 2026

**Same features in both buildings. Data never mixes.** That is the whole rule.

### What was done to the existing data

**Nothing was moved, deleted or rewritten.** Every row gained a label naming the
building it was already in, and every one of them said Groveland:

| | |
|---|---|
| units | 5,775 |
| batches | 592 |
| staff | 8 · stations 1 |
| clients | 2 · sales 11 |
| unassigned | **0** |

New York was created empty. Adding stock to it was tested end to end: three
machines onto a New York batch left Florida's count untouched at 14, and the two
inventories read separately.

### The mistake I made, and the fix that prevents it

I added a "which building" argument to the metric functions, **made it optional**,
updated some callers and missed the rest. A page that passed nothing got **both
buildings**. Worse, the audit I wrote read the SQL, saw `warehouse_id` inside the
function and reported it scoped — it was checking the query, not the caller.

The owner found it by using the app: New York showed Florida's trucks, batches,
deliveries, scrapped machines and raw scan log.

**The argument is now REQUIRED and first.** The build fails until every caller
names a building. Turning that on surfaced **21 call sites** silently showing both
warehouses — Losses, Inventory's pulled-stock lens, labelling, pace, processed,
finance payroll and costs, today's intake. All fixed.

Two lists were not going through those functions at all and were fixed directly:
**the intake page's batches/deliveries/trucks**, and **the raw scan log**.

The scan log deliberately keeps rows whose unit is unknown. A refused scan of a
code that is not ours has no building, and those are exactly the rows somebody
opens that page to find.

Verified per building rather than asserted: scan log Florida 13 / New York 3 (all
three unknown-code refusals); intake Florida 1 batch / New York none.

### The list, so this cannot happen quietly again

- **`BUILDING_FEATURES.md`** — read before building anything: which tables belong
  to a building, which are shared on purpose, who may see what, and what counts
  as work.
- **`npm run scope:check`** — reads the source, lists every query that touches a
  building's data, and exits non-zero if any is unaccounted for. Three piles:
  scoped, reviewed with a written reason (`scope-ok:`), or unaccounted for. The
  third should be empty.

The compiler is the real guard now; the audit is the second pair of eyes.

### New York's rules

**New York does the full range as of 25 Aug 2026** — every state and every
station, exactly like Groveland. `warehouses.refurbishes` is 1 for both.

It was never enforced on the building. `stationsAllowedAt` and `statesAllowedAt`
claimed to do that and were never called by anything; New York held five `VOID`
units the whole time they were supposedly forbidden. Both are gone. What limited
New York was that all three of its workers held `fulfiller` alone.

**So a building's capability is its people.** Give a New York worker `tester` or
`cleaner` in `employees.stations` and they can test or clean; until then they
cannot, whatever the building says.

A scan cannot cross buildings. Fail-safe: it refuses only when both buildings are
known and differ, so nothing that worked yesterday starts failing today.

### Left alone deliberately

**Goflow** — untouched, no push or pull. **eBay** — Groveland-only, pinned in the
relister's stock query, so the auction tables need no warehouse column.
**Transfers** — not built; New York buys its own stock.

---

## The clunk — 3.4s to 0.9s

Measured before changing anything, and it was not where it looked.

**The database answers in 3 milliseconds.** The wait was eight thousand scan rows
crossing the network — and the dashboard did it **twice, in series**: once for its
tiles, then again inside the chart, which re-fetched the same rows.

Two changes, neither of which alters a single figure on screen:

- the chart is handed the scans the page already holds
- reads that do not depend on each other run together instead of one after another

**3,355ms → 948ms.**

### The other half was silence, not speed

Clicking a link left the browser sitting on the old page with nothing moving,
which reads as a hang even when the wait is short. Every admin page now has a
skeleton that appears the instant a link is clicked — grey shapes in the layout
about to arrive, not a spinner, because the shape of the page is more reassuring
than an animation that could mean anything.

**Where to look next if it still drags:** `scansInRange` pulls every scan in the
range and adds them up in JavaScript. Counting in SQL would return about twenty
rows instead of eight thousand. It is the bigger win and the riskier one, because
those totals are what the dashboard, payroll and the leaderboard are built on.

---

## Serials, stock and reservations — settled 17 Aug 2026

**`SERIALS_AND_STOCK.md` is the full rule.** The short version:

**One serial is one machine, and the count can never move.** Six hundred serials
means six hundred machines. Keeping serials and stock as separate numbers was
considered and rejected — two numbers drift, and then neither can be trusted.

**Which serial carries a commitment does not matter, and fixes itself.** Sell 200
to a client and 200 serials are marked sold. The moment a worker scans one that
did not actually leave, the sale moves to another identical machine and the scan
carries on. Same for an eBay reservation when a packer ships that machine for
something else.

The worker is never told and never scans twice. The correction goes to the scan
log for the office.

### Built today

The swap existed for client sales and **not** for auction reservations, so a
packer could ship the machine an auction was selling and nothing would move. It
now does, verified: reservation hopped machines, reserved count stayed at 1, the
scanned machine shipped, and the log recorded it.

The audit that followed found one more: the **client-sale swap could promote a
machine that was on an auction** — promising one machine to a client and a bidder
at once — and it ignored which building it was picking from. Both closed.

### Still to come — Goflow

Nothing pushes to Goflow yet, so nothing leaks today. When it is built it must
publish **`available` (on hand − reserved), never on hand**, and it must **never
change a machine's condition to hide it**. The machine really is cleaned and
really is on the shelf; what changes is the quantity offered.

---

## Full sweep — 17 Aug 2026

Two audits, both now runnable on demand.

### `npm run scope` — does anything show one building another's data

Reads the source and puts every query that touches a building's tables into one
of three piles. Started at 97 unaccounted for; **now 10**, none of them a leak
anyone can see — whole-business finance totals and one-off lookups.

**Real leaks found and closed in this sweep:**

- **A client sale loaded machines from any building.** A Florida pallet could
  take New York stock, moving machines between warehouses on paper while the
  shelves stayed exactly as they were. It now loads from the client's own
  building.
- **The clients page showed every building's sales and offered every building's
  stock** in the sale form.
- **The inventory shipment filter** offered other buildings' trucks.
- **The kiosk's truck list** did the same.
- **A new truck** was created with no building of its own.
- **The reserved list and availability** were pinned to Groveland rather than
  asking which building.

Marked as deliberate, with the reason written beside them: whole-business finance
totals, the "always keep one admin" rule, and client-name uniqueness — all of
which are about the business, not a site.

### `npm run audit` — is the data itself still true

Sixteen checks against production. All pass.

```
one serial = one machine, no duplicates
no machine reserved twice
every reservation points at a real machine
live auctions hold machines still in stock
free stock is never negative              137 models checked
nothing promised to a client AND a bidder
every row in all 8 tables has a building
every sale sits in its client's building
every machine sits in its batch's building
```

**Run `npm run audit` after anything that touches stock.** It is the difference
between believing the count and knowing it.

---

## Where to look when something seems wrong

- **`KNOWN_ISSUES.md`** — everything known to be wrong, unfinished, or waiting to
  bite, with what would set it off. Includes what was deliberately left alone and
  why, so nobody re-fixes a decision.
- **`npm run audit`** — 16 checks on the data: one serial one machine, nothing
  reserved twice, nothing promised to a client and a bidder, free stock never
  negative, every row in a building.
- **`npm run scope`** — every query that could show one building another's data.
- **`SERIALS_AND_STOCK.md`** — the counting rules.
- **`BUILDING_FEATURES.md`** — read before adding a feature.

---

## 19 Aug 2026

**QR coding is its own metric.** The dashboard used to count a QR-coded machine
as tested, because the origin scan lands on REPAIRED or NEW just like a tester's
scan. Corrected: Florida's "tested" was overstated 52%, New York's 100%. QR
coded is now the amber bar on "Items processed by hour" and is kept out of the
tester leaderboard and the pace averages. There is **one** QR metric, not two —
"QR codes per hour" already existed and keeps its tile; no second tile was added.

**eBay is Groveland-only, on the screen as well as in the runner.**
`/admin/ebay` never read the warehouse switch, so New York showed Groveland's
listings and reserved machines. It now says eBay belongs to Groveland and shows
nothing else, and all seven eBay actions refuse outside Groveland.

**New York holds 25 Theragun G3PRO** (batch 1507) plus 3 Arte Evos, all NEW, all
correctly attributed. **Nobody can scan them:** all eight employees and the only
kiosk are Florida, and the scanner refuses cross-building scans. New York needs
at least one account before that batch can move.

**Open:**
- 421 Goflow listing mappings still mapped; unmapping is GUI-only, ~4 clicks each.
- Both eBay stores in Goflow point at the **same eBay account**, so every order
  imports twice. Likely the bulk of the 192-deep Review queue.
- 28 Vertuo models with zero stock are live on Amazon.
- Theragun G3PRO carries no price, so it is invisible on value-sized charts.

---

## 20–21 Aug 2026

**Read this section first. Figures are from production on 21 Aug, not from the
last time somebody wrote them down.**

### Needs a decision from the owner

- **Two machines sold on eBay that were never cleaned, and neither has shipped.**
  `S57-EC890W-0001-FPMJ` (Dedica Duo white, UNPROCESSED) and
  `S179-ECAM22022B-0001-89UT` (Magnifica Start, REPAIRED). Both went up before
  the cleaned-only rule landed on 18 Aug. Test and clean before they ship, or
  cancel the sales. **Still catchable.**
- **One administrator.** Eight workers, one manager, one partner, one admin. If
  that account is lost, nobody can add a warehouse, create an account or reset
  access. Fifteen-minute fix, no engineering.
- **29% of stock is unpriced** — 1,815 of 6,189 machines across 113 models count
  as $0, so stock reads $430,909 and the true figure is higher. Worst blanks:
  371 MQ5027, 347 ENV155SAE, 72 Travel Mugs, 67 G3PRO, 56 Theragun Elite. The
  price editor is on Settings → Catalog, sorted worst-first.
- **Two Amazon ASINs still unmapped** and they have been returned before:
  `B09WDBDGBZ` (DJI Mini 3 Pro, 9 returns, all May 2026, five of them
  `CR-SWITCHEROO` — a fraud run; product no longer sold) and `B09B1VGZK2`
  (Braun MQ9199XL, 3 returns; the catalog has MQ9137XI, which may or may not be
  the same machine). Each needs one human decision; there is no signal in the
  data to derive them from.
- **The relister still contains a dead branch** that would draw sealed NEW stock.
  No listing uses it. The owner has twice said eBay is cleaned-only.

### Shipped and verified

- **Consignment SKU linking (v73, 2 Sep 2026).** A master model list
  (`consignment_skus`) is the spine; both sides link to it and neither links to
  the other. The link lives in `consignment_line_sku`, keyed `(side, line_id)`
  and unique on it, and **nothing is ever written to a document line table** —
  those rows say what a document said. Route
  `/admin/consignment/link/[side]/[id]` puts the PDF beside the lines, one model
  and one units box per row. **No link counts until `confirmed_at` is stamped by
  a person**; a row where a name has been confirmed before opens pre-selected and
  marked Suggested. Suggestions are exact previously-confirmed names only, never
  fuzzy. `qty` is separate from the line quantity on purpose: "45 x 10 CT Vertuo
  Pods" is 450 capsules. Models retire and never delete, so a June settlement
  keeps resolving. `/admin/consignment/by-sku` gives provided, sold and
  outstanding per model with the count of unlinked lines beside every figure.
  Any settlement or deal, however old, opens and links today. Lines are read
  `ORDER BY sort_order, id` so the screen matches the PDF; `consignment_files`
  has no such column and is read by `id`. On the tab the order number itself
  opens the link screen and the "3 of 24 linked" badge only states progress:
  the deal page is no longer part of that walk. A line that is not consignment
  goods (a replacement part, a warranty swap) is dropped from every count by a
  row in `consignment_line_dropped` (v74), never by deleting the line: the
  document still says what it says. Every counting query pastes the one
  `droppedSql(alias, side)` fragment, the same discipline `bookkeeping = 0` gets
  on the scan side. `money` deliberately still reads every line.
  **The model list ships with the app**: the owner's "model standardization"
  sheet is seeded on boot into an empty table (44 models, his order, his nine
  headings) from `src/lib/consignment-sku-seed.ts`, and never overwritten after
  that. Three sheet rows had no code and were given one by the app, each saying
  so in its notes. A second exact pre-selection source is the model CODE: our
  manifests print `model_number` on every line and the list is keyed on that
  number, so our own deals identify themselves. Nine codes on the sheet match no
  model we carry, which the Model list screen states per row; `EO24OVEN` is the
  one worth checking, since the Livenza oven we carry is `EO241250M`.
- **Pods are counted apart from units (2 Sep 2026).** A capsule is not a unit and
  the two are never added together. `Tally`, `TallyDoc` and `SkuSettlement` carry
  `units` and `pods` as separate fields, so there is no combined total anywhere
  to print by accident. A model counts in capsules when it sits under the owner's
  `PODS` heading, decided by `isPodCategory` in TypeScript and `podSql` in SQL,
  both from one constant — no new column and nothing to keep in step. **Why it
  had to happen:** a box of loose pods is 500 and a machine is 1, so one total
  was a capsule count wearing a machine count's label; 12,680 capsules buried a
  few hundred machines. *"It shouldn't be mixed in with the other units sold...
  it's adding up the item numbers too much."* On the tab pods are **stated, never
  subtracted**; the subtraction is on **By model**, where the Vertuo shortfall
  reads as a negative and `KNOWN_ISSUES.md` explains it. Proven by the pod
  section of `scripts/consignment-smoke.mts`. It also fixed a subtraction pods
  had already broken: "how much is not linked yet" was the document total less
  the linked total, and a pod line links as ten or five hundred times its own
  number, so a fully linked deal reported hundreds of unlinked units. It is
  counted on the lines themselves now.
- **The consignment tab, stripped back (2 Sep 2026).** The first version of the
  pod split shipped decorated and was rejected on sight: *"the number is
  misaligned with the purple number... a lot of copy that we don't need... the
  red and purple lettering is bullshit... it's hard to look at."* Four rules came
  out of it and they are written into the doc comment on
  `src/app/admin/consignment/page.tsx`, which is the thing to read before adding
  any figure to that screen: **one figure per pane with its noun on the same
  baseline** (two stacked number-over-label pairs of different digit widths never
  line up, which was the misalignment); **colour is for links, not for numbers**;
  **one grey line under a figure, not three**; **pods stated, never subtracted,
  up here**. The violet hero panel is gone — it repeated three figures the panes
  below already printed. Deals, settlements and payments are three equal panes
  across. Checked at 375px.
- **The consignment tab, third pass (3 Sep 2026).** Deposit accounts and
  providers moved to `/admin/consignment/settings`: a dashboard was half
  settings screen. The **provider filter is gone** — only deals carry a
  provider, so narrowing moved the deals and left the money and the sold figure
  untouched, which is exactly what the owner reported (*"I selected a provider,
  everything stayed the same"*). Per-provider figures were already on
  `/admin/consignment/providers/[id]`, which nothing linked to; Settings links
  to it now. **Still-out is a table**, three labelled columns and two rows, so
  six figures are read by looking rather than parsed out of a grey sentence.
  And a round of copy went: the three pane sub-labels, both form paragraphs, the
  page subtitle, and the explanatory prose on the payment screen. The rule that
  came out of it is a guardrail — *a screen states, it does not explain*.
- **Every record page shows its PDF (2 Sep 2026).** The linking screen has put
  the document beside the lines since it was built; the deal, settlement and
  payment pages offered a filename in blue. `src/components/DocumentViewer.tsx`
  is that viewer extracted — tabs, the new-tab escape, the empty state — and all
  four screens use it, including the linking screen, which no longer keeps its
  own copy. Only the height differs. A payment shows **Their proof** and **Our
  receipt** as two tabs, the receipt tab appearing only when the receipt will
  actually issue. The tab index is clamped rather than trusted, so a file list
  that shrinks between renders cannot leave a blank frame with no way back.
  **Note for whoever screenshots this**: Chrome's PDF plugin does not render
  into captures, so the viewer photographs blank on every one of these pages
  including the linking screen. That is the camera, not the page.
- **Download all, on each consignment pane (2 Sep 2026).** One zip per side:
  every filed deal, settlement or payment document, plus the generated receipts
  under `Receipts/` on the payments side. **No new dependency** — everything it
  packs is an already-compressed PDF or JPEG, so `src/lib/zip.ts` writes stored
  entries and the container by hand, about 200 lines, proven against the system
  `unzip` by `scripts/zip-check.mts` (`npm run check:zip`). The building comes
  from the signed-in user rather than the URL, and every entry name is sanitised
  against path traversal. Names drop a duplicated leading date and repair the
  mojibake sitting in some stored filenames, where an em dash was written UTF-8
  and read back Windows-1252. Measured on production: 33 settlements, 0.6MB,
  14 seconds.
- **A receipt states what the record holds (2 Sep 2026, schema v75).** Thirteen
  receipts were checked against the bank and two faults were the same bug twice:
  the template supplying a fact the database never held. *"'received by wire' is
  hardcoded on every receipt, and it's wrong on most of them"* — three payments
  were Bank of America P2P pushes, two internal transfers, one printed "by wire"
  while its own reference field read "ACH". And the serious one: *"'RECEIVED BY:
  Unlimited Appliances Corp' on R-000012 and R-000013, but that money went into
  Torch12 Corp's Bank of America account."* A document asserting an entity
  received funds the bank says it did not.
  **The rule now**: every clause comes from the record or is absent. No method
  recorded, no method named. No deposit account, **no receipt at all** — it
  refuses with a sentence naming the fix, because an unissued receipt is a task
  and a wrong one is a liability. `consignment_deposit_accounts` holds the
  accounts (entity, bank, **last four digits only** — no column can hold a whole
  number); `consignment_wires.method` and `.deposit_account_id` say which applies
  to each payment, recorded on `/admin/consignment/wires/[id]`. Also added,
  because the review asked for them: what the payment was applied to (read from
  the allocations that already existed, no new storage), an issue date separate
  from the date received, and the payer's legal name beside the trade name so a
  receipt ties back to a statement. A signature line naming whoever clicked was
  added and removed the same day: it printed a login on paperwork going to
  another company, and the document is issued by the company. **No backfill** — see `KNOWN_ISSUES.md`: the thirteen
  existing payments issue nothing until somebody records the two facts, which is
  the feature rather than a bug.
- **A payment carries two documents (2 Sep 2026).** The bank confirmation VIP
  sends is *their* proof the money left; a **payment receipt** is ours saying it
  arrived. Every payment row has a **Receipt** link to
  `/api/consignment-receipt/[id]`, which renders the PDF from the wire row:
  our letterhead, payer, the amount as a figure and spelled out in words, the
  day, their confirmation number and memo. **Nothing is stored and there is no
  schema change** — every fact is already on `consignment_wires`, and the receipt
  number is derived from the payment id so two prints cannot disagree. That is
  deliberately the opposite of the client invoice, which IS stored because it
  quotes an address and prices that change; `GUARDRAILS.md` carries the
  distinction. **Not built, and it needs Yehuda:** an archived copy frozen at the
  moment it was sent. That wants `consignment_files.doc_type` widened plus
  `generated` and `archived_at` columns, which is a schema change.
- **Settlement labels fit their row.** The label, the linked badge and the
  figures all sat in one `truncate` span, so a long period ate the row's own
  link. Only the name truncates now, and `dateRange` drops what repeats:
  `Aug 20–24, 2026` rather than `2026-08-20 to 2026-08-24`.
- **Prices consolidated to one number.** Five columns collapsed into
  `catalog.avg_price`. A click-to-edit editor on Settings → Catalog, with a
  "Missing prices" card listing only models that are unpriced *and* on a shelf.
  **A partner can edit it** — the one write a partner has; see GUARDRAILS.md.
- **The returns ledger names who assessed each return.** It was saying "not
  processed yet" over finished work: the returns bench is a kiosk and the query
  inner-joined employees, `returned_at` and the assessment scan are equal to the
  millisecond so a strict `>` excluded it, and TRASH did not count as assessed.
  56 returns now name their assessor; 71 read "not processed", and exactly 71
  are genuinely UNPROCESSED.
- **eBay relister.** Links only render for live auctions (an ended listing's URL
  drifts onto a stranger's item). Listings with nothing to sell switch themselves
  off — **6 of 17 did so overnight**. "Relist today" and its actions are deleted.
  An auction now records which listing created it (`slot_id`, v64), so two
  listings of one model stop cancelling each other out. **All 8 live auctions
  are on cleaned machines.**
- **DJI drones consolidated**, in the app *and* in Goflow. Four Mini 2/Mini 3
  models, all 17 DJI models verified name-for-name across both systems, six
  duplicates deactivated in Goflow. **Goflow item numbers can never be renamed** —
  their own docs — so the fix was renaming display names and creating the two
  missing SKUs.
- **Catalog categories** (v63) — coffee / appliance / accessory / electronics.
- **All means all**: the combined view works on every read page, verified figure
  by figure against each building.
- **Mobile**: the nav gets its own row; tables scroll themselves; nothing may
  exceed the viewport.
- **Adding a team member works.** The INSERT named 13 columns and supplied 12, so
  it had never worked once. `scripts/check-inserts.mjs` now fails the build on
  any mismatch.
- **Specialista Touch mapped** — ASIN `B0F6DY1DGR` → `EC9455M`. It was the only
  Specialista without an Amazon mapping, which is why a return could not identify
  itself.

### Known and deliberate

- **Auto-mapping new products is mostly impossible from Amazon's feed.** Tested:
  UPC match 0, model-in-title 0, model-in-SKU 0 against the 54 unmapped listings.
  Amazon puts the *ASIN* in `product_id`, `item_name` is null on unmapped rows,
  and their SKUs are generated gibberish. **The one signal that works is our own
  SKU convention** — 101 of 251 mapped listings carry the model number in the
  seller SKU. Creating every new Amazon listing as `ULN-<model>` / `UVG-<model>`
  would make a nightly auto-mapper deterministic. Not built; proposed.
- **Both Goflow eBay stores point at the same eBay account**, so every order
  imports twice. Proven three ways. Likely most of the 192-deep review queue.
  One connection should be removed; the owner has not said which.
- **421 Goflow listing mappings** remain; unmapping is GUI-only, ~4 clicks each.
- **28 Vertuo models with zero stock are live on Amazon** — a stockout listing,
  not a catalog problem.
- **7 duplicate catalog rows** identified, none deleted. Clearest: `310731-01`
  duplicates `HS01P` (Dyson Airwrap, 100 units on the live row).
- **New York has no Goflow warehouse id**, so its 1,337 machines are invisible to
  Goflow entirely.
- **No unit test suite.** Verification is three build-gating scripts, a scope
  audit, and a dashboard that runs two implementations against each other.

### The structural gap

There is no configuration layer. Warehouses, eBay credentials, roles, trash
routing and protected models all live in source or in rows only a developer can
reach. A full audit on 20 Aug set out the recommended order: second admin →
price the top blanks → remove the duplicate Goflow store → bring ROADMAP.md
current → warehouses screen → per-warehouse channel settings → roles as data.
The last three touch schema and each needs an explicit decision.

## Consignment reconciliation — SHIPPED 28 Aug 2026, two things still open

**What landed.** Reconciliation runs on **buckets** (schema **v71**). A bucket is
a name the owner chooses; every product name on either side of the book maps
into one, and placed minus sold is computed per bucket. `kind` splits machines,
which subtract, from pods, which cannot.

Production is seeded: **36 buckets, 152 names, 0 unmapped**, every mapping
written as `suggested` because they were derived rather than decided. The result:

| | placed | sold | still held |
|---|---|---|---|
| machines | 3,696 | 2,548 | **1,148** |
| pods | 206 | 793 | not counted, $12,588 sold |

Only two buckets do not reconcile: **Hoover** (10 placed as "washers", 18 sold
as carpet cleaners) and **Blender, other** (a Triforce sold once, never placed).

**Files:** `src/lib/consignment-buckets.ts`, `/admin/consignment/buckets`,
`/admin/consignment/holding`, bucket actions at the bottom of
`src/app/admin/consignment/actions.ts`.

**Still open, and both need Yehuda:**

1. **Write-offs and unrecorded replacements.** Two dated adjustments against a
   bucket. This is where the inexactness gets booked instead of drifting.
   *"a few washers and pops were defective and we sent him more without
   recording them."*
2. **Hoover.** Two deliveries, or is a "washer" the same machine as a carpet
   cleaner? Cannot be resolved from the paperwork.

**Do not** revive line-to-line matching, and do not backfill
`consignment_wire_allocations`. Both are in `KNOWN_ISSUES.md` with reasons.

---

## OPEN — Consignment UX rebuild (26 Aug 2026 night) `NEXT BOT: CLAUDE`

**Do not build this in a docs PR. Do not merge a redesign without Yehuda's eyes
on it.** This section is the handoff for Claude in Cursor, who owns the actual
Consignment UX. Head Developer's redesign was cancelled the same night.

### What Yehuda said

> The Consignment tab looks like crap and I do not understand it. I am handing
> the rebuild to Claude.

Specific pain, quoted honestly:

- **New placement → Seller defaults to Dan Heisler.** Wrong. Dan is a **client**
  (bulk buyer), not a consignee/seller. The dropdown is the `buyers` table
  (Clients list) reused as "seller" because VIPLiquidations lives in that same
  table. Today it defaults to `sellers[0]` — first row by `ORDER BY name`, which
  is Dan alphabetically. Nonsense on open.
- **From Clients vs Manifest** — too many doors. He does not know what the tab is
  for or which path to take.
- **Placement / Upload report / Record wire** — he hates "Placement" and wants
  **Deal / Settlement / Payment** to match the Drive folders. Standing request.
- **Split terms were not obvious** — waterfall (#1–5) vs straight 50/50 (#6+).
  The form labels *Cost back first, then split* and *Straight split of net* exist
  but the overall screen did not teach why.

### Direction he sketched (not built — Claude's job)

- A real **seller** concept. Not "pick a client and call them seller."
- **Settings → Companies** (not just "company details"): every company grouped,
  **multiple addresses per company**, then pick sellers (or person details) from
  that company.
- **Clients** (Jeremy, Dan Heisler) stay clients. **VIPLiquidations** is a
  consignee/seller in the recon sense. Those are different roles and the UI must
  stop conflating them.
- **Simplify the tab.** Two ingest paths exist for a reason (our lots already left
  via Clients vs historical/third-party Drive PDFs) but the current UI failed to
  explain that. Make it obvious or collapse it — without ever calling
  `bulkMoveToBuyer` for historical Drive files and without draining stock.

### Hard nos for any redesign (unchanged)

| Rule | Why |
|---|---|
| `scan.ts` untouched | live warehouse |
| No `sale_price` from consignment reports | consignment money ≠ Finance revenue |
| No wires in `expenses` | wires live in `consignment_wires` |
| Drive folder **read-only** | shared with Kevin/VIP; never mutate |
| Historical manifest **never** `bulkMoveToBuyer` | stock already left or never ours |
| Delete unmatched only (PR #5) | admin, two-step confirm; frees import key |
| Admin login **Yehuda67** | not `admin` |

Read **§ Consignment tab — LIVE** below for how the tab works today. Read
**OWNERS_MANUAL § Consignment outstanding** for day-to-day operation. The math
and guardrails are in `GUARDRAILS.md` and `src/lib/consignment-math.ts`.

### Where the Consignment tab lives (open these first)

Paths verified on `main` after PR #5 (`ce864ca`). **Do not touch**
`src/lib/scan.ts`, `bulk_moves.sale_price`, `expenses` for wires, or the VIP
Drive folder (read-only).

**UI** (`src/app/admin/consignment/`)

| File | Role |
|---|---|
| `page.tsx` | Home — outstanding **by provider** (`figuresByProvider`) |
| `placements/new/page.tsx` + `PlacementForm.tsx` | New deal — **From Clients** vs **Manifest** toggle, terms, lines |
| `placements/[id]/page.tsx` | Deal detail — lines, sold/remaining, files, freight note |
| `placements/[id]/page.tsx` + `DeletePlacementButton.tsx` | PR #5 admin delete (two-step confirm) |
| `reports/new/page.tsx` + `ReportUpload.tsx` | Settlement upload, parse preview, hybrid match UI, confirm |
| `reports/[id]/page.tsx` | Confirmed settlement detail |
| `wires/new/page.tsx` + `WireForm.tsx` | Incoming payment — amount received, FIFO preview, save |
| `providers/[id]/page.tsx` | One provider's placements, reports, wires |
| `actions.ts` | All server writes — see list below |
| `loading.tsx` | Route loading shell |

`src/components/AdminNav.tsx` — **Consignment** tab sits immediately **left of
Finance** (`money: true`, hidden from managers like Finance).

**Server actions** (`actions.ts`)

| Action | What it does |
|---|---|
| `createPlacementAction` | From Clients import or Manifest; forces provider=us on import |
| `createReportAction` | Confirm settlement; refuses over-match (sold > remaining) |
| `createWireAction` | Incoming wire + `allocateFifo` onto owed settlements |
| `deletePlacementAction` | PR #5 unmatched delete only |
| `recognizeSheetAction` | Manifest upload matched to our generated sheet → offer Clients import |
| `bulkMoveLinesAction` | Lines for a Clients lot (`linesFromBulkMoveGroup`) |
| `openLinesAction` | Open placement lines for a seller (report matching) |
| `owedAction` | Settlements still owed (wire form preview) |
| `signConsignmentUploadAction` | Signed upload URL for consignment bucket |
| `createProviderAction` | Add a `consignment_providers` row |

**Domain**

| File | Role |
|---|---|
| `src/lib/consignment.ts` | Placements, lines, reports, wires, files; `figuresByProvider`, `existingConsignmentMoves`, `linesFromBulkMoveGroup`, `insertPlacement`, `insertReport`, `insertIncomingWire`, `owedOnReports`, `listSellers` (reads `buyers`) |
| `src/lib/consignment-match.ts` | `suggestMatch` (exact SKU auto, fuzzy name below threshold), `allocateFifo`, parsers |
| `src/lib/consignment-math.ts` | `splitLine`, `apportionRefunds` — only place share arithmetic lives |
| `src/lib/storage.ts` | `signedUploadUrl(filename, "consignment")` |
| `src/lib/db.ts` | `SCHEMA_VERSION` (**70**); tables `consignment_providers`, `consignment_placements`, `consignment_placement_lines`, `consignment_reports`, `consignment_report_lines`, `consignment_wires`, `consignment_wire_allocations`, `consignment_files`; unique index `consignment_placements_one_import` on `(bulk_move_buyer_id, bulk_move_at)` |
| `src/app/api/consignment-files/[id]/route.ts` | Signed download of uploaded/generated consignment PDFs |
| `src/app/api/consignment-receipt/[id]/route.ts` | The payment receipt PDF, rendered from the wire row on request |
| `src/lib/receipt.ts` | What a receipt says, and the amount spelled out in words |

Over-match refusal lives in **`createReportAction`** and the **`ReportUpload`**
preview (not only in `consignment-match.ts`).

**Data model in one paragraph.** The **`buyers`** table is the Clients list and
is **reused as "seller"** in consignment (`consignment_placements.seller_id` →
`buyers.id`). That is why **Dan Heisler** appears in the Seller dropdown: he is
a client row, and `listSellers()` returns all non-demo buyers ordered by name —
Dan is first alphabetically, not because he is the consignee. The live consignee
is **VIPLiquidations** (`buyers` id **2**). **`consignment_providers`** holds
who owned the goods (`is_us = 1` for Unlimited Appliances Corp). A
**placement** (`consignment_placements` + `consignment_placement_lines`) is what
went out. A **report** (`consignment_reports` + `consignment_report_lines`)
records what sold; each report line may link to a `placement_line_id`.
**Incoming wires** (`consignment_wires` + `consignment_wire_allocations`) record
what arrived and allocate **FIFO onto reports** (`report_id`), not placements.
**Clients lots** that already left as consignment are `bulk_moves` with
`deal_kind = 'consignment'`, grouped by `(buyer_id, performed_at)`; import
links via `bulk_move_buyer_id` + `bulk_move_at` without rewriting those rows.

**Claude's next job (do not implement in a docs PR):** Settings → **Companies**
(grouped, multiple addresses), real **sellers** vs **clients**, kill the Dan
Heisler default, make **From Clients** vs **Manifest** obvious or collapse it,
rename UI to **Deal / Settlement / Payment**.

---

## 26 Aug 2026 — Consignment tab — LIVE

**Where it is:** `/admin/consignment`, the **last** top-level tab, to the right
of Finance and behind a divider, in violet rather than slate. It is a different
part of the business — goods that are not ours, sold by somebody else, settled on
paperwork rather than on our own scans — and sitting it between Team and Finance
read as one more view of our own operation. Admin and partner can open it (the
same money gate as Finance). Managers cannot see the tab and the route refuses
them. Schema **v70** (`SCHEMA_VERSION` in `src/lib/db.ts`).

**The home page is the three folders, left to right, in the order the money
moves** (redesigned 27 Aug 2026). It used to be one table of providers and three
buttons: with three placements, two settlements and two wires on file it showed
none of them, and you had to know to click into a provider first. Now each folder
is a column carrying its own recent list and its own add button —

    1 Deals  →  2 Settlements  →  3 Payments
    what went out   what sold        what was paid

**Named as the Drive folders are named**, which was a standing request: Deal,
Settlement, Payment — not Placement, Report, Wire. The tables and the code keep
their own names; this is what the screen says.

— above a money strip that says which total it is stating. "Paid in" counts wires
**allocated to a settlement**, so an unallocated wire used to read $0.00 beside a
column plainly showing the money; the tile now names the unallocated remainder,
and "Owed to us" names the unmatched report lines when there are any. Two zeros
that looked broken now say what to do next.

Yehuda signed off; Head Developer owns the model.

This is **not** a second warehouse, not a second stock counter, and not Finance.

**The live consignee is VIPLiquidations** — `buyers` id **2**, Orlando. The
real paperwork lives in the shared Google Drive folder **"VIP Liquidations x
Unlimited Appliances"**. That folder is **read-only** for us: never create,
edit, rename, upload, or regenerate PDFs there. Kevin and VIP share it; our
copies are generated in the app and stored in Supabase. Filename pattern:
`YYYY-MM-DD — Type.pdf` — the date in the filename is the **show or transaction
date**, not necessarily the "Generated:" line inside the PDF.

**Terminology lag.** Yehuda wants user-facing copy to say **Deal / Settlement /
Payment** to match the Drive folders. The live UI still says **Placement**,
**Upload report**, and **Record wire** — code wins until Claude's redesign
lands. In docs, "placement" means the same thing as a Drive Deal. See **OPEN**
above.

**What the tab is for, in one sentence.** Goods are already with a seller
(VIPLiquidations today). This tab reconciles three facts: what went out (deal),
what they reported sold (settlement), what they wired (payment). It is **not**
Finance revenue, **not** a stock count, and **not** where you ship from Clients.

**It matches the shape of the real paperwork.** The Drive has three folders, and
they are the three objects here:

| Drive folder | In the app (today) | What it settles |
|---|---|---|
| Deals (Consignment Orders) | a **placement** | what went out |
| Settlements (Sales Breakdowns) | a **sales report** | what sold |
| Payments (Wires) | a **wire** | what was paid |

**Two term regimes are live, and both are stored per placement.** The real
agreements changed shape partway through, so nothing may assume 50/50:

| UI label (form) | `terms` value | VIP orders |
|---|---|---|
| Straight split of net | `straight` | **#6 onward** (incl. #9), fee 0 |
| Cost back first, then split | `waterfall` | **#1–5**, 20% fee on gross |

New deals default **straight**, platform fee **0**.

### What the 20% is, in plain language

**It is not a company fee, and it is not new.** Nothing charges 20% of anything
anywhere else in this system, and nothing should start.

It is a term of the **old VIP consignment orders, roughly #1 to #5** — the
"waterfall" ones. Those deals said, in order:

1. **Unlimited gets the cost of the goods back first.** What we paid for the
   machines comes off the top and returns to us.
2. **A 20% selling and fulfilling fee** comes off, for VIP doing the selling.
3. **What is left is split 50/50.**

**The newer lots, #6 onward, dropped all of that.** They are a straight 50/50 of
the gross. No cost recovery, no 20%, quantities only and no unit prices. That
is exactly what the app's own Sale & Profit-Share Agreement prints today, which
is why those import from the Clients tab.

So the 20% is **history attached to particular old deals**. It lives on the
placement it belongs to (`consignment_placements.platform_fee_pct`, with
`terms = 'waterfall'`), and a placement created today defaults to `straight`
with a fee of **0**. If those old orders are ever fully settled and closed, no
row will carry a 20% again unless somebody signs another deal that says so.

**A note for whoever edits the arithmetic:** the fee is a percentage of
**gross**, so subtracting it before or after the cost recovery gives the same
answer. The code takes the fee first. That is not a claim about which came
first in the negotiation, and reordering it changes nothing. What *would*
change the answer is charging the fee on the post-cost figure instead of on
gross, and that is not what the deals say.

`consignment_placements.terms` and `platform_fee_pct` (v70) carry it, and the
per-line `cost` is the base cost.

The placement page states the regime it is under. A waterfall reads "20% fee,
cost back, then split" rather than a bare 50/50, which would describe a
division of the whole gross that nobody agreed to.

**Refunds come off before anybody's split**, stated on the settlements: gross
8,766 less refunds 2,676 is 6,090, and the supplier's half is 3,045. Held on
the report and apportioned across its lines by what each sold, matched or not,
because a settlement can cover "5 selected SKUs of 83".

**A wire settles a settlement, not a placement.** Their memo is a date range
rather than an order number, and the money matches a payout: the 20 Jul wire of
$3,045.00 is the 13–17 Jul settlement. One placement sells across several shows
and one show sells from several placements, so the placement was the wrong unit
for a payment. Their send fee is theirs; we record what arrived.

**The filename date is the document date.** It is the show or transaction date,
and it can differ from the "Generated:" line inside.

**Shipping invoices are not a fourth leg.** They exist in real life on a
brokered pickup, and they attach to a placement as optional proof and cost.
Nothing about one touches placed, sold, remaining or anybody's share. Filed as
a `consignment_files` row with `doc_type = 'shipping_invoice'` (v69) and, when
the amount is typed, `placements.freight`.

- **Provider** — who owned the goods. One well-known row is us (`is_us = 1`).
  Other rows are other corporations or people. Live outstanding is grouped here.
- **Seller** — a `buyers` row (VIPLiquidations and the rest). The client list is
  not duplicated.
- **Placement** — a manifest of goods delivered to a seller. It never moves
  `units` and never calls `bulkMoveToBuyer`. Splits are stored on the placement:
  seller default 50, then our remainder split with the provider (0 when the
  provider is us).

**A placement arrives one of two ways, and they are separate on purpose:**

| | **From Clients** | **Manifest** |
|---|---|---|
| For | our own stock that already shipped through the Clients tab | lots that left before this software, and third-party goods |
| Provider | forced to us | chosen |
| Quantities | read off the `bulk_moves` group. Nobody re-keys them | typed, or parsed from a sheet |
| Paperwork | the Sale & Profit-Share Agreement already on `invoice_files`, linked where it lies | uploaded here |
| Stock | already left through that sale | never touched it |

**The Clients import is the happy path for anything warehouse-originated**
(owner, 26 Aug 2026). It links by `bulk_move_buyer_id` + `bulk_move_at`, forces
the provider to us server-side, and is refused twice over: the picker hides an
imported lot and a unique index (v68) stops a stale tab importing it again.
**A historical or third-party lot must never be pushed through Clients or
`bulkMoveToBuyer`.**

**An admin can delete a placement that has never matched a sale** (PR #5, merged
`ce864ca`). Admin-only, two-step danger confirm on the placement detail page.
Refused when any line has `sold_qty > 0`, when a wire is allocated to the
placement, or when a report still references its lines. Deletes
`consignment_placements`, lines, `consignment_files`, and storage objects.
Does **not** touch `bulk_moves`, `units`, `scan.ts`, Clients, or `sale_price`.
Frees the unique import key `(bulk_move_buyer_id, bulk_move_at)` so the Clients
lot can be imported again.

**Head Developer imported VIP ORDER #009 as placement id 1, then deleted it at
Yehuda's request after PR #5.** The Clients lot remains: VIPLiquidations ·
2026-08-13 · 535 units · VIP ORDER #009. It can be imported again via **From
Clients**.

**Drive inventory (read-only reference — do not copy files into the repo).**
Deals: orders 1–8 PDFs (Jun 8–Jul 14 2026). Settlements: 29 sales settlement
PDFs (Jun 9–Jul 24). Payments: 9 wires (amounts in filenames, one jpeg).

**The historical ingest is done (27 Aug 2026).** The whole VIP Liquidations book
is in production — 9 deals, 29 settlements (2,093 units sold, $86,044.91 gross),
9 wires ($44,647.65) — and **all 47 Drive originals are attached to their
records, byte for byte**. Nothing on the tally reads "no PDF". Order #9's
document lives in the drive root, not the Deals folder, and is named
`Consignment_Order__9.pdf` with no `#`; both are why the first sweep missed it.
Shelf was not drained; consignment never moves stock.

He may also download our agreement from Clients and upload it here. Parsing that
PDF back would be guessing at our own data, so the **filename is matched against
the generated documents** and the answer is *which lot it is*, offering the
import instead.
- **Sales report** — upload xlsx/csv/pdf, preview parsed lines, fuzzy match to
  placement lines, human confirm. Unmatched stay visible.

**The recon key is a product and a quantity, never a serial** (owner, 26 Aug
2026): *"We place 200 Nespresso, they report 200 Nespresso sold. That is the
match."* Serials stop at the dock, exactly as `AGENTS.md` already says for
anything that has shipped. Unmatched means leftover **quantity of a product**,
so a match can only consume what is still out — 250 reported against 200 placed
is 200 matched and 50 left to explain. See `GUARDRAILS.md`.
- **Wire** — incoming from a seller, allocated onto sold-and-owed. Not 1:1 with
  a placement. Not an expense. Outgoing is schema-ready; the first UI is incoming.

Remaining is placed minus sold. Report prices stay on the report lines.
`bulk_moves.sale_price` stays 0. Consignment money stays off
`clientRevenueInRange` until Yehuda says otherwise.

**Freight is recorded and not netted.** A placement stores what the pickup cost
and shows it, but no share is reduced by it. Whose cost a brokered pickup is has
not been settled, and a figure that quietly moved the split would be the wrong
way to ask the question. Open, and marked as such on the placement page.

Schema v70, and every ALTER in it is idempotent and additive.
`src/lib/scan.ts` is untouched, no report price is written onto
`bulk_moves.sale_price`, and no wire is an expense.

**Conflict with existing Clients consignment.** HANDOFF §0-E and
`bulk_moves.deal_kind = 'consignment'` already describe handing machines to a
seller with no per-unit price, and `bulkMoveToBuyer` does move those units.
That path is unchanged. The new tab is the books for what happens after: reports,
wires, outstanding. A placement may *link* a Clients consignment; it must not
rewrite it.

---


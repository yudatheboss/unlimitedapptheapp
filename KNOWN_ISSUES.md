# Known issues and traps

Everything currently known to be wrong, unfinished, or waiting to bite — with
**what would set it off**, so nobody has to rediscover it the expensive way.

Rules for this file:

- **A thing decided not to fix belongs here too**, with the reason. "We looked at
  it and left it" is information; silence is not.
- **When something is fixed, delete the row** and say so in `BUILD_LOG.md`. A
  list of things that are no longer true is worse than no list.

Last swept 10 Sep 2026.

---

## SQLite still refuses a deal's paperwork types

The local sandbox's `consignment_files.doc_type` CHECK is the narrow v90 list —
`manifest`, `shipping_invoice`, `report`, `wire`, `other`. Postgres has the wide
one, so **production files a bill of lading and the sandbox cannot**. Two
databases disagreeing about what is legal, which is the exact trap v91 was
written to close and only half closed.

**What sets it off:** filing a purchase invoice, freight invoice or bill of lading
against a deal on a local `data/app.db`. The insert fails with
`CHECK constraint failed: consignment_files_doc_type_check`; the screen shows
"The document was not saved."

**Why it slipped through:** v91 rebuilds the table only when the old narrow
`kind` CHECK is still in `sqlite_master`. A sandbox whose `kind` had already been
widened skips the rebuild and keeps the old `doc_type` list beside it. The guard
tests the wrong constraint.

**Not yet fixed** because it costs nothing in production and the fix is another
table rebuild on a driver that cannot alter a CHECK. Found 10 Sep 2026 while
seeding a sandbox deal.

---

## A receipt says nothing about which sales it covers

The thirteen payments have no rows in `consignment_wire_allocations`, so the
receipt's **Applied to** block is empty on all of them. It prints the payer's own
reference instead — "payment sales july 06 to 10" — which is their claim about
the period, not ours.

**This is not a bug to fix by writing allocations.** Which settlements a payment
covers is a decision, and the owner has already rejected the model that would
force it: *"they might send one wire for two shows or half a show's wire and half
a show's wire. The money's not gonna add up. It's about the items adding up."*
Anything written here would be a guess wearing the authority of a document.

New payments entered through the form do allocate, oldest settlement first, so
their receipts will carry the block. The thirteen predate that.

**What sets it off:** expecting Applied to on an old receipt and reading its
absence as a rendering fault.

Raised 2 Sep 2026.

---

## `refunds` holds two different things

The column is named for buyer refunds and it now also carries VIP's per-unit
**allowance**, because there is nowhere else to put it and the arithmetic is the
same: it comes off the gross before the split.

- **Genuine refunds.** Jul 13-17 ($2,676, 60 orders) and Aug 10-14 ($482.10).
  Both are stated as refunds on the document.
- **An allowance.** Aug 17-21 states it in words: *"Nespresso machine allowance,
  320 units @ $2.00, ($640.00) gross, ($320.00) supplier."* Aug 24-28 charges
  $2.00 a unit on all 755 units, $1,510, and does **not** itemise it.

Every settlement reconciles to its document with the figures stored this way, so
nothing is wrong with the numbers. What is wrong is that the field cannot say
which of the two a row is, and the two behave differently: a refund is money
returned to a buyer, an allowance is a charge for handling. If VIP keeps
charging it, this wants a column of its own.

Checked 3 Sep 2026: all 34 settlements reconcile.

---

## Vertuo capsules: 12,680 sold against 5,848 placed

Every pod line on both sides is now linked and multiplied at the rates in
`OWNERS_MANUAL.md` (10 CT is ten, a sleeve is ten, a Vertuo sample pack twelve,
a box of loose pods 500). OriginalLine comes out sane: 1,680 placed, 914 sold,
766 still out. Vertuo does not. It is short by **6,832 capsules**.

The arithmetic is not in doubt; the deal documents are. Pods appear on **six
lines across eleven deals** and on **thirty-one lines across thirty-three
settlements**. He sells them every week and they were written onto an invoice
three times.

Two candidates, and they are not exclusive:

- **A box of loose pods is bigger than 500.** Nine boxes have arrived. At ~1,200
  each the two sides would meet. 500 is his own estimate and he flagged it as
  provisional.
- **Pods reached VIPLiquidations without appearing on a deal at all**, which is a
  paperwork question rather than a software one.

**Do not "fix" this by changing the multipliers.** They come from the box labels
and the per-capsule prices agree with them: 10 CT sells at about $11 a box and
30 CT at about $25, which is $1.10 and $0.83 a capsule. Set against the
container count instead of the capsule count, the whole figure is wrong by ten.

**It now has a number of its own to show in.** Pods came out of the unit totals
on 2 Sep 2026. The shortfall reads as a negative on **By model**, in the Pods
tile, and it is deliberately not clamped to zero: this row is the explanation
for it, and hiding it would leave no screen anywhere saying so. The Consignment
tab states pods placed and pods sold without subtracting them, so the negative
appears once, on the screen somebody opens to look at pods. Separating the
figures changed nothing about the discrepancy.

Raised 2 Sep 2026, after the bulk link.

---

## Ask history is device-local

Answers stay in that browser's storage under the signed-in employee's id. A
different laptop starts empty, and clearing browser data clears it. This is on
purpose: a question is not a record. If the questions asked ever need auditing,
that is a table and a decision, not a side effect of this.

## Consignment matching was removed on 1 Sep 2026

Both attempts are gone: the line-level `placement_line_id` picker in the
settlement upload, and the product buckets built on 28 Aug.

**Neither ever produced a number anybody used.** Line-level matching auto-filled
only on an agreeing SKU or model number, and not one of VIP's 199 settlement
lines carries a SKU, so every line fell to a name score capped below the auto
threshold and waited for a person who was never asked. 0 of 199, for three
months. Buckets replaced it and did work — 36 buckets, 152 names, 1,148 machines
— but the owner threw the whole idea out four days later: *"the matching is
bullshit, it doesn't work. It's very simple. We're gonna have a count of the
items that we provide and the items that they sell."*

**Superseded on 2 Sep 2026 by v73**, which is a different shape rather than a
third go at the same one: a master model list a person writes, with BOTH sides
linking to it and neither side linking to the other. Nothing is guessed, nothing
counts until somebody confirms it, and suggestions come only from an exact
previously-confirmed name. The row below stays because the two dead ends are
still the reason the live design looks the way it does.

**What survives:** `consignment_report_lines.placement_line_id` and
`match_confidence` are still columns and are always NULL. `consignment_buckets`
and `consignment_bucket_names` are still tables and are now empty of readers.
Nothing was dropped, because dropping destroys the only record that the idea was
tried. The data is exported to
`~/UnlimitedAppBackups/deletions/2026-09-01-consignment-matching-retired.json`.

**What sets it off:** proposing to reconcile a settlement line against a deal
line. It has been built twice and thrown out twice. The live answer is a third
vocabulary that a person chose, not a cleverer match between the two that exist.

## scripts/scope-audit.js cannot see files whose comments contain apostrophes

Its statement extractor treats `'` as a string delimiter, so a doc comment
saying "VIP's" or "De'Longhi" scrambles the quote pairing and every query in
that file stops being examined. Found on 28 Aug 2026 by deleting a `wh()` call
from `src/lib/consignment-buckets.ts` and watching the audit still report zero
unreviewed.

This matters because AGENTS.md treats a zero from this script as proof. It is
proof only for files the parser actually parsed.

**Worked around, not fixed:** `consignment-buckets.ts` carries a `scope-ok:`
note at the top naming its two scoped queries, so it is accounted for by the
documented mechanism instead of passing by accident. Other files may be in the
same position and have not been checked.

The v73 files (`src/lib/consignment-skus.ts` and the two consignment action
files) were checked against the extractor directly: all 29 statements come out
with the right tables. Their comments are deliberately written without
apostrophes so they stay that way, which is cheaper than trusting the summary
line. **Do the same check when adding a data-access file with prose comments** —
the summary saying zero is not on its own evidence that the file was read.

**What sets it off:** trusting "NOT scoped, NOT reviewed ..... 0" for a file
with prose comments.

## 12,680 Vertuo pods sold against no Vertuo pods sent

Applying the agreed pod maths (box 500, sampler 12, ten pack 10; sold in 10s and
30s) to the book as it stands on 31 Aug 2026:

With the naming rule settled on 31 Aug 2026 (anything not saying OriginalLine is
Vertuo), OriginalLine reconciles and Vertuo does not:

| | sent | sold | difference |
|---|---|---|---|
| Vertuo | 4,820 | 12,680 | **-7,860** |
| OriginalLine | 1,440 | 914 | +526 |

Vertuo sent is 8 boxes at 500, 20 pod samplers at 12, and 58 sleeves at an
assumed 10. To cover what sold, a box would have to hold about **1,480** rather
than 500, or roughly fifteen more boxes went out than were written on a deal.
Both are plausible and only the owner can say which.

Sleeve size has never been stated. 10 is a guess and it moves 580 pods, which
does not change the conclusion either way.

**What sets it off:** trusting a pod holding figure before the boxes are
attributed to a family and the box size is confirmed. The arithmetic is right;
the inputs are incomplete.

## The Returns lens cannot be opened on the local sandbox

`returnsMoney` reads the `amazon` schema, which the SQLite sandbox has no copy
of, and unlike `ledgerReturns` it is not wrapped in a try/catch. So
`/admin/inventory?view=returns` throws a SqliteError locally and always has.

Production is unaffected. What it costs is that the one screen the returns desk
lives in cannot be exercised locally at all, so a change to it is verified by
querying production and reading the code rather than by opening the page.

**What sets it off:** trying to test a returns change on the sandbox and
concluding the change broke it.

## No record of write-offs or unrecorded replacements

The seller scraps units that arrive defective, and we have sent replacements
without writing them down. Both push the count and neither has anywhere to go,
so "still out" drifts and cannot be corrected. Owner, 28 Aug 2026: *"a few
washers and pops were defective and we sent him more without recording them...
those got thrown out so it won't be exact."*

**What sets it off:** any attempt to make the consignment count tie exactly.

## Consignment wires are not allocated to settlements, on purpose

`consignment_wire_allocations` is empty for all 12 wires, so a payment on the
tab opens to nothing. **Leave it.** The owner rejected tying money to
settlements: *"they might send one wire for two shows or half a show's wire and
half a show's wire. The money's not gonna add up. It's about the items adding
up."* The screen reads allocations where a person has recorded one and never
derives one.

## Waiting to bite

### Every timestamp in the database is TEXT, not a date

`scanned_at`, `created_at`, `returned_at`, `performed_at` — all of them are ISO
strings. Date arithmetic on them fails outright with *"operator does not exist:
text >= timestamp with time zone"*, which has now cost time three separate times
in one day: twice in throwaway scripts and once in the Ask panel's first run.

**Always cast first:** `scanned_at::timestamptz >= NOW() - INTERVAL '7 days'`,
and `(scanned_at::timestamptz AT TIME ZONE 'America/New_York')` for a local day
or hour. Never compare a bare column to `NOW()`.

**What sets it off:** writing a date filter from memory. It is rule 5 in the Ask
panel's schema brief for exactly this reason.

### Gemini model ids: listed is not the same as callable

Two attempts at the Ask panel's model chain failed on this. `gemini-2.0-flash`
had been retired outright — every question came back 404. `gemini-2.5-flash`
still appears in `GET /v1/models` and answers *"no longer available to new
users"* when actually called.

**Use the aliases** — `gemini-flash-latest`, `gemini-flash-lite-latest` — never a
pinned version. The chain now also moves on from a 404, because a model this key
cannot call looks identical to one that is merely busy until you try it.

### The Ask panel runs on a free tier with a per-minute ceiling

Google's free Gemini tier throttles by the minute. Twelve questions fired back to
back returned `429 quota exceeded`, and recovered on its own within a minute —
so it is a rate window, not a daily cap, and normal use never touches it.

Retries wait **6 seconds** on a 429 rather than milliseconds, because a
per-minute window does not clear in milliseconds.

**What sets it off:** several people asking at once, or a script looping — a
testing sweep of a dozen questions exhausted it twice while the panel was being
built. Normal use, one question at a time, never comes near it.

On a 503 the chain drops to `gemini-flash-lite-latest`, a different pool, rather
than retrying the busy model harder.

**The escape hatch:** `AI_PROVIDER` is one environment variable — `gemini`,
`groq`, or `anthropic`. Free tiers tighten without notice (Google cut theirs by
most of its value in one go), so switching must never need a developer.

### The Returns button read 0 on the combined view

**Fixed 24 Aug 2026.** The partner reported that Returns "never worked". On the
combined **All** view the button read **0** with **110** returned machines
sitting on the bench.

Two reads on the Inventory page filtered `warehouse_id = ?` and were handed
`scope`, which is **0** on the combined view. Nothing has `warehouse_id = 0`, so
both matched no rows: the Returns count, and the shipments filter, which
silently offered no shipments at all. Both now use the all-aware
`COALESCE(NULLIF(?,0), warehouse_id)` form, where 0 compares the column to
itself.

Proven against production before and after: scope 0 counted 0, now counts 110;
Groveland counts 110 either way; New York 0 either way.

**It was the partner who found it, and that is not a coincidence.** The combined
view is the one somebody watching both buildings sits on. An admin working
Groveland is scoped to a real building and never sees a wrong number, so the bug
was invisible to everyone who could have fixed it.

**What sets it off again:** any new read that filters `warehouse_id = ?`.
`WAREHOUSES.md` names the form; `npm run scope:check` counts scoped queries but
does not tell the two forms apart, so it stayed at zero unreviewed throughout.

### Vertuo Pop: cleaned machines the scanner has never been told about

**Open, 24 Aug 2026.** A packer could not ship `S64-ENV92B-0006-MM8J` — the
scanner refused with "booked as sold to a client and the stock says none are
left". Every ENV92B his team picked up did the same.

Nothing is wrong with the data. VIPLiquidations bought 48 Liquorice Black
(consignment, VIP ORDER #009) off the CLEANED shelf, and exactly 48 are tagged;
all nine models on that order reconcile to the unit. The refusal is correct: the
sold-swap has to put another machine of the same shelf in place of the one being
taken, and there are **zero free CLEANED ENV92B**.

**The real cause is that the cleaning is real and the scan is not.** 97 ENV92B
sit as `UNPROCESSED`, and by the owner's account a good number of them are
physically clean — they were cleaned on the floor and never scanned through the
cleaner station. So reality has plenty of finished machines and the database has
none, and the swap has nowhere to land.

Which serial the client's tag sits on is not the problem, and is not worth
chasing: one serial is one machine of that model and they are interchangeable.
The tag simply cannot move while the shelf it must move to is empty.

**The fix is a scan, not a clean.** Running the already-clean Vertuo Pops through
the cleaner station puts them in `CLEANED`, the swap works, and the machines in
hand ship. Put aside for now.

**What sets it off again:** any model where sold-to-a-client stock is on a pallet
and the CLEANED count is zero. It is not specific to Vertuo Pop — the same shape
will appear on the next model whose cleaning outruns its scanning. Worth a report
listing every model in that position before it stops a shipment again.

### Sold auctions never let go of their machine

**Fixed 24 Aug 2026.** A sold auction reserved its machine until the packer
scanned *that exact serial* out. He almost never does — one machine of a model
is as good as another, so he ships whichever is finished and the reservation
sits on the serial the auction happened to name. Nothing released it.

Fifteen sold auctions were holding stock, four of them for orders eBay had
already shipped, the oldest six days old.

Two things were wrong underneath it:

- **The run died on its first row.** `reconcileAuctionOrders` checked "already
  linked?" by matching the order number as well as the machine, but the unique
  index is `(serial, platform)` alone. eBay changed its order-number format on
  21 Aug (`287531390420-10084359404711` became `19-15046-89849`), so the check
  missed, the insert hit the index, and the exception took the whole run with
  it. Rows are processed oldest first, so the two already-linked machines sat at
  the front and the thirteen behind them were never reached, for three days.
- **Nothing read the shipping fields.** `GetOrders` has always returned
  `ShippedTime` and `ShipmentTrackingNumber` under the `ReturnAll` detail level
  we already ask for. 60 of 73 orders carried both. We threw them away.

Now: a shipped order sets the listing to `shipped` and releases the machine,
whatever serial actually left. The per-row loop is wrapped, so one bad machine
can never again stop the ones behind it.

A **third** cause was found the same day and is the reason most rows showed "no
order at all": `getSellerOrders` read only the first page. `EntriesPerPage` was
set to 200, but eBay caps a page at 100 however many you ask for, and it returns
oldest first — so once this account passed 100 orders in the window the NEWEST
orders fell off the end and became invisible. There were 115 orders over two
pages. It now follows `HasMoreOrders` to the end.

**What sets it off again:** eBay changing another field name. The loop guard
turns that into one stuck machine instead of all of them. Volume no longer does:
pagination is followed, capped at 20 pages.

### Seven live auctions are on machines nobody has cleaned

Found 18 Aug by the new `every auction holds a finished machine` check. The
relister used to take the oldest machine of a model whatever state it was in, so
seven auctions are running on machines that are still untested or uncleaned:
`D677UX`, `EC890M`, `ECAM37095TI`, `ECAM32070SB`, `ECAM22022B`, `EC890W`,
`EM450M`.

**They cannot be moved** — there is no cleaned machine of any of those models
free to stand in. Moving is what the swap does automatically, and it has nothing
to move to.

**What sets it off:** one of them selling before the machine is finished. The
auction is honoured by cleaning that machine before it ships, which is fine but
unplanned work with a clock on it.

**It drains by itself.** No new one can be created — the relister now draws only
from cleaned stock — so these seven end with their auctions and the check goes
green.


### Eleven catalog names are shared by more than one model

Four genuinely different machines are all called **"DeLonghi Magnifica Evo"** —
ECAM29034SB, ECAM29043SB, ECAM29063SB and ECAM29084SB. On the cleaned shelf that
is four rows reading the same thing, and the only fact separating them was the
model number in small grey type under the name.

Reported 17 Aug: two rows looked like the same machine listed twice, and the
question was whether one had been booked in under the wrong model. **It had not.**
Every Magnifica Evo serial matches its model row, no model string is duplicated,
and the four piles came in on separate batches. The data was right and the screen
was unreadable.

The others: `DeLonghi Pump espresso` (EC860, ECP3220), `DeLonghi Dinamica Plus`
(ECAM37095TI, ECAM38085SB), `DeLonghi Magnifica S` (ECAM23120SB, ECAM25462S),
`Braun Multiserve Plus` (KF9250, KF9270SI), `DeLonghi TrueBrew` (CAM51025MB,
CAM51035MB), `Nespresso Gran Lattissima` (EN650, EN650S), `Delonghi Livenza oven`
(four models), plus three more where the name is a truncated listing title.

**Half-fixed.** Inventory now badges the model number in amber wherever a name is
shared, so the ambiguous rows are the ones that stand out. **The names themselves
are still wrong**, and every other screen that shows a name — eBay listings,
client sales, the catalog — still shows four identical ones.

**What sets it off:** someone picking a machine off a screen by its name. A
LatteCrema 63SB shipped against an 84SB order is a return.

**The real fix** is renaming the four in the catalog, which is a write to the
source of truth for every selling channel — so it needs the owner's words for
each model, and a backup first.

### "Repeat every N days" is not enforced

`auction_slots.every_days` is stored, shown and editable, and the runner never
reads it.

**Harmless today, on purpose.** All 17 listings have the auction length equal to
the repeat — a 3-day auction repeating every 3 days — and a listing cannot relist
while its own auction is still running. The auction itself creates the gap, so
the setting has nothing left to do. Checked across all 17: **zero** where it would
change anything.

**What sets it off:** setting an auction SHORTER than the repeat — a 1-day auction
you want up every 3 days. Then it would relist the next evening instead of waiting.

**Decision:** not fixed. It is a no-op that agrees with reality everywhere, and
code written to change nothing is code that can break something. Fix it the day a
listing needs a gap.

### Goflow is wired but deliberately switched off

Built 17 Aug. It reads Goflow and works out what it would send; **it sends
nothing.** Both warehouse switches are off, by the owner's instruction — the
channel listing mappings are being reviewed by hand first.

It **does** subtract our own eBay holds, which is the trap the design nearly walked
into: Goflow subtracts what *its* orders reserve, but it does not run our auctions
and cannot see them. On the day it was caught, 5 cleaned machines were mid-auction
and inside the sellable count.

**Never change a machine's condition to hide it from Goflow.** The machine really
is cleaned and really is on the shelf; a condition that lies to hide a reservation
corrupts the record and breaks the shelf count. The quantity offered is what
changes.

**What sets it off:** switching a warehouse on before the mappings are clean —
in particular the three *"MACHINE ONLY!"* listings mapped to the complete-machine
product `UVG-ECAM32070SB`.

**Watch:** `goflow_last_run_<warehouse>` in `settings`, and the status page at
`/admin/goflow`.

### The eBay refresh token expires around February 2028

It lasts about 18 months from 13 Aug 2026. When it dies the relister stops, and
the failure looks like nothing happening.

**What sets it off:** the date. Nothing else.

**Watch:** `ebay_relist_last_run` in `settings` stops moving.

### The eBay Cert ID was exposed in a screenshot

13 Aug 2026. Nothing used it at the time, so rotating costs nothing — but it has
not been rotated because eBay's rotation page was broken that night.

### New York has no staff and no station

The building exists and is empty. Nobody can scan there until an employee and a
kiosk are created **while switched to New York**.

**What sets it off:** sending stock to New York before setting up its team.

### The listings say Clermont, the warehouse says Groveland

eBay listings carry their own address and it reads Clermont, Florida. Harmless —
Trading API listings are not affected by the inventory location — but the two
disagree.

---

## Deliberate, and not going to change

### Ten queries are business-wide rather than per-building

Whole-business finance totals, "the business always has an admin", and client
names being unique across both sites. Each is marked `scope-ok:` in the source
with the reason. They are about the business, not a site.

**Check with:** `npm run scope`

### Scrapped machines never appear on the leaderboard

Throwing a machine out is a loss, not an accomplishment. It is also not one
station's work — cleaners and returns workers scrap machines too, and mapping it
to "tester" once made a cleaner's losses read as repair work.

### The scanner's "Already done" refusals are NOT lost work

Investigated 17 Aug after a count came up short. **The theory was wrong.** 110
refusals across 58 distinct machines — workers scanning the *same* machine several
times, four seconds apart, not the camera catching a neighbouring label. 48 of them
are followed by another scan of the same machine.

**Do not "fix" this without new evidence.** It was nearly changed on a theory the
data did not support.

---

## Slower than it should be

### The dashboard chart still reads every scan

3.4s → ~1s so far. The tiles, pace figures and leaderboard are counted by the
database now; the chart still pulls every scan in the range because it needs
per-machine timing.

**What sets it off:** growth. 8,000 scans today; at 50,000 the chart is the whole
delay.

### Amazon data is up to a day old

`/api/amazon/sync` runs once daily. A machine sold on Amazon this morning is not
known here until tomorrow, so the relister could auction a machine already
committed. The per-slot minimum stock is what protects against this, and against
demand of 0.2 machines a day it is comfortable.

---

## Traps for whoever works on this next

### Two sessions in one repository

On 17 Aug another session ran `git add -A` and committed this session's
half-written file, breaking the deploy. **Commit by path when anyone else is
working.** Schema changes especially — two agents claiming one `SCHEMA_VERSION`
means the second migration silently never runs.

### A panel accused a tester of processing returns, and is now deleted

"Returns processed, by person" listed jancinto Beza, a tester with no right to
book a return in. He never did: the returns station booked that machine on 5 Aug
and he tested it on the 17th. Across all 105 returns every one was booked in by
the returns station (99) or by a manager (10) — **no worker has ever done it.**

The panel counted whoever *first moved a returned machine onward*, which is a
tester or a cleaner doing their own job, and called them the returns desk.
Renaming it did not help — nobody could say what it was for. Removed.

**The lesson, not the panel:** a count built from "whoever touched it next" will
name people who did nothing wrong, and on a screen about permissions that reads
as an accusation.

### "Free to sell" counted every untested machine

Inventory printed free-to-sell as *everything in the building minus what an
auction holds* — **4,683** when the true figure was **929**. An untested machine
is not for sale, and 3,637 of them were being counted as sellable stock.

It is cleaned + new-in-box, minus the held machines **that were themselves
sellable** — subtracting a reserved unit still sitting untested removes the same
machine twice. That is now the same definition Goflow is sent, and the two agree
to the unit: 929 on both sides.

**What sets it off:** any new screen that reaches for "how much can I sell"
without going through the cleaned + new rule.

### A screen must never call somebody else's API to draw itself

The Goflow status page resolved 79 SKUs to product ids while rendering. Goflow
allows 60 requests a minute; the 79th answered **429** and took the whole page
down — a white error screen, seconds after the token was added.

Looking things up is the scheduled job's work. A page reads what is already known
and says plainly where it does not know. The map is permanent once built, so
filling it 40 at a time over two runs costs nothing.

### Never call a page done without opening it

Verifying the numbers proves the numbers. A dashboard shipped 17 Aug with every
figure checked and would not load at all: eleven queries wanting a connection pool
of five, each holding what the others needed.

**Do not nest `Promise.all` across the pool.** Concurrency inside a function is
invisible to a caller who wraps it in more concurrency.

### Laptop timings are for spotting deadlocks, not judging speed

The same trivial query measured 121ms and 558ms twenty minutes apart from the
office Mac. Vercel and Supabase are both in `us-east-1` and pay neither. One
measurement read 17 seconds and was entirely home wifi.

### Finance and Losses cannot be tested in the sandbox

Both use Postgres-only SQL — `LEFT JOIN LATERAL`, and the `amazon` schema, which
only exists on production. They 500 in the local sandbox and work fine live.
**Test those two against production, not the sandbox.**

### A rolling date window moves while the warehouse scans

Comparing "last 30 days" before and after a change showed four extra machines and
looked exactly like a bug. It was Domingo's two and Magaly's two, scanned during
the test. **Compare over windows that are finished.**

---

## How to check the whole system

```
npm run audit    # 16 checks on the data itself — serials, counts, buildings
npm run scope    # every query that could show one building another's data
```

Run the first after anything that touches stock. It is the difference between
believing the count and knowing it.

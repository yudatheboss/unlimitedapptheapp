# The eBay relister

Everything about the auction relister, in plain English: what it is for, what it
does, exactly how it does it, and what is not finished.

`EBAY.md` is the companion for whoever is writing code — credentials, API quirks,
the OAuth flow. **This file is the one to read first.**

Written 13 Aug 2026, the day the first slot went live.

---

## 1. Why this exists

Auctions are what sell the machines. A one-day auction that starts at $94 and
ends the same evening reliably finds a buyer, where the same machine sitting at a
fixed price does not. The strategy is simple and it works: **put the same
listings up again, every day, forever.**

The problem is that nothing else will do it.

- **Goflow cannot list auctions at all.** It is the system of record for orders,
  labels and finances, and it has no concept of an auction. It will never put one
  up.
- **eBay's own relisting is manual.** Somebody has to open Seller Hub and press
  the button, every evening, on two dozen listings.
- Doing it by hand means it does not happen on a bad day, and a day with no
  auctions is a day with no sales.

So this system does it: **relist the same listings on a schedule, take the
machine out of sellable stock the moment it goes up, and put it back if it does
not sell.**

## 2. What it is *not* for

It does not decide prices, write listings, take photos, or choose what to sell.
Every listing already exists on eBay and owns its own photos, title, item
specifics, category and shipping. The relister takes an ended listing and puts it
up again — the API equivalent of "Sell similar".

It also does not handle the sale. Once somebody wins, Goflow does the label and
the money, exactly as it does for Amazon.

---

## 3. The evening, step by step

A **slot** is one standing instruction: *this listing, at this price, this many
running, starting at this time, but never if stock is low.* There are 17.

Every ten minutes, all day, the system wakes up and asks each slot six questions.
Any "no" and it moves on.

| # | Question | If no |
|---|---|---|
| 1 | Is it this slot's hour, right now? | `not its hour` |
| 2 | Are fewer than the target already running? | `at target` |
| 3 | Is free stock above the minimum? | `blocked: stock` |
| 4 | Does the slot have a start price? | `no price` |
| 5 | Is there a machine not already spoken for? | `blocked: no machine` |
| 6 | Did eBay accept the listing? | `failed` |

If all six pass, the outcome is `listed` and one machine is on auction.

**Twenty-three hours out of twenty-four, question 1 stops everything.** That is
by design — see §5.

### The order of operations matters

```
1. reserve the machine   (write a row, with a placeholder listing id)
2. call eBay             (RelistItem — duration, price and SKU always sent)
3. write the real id     (or, if eBay refused, delete the row and free the machine)
4. add the promotion     (7%, against the campaign on the slot)
```

**The machine is reserved before eBay is called, not after.** Reserving second
would leave a window where the machine is live on eBay and free in our system —
long enough for a packer to ship it against an Amazon order. If eBay refuses, the
reservation is removed and nothing was lost.

---

## 4. Where the machine goes — inventory accuracy

This is the part that matters most, and the answer is unintuitive.

**Nothing moves. Nothing is deleted. A row is added.**

The machine's own record is untouched — same state (`CLEANED`, `NEW`, whatever it
was), same everything. A row goes into `auction_listings`:

| serial | model_number | ebay_item_id | status |
|---|---|---|---|
| S57-EC890W-0001-FPMJ | EC890W | 287518522821 | `live` |

That row **is** the reservation.

### "Available" is not stored anywhere

There is no field holding available quantity, so there is nothing to move a
machine out of. It is calculated fresh every time anyone looks:

```
free to sell (EC890W)  =  39 in the building
                        −  1 row in auction_listings that is live or sold
                        =  38
```

The Inventory page shows both, side by side: **In stock 39 · On auction 1 · Free
to sell 38.** Both are true, and they answer different questions:

- *How many are in my building?* → **39.** All 39 are on the shelf. If somebody
  counts them, they must find 39.
- *How many can I still sell?* → **38.**

Had the machine actually been *moved*, the first question would give the wrong
answer — the shelf count would stop matching the system, which is exactly how
people stop trusting a stock figure.

### Why the row names a serial

You do not need to know *which* Dedica Duo is on auction, and nothing in the
system acts on it. The serial is there so the **database itself** can enforce the
rule rather than trusting the code to:

```sql
CREATE UNIQUE INDEX auction_listings_live_serial
  ON auction_listings (serial) WHERE status = 'live'
```

One machine cannot be on two live auctions. Not "the code checks first" — the
database physically refuses the second row. Two runs at once, a retry, a
double-fired schedule: all rejected.

A per-model counter (`EC890W: 1 reserved`) would have nothing to enforce. A
counter is a number somebody must keep correct; rows are facts the database can
police.

### The full lifecycle

| Event | What changes |
|---|---|
| Auction goes live | a row is **added**, `live` — machine untouched |
| Somebody bids | that row's bid count updates |
| Ends unsold | `unsold` — machine free again, relists tonight |
| Somebody wins | `sold` — **still reserved**, still on the shelf |
| Buyer cancels | `cancelled` — free again instantly, as whatever it was |
| Packer scans it out | the **machine** becomes `FULFILLED` — stock leaves here |

The machine's own record changes exactly once: at the end, when it physically
leaves the building.

### There is no gap between selling and shipping

A natural worry: between winning and shipping, could it be sold again elsewhere?

**No, because it was already unavailable before it sold.** The reservation is
taken when the auction *opens* — typically a day earlier. Winning does not reduce
availability; it was already reduced. The sale only means the machine stays
reserved instead of being released.

### What actually prevents a double sale

The per-slot **minimum stock**. It is how many machines of that model must stay
free for every other channel, and the relister measures it against *free* stock,
not shelf count.

Against real demand it is comfortable. All channels, 30 days to 13 Aug 2026:

| Model | sold / 30d | per day | on hand | most on auction | left over |
|---|---|---|---|---|---|
| ECAM29084SB | 6 | 0.20 | 126 | 3 | 123 |
| ECAM29063SB | 4 | 0.13 | 140 | 1 | 139 |
| EC9885M Maestro | 3 | 0.10 | 4 | 1 | 3 |
| EC890W | 3 | 0.10 | 39 | 1 | 38 |
| EC9555M | 2 | 0.07 | 55 | 3 | 52 |
| EM450M | 1 | 0.03 | 54 | 1 | 53 |
| all other slots | 0 | 0 | 2–20 | 1 | 1–19 |

The cushion a model needs is roughly **velocity × auction length**. The fastest
mover sells 0.2 a day against a 1-day auction — a fifth of a machine. Every slot
holds back at least one, most hold back dozens.

Two to watch if demand ever appears: **D677UX** and **ESAM04110S** each hold 2
and would run 1, leaving 1. Neither has sold anywhere in 30 days.

---

## 5. The clock, and why it is strict

**An eBay auction ends at the clock time it began.** A 1-day auction started at
2am ends at 2am — in front of nobody.

The first version of this system had no clock at all. It would have relisted
whenever it happened to be called, which for a scheduled job means the small
hours, and every machine would have been locked up for a day for an auction that
finished to an empty room.

Now: a slot may only go up **within 25 minutes of its own start time**, measured
in New York. Called every ten minutes all day, it does nothing the rest of the
time.

The window is deliberately wider than the schedule's ten-minute cadence. Equal
ones can drift past each other and miss the evening entirely — a failure whose
only symptom is silence.

### Why the schedule runs every ten minutes instead of at 8:30

Vercel schedules in UTC. A job pinned to 8:30 PM New York **drifts by an hour at
daylight saving**, and the relister's own clock would then answer "not its hour"
— so the evening would silently never happen, for half the year.

Firing often and letting the relister decide is immune to that. Twenty-three
hours a day the call costs nothing.

This needs **Vercel Pro**. The free plan allows one run a day, give or take an
hour, which cannot hit a 25-minute window. Upgraded 13 Aug 2026.

---

## 6. The buttons on the page

**Inventory → eBay relisting.** One card per listing, two or three abreast.

| Control | What it does |
|---|---|
| The switch | auto-relisting on or off for that listing. Off keeps every setting — turning it back on needs no retyping |
| The listing name | a link to the live listing on eBay |
| `2/3` | how many are running against the target, and whether any have bids |
| `38 free · min 5` | free stock, and the minimum being held back |
| **Relist today** | queue this listing for tonight despite being under its minimum |
| Edit | every setting: price, duration, how many at a time, start time, cadence, minimum, promotion |

### "Relist today" queues — it does not list

It appears **only on a listing under its stock minimum**, which is the one case
the rules hold back and you might reasonably overrule — the Maestro holds four
and sells six.

Pressing it does not create a listing. It marks the slot due, and it goes up **at
its scheduled hour**. A button that listed on click would end the auction at
whatever time it was pressed; press it at 2am and you get a 2am auction.

It is stored as a *date*, so a press nobody acts on **expires at midnight**
instead of lying in wait to bypass the minimum on some later evening. It buys
past the stock minimum and nothing else — a switched-off slot stays off, and the
target count still caps the evening.

---

## 7. The promotion

Every slot runs Promoted Listings at **7%**, against campaign `13886011018`.

**An eBay ad does not survive a relist.** The relisted item gets a *new* item
number, the campaign has never heard of it, and nothing errors — the auction
simply runs unpromoted and the only symptom is a quiet evening. So the promotion
is re-applied on **every single relist**.

If the ad fails but the listing succeeded, that is reported and **not** rolled
back. The machine is genuinely on auction by then; unwinding a live listing over
an ad is the more expensive mistake.

---

## 8. Watching what happens — the poller

Every fifteen minutes, for each live auction: how many bids, what price, has it
ended.

**Sold and unsold are told apart by quantity sold, never by the listing being
over.** An auction nobody bid on ends `Completed` exactly like one that sold for
$400. Reading the status alone would mark dud auctions as sold and quietly delete
real machines from stock.

- **Ended, sold** → stays reserved until the packer scans it out.
- **Ended, unsold** → machine released. It can go up again tonight. *Most auctions
  end unsold, and that is normal and expected.*
- **Cannot be read** → the machine is **left reserved on purpose.** Releasing on a
  failed network call is how a live auction ends up with its machine sold to
  somebody else.

### Cancellations

The system asks eBay for the orders behind sold auctions. If a buyer backed out,
the machine goes **straight back into stock**, as exactly the condition it was in.

A cancellation only frees a machine that is **still in the building**. Once the
packer has scanned it out it has physically gone, and a cancellation after that is
a *return* — it comes back through the returns flow with somebody looking at the
machine, not as a silent +1 to the count.

There is also a manual **"Buyer cancelled — release"** button against every
reserved machine, for anything the API misses.

---

## 9. What is live right now

**One slot.** As of the evening of 13 Aug 2026:

| | |
|---|---|
| Switch | `EBAY_RELIST_ENABLED=true` — armed |
| Slots on | **1** of 17 — Dedica Duo white, item `287518522821` |
| Tonight | 8:30 PM New York · 1-day · $94 · one at a time · promoted 7% |
| Behind it | 39 in the building, minimum 5 |

Sixteen slots are deliberately **off**. Until this evening `RelistItem` had never
actually created a listing — every run had been a rehearsal. The logic was
verified; the write path was not, and those are not the same thing. Sixteen
simultaneous auctions on an untested write path is an evening spent unwinding
listings that already carry bids.

Original settings are backed up to
`~/UnlimitedAppBackups/deletions/2026-08-13-auction-slots-before-first-live-night.json`.
Restoring `active` from that file turns the rest back on.

### The four things that have never been exercised

1. **Duration** — does the listing take the slot's length, or inherit the old
   one's? The Opera listing claims 3 days where the playbook says 1. **This is the
   most likely thing to be wrong.**
2. **Price** — the slot's start price, not the old listing's.
3. **SKU** — set to `UVG-<model>`. This is how Goflow will ever map these listings.
4. **The ad** — attached to the *new* item number.

Plus: Inventory should read 39 → 38 with one machine reserved.

---

## 10. What is not built

- **Goflow does not know about auctions.** It holds no stock counts at all —
  every one of 500 products reports no available quantity — so nothing is
  bounding what other channels offer by what is actually on the shelf. The fix is
  to push free-to-sell into Goflow's inventory adjustments. **Blocked:** no Goflow
  credentials exist in the environment.
- **Nothing infers which machine a packer picked**, deliberately. A "packer swap"
  was designed and then dropped: when somebody scans a machine, the system cannot
  tell which order they are packing, so making it useful would have meant
  guessing — and a wrong guess writes a false history. The owner does not need to
  know *which* machine sold, only that one fewer is available, so the guess was
  removed rather than made careful.

  The order behind a sale **is** recorded (`unit_order_link`, platform `ebay`),
  but only because looking the order up is how a cancellation is detected at all.
  It is a byproduct, nothing reads it, and nothing depends on it being right.
- **The refresh token expires in about 18 months** (roughly Feb 2028). Renewing it
  has to be somebody's job or the relister silently stops.
- **The eBay listings say Clermont**, the warehouse record says Groveland.
  Harmless — these listings carry their own location — but worth aligning.

---

## 11. If something looks wrong

| What you see | What it means |
|---|---|
| `not its hour` | normal, 23 hours a day |
| `at target` | already enough running; nothing to do |
| `blocked: stock` | free stock is under the minimum. **Relist today** overrides for one evening |
| `blocked: no machine` | every machine of that model is already on an auction |
| `failed` | eBay refused. The machine was released; the reason is in the message |
| A machine stuck reserved | its auction could not be read. Check the listing on eBay, then use **Buyer cancelled — release** |
| Auctions ran the wrong length | the duration override did not take — see §9, item 1 |
| Nothing went up at all | check the switch on the card, then that `EBAY_RELIST_ENABLED` is still set |

**To stop everything immediately:** remove `EBAY_RELIST_ENABLED` from the
environment. Every run reverts to a rehearsal that writes nothing, to eBay or to
our own records. Individual listings can be switched off on their card without
losing any of their settings.

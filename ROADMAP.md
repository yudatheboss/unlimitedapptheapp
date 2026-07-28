# Roadmap — what's next, and why

Captured from the owner's braindump. Ordered by **cost of not fixing it**, not by
how interesting it is to build. This file is the backlog: a fresh session should
read `HANDOFF.md` for the system as it exists, and this for where it's going.

**Status key:** `NOT STARTED` · `IN PROGRESS` · `DONE` · `DEFERRED`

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

## P0 — Returns (the single most expensive gap)

**Why it's first:** 20–30% of shipped product comes back, every day — thousands
of dollars. Right now a return is booked as a **100% loss**, and refund deadlines
force money out the door before we know what we're holding. In reality a returned
unit recovers **50–80%** of its value resold as used, or something as parts. Two
returns can eat the margin on thirty sales, so recovering that money is not a
nice-to-have — it *is* the business model.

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

## P0 — Get the code off this Mac (private cloud git) `NOT STARTED`

**The single largest existential risk to the business.** The database has three
backup copies. **The code has effectively one location: this Mac.** The
`~/UnlimitedAppBackups/unlimitedapp-code.bundle` is a stopgap sitting on the *same
disk*. If this machine dies or is stolen, the live site keeps serving — but
nothing can ever be changed again. As the system grows, that exposure grows with
it.

**The fix: a private GitHub repository.** One-time setup, and it solves several
problems at once:
- An off-machine copy of every line of code and its full history.
- **Automatic deploys** — connect the repo in Vercel and every push deploys
  itself; the expiring deploy token (2026-08-18) stops mattering.
- A clean shared history for future work sessions.
- Optional: mirror the bundle to iCloud/Dropbox as belt-and-braces.

Private, so nothing is public. **Do this early — it costs an hour and removes a
total-loss scenario.**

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

## P1 — Warranty claims `NOT STARTED`

Expensive broken machines (e.g. the ~$1,000 Micro Testa) must **not** be trashed.

    tester finds it broken + expensive
      -> mark WARRANTY (not trash)
      -> physically set aside on the warranty shelf
      -> serial + model + fault exported to the person who phones the manufacturer
      -> outcome recorded: replaced / credited / refused

Needs: a warranty state or flag, a shelf/queue view, an export of pending claims,
and a place to record the outcome (which feeds R2's recovery number). The
*calling* is outsourced labour, not software.

**Open:** is WARRANTY a unit state, or a flag on a trashed unit? Leaning state —
it's a real physical location and a real pending asset.

---

## P1 — Strip for parts `NOT STARTED`

A tester (**testers only — not cleaners**) can mark a machine as *use for parts*.
It is no longer sellable, so it leaves sellable inventory — but per principle 3 it
must still be **accounted for somewhere**: a parts bin with a count and a value
written off, not a black hole.

**Open:** does a parts machine keep its serial and appear in a "parts" bucket
(recommended — preserves history), or is it written off like trash with a distinct
reason?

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

0. **Private GitHub repo** — an hour, removes a total-loss scenario, and makes
   every deploy after it automatic. Do it before the codebase grows further.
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

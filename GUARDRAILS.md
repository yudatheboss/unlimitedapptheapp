# Guardrails

Every rule in this system that stops somebody doing something, in one place —
what it refuses, why it exists, and where it lives in the code.

**This is not a list of features. It is a list of the things that have to keep
being true**, and it is written for whoever inherits the repository. A guardrail
removed by accident does not fail loudly; it fails the first time somebody makes
the mistake it was there to catch, which may be months later and may cost money.

Two rules about this file:

- **Adding a guardrail means adding a row here.** A rule that is not written
  down is a rule the next person will "simplify".
- **Removing one means saying so here, with the reason.** If a guardrail turns
  out to be wrong, that is worth recording more than the rule was.

---

## 1. Who may do anything at all — roles

`src/lib/auth.ts`. Four account types, and the guard each one passes.

| Guard | Lets through | Refuses |
|---|---|---|
| `requireUser` | anybody signed in | signed-out |
| `requireView` | admin, partner, manager | worker |
| `requireInventoryWrite` / `canManageInventory` | admin, manager | partner, worker |
| `requireFinanceView` / `canSeeFinance` | admin, partner | **manager, worker** |
| `requireShipmentView` / `canSeeShipments` | admin, partner | manager, worker |
| `requireAdmin` | admin | everyone else |

**A manager never sees money.** Not on screen and **not in the page source**:
figures are stripped server-side before the HTML is built, because Next
serialises every prop a client component receives. Hiding a number in a
component is not hiding it from the reader. (`src/app/admin/page.tsx`, the
`showMoney` branches.)

**Workers never reach `/admin` at all.** They have the scanner and nothing else.

---

## 2. Who may move a machine — the scanner

`src/lib/scan.ts`. This is the operational heart: if it breaks, the warehouse
stops.

| Refusal | When | Why it exists |
|---|---|---|
| `NO_STATION` | the account holds no station | a station is what decides what a scan *does*; without one there is no answer |
| `VERIFY_ONLY` | the station is `verify` | verify is a station somebody holds, and it moves nothing. Refused in `processScan`, not merely hidden in the UI |
| `WRONG_TRACK` | a returns-track machine scanned by tester/cleaner/fulfiller | the returns worker takes a return start to finish |
| `ALREADY_PAST` | the machine is further along than this station's move | stops a machine being knocked backwards |
| `NEEDS_TESTING` / `NOT_READY` | scanned out of order | the flow is a sequence, not a menu |
| `TRASH_NOT_ALLOWED` | a **fulfiller** tries to remove anything | by packing time it has passed two people; a packer pulling stock is a mis-scan |
| `TRASH_NOT_ALLOWED` | a **cleaner or returns worker** tries to remove a machine with a `scrap_route` | see §3 — this is the money one |
| `TRASH_NOT_ALLOWED` | anyone but a tester picks "I'm taking parts off it", or the model has no `scrap_route` | re-checked on commit; the phone is not the only way in |
| `TRASH_REASON_REQUIRED` | a removal arrives with no reason | no reason, no trash. Unreachable from the scanner since the reason became a tap *after* the scan, but the API is still reachable without the UI |
| `MARK_NEW_BAD` | anyone but a cleaner marks new-in-box, or the machine is past that point | |
| `TOO_SOON` | a machine scanned back as a return within **2 days** of shipping (`RETURN_MIN_MS`) | a machine cannot ship and come home the same afternoon; that is a mis-scanned fulfilment |

**Verify only is a station** (`verify`, schema v43), not the absence of one. It
is selected on the account like any other, so an admin or manager reads as what
they are rather than inheriting read-only by omission. An account with no
station remains verify-only as a fallback.

**Admins and managers get a verify-only scanner, locked.** `/api/verify` writes
nothing — no state change, no `scans` row — so checking a thousand fresh
stickers cannot advance a unit or inflate anyone's numbers. `/api/scan` rejects
admin and manager server-side. **Only workers move machines.** An admin toggle
into move mode existed once and was removed after it knocked new-in-box units
back to be re-cleaned.

An admin *holding a station* may scan live — on the same terms as everybody
else, not as a special case.

---

## 3. Which machines are protected, and why it is the expensive one

**Only a tester may remove a machine that has a `scrap_route`.**

18 models out of 264 carry one: **12 route to `salvage`** (the Magnifica /
ECAM family, sold whole to a broken-machine buyer) and **6 more to `salvage`**
(the EC9xxx Specialistas, moved off `warranty` on 28 Aug 2026)
(Specialista and Maestro, the EC9xxx family). Everything else has no route and
goes in the bin.

A cleaner who finds one of these dead does not throw it out — it goes back to
the technician, who is the one who judges whether it is worth money broken. This
is the guardrail with the largest amount of money behind it: those machines are
worth real money as scrap, and once binned they are gone.

The full station × model × button table is in `SYSTEM_REFERENCE.md` §6b-i.

### The guardrail we have deliberately NOT added

**Which technician may scrap which model.** Right now "tester" is one role: any
tester may scrap any model. In practice only Domingo touches Magnificas and
Specialistas, and jancinto never does — but nothing enforces that, and a
Magnifica scrapped by the wrong person can land in the bin instead of on the
pallet.

The narrow fix would be a rule naming a person against a model family. **It has
been considered and rejected**, because the right shape is not a special case
for one man:

> **Technicians should hold model families, the way they already hold stations.**
> A "Magnifica technician" and a "general technician" are different jobs with
> different judgement behind them, and the system should say so — models
> assigned to people, checked the same way stations are checked today.

That is the direction whenever this is next touched. Until then the risk is
carried knowingly, and it is carried because it has never happened: every
saveable machine ever scrapped — all 30 — was scrapped by Domingo.

**A related mine, documented and left alone:** trash reason id **6** carries
`disposition = 'trash'` and is pinned to jancinto. A reason's disposition beats
the model, so were he ever to scrap a Magnifica with it, the machine would go in
the bin rather than to the pallet. Only the strip reason should carry a
disposition; id 6's is a leftover. Not cleared, because he does not touch those
machines. (HANDOFF §0d.)

---

## 4. What a worker may undo

Two different rules, often confused:

**Correcting your own stop.** If a machine is standing where *you* put it and
nobody has touched it since, removing it **replaces** that scan rather than
adding one — a tester who marks a machine tested and then finds it is scrap
leaves `UNPROCESSED → TRASH`, not `UNPROCESSED → REPAIRED → TRASH`. Both
conditions are required: the last accepted scan is yours, **and** it is the one
that put the machine where it is. The moment the next station touches it, it is
no longer yours to change.

Never somebody else's stop — partly because it is their work, and partly because
per-machine pay is attached to it.

**The 15-minute clean undo** (`SELF_CLEAN_UNDO_MS`). The worker who *just*
cleaned a machine may still scrap it, to undo a clean that was meant to be a
removal. After the window it is locked and only a database edit can change it.

**Re-classifying a removed machine** is neither of those — it is a *new event*.
A machine on the buyer's pallet that the technician decides to strip really did
move between piles, so the row is **added beside** the original, not over it.
Bounded by station, not by authorship: any tester may revise a tester-level
decision; a cleaner may revise nothing a cleaner could not have made.

**Nothing else can be undone.** There is no reverse-scan, no unit delete, no
batch delete in the UI. A wrong scan or a wrong intake is permanent without
direct database access. This is the single largest gap in the system and it is
deliberate for now — see `HANDOFF.md` §7.

---

## 5. What a station (kiosk) may do

**A station is a team member that is not a person** — see HANDOFF §0b-i for the
full definition. It signs in at `/login` like anybody else and does exactly what
an admin has granted it. `src/lib/kiosk.ts`.

- **`requireKiosk(capability)`** on every kiosk action — `returns`, `existing`,
  `delivery`, `shipment`, checked server-side on each call. A hidden button is
  not a rule, and capabilities are re-read every time, so revoking one takes
  effect now rather than at the next restart. `delivery` joined on 10 Aug 2026
  and is refused by default: the column default is `returns,existing`, so an
  existing station cannot log a delivery until an admin ticks it.
- **A kiosk sees only its own batches.** It is signed in all day on a shared PC
  and must not become a key to the whole warehouse.
- **A kiosk reaches no money, no staff records, no admin pages.**
- **The kiosk's trash-reason rule is deliberately different** from the
  scanner's: every active reason, de-duplicated, ignoring `reasonVisibleTo` —
  because a station is not a person and filtering by visibility left it with one
  option. Two rules, not interchangeable. (LESSONS #24.)

---

## 6. What stops the same thing being counted twice

| Guardrail | Where | Stops |
|---|---|---|
| **One live reference per return** | `unit_return_ref_live` unique index | a machine carrying two conflicting return labels |
| **A reference is spendable once** | `refUsage`, checked **before** anything is created | one return label printing a second machine that does not exist. The allowance is the number of lines Amazon says it covers, so a genuine two-item return still works (LESSONS #22) |
| **One live order link per machine** | `unit_order_link_live` | a machine credited to two sales |
| **One claim per order line** | `unit_order_link_one_claim` | two machines credited to one sale |
| **State re-assertion on every move** | `UPDATE … WHERE serial = ? AND state = ?` | two scans of one sticker both succeeding. If the row did not change, somebody got there first and the scan is refused |
| **Latest removal only** | LATERAL in `lossPerSource`, `trashedUnits` | a re-classified machine counted once per pile it has ever been in |
| **Unique batch and shipment names** | `sources_name_key`, `shipments_name_key` | two batches nobody can tell apart |
| **A sold-swap is one out, one in — or nothing** | `processScan`, the `state === 'BUYER'` branch | stock moving when a client sale is reassigned between serials. See §6b |
| **The relister is a rehearsal until switched on** | `EBAY_RELIST_ENABLED` in `/api/ebay/run` | real auctions being created and real machines reserved before anybody meant it. Dry runs report what they *would* do and write to neither system. `?live=1` is ignored unless the environment already allows writing, so a stray link cannot start listing |
| **Nothing lists outside its hour** | `runRelister` compares New York time against `start_time`, 25-minute window | the whole evening's stock going up at 2am. **An auction ends at the clock time it began**, so a mistimed relist finishes in front of nobody and the machines are locked up for a day for nothing. Called every 15 minutes, it does nothing 23 hours out of 24. The window is wider than the cron cadence on purpose — equal ones drift past each other and miss the evening |
| **A dry run may ignore the clock; a live run may not** | `runRelister({ ignoreClock })`, set to `dryRun` in `/api/ebay/run` | either a useless preview or a 2am listing. Previewing has to show what tonight will do, because nobody will sit at the screen at 19:15 to find out. `?live=1` always passes `false` |
| **"Relist today" queues, it never lists** | `relistTodayAction` writes `relist_today`; only `runRelister` lists | the button ending an auction at whatever hour it was clicked. It marks the slot due and the runner puts it up at its scheduled time. The earlier "Relist now" was removed for this reason |
| **The override expires at midnight** | `relist_today` stores a **business date**, not a flag; compared against the current New York date | a click nobody acted on lying in wait and bypassing the stock minimum on some future evening. The runner also clears it the moment it is spent |
| **The override buys past the stock minimum only** | `overrideToday` is consulted at the `min_stock` check and nowhere else | one button quietly overruling every rule at once. A switched-off slot stays off, the target count still caps how many go up, and the one-live-auction-per-machine index still holds |
| **A machine is reserved before eBay is called** | `runRelister` inserts a `PENDING-` row, then lists, then fills in the id — deleting the row if eBay refuses | a live auction against a machine nothing had reserved, which could then be sold on Amazon or to a client while the auction ran |
| **One live auction per machine** | `auction_listings_live_serial`, a unique index on `serial WHERE status='live'` | the same machine being listed on two eBay auctions at once. The relister checks first, but a retry, a double-fired schedule or two runners racing would each list it happily — and the second sale could not be honoured. Ended rows are ignored, so it can go up again tomorrow |

### 6b. The sold-swap, and the count that must never move

**A client sale is a quantity, not a list of serials.** `bulk_moves` holds
`buyer_id`, `model_number`, `quantity`, `sale_price` — and no serial anywhere.
`bulkMoveToBuyer` tags the oldest N units BUYER, which is a **guess** about which
machines physically went out on the pallet. Nobody scanned them.

So scanning a BUYER unit is proof the guess was wrong for that machine: it is in
somebody's hand, here. The scanner puts it back on the shelf and moves the sale
onto another machine of the same model. The guess corrects itself as the shelf is
worked, and when a model runs out the assignment is exact.

**The guardrail is that stock cannot move while this happens.**

| What | How it is enforced |
|---|---|
| Exactly one released, exactly one promoted | both `UPDATE`s re-assert the state they read; `changes !== 1` on either **throws**, rolling the whole scan back |
| The sold count for that model is identical after | counted before and after inside the transaction, compared, throws on any difference |
| Never release without a replacement | the replacement is found **first**; if there is none the scan is refused (`SOLD_NO_SWAP`) and nothing is written |
| The replacement comes off the same shelf | same model *and* same pre-sale state — a refurb sale cannot become a new-in-box one, a salvage sale stays in its own pile with its disposition |
| The sale's date is inherited, not restamped | the promoted unit's BUYER scan carries the **original** sale timestamp, so a later return prices against the deal it is standing in for. Restamping it with today would refund a cheap deal's machine at an expensive deal's price — the bug already commented in `intakeReturn` |
| The returns station is excluded | a client machine genuinely coming back is `intakeReturn`, not this |

**Why it is safe at all:** the sale is a count. Which serials wear the tag never
touches revenue, profit, the `bulk_moves` row, or how many machines you have. Sell
50 of 100 and 50 remain, whichever 50 are tagged.

**The correction is additive.** The original BUYER scan stays in the log; the swap
adds two rows describing what changed and why. The guess remains visible, exactly
as `unit_order_link` keeps a superseded Amazon pairing visible.

**And it is silent.** The swap returns no code and does not end the scan — the
unit is put back to its pre-sale state and `processScan` carries on, so the
worker gets the ordinary result for their station. Telling the floor which serial
sits on a client's invoice, or making them scan twice for it, would charge the
warehouse for an office problem. `SOLD_NO_SWAP` is the one thing said out loud,
because it is the one thing the floor must act on.

---

## 7. What protects the data itself

- **Corrections supersede, they never overwrite.** A return that proves an
  order link wrong marks the old one `superseded_at` and writes a new one. Both
  stay readable. (`confirmFromReturn`.)
- **A document line is dropped, never deleted.** A line that is not consignment
  goods (a replacement part, a warranty swap) gets a row in
  `consignment_line_dropped` and stops counting everywhere. The line itself is
  untouched, because the invoice still lists it and the link screen shows the
  PDF beside it. **`reason` is NOT NULL** at the column, in `dropLine` and in
  `dropLineAction`: a total that fell with nothing attached cannot be defended.
  Refuses: a silent hole in units placed. Reversible with Put back.
- **Every query that counts document lines pastes `droppedSql`.** Written once,
  in `consignment-skus.ts`, for the same reason `bookkeeping = 0` is: the
  August failure was one rule applied query by query from memory, fixed on one
  page and left broken on another. Refuses: a screen that still counts a line
  another screen has stopped counting.
- **Retire, never delete.** Trash reasons are set `active = 0`, so machines
  scrapped under them still read correctly years later. This is what allowed the
  five machines Domingo stripped to be identified *after* the reason had been
  retired — see HANDOFF §0.
- **Every production change is backed up first**, to
  `~/UnlimitedAppBackups/row-level-safety-copies/` or `deleted-records/`, made
  inside a transaction with a row-count assertion, and verified after.
- **Never seed or test against production.** Hide `.env.local` so the local
  SQLite sandbox is used, and restore it afterwards.
- **Deletions are scoped to exactly what was named**, never the whole batch.
- **A corrected row reads exactly like a normal one.** No annotations, no
  "[corrected]" notes.
- **The nightly backup** runs at 22:00 UTC (`/api/backup`, Vercel cron).

---

## 8. What protects the money figures

- **Finance dates are when Amazon *posted* the money**, not when the sale
  happened. A day's figure is final the moment it appears.
- **Everything starts at the acquisition**, 1 May 2026 (`BUSINESS_START` in
  `src/lib/business.ts`). The Amazon account carries two years; 7,036 orders and
  $1.16M before that date belong to the previous owner.
- **A scrapped machine is not charged against its truck twice.** It contributes
  nothing to earned and nothing to projected, and is *not* subtracted again —
  the load already paid for it once, in the cost.
- **Only real trash counts as a loss.** Parts, salvage and warranty are held
  goods and are excluded from `lossPerSource`, so they never inflate the number
  used to negotiate with suppliers.
- **A sale price is recorded at the moment of fulfilment.** Correcting a catalog
  price does not rewrite last month's figures.
- **`CRON_SECRET`** authenticates the scheduled jobs; without it they fall back
  to requiring an admin session.

---

## 8b. Language

Every employee carries a `language` flag, and it is **one switch**: on means the
whole screen is Spanish, off means the whole screen is English. There is no
per-feature language and there must never be one.

- **Copy** goes through the phrasebook (`src/lib/i18n.ts`). Nothing a worker
  reads is written inline — not a fallback, not a one-word label, not an error
  nobody expects to see.
- **Data** — reason labels and anything else out of the database — is sent by
  the **server** in the right language, because the phone's phrasebook cannot
  translate a row. `trash_reasons` carries `label` and `label_es`; a row with no
  Spanish falls back to English rather than coming out blank.
- **Check it by running it as two workers**, one of each language, and diffing
  what comes back. Reading the code is what let this drift for weeks. LESSONS
  #30.

## 8c. One client per name — the double-click guard

**What it refuses:** a second client with a name that already exists, ignoring
case and surrounding spaces.

**Why it exists:** "Dan Heisler" was created twice on 7 Aug 2026, **1.26 seconds
apart**. The Save button stayed clickable while the server action was in flight,
so an impatient second click became a second client. Neither row had any
activity, so nothing was lost — but two clients with one name means sales split
across both, and a total that is right on neither.

**Three layers, deliberately:**

| Layer | What it stops | What gets past it |
|---|---|---|
| `SubmitButton` disables on submit | the ordinary impatient click | a retried request, a stale tab, a second device |
| `createClientAction` checks before inserting | a repeat arriving seconds later | two requests genuinely in flight at once |
| `buyers_name_unique` index (v45) | everything | nothing |

The index is `LOWER(TRIM(name))`, because `"dan heisler "` and `"Dan Heisler"`
are one client and a rule that a trailing space defeats is not a rule.

**A repeat is not treated as an error.** The action redirects exactly as a first
save would: the client the person wanted exists, which is the outcome they were
after. Shouting about it would only teach people to ignore the message.

**The lesson was not carried, and it cost a pallet.** The Ship button on the same
page stayed a plain `<button>`. On 27 Aug 2026 it was pressed four times while a
shipment was in flight: 421 machines were meant to go to VIP and **802 went**,
because each press moved whatever was still on the shelf. It now uses
`SubmitButton` too.

**So: any button that starts a server action disables itself.** Not only the ones
that felt slow. The button that moves a pallet is the one where an extra press is
most expensive, and it was the one left unguarded.

Note what this layer still does *not* cover here. There is no unique index behind
a bulk move, because a second shipment to the same client is legitimate. The only
thing stopping a duplicate pallet is the browser.

---

## 8d. A document belongs to exactly one thing

**What it refuses:** an `invoice_files` row with both an `expense_id` and a
`bulk_move_id`, or with neither.

**Why it exists:** the documents table learned a second parent in v46 so a client
sale could carry an invoice. Without the CHECK, a file could be filed against a
purchase *and* a sale — and then the Finance page and the Clients page would each
show it as theirs, with the money counted in both directions. A file belonging to
nothing is the quieter version: uploaded, paid for in storage, and reachable from
no screen.

```sql
CHECK ((expense_id IS NOT NULL) <> (bulk_move_id IS NOT NULL))
```

**The related rule that is not enforced:** a sale is several `bulk_moves` sharing
one `performed_at`, and the invoice attaches to the earliest line. Nothing stops
a second file being attached to a different line of the same sale — that would
show as two invoices on one deal. It has not been worth a constraint, because the
form offers one file and the display takes the earliest. If sales ever gain a
real `sale_id`, this becomes a unique index and the note goes away.

---

## 8e. A control must change what it appears to change

**What it refuses:** a condition button that looks like it grades the sheet but
only sets a default.

**Why it exists:** the kiosk's condition buttons sit *below* the list of lines.
They read as "these machines are new". They were not — `addLine` stamped the
grade at the moment a line was added, so tapping a condition afterwards changed
nothing already on the sheet, silently. Three KF7170 and three KF5650WH were
labelled, printed and shelved as used on 7 Aug because of it, and no screen ever
said otherwise.

Across four days the kiosk logged ~1,570 machines as unprocessed and only 8 as
new — every one of those 8 a single-machine batch, most of them through the
returns flow, which has its own grade prompt and a different code path. The stock
path effectively never produced a graded machine.

**The rule:** tapping a condition now applies it to every line already on the
sheet as well as to the next one added. Per-line grading survives — a line's own
badge still cycles it — so a mixed pallet is still possible, but it is built
deliberately rather than by accident of ordering.

**Why not just relabel it:** the wrong order was the natural one, and the failure
was invisible. A clearer label would have made the trap better documented, not
absent. Nothing warns you, and the machines are already on the shelf by the time
anyone could notice.

**Audited across every other surface on 7 Aug**, because the same fault anywhere
else would be just as silent:

| Screen | How its setting is held | Verdict |
|---|---|---|
| Kiosk — stock and truck | React state, stamped per line at add-time | was broken, fixed |
| Kiosk — returns | own grade prompt, separate code path | safe |
| Admin intake (`IntakeComposer`) | radio inputs read from the form at submit | safe |
| Truck page (`AddMachines`) | the same radios via `BatchOptions` | safe |
| Client sale (`ClientMoveForm`) | condition is inherent to a row, not a picker | safe |
| Scanner | no batch-wide setting at all | safe |

**The rule this gives us: a setting that governs a list belongs in a form field,
not in component state.** A form field is read when the form is submitted, so it
cannot go stale no matter when it is touched. Copying it into each row at the
moment the row is created is what made the kiosk able to lie.

The fingerprint to check for is a machine sitting `UNPROCESSED` while flagged
`NEW` — the state and the condition disagreeing about the same machine. There
are currently none.

---

## 8f. A shelf is not a place you can arrive at twice

**What it refuses:** re-filing a scrapped machine onto the shelf it is already
on — picking "I'm taking parts off it" for a machine already in the strip pile,
or "throw it out" for one already thrown out.

**Why it exists:** re-classifying is for a machine that has *physically moved*
from one pile to another. Picking the pile it is already on describes no
movement, but it used to write a second identical scan — so the machine looked
handled again, and a count of work done stopped meaning anything. It is the same
refusal the scanner already gives someone marking a NEW machine new.

```
Magnifica is already in the strip pile.
Magnifica ya está en la pila de piezas.
```

**The related rule:** a reason carrying `requires_disposition` is a way *off* a
shelf, so it is only offered on a machine already there. Without that, "I took
parts off it, now I'm throwing it out" could be picked on a working machine and
would file it as stripped — destroying its resale value on paper when nobody had
touched it.

**And three rules that keep the track running one way.** A scrapped machine is
offered only moves that can actually happen:

1. **Nothing that lands it where it already is.** The guardrail above refuses
   those, but an option whose only outcome is an error is never drawn.
2. **A stripped machine can only go in the bin.** It has parts missing, so it
   cannot return to the buyer's pallet or a warranty claim. Without this,
   "broken beyond repair" on a stripped Magnifica would file it as sellable
   again — because that reason defers to the model, and the model still thinks
   it is worth money.
3. **The bin is the end.** A machine marked thrown out is offered nothing:
   *"There is nothing left to do with it."* The only way past is a reason
   explicitly marked `requires_disposition = 'trash'`, which is how an escape
   hatch would be built — from the admin page, without touching `scan.ts`.

Together these are why the strip pile is safe to use: **stripping is
irreversible on paper because it is irreversible in the building.**

---

## 8g. A cancelled label is voided, never deleted

**What it refuses:** destroying a serial, and cancelling more than one at a time.

About one label in twenty-five is printed by accident. The remedy used to be
deleting the row by hand with a backup taken first — which is not a process, it
is somebody being careful, and it does not survive that somebody being away.

**`VOID` is a state, not a flag.** Every query that counts stock names the states
it wants (`state IN ('UNPROCESSED','REPAIRED','CLEANED','NEW')`), so a new state
falls out of all of them with no edit anywhere. A `voided_at` column would have
needed a filter added to 41 queries across 14 files, and the single one that got
missed would have counted a cancelled label as real stock. This fails closed.

The five places that ask the other way round — `state NOT IN ('FULFILLED',
'TRASH')`, four in `shipments.ts` and one in `return-refs.ts` — were found by
grep and taught about `VOID` by hand. **Any new exclusion list must include it.**

| rule | what it refuses |
|---|---|
| One serial per action; no bulk caller exists | a slip cancelling a hundred labels — there is no code path that could, so there is no cap to get wrong |
| Only `UNPROCESSED`, and only while the intake scan is its only accepted scan | cancelling a machine somebody has tested or cleaned. Once worked on it is a real machine, whatever the label says |
| Admin only (`requireAdmin`) | the floor cancelling its own work |
| Guarded in the query *and* the action | the list offering something the action would refuse |
| The row is never deleted; restore returns it to `UNPROCESSED` | a wrong cancel needing a backup file instead of a click |

The scanner refuses a voided label **by name** — *"This label was cancelled by
Yehuda67 — Dedica Duo. Do not use it."* — rather than as an unknown code. If the
sticker is on a real machine the person holding it needs to know which machine it
claims to be; "unknown code" sends them hunting a printer fault that is not there.

---

## 9. Where a guardrail has to be re-checked

Anything enforced only in the browser is not enforced. Every one of these is
checked again server-side, on purpose:

- kiosk capabilities — on every action, not just at sign-in
- the strip reason — on commit, not only when the buttons are drawn
- the trash reason requirement — even though the UI can no longer omit it
- role guards — on the page *and* in the action behind it
- station gating — the route checks the requested station is really theirs

**The rule: if the UI is the only thing stopping it, it is not stopped.**
| **A reserved machine is never moved to a new unit state** | `src/lib/reserved.ts`; nothing in the relister touches `units.state` | losing the state the machine came from. Reservation lives in the `auction_listings` row beside the unit, so a cancelled sale is one status change and the machine returns as exactly what it was — CLEANED, NEW, or still UNPROCESSED. Overwriting the state to create the reservation destroys the only copy of the answer needed to undo it |
| **Available is computed, never stored** | `availabilityByModel()` — `on hand − reserved` | two counts drifting apart. A stored "available" column and a stored on-hand count disagree the first time anything fails halfway, and then nobody can say which is right |
| **The stock minimum is measured against FREE stock** | `runRelister` counts `IN_BUILDING AND notReserved(...)` | the cushion being spent without anybody noticing. Counting on-hand meant five in the building with four already on auction read as five, and the slot listed the last machine believing it still held five back |
| **A sold machine cannot be relisted** | `notReserved()` covers `('live','sold')`, not just `'live'` | a machine that has already been WON going straight back up for sale while it waits on the shelf to be packed. It is only free once the packer scans it out |
| **Stock leaves on the scan, not on the sale** | the packer's scan is what sets FULFILLED; the poller never does | phantom stock swings on every cancelled order. A sale is a promise; a scan is a machine leaving the building. Decrementing on the sale would need a correction for every cancellation, and corrections are how counts drift |
| **Releasing keeps the auction row** | `releaseAuctionAction` sets `status='cancelled'`, never deletes | erasing the record that this machine was on auction and what it did there. A correction supersedes; it does not overwrite |
| **A cancelled order only frees a machine still in the building** | `reconcileAuctionOrders` reads `units.state` before releasing | inventing a machine that is not on the shelf. Once the packer has scanned it out it has physically gone; a cancellation after that is a *return*, and returns come back through the returns flow with somebody looking at the machine — not as a silent +1 to the count |
| **An eBay item id is not a sale** | `matchFor()` requires the order to postdate the auction going up | reading a stranger's cancellation. A fixed-price listing sells repeatedly under one id — 71 orders covered only 62 listings, with 9 ids under two different orders — so matching on the id alone could free a machine that genuinely sold |
| **The relister is armed only by an environment variable** | `EBAY_RELIST_ENABLED` in `/api/ebay/run` | no way to stop it in a hurry. Removing the variable reverts every run to a rehearsal that writes to neither eBay nor our records, without touching a single slot's settings |
| **A client bulk sale cannot take a machine that is on an auction** | `bulkMoveToBuyer` filters with `notReserved("units")` | selling the same machine twice — the exact failure the reservations exist to stop. Every stock screen and the relister already subtracted reservations; this was the one path that did not, and it is the path that moves machines by the pallet. It also **reports** the shortfall (`heldByAuction`) rather than quietly moving fewer, because a pallet two machines light is otherwise discovered at the client's dock |

## 12. Two buildings

`src/lib/warehouse.ts`, `WAREHOUSES.md`. Groveland refurbishes; New York only ships.

| Rule | Where | What it refuses |
|---|---|---|
| **A scan cannot move a machine between buildings; it can only trade one** | `processScan` compares the scanner's warehouse to the unit's. Since 15 Sep 2026, a mismatch on a stock shelf (UNPROCESSED, REPAIRED, CLEANED, NEW) with an identical free machine in the scanner's building **swaps the two records' buildings** and carries on, exactly as the sold-swap does; with no stand-in it refuses as before. Both shelf counts are asserted unchanged or the whole scan rolls back | a mis-typed sticker in New York moving a machine off a shelf in Florida — wrong in two places at once, and surfacing nowhere. The swap keeps that property: a trade changes which serial is where and never how many. **Fail-safe:** it refuses only when both are known and differ, so anything unknown passes and nothing that worked yesterday starts failing today |
| **A worker may only do the stations they hold** | `employees.stations`, checked in `processScan` | a fulfiller scrapping a machine. **This is the only thing that has ever limited what a building can do.** Two rules used to sit here claiming a building without refurbishing had no tester, cleaner or scrapping, and that New York held only finished stock. They pointed at `stationsAllowedAt` and `statesAllowedAt`, **which nothing ever called** — New York held five `VOID` units the whole time. Removed 25 Aug 2026 when New York took on the full range of work; what kept it to finished stock was that all three of its workers held `fulfiller` alone |
| **Only admins and partners can switch building** | `canSwitchWarehouse` | a New York manager reading Florida's floor. Everybody else has exactly one building and is pinned to it |
| **A machine inherits its building from its batch** | `createUnits` | a unit sitting somewhere its own batch is not. It is never asked for, so the two cannot disagree |
| **A sale inherits its building from the client** | `bulkMoveToBuyer` | a pallet recorded as leaving a building it never left |
| **Nothing can be created with no building** | `warehouse_id DEFAULT 1` on all eight tables (v59) | an invisible row. A record with no building appears on no screen, which is worse than one filed in the wrong place |
| **Scrapped machines never count on the leaderboard** | `STATION_OF_MOVE` has no `TRASH` entry; `stationOfScan` returns null for it | rewarding a loss. Throwing a machine out is not an accomplishment and must never be added to anyone's ranking — the owner's words, 17 Aug. It also cut the other way: cleaners and returns workers scrap machines too, so mapping TRASH to "tester" once made a cleaner's losses read as repair work. Losses live on the Losses page |
| **The dashboard's figures are counted by the database** | `src/lib/dashboard-sql.ts`, verified against `metrics.ts` over finished windows | a second copy of the rules drifting from the first. The SQL only *counts* — which station a scan belongs to is still decided by `stationOfScan` in `metrics.ts`, running over grouped rows. Those rules were each bought with a bug and there is deliberately only one copy of them |
| **A reserved machine scanned for anything else moves its reservation aside** | `processScan`, the reservation swap | a packer shipping the machine an auction is selling. Which serial is on the auction does not matter — one serial is one machine of that model and they are interchangeable — so the reservation hops to another identical machine and the worker is not stopped. The reserved count is compared before and after and the whole scan rolls back if it moved |
| **A swap never invents or loses a machine** | both swaps assert the count before and after, inside the transaction | the one thing that must never happen. If the sold count or the reserved count moves by one, the scan is rolled back and the shelf is exactly as it was |
| **A stand-in must be genuinely free** | both swaps filter on `notReserved` and `warehouse_id` | promising one machine to a client and a bidder at once, or moving a machine between buildings by bookkeeping. It also stays on the same shelf, so a refurbished sale never quietly becomes a new-in-box one |
| **No stand-in means the scan is refused** | `SOLD_NO_SWAP` | letting the last machine go and leaving a client or a bidder with a promise that cannot be kept. The worker is told to set it aside and tell the office; nothing is changed |
| **A reservation never changes a machine's condition** | `src/lib/reserved.ts` — reserved is a row beside the unit, never a state | corrupting the record to hide stock. The machine really is cleaned and really is on the shelf; what changes is the quantity offered, not the machine. **Goflow must publish `available`, never on hand** |
| **A listing cannot be switched on with nothing to sell** | `toggleSlotAction` counts free stock before activating; the switch is also disabled on the card | a switch that says "relisting" beside a listing that can never relist. The runner would skip it every evening while the page claimed it was working — the page and the truth quietly disagreeing. Switching OFF is always allowed: stopping something never needs stock. Refused on the server as well as greyed on screen, because a disabled control that still works is the worse lie |
| **Ending an auction ends it on eBay first** | `endAuctionAction` calls `EndItem` before releasing the machine | freeing a machine while its auction is still running, which is a machine that can be sold twice. If eBay refuses — it will not end an auction with bids inside its last 12 hours — the machine stays reserved and the reason is shown as eBay gave it |
| **eBay relisting: admin and manager may act, partner may only read** | page uses `requireView` + `canManageInventory`; every action calls `requireInventoryWrite` | a partner changing what is being sold, and a manager being locked out of the thing they run day to day. The partner sees the switches in their real positions — what is listed is exactly what they are there to read — and cannot move them. Guarded on the server as well as hidden on screen, because a hidden button is not a rule |
| **A listing's SKU is the machine's condition, then its model** | `skuFor()` in `src/lib/relist.ts` | an eBay order resolving to the wrong Goflow product. `NEW-` and `UVG-` are different products at different prices, and the SKU is the only thing tying an order to one. It was hardcoded to `UVG-` and would have listed a sealed $449 Maestro as refurbished — nothing errors, the sale simply lands on the wrong line |

---

## eBay belongs to Groveland only

**Refuses:** viewing or editing the eBay relister from any building but
Groveland, and drawing a non-Groveland machine onto an auction.

**Why:** the eBay account ships from Groveland. New York holds finished stock for
a different channel and does not auction. Until 19 Aug 2026 this was pinned only
inside `relist.ts`, so the *runner* obeyed it while `/admin/ebay` did not — the
page never asked which building it was showing, and switching to New York redrew
Groveland's listings, free stock and reserved machines under a New York header.
It read as though New York had Arte Evos reserved on auction. Nothing was stored
wrong; the screen answered a question about the wrong building.

**Where:** `EBAY_WAREHOUSE_ID` and `sellsOnEbay()` in `src/lib/warehouse.ts`.
Imported by `src/lib/relist.ts` (the stock queries) and
`src/app/admin/ebay/page.tsx` (which returns an explanation instead of the
relister). All seven mutating actions in `src/app/admin/ebay/actions.ts` go
through `requireEbayWarehouse()`, because a hidden page is not a guard.

## QR coding is not bench work

**Refuses:** counting a QR-coded machine as tested, cleaned or fulfilled, and
crediting it to anyone on the leaderboard or in the pace averages.

**Why:** `createUnits` writes a first scan per machine recording its origin, and
that scan lands on REPAIRED or NEW when a batch is QR coded as already-repaired
or new-in-box — the same `to_state` a tester's scan produces. On 19 Aug 2026 the
dashboard's "tested" figure was overstated by 52% in Florida and 100% in New
York, where every one of the 193 was QR coding.

**Where:** `QR_ORIGINS`, `isQrCoded()`, `notQrCoded()` in `src/lib/work.ts`,
beside `REAL_WORK`. Applied in `stageCounts`, `paceByStage`, `scanGroups` +
`stationOfScan`, `tallyScan`, and the JS reference twins `itemsProcessed`,
`stageAverages`, `leaderboard`. `scripts/verify-dashboard.mjs` compares the two
implementations and fails if a fix is made to one and not the other.

**Not applied to:** piece-rate pay in `finance-series.ts`. No worker has ever QR
coded a machine, so nothing is affected; what QR coding is worth is the owner's
decision, not a silent patch.

## A label is cancellable only while nobody has used it

**Refuses:** cancelling a machine that has been scanned since its sticker was
printed, or that is TRASH, BUYER, FULFILLED or already VOID.

**Why:** cancelling is for a sticker printed by mistake. Once a tester or cleaner
has touched the machine it is a real machine with a history, and voiding it
would remove it from stock while it sits on a shelf. TRASH is excluded
separately: it carries a scrap reason, so it is a disposition decision rather
than a misprint.

**Where:** the query in `src/app/admin/intake/[id]/page.tsx` and the guard in
`voidUnitAction` (`src/app/admin/intake/actions.ts`) — both, deliberately, so
the list can never offer something the action refuses. The `UPDATE` re-asserts
the state and the transaction rolls back if it matches no row, so a machine
scanned mid-click is not voided out from under whoever scanned it.

**The rule is "nobody has used it", not "it is UNPROCESSED".** Those were the
same thing until New York existed. A fulfilment-only building books machines in
as NEW and never produces an UNPROCESSED unit, so 1,113 untouched labels were
uncancellable — and because the card hides itself when the list is empty, the
feature looked absent rather than refusing.

**Restore was removed on 20 Aug 2026, at the owner's request.** A cancelled
serial stays cancelled. The Restore button sat one row away from Cancel on a
list that can run to sixty-nine machines, so the accident it invited was putting
a machine *back* into stock — the opposite of what the person meant — and
nothing on screen distinguished the two afterwards. The recovery for a label
cancelled by mistake is to print a new sticker: the machine is still on the
shelf, a fresh serial costs nothing, and the history stays honest about what
happened. The cancelled list is still shown, now as a record rather than
something to edit.

## A listing with nothing to sell switches itself off

**Refuses:** leaving a listing switched on once its shelf is empty.

**Why:** the toggle already refuses to switch a listing ON without a finished
machine behind it, but nothing turned one OFF when the stock ran out. Six
listings were sitting ON with zero sellable machines — the Cool Touch Fryer
among them — failing quietly every night while the screen said they were
running. Off is the truthful position.

**Where:** the no-machine branch in `runRelist` (`src/lib/relist.ts`) sets
`active = 0` and reports `switched off: no machine`. Nothing is listed either
way; this stops the screen claiming a listing is running when it cannot.

**Removed the same day: "Relist today".** It queued a listing to go up despite
being under its stock minimum — an override for the one rule that stops a
machine being sold before it exists. A safety rail with an override button is a
safety rail nobody trusts.

## A partner may set a price, and nothing else

**Refuses:** every write a partner attempts except `catalog.avg_price`.

**Why:** a partner is view-only, and that is what makes the account safe to hand
out — someone can be given full sight of the business without being able to
alter a machine, a wage, a listing or an account. On 21 Aug 2026 the owner asked
for one exception: the partner does the buying, so he is the person who knows
what a machine is worth, and relaying that through an admin to get it on screen
is friction with no safety value.

**Where:** `canSetPrice()` and `requirePriceWrite()` in `src/lib/auth.ts`, used by
`setModelPriceAction`. Enforced in the action, not only by hiding the form,
because a hidden form is still reachable by a post.

**A permission with no way in is not a feature.** From 21 Aug to 9 Sep 2026 this
worked perfectly and the partner could not use it. `requireView` let him onto
`/admin/catalog`, `canSetPrice` drew the editor, the action accepted his post —
and nothing anywhere linked to the page. Settings is admin-only, the main nav has
no Catalog item, and the account menu offered the link to managers alone. His own
menu also read "Partner · view only", so the app told him he could not do the
thing he could do. **When a role gains a write, give that role the door and check
the words it reads on the way in.**

**Scope is one field.** A manager still cannot set a price — a manager sees no
money anywhere in the application and a price field would be a door around that.
A partner still cannot touch stock, wages, listings, employees or intake; 44
other admin and manager actions are unchanged. Widening this needs the same
explicit ask that opened it.

## One colour per action

**Refuses:** nothing at runtime. It is a discipline rule, kept here because it
has already failed once.

**Why:** colour is how the floor reads this software, and a colour that means two
things, or an action that wears two colours, costs more than it looks like it
does. There used to be a second palette for the dark hero panel, so the same
action was two different blues depending on which card it sat on.

**Where:** `src/lib/colors.ts` — `STAGE_COLORS` and `STATE_COLORS`. Deliberately
free of "use client" so server components can import it. Every value must be
legible on white and on `slate-900`; that is why `packed` is a light violet.
Never restate a hex on a page. Never add a second table for a different surface.

## Every INSERT lists as many values as columns

**Refuses:** a build, if any literal `INSERT` in `src/` names more columns than
it supplies values (or fewer).

**Why:** `createEmployeeAction` shipped with thirteen columns and twelve
placeholders. Postgres refused every attempt with "INSERT has more target
columns than expressions", so no team member could be added at all — and the
page reported it as "Name, username and password are required", so it read as a
form quibble rather than a broken write. TypeScript cannot see this: the SQL is
a string and the values are an array, and nothing compares the two until the
database does, in front of whoever was trying to work.

**Where:** `scripts/check-inserts.mjs`, wired into `prebuild`. It counts value
*expressions*, not question marks, because literals like `accepted = 1` are
normal and correct. Statements built with `${...}` are skipped — their shape
cannot be known without running them. Verified by reintroducing the original bug
and confirming the build refuses.

## Consignment money stays off Finance

**Refuses:** counting consignment report prices as client revenue, writing those
prices onto `bulk_moves.sale_price`, filing a consignment wire as an `expenses`
row, or treating a placement as a truck (`shipments`).

**Why:** Clients consignment already left through `bulkMoveToBuyer` with
`sale_price = 0`. The Consignment tab is the books for what happens after. Mixing
the two would either invent revenue Finance never collected or double-count it
the day someone later says to include it.

**Where:** `src/lib/consignment.ts`, `/admin/consignment`. `clientRevenueInRange`
still reads only `bulk_moves.sale_price`. Wires live in `consignment_wires`.
Creating a placement inserts consignment rows only.

## A historical consignment placement does not move machines

**Refuses:** calling `bulkMoveToBuyer` or writing `units` from the Consignment
tab.

**Why:** lots already at VIP already left. Importing the manifest as a placement
is recording what is out, not shipping it again. A second "stock at VIP" counter
that could disagree with placed-minus-sold is the same class of bug as a stored
available column.

**Where:** `createPlacementAction`. The optional Clients link is
`bulk_move_buyer_id` + `bulk_move_at` and does not rewrite those rows.

## Consignment is a money page

**Refuses:** a manager opening `/admin/consignment`, and a partner writing to it.

**Why:** the same rule as Finance. A manager never sees money, including
outstanding owed. Partners read; only admins write. Hidden tab is not the guard:
`requireFinanceView` on the page, `requireAdmin` on every write.

**Where:** `AdminNav` (`money: true`), `src/app/admin/consignment/**`,
`src/app/admin/consignment/actions.ts`.

## Consignment reconciles a product and a quantity, never a serial

**Refuses:** a serial as the consignment recon key, and a match that consumes
more of a product than is still out.

**Why:** stated by the owner, 26 Aug 2026. *"We place 200 Nespresso, they report
200 Nespresso sold. That is the match."* Serials stop at the dock — the same rule
`AGENTS.md` already states for anything that has shipped. So a placement line is
a product and a count, a report line is a product and a count, and matching is
one against the other. Nothing pairs a machine to a sale, and there is no
one-serial-one-sale rule to satisfy.

**Unmatched is leftover quantity of a product, not leftover serials.** That is
what makes the second refusal follow from the first: 250 reported against 200
placed is a match for 200 and a leftover 50, never a match for 250. Allowing the
overshoot made a placement read **-50** remaining, and because a provider's
figure sums its placements, that 50 came off genuinely outstanding stock on
*other* placements. Nothing errored; the headline simply understated what was
out.

**Where:** no `consignment_*` table has a serial column, and
`scripts/consignment-smoke.mts` fails if one is ever added. The overshoot is
refused in `createReportAction`, summed across the whole submission because two
lines can each fit and still not fit together, and shown in the preview before
the click. A line matched to another seller's placement is not in the open list
at all, so the same check refuses that too.

## A Clients consignment is imported once, and it is ours

**Refuses:** importing the same Clients order twice, importing it under a
provider that is not us, importing it against a different seller, and importing
a Clients order that is not a consignment.

**Why:** a lot shipped through the Clients tab has already left the building —
`bulkMoveToBuyer` moved the stock and the Sale & Profit-Share Agreement already
exists. Importing it records what is out; it must not re-key a quantity or move
a machine a second time. Importing twice would place the same 535 machines
twice and double what is out, and the picker hiding an imported lot is not a
guard: a stale tab or a double click never reads the picker again.

**Ours by definition.** The goods came off our own shelves, so the provider is
the company. Decided in `createPlacementAction` rather than trusted from the
form, because a posted provider id would otherwise pay a third party a share of
our own machines.

**Where:** `createPlacementAction`, plus
`consignment_placements_one_import`, a unique index on
`(bulk_move_buyer_id, bulk_move_at)` (v68). The linked sale is never written to:
a test asserts it keeps its `sale_price` of 0 and its quantity.

**The related rule:** pre-software lots and third-party manifests have no
Clients order behind them and must never be given one. They are typed or
uploaded under Manifest, and nothing about them touches the warehouse. The two
paths are separate controls on the form for exactly this reason.

## The terms of a deal are stored, never assumed

**Refuses:** hardcoding 50/50, and computing a share anywhere but
`consignment-math.ts`.

**Why:** the real agreements run under two regimes and both are live. The older
ones recover our base cost and take a platform fee off the gross before
splitting; the newer ones split the net outright. A constant 50/50 would have
silently overpaid or underpaid on every older deal, and nothing would have
errored.

**One implementation.** The split used to be arithmetic inside a SQL statement,
and the placement list held a second copy of it. Two copies of a money rule is
how a page is right in one place and wrong in another, which this codebase has
already paid for once with the dashboard. It is now one pure function that can
be read and tested, and every screen reads the same book.

**Where:** `consignment_placements.terms` / `platform_fee_pct` (v70),
`consignment_placement_lines.cost` for the base cost, and `splitLine()` in
`src/lib/consignment-math.ts`. Every step floors at zero, so a line that
refunded more than it sold cannot hand somebody a negative share or recover a
cost that was never earned.

**And a screen must not state terms the money does not follow.** The placement
header printed "seller 50% · us 50%" whatever the regime, which on a waterfall
deal describes a split of the whole gross that nobody agreed to and hides the
fee and the cost recovery entirely. A waterfall now reads "20% fee, cost back,
then split", with the percentages named as applying to what is left.

## Refunds come off before anybody's split

**Refuses:** splitting a gross figure, and letting matched lines absorb refunds
that belong to the whole settlement.

**Why:** the settlements state it: 8,766 gross less 2,676 refunds is 6,090, and
the supplier's half is 3,045. Splitting the gross would have paid out on money
that went back to a customer. And a settlement can cover "5 selected SKUs of
83", so its refund total belongs to the whole document. Apportioning it over
only the matched lines would load them with refunds that were not theirs and
read our share low.

**Where:** `consignment_reports.refunds` (v70) and `apportionRefunds()`, which
spreads across every line of the settlement in proportion to what each sold.

## A wire settles a settlement, not a placement

**Refuses:** tying a payment to one placement.

**Why:** their memo is a date range and not an order number, and the money
matches what a settlement said was owed. One placement sells across several
shows and one show sells from several placements, so a placement cannot be the
unit a payment pays down. Their send fee is theirs and is not recorded as our
money; we record what arrived.

**Where:** `consignment_wire_allocations.report_id` (v70), `owedOnReports()`,
and `allocateFifo()` filling the oldest settlement first with any excess shown
as unallocated rather than forced onto a settlement it may not belong to. What
a payment pays each provider follows that settlement's own split between them.

## A name suggests a match; only a SKU makes one

**Refuses:** auto-matching on a product name.

**Why:** the two systems do not name the same thing the same way. A deal says
"Nespresso Vertuo (Chrome)" where the settlement says "Nespresso Vertuo Next
(Machine Only)". A name is evidence and never proof, so it is offered and a
person confirms it. Only an exact SKU or model number fills itself in.

**Where:** `nameScore()` is capped at 79, below the 80 that auto-matches.
Scored against the shorter name, because settlements add qualifiers the
manifest never had: measured the other way that real pair scored 22 and was not
even offered.

## Shipping is proof and a cost, never a thing to reconcile

**Refuses:** a shipping invoice becoming a fourth reconciliation leg, and
freight quietly moving a share.

**Why:** three things reconcile, and they are the three folders in the real
Drive: what went out (a placement), what sold (a report), what was paid (a
wire). A brokered pickup also produces a shipping invoice, and it is tempting to
treat that as a fourth. It is not one: it proves a cost and settles nothing
about how many machines are with the seller or what is owed on them. Wiring it
into the recon would make a freight document able to change a stock count.

**Freight is recorded, not netted.** It is stored on the placement and shown,
and no share is reduced by it, because whose cost the pickup is has not been
decided. Deducting it would answer that question silently and in the owner's
money. The placement page says so in a sentence rather than leaving the reader
to infer it.

**Where:** `consignment_files.doc_type = 'shipping_invoice'` (v69) and
`consignment_placements.freight`. Neither appears in `figuresByProvider`,
`placementLines` or `owedOnPlacements`, and the smoke test asserts that filing
one moves no figure. It is also **not an expense** — the same rule as wires.

## An unmatched consignment placement may be deleted

**Refuses:** deleting when any line has matched sales (`sold_qty > 0`), when an
incoming wire is allocated to the placement, or when a report still references
its lines. Partners and managers cannot reach the action.

**Why:** a mistaken Clients import blocks the unique index and doubles what is
out if somebody works around it. The linked `bulk_moves` group must stay intact
so the lot can be imported again; only the consignment bookkeeping rows go away.

**Where:** `deletePlacementAction` in `src/app/admin/consignment/actions.ts`,
`DeletePlacementButton` on `/admin/consignment/placements/[id]`. Touches only
`consignment_placements`, `consignment_placement_lines`, `consignment_files`,
and uploaded storage objects.

## A consignment file has exactly one parent

**Refuses:** a `consignment_files` row with more than one of
`placement_id` / `report_id` / `wire_id`, or with none.

**Why:** same as GUARDRAILS 8d for `invoice_files`. Own table so that CHECK is
not widened. Same private bucket, same signed download.


## Consignment matching is not to be rebuilt without reading KNOWN_ISSUES

**Refuses:** nothing at runtime. This is a design guardrail, and it is here
because the thing it guards has been built twice and thrown out twice.

Line-level matching (`placement_line_id`) never ran: VIP sends no SKUs, so
nothing could reach the auto threshold. Buckets replaced it, worked, and were
removed four days later on the owner's instruction: the count is placed minus
sold and nothing is linked to anything.

The columns and tables both attempts used still exist and are empty. They were
kept rather than dropped so the record of the attempt survives.

**Neither is to be brought back.** The third attempt, v73, is a different shape
and is what is live: a master model list a person writes, with BOTH sides
linking to it and neither side linking to the other. The obstacle was never the
algorithm. It is that the two sides of the paperwork do not share a vocabulary,
and the answer is a third vocabulary somebody chose rather than a cleverer match
between the two that exist.

## No consignment link counts until a person confirmed it

**Refuses:** every figure that reads `consignment_line_sku` filters
`confirmed_at IS NOT NULL`. A row with a NULL `confirmed_at` is a suggestion or
a parked pick; it appears on the link screen marked **Suggested** and appears in
no total anywhere.

**Why:** the previous two attempts were rejected for producing numbers nobody
had agreed to. A suggestion that quietly becomes a figure is the same failure
with a nicer interface. Suggestions are allowed to be wrong, because being wrong
costs nothing until somebody says otherwise.

Suggestions themselves are exact and never fuzzy: the most recent CONFIRMED link
whose line name matches after normalising to lowercase alphanumerics, on the
same side. **No string-similarity score.** A score is what produced 199 rows
waiting for a person who was never asked.

**Where:** `src/lib/consignment-skus.ts` (`settlementBySku`, `linkProgress`,
`confirmedByName`), `src/app/admin/consignment/link/actions.ts`.

## A consignment model pre-selects on an identifier or a confirmed name, never a resemblance

**Refuses:** any similarity score. There are exactly two sources for a
pre-selection, both exact:

1. **A confirmed name.** The most recent confirmed link whose line name
   normalises to the same key (lowercase, alphanumerics only), same side.
2. **A model code.** The line prints an identifier that IS one of the codes on
   the model list, compared uppercase and trimmed. Our manifests carry
   `model_number` on every line and the list is keyed on that same number, so
   our own deals identify themselves.

A confirmed name outranks a code: if somebody once decided this wording means
something other than the code printed beside it, they had a reason.

**Why:** the matching that was thrown out twice fell back to a name score every
time, and the score was capped below its own auto threshold, so 199 lines sat
waiting for a person nobody asked. An identifier match is not that. It is the
same code on both sides of a comparison, and it still only ever pre-selects: it
counts nowhere until a person confirms it.

**Where:** `codeToSku` and `linkRows` in `src/lib/consignment-skus.ts`.

## The consignment model list seeds itself once, and never overwrites

**Refuses:** re-seeding a table that has any row in it, live or retired, and
retiring or deleting anything on import.

**Why:** a spine that has to be typed in by hand before anything works is a
feature that does not work on the day it ships, so the owner's 44 models arrive
with the deploy. But the moment anybody edits the list, the app IS the list: a
seed that kept writing would undo a rename every night. The count that gates it
asks whether the table was ever populated, not whether anything is live, so
retiring the last model does not bring all 44 back.

**Where:** `bootstrap()` in `src/lib/db.ts`, `src/lib/consignment-sku-seed.ts`,
`importSkusAction`.

## An export names its own building, and a filename cannot escape the folder

**Refuses:** `/api/consignment-export/[side]` takes no scope from the request.
It reads the building from the signed-in user the same way every page does, so
nobody can ask for the other warehouse's paperwork by editing a number in a URL.
`side` is checked against a fixed list rather than interpolated. And every name
that goes into an archive passes `safeEntryName`, which drops leading slashes and
any segment that is only dots — `../../etc/passwd` is stored as `etc/passwd`.

**Why:** the scope is the one parameter that decides whose documents come back,
and a filename comes off a document somebody else uploaded. An archive that can
write outside the folder it is extracted into is the oldest bug in the format.

**Where:** `src/app/api/consignment-export/[side]/route.ts`, `safeEntryName` in
`src/lib/zip.ts`, and `scripts/zip-check.mts`, which asserts the traversal cases.

## A screen states, it does not explain

**Refuses:** nothing at runtime. It is a review rule, and it has now been
enforced by the owner twice on the same tab.

**Why:** *"I open my software and I feel like I'm reading Harry Potter the ninth
edition."* Removed from the consignment tab on 3 Sep 2026: a sentence under
DEALS saying "What we placed with them", the same under SETTLEMENTS and
PAYMENTS, a paragraph under the deposit-account form explaining what a deposit
account is, another under providers explaining what a provider is, and the page
subtitle explaining what consignment is. Every one restated a label that was
already on screen.

**The test before adding a line of copy:** does it say something the labels and
figures beside it do not? If it explains *why* the system works a certain way,
it belongs in `OWNERS_MANUAL.md`, not on the screen. A field called **Bank**
does not need a sentence telling you it is a bank.

**What survives:** an empty state, a refusal that names its fix, and a warning
about something that would otherwise be read wrong. Those are the screen doing
its job, not narrating itself.

**Where:** the doc comment on `src/app/admin/consignment/page.tsx`, and the
"No em-dash asides" rule in `AGENTS.md`, which is the same instinct caught
earlier and smaller.

## A receipt states what the record holds, and never fills a gap

**Refuses:** `receiptFor` returns `{ok: false}` and the route answers 409 when a
payment does not say which account it was deposited into. No method recorded,
no method named — the sentence reads "received on 25 Aug 2026" and claims no
rail. No legal name, no second line under the payer. No allocation rows, no
Applied to block.

**Why:** thirteen receipts were checked against the bank on 2 Sep 2026 and the
two real faults were the same bug twice — the template supplying a fact the
database never held. *"'received by wire' is hardcoded on every receipt, and
it's wrong on most of them."* And the one that matters: *"'RECEIVED BY:
Unlimited Appliances Corp' on R-000012 and R-000013, but that money went into
Torch12 Corp's Bank of America account... a document asserting that an entity
received funds the bank says it didn't."*

A receipt is the one document whose whole job is to be checkable against a
statement. Every clause on it must therefore come from the record or be absent.
Degrading quietly is right for everything except the destination account, which
refuses instead: an unissued receipt is a task, a wrong one is a liability.

**Cash is not an exception to it (23 Sep 2026).** Payment #15, $6,500 handed
over in cash on 22 Sep, could not issue: every account on the list was a bank
account. An account with an entity and no bank and no last four now means cash
that entity holds; the picker shows it as "· cash", and the receipt prints
RECEIVED BY and "received ... in cash on 22 Sep 2026 by <entity>" instead of
DEPOSITED TO. The entity is still chosen by a person on the payment. A cash
payment with nobody chosen still refuses, with a message that asks who holds
the cash rather than for a bank account.

**What this rules out:** any `?? company.name` on the receiving party, any
default method, any "probably a wire". If the next person adds a field here,
the question to answer first is what it prints when the record does not know.

**Where:** `src/lib/receipt.ts` (`receiptFor`, the refusal),
`buildReceiptPdf` in `src/lib/pdf.ts`, `src/lib/wire-method.ts`.

## A bank account number is never stored

**Refuses:** nothing stores one because no column can hold one.
`consignment_deposit_accounts.account_hint` is the last four digits;
`createDepositAccountAction` strips every non-digit and keeps the final four, so
a whole number pasted into the box cannot be saved even by accident.

**Why:** four digits are enough to line a receipt up against a statement and
useless to anybody who gets hold of the database. There is no version of this
feature that needs the rest of the number, so the rest of the number is not
here to leak.

**Where:** the table in `src/lib/db.ts`, `createDepositAccountAction`.

## A receipt is rendered, never stored

**Refuses:** nothing at runtime. `/api/consignment-receipt/[id]` builds the PDF
from `consignment_wires` on each request and writes no row and no file. The
receipt number is derived from the payment's id, so two prints of one receipt
cannot disagree.

**Why:** every fact on it — amount, date, their confirmation number, their memo,
who paid, which account it reached, which building — is already on the payment's
row or on the deposit account it points at, and `AGENTS.md` rules out storing
what can be derived. **The issue date is the exception and says so**: a reprint
carries the day it was reprinted, which is a fact about that copy rather than
about the payment. No person is named — the document is issued by the company,
and signing it with whoever clicked put a login on paperwork sent to another
company. It differs from the client invoice, which
IS stored (`sale-document.ts`), and the difference is the point: an invoice
quotes a client address and prices that change afterwards, so paperwork somebody
holds must not silently rewrite itself. A wire is an amount that arrived on a
day. Correct the wire and the receipt should follow, because the earlier one was
wrong.

**What this rules out:** a "receipt issued" flag, an archived copy per payment,
a `doc_type` of `receipt` in `consignment_files`. Each of those is a second
record of one fact, and the day it disagrees with the wire row nobody can say
which is right.

**Where:** `src/lib/receipt.ts`, `buildReceiptPdf` in `src/lib/pdf.ts`,
`src/app/api/consignment-receipt/[id]/route.ts`.

## A capsule is never added to a unit

**Refuses:** nothing at runtime; it is a shape, and the shape is what stops it.
`Tally`, `TallyDoc` and `SkuSettlement` carry `units` and `pods` as separate
fields, and there is no combined total anywhere to print by accident. A model is
counted in capsules when it sits under the owner's `PODS` heading, which
`isPodCategory` and `podSql` decide — one rule, in TypeScript and in SQL, from
one constant.

**Why:** a box of loose pods is 500 and a coffee machine is 1, so a single total
is a capsule count wearing a machine count's label. Before 2 Sep 2026 the
consignment tab added them together and 12,680 capsules buried a few hundred
machines: *"it shouldn't be mixed in with the other units sold... it's adding up
the item numbers too much."* Anybody adding `units + pods` to make one headline
is rebuilding the bug.

**Where:** the pod rule at the top of `src/lib/consignment-skus.ts`;
`consignmentTally` and `settlementBySku`; the pod section of
`scripts/consignment-smoke.mts`, which asserts 450 lands in pods and never in
units.

**And a design rule that goes with it**, written out in the doc comment on
`src/app/admin/consignment/page.tsx`: pods are stated on that tab, never
subtracted, and never given a figure the size of the unit count. The first
version of this screen printed two competing giant numbers and was rejected on
sight. Emphasis is part of what a number claims.

## One consignment line means one model

**Refuses:** a second `consignment_line_sku` row for the same `(side, line_id)`.
Unique index `consignment_line_sku_one`.

**Why:** two links on one line are counted twice on one side of a subtraction,
and the outstanding figure quietly stops meaning anything. The index also makes
the write a plain upsert instead of a read-then-write race, so a double-clicked
Confirm updates the row it already wrote.

**Where:** `INDEXES` in `src/lib/db.ts`; the upsert in `saveLink`.

## A consignment model is retired, never deleted

**Refuses:** `deleteSkuAction` refuses any model with a link pointing at it.
Retiring sets `active = 0`, which drops it from every dropdown and out of the
suggestion lookup, and leaves every figure it was already part of intact. A
retired model stays selectable only on the line that already points at it;
`saveLinkAction` refuses it anywhere else.

**Why:** a settlement from June linked to a model we have stopped carrying still
says what it said. Deleting the row would turn a recorded decision into a
dangling number, and the CSV import is deliberately incapable of retiring
anything: a row missing from a later spreadsheet is a row somebody left out, not
an instruction.

**Where:** `src/app/admin/consignment/skus/actions.ts`, `skuLinkCount`.

## Nothing is ever added to a consignment document's own lines

**Refuses:** nothing at runtime, and that is the point. There is no code path
that writes `consignment_placement_lines` or `consignment_report_lines` outside
the one insert that records the document as it arrived.

**Why:** those rows say what a document SAID. A document does not change because
we changed our mind about which model it meant. The link sits beside them in its
own table and is joined at read time, so relinking a line can never damage the
record of the document, and a mis-link is one row to correct rather than a
document to re-import.

## A manager may describe a model, never price one

**Refuses:** a manager reaching `setModelPriceAction`, `setClientPricesAction`,
`importCatalogAction` or `setScrapRouteAction`. `canEditCatalog` covers
`upsertModelAction` and `setCategoryAction` only.

**Why:** a manager sees no money anywhere in this application, which is the
whole shape of the role. A price field on the model screen would be a door
around that, and the bulk sheet upload carries prices for hundreds of rows at
once. `scrap_route` is excluded for a different reason: it is not a description
of the model, it decides where the scanner sends a scrapped machine, so a change
there moves stock on the floor.

**Where:** `canEditCatalog` / `requireCatalogWrite` in `src/lib/auth.ts`,
enforced in the actions and not only in the page. The page also hides what it
would refuse, so a manager is never shown a control that bounces him.

## Nothing deletes a catalog model

**Refuses:** there is no code path that removes a row from `catalog`. The sheet
upload upserts; `upsertModelAction` inserts or updates.

**Why:** every unit carries a `model_number`, and units outlive the decision to
stop buying a model. Deleting the row would leave stock pointing at nothing.
Asked about on 31 Aug 2026 as a permission to withhold from a manager; recorded
here because the answer is that it is withheld from everybody, and adding a
delete later would be a change to that.


## An admin may scan as any station; everybody else may not

**Refuses:** a phone claiming a station the account does not hold. The scan API
checks `scannerStations(user)` and drops an override that is not on the list, so
the scan falls back to the account's real station and is judged on that.

**The admin is the one exception, and it is deliberate.** He holds all four
working stations by role. Owner, 1 Sep 2026: *"I should be able to do whatever I
need to do, say, testing, scanning, or throwing things out."*

**This reverses a rule that used to be written here.** The scan route said *"to
move machines an admin must be given the station deliberately, on the employee
page, like anybody else"*, so that admin was not a special case. It is now a
special case. Recorded rather than quietly replaced, because the old rule was
made on purpose and somebody may want it back.

**Why not just tick the stations on his employee row:** `employees.stations` is
read by the Team page, the leaderboards and `npm run audit`. Editing it to
unlock a phone changes what the business thinks somebody IS in order to change
what they may DO, and it would need doing again for every station added later.

**Where:** `scannerStations` in `src/lib/types.ts` — one definition, used by both
`/api/scan` and the scanner page, so the permission and the picker cannot drift.
Partners are still refused outright. A worker with no station still moves
nothing: `NO_STATION` is raised downstream exactly as before.

Verified both ways on 1 Sep 2026: the admin scanned a returns-track machine as
`returns` and it moved; a worker holding only `tester` claiming `returns` had the
override dropped and was refused.

## The 92 Partner feed is read-only

`scripts/partner-feed.sql`. The role `ninety_two_feed` may SELECT
`feed.skus`, `feed.sales` and `feed.placed` and nothing else: no table in
`public`, no writes (`default_transaction_read_only`), no CREATE in `feed`.
It refuses 92 Partner any way to change Warehouse OS data or read anything
outside those views (deal owners, units, buyers, wires). Verified 19 Oct
2026 with `has_table_privilege` across all 102 relations: readable are the
three views and two `extensions.pg_stat_statements*` views every Supabase
login can see.

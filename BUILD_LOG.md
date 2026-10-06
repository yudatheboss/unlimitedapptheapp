# Build log — what was built, and why

A record of every decision made while building this system, in order, with the
reasoning behind it. Written so the *why* survives, not just the *what*.
For how to operate and access the system, see **OWNERS_MANUAL.md**.

---

## Phase 1 — The build (from the v1 spec PDF)

Built to `Inventory_Scanning_System_v1.pdf` — a 7-page spec for an appliance
warehouse in Florida. Core ideas from the spec that shaped everything:

- Every unit is in exactly one of five inventories at any moment.
- **A scan is the only thing that moves an item.** State = the last scan.
- Items move forward only. Out-of-order scans are rejected *and logged*.
- Money, wages, and the dashboard are admin-only, always.
- Returns run a separate copy of the same flowchart.
- The scans table is the heart — inventory, leaderboard, and money are all just
  views of it.

**Stack chosen:** Next.js (App Router) on Vercel + Supabase Postgres. QR
generation via the free `qrcode` package; camera scanning via `@zxing/browser`
(no app store, works in the phone browser); SheetJS for spreadsheet import;
Recharts for graphs; bcrypt for passwords.

**Initial delivery:** auth with admin-created accounts (no self-signup), the
worker scanner (EN/ES), intake with QR sticker packs, the full one-way state
machine, returns track, client bulk moves, the complete dashboard (leaderboard,
per-employee scan timeline, hours, profit), scan log, finance, and a Test Lab
for practice.

---

## Phase 2 — Production

- **Dual-driver data layer** (`src/lib/db.ts`): one interface, two backends.
  `DATABASE_URL` set → Supabase Postgres; unset → local SQLite. This let the app
  run with zero setup during development and move to production without a
  rewrite. All SQL is written once in a shared dialect; the pg driver rewrites
  `?` placeholders to `$n`.
- **Supabase project created** (unlimited-appliances, us-east-1). "Automatically
  expose new tables" was **disabled at creation** so inventory data is never
  reachable through the public Data API.
- **Backups built** because the free plan has none: `/api/backup` dumps every
  table to JSON into a private Storage bucket, nightly via Vercel Cron.
  `scripts/restore-backup.js` restores inside a single transaction. The full
  loop (backup → download → restore) was tested against production.
- **Deployed to Vercel** on the owner's own account, domain **unlimitedapp.net**
  connected via Dynadot nameservers.

---

## Phase 3 — Design passes

### Dashboard redesign
Replaced six identical stat boxes with a dark hero panel: the sales figure, the
trend chart, and a divided stage strip (Tested / Cleaned / Fulfilled / Thrown
out / Time to ship). Every number is a link to its drill-down. Colors were run
through a colorblind-safety validator rather than eyeballed, and each stage
keeps the same color everywhere it appears.

**Bug caught during this pass:** the sales chart drew the same 14-day series for
"Today" and "7 days". Fixed — Today is now hour-by-hour, 7d/30d are daily.

### Navigation: 8 tabs → 5
`Dashboard · Inventory · Clients · Team · Finance`. Nothing was deleted:
- Intake and Returns became **sub-tabs of Inventory** (all warehouse-physical
  things in one place).
- Scan log, Settings, Scanner, Log out moved into the **account menu**.
- Header got real icons, an active-tab indicator, and a logo mark (it had emoji
  and no way to tell which page you were on).

### Inventory: "In the building" vs "Left the building"
The seven states were shown as equal cards, mixing machines you physically have
with machines that already left. Split into a headline **In the building** count
(Unprocessed / Repaired / Cleaned) and a muted historical group (Fulfilled /
Client / Trash). Added a per-model pipeline chart.

### Intake: one screen
Was: create shipment → navigate → enter quantities → print → press "Add to
inventory". Now: name it, enter quantities, pick the starting stage, hit
**Create shipment & print stickers**. "Source" was renamed **Shipment**
throughout — it was jargon.

### Finance rebuild
Was four flat numbers and a free-text expense list. Now: revenue vs expenses
chart with a net line, **expense categories** with a clickable breakdown, and
revenue split into "Shipped to customers" vs "Sold to clients".

---

## Phase 4 — Refinements driven by real use

### Buyers → Clients
Some buyers sell on consignment, so "buyer" was wrong. Renamed everywhere in the
UI, including the unit state (shows **CLIENT**). **The database table is still
named `buyers`** — renaming a live table for a label change is risk without
benefit. Documented so nobody is confused later.

### Net profit → sale price
The catalog ran on "average net profit". Changed to **average sale price** —
profit can be derived later, but the price is what the account manager actually
knows.

### Partner role (view-only)
Third role added: sees everything, changes nothing. Enforced at the server —
every write action calls `requireAdmin()`, so hidden buttons are cosmetic and
the guard is real. Also: **stations only apply to workers** (admins and partners
no longer have to pick "tester"), and the system now refuses to demote or
deactivate the **last active admin**.

### Labeled + Untested → Unprocessed
`LABELED` meant "stickers printed but not yet added to inventory" — an extra
button that only delayed machines appearing. Merged into **UNPROCESSED**;
machines count as inventory the moment the shipment is logged.

### Starting stage, and removing per-model skip-testing
Added "Where do these machines start?" at intake (Unprocessed / Already tested /
Already cleaned) for stock worked before the system existed.

Then **removed the catalog's `skip_testing` checkbox entirely.** Two mechanisms
did the same job, and the checkbox was the worse one: invisible, per-model, and
it silently changed what a cleaner's scan did forever. The intake option makes
the same decision visibly, per shipment, at the moment labels are printed.
Also dropped the dead `avg_shipping_cost` column.

### Per-client pricing + backdating
Clients pay different prices than end customers, so `bulk_moves.sale_price`
captures the actual per-client price per move (pre-filled from the catalog
average, editable). **Revenue = customer fulfilments at catalog price + client
moves at client price** — the dashboard hero, the sales chart, and Finance all
agree on this. Client moves also take a **date**, defaulting to today and
backdatable so past deals land in the right period.

---

## Catalog data cleanup (the pricing spreadsheet)

Source: `inventory pricing and model numbers.xlsx` (69 rows, 8 category
sections). Output: `~/Downloads/unlimited-catalog-upload.xlsx` — **60 models**,
three columns (`item name · model number · avg sale price`).

**Decisions made:**
- **Colors collapsed into one entry per model.** The sheet's own data justified
  it: Rivelia W/B/G are all $799, same for Vertuo Pop+ and Vertuo Next. The
  "Color exceptions" column only ever described *routing* (where to sell), not
  price. Splitting by color would also mean counting a truck into five boxes at
  intake instead of one.
- **Brand + item merged** into one name ("DeLonghi La Specialista Maestro"), and
  "Delonghi" was normalized to "DeLonghi" (the sheet had both).
- **Dropped columns:** NEW/USED/BROKEN goes-to (routing — not a feature of this
  app), Color exceptions, Notes.
- **Multi-model cells collapsed** to the first model number. Careful handling:
  only split on ` / ` (spaced), so `FH2133/1.BK` stays intact as one model.
- **Three collapsed rows are feature variants, not colors** and may deserve
  splitting if they sell for different amounts: La Specialista Maestro
  (`EC9885M` adds cold brew), Magnifica Start (frother vs LatteCrema), Magnifica
  classic (different generations).
- **Capsules added** with invented model numbers so they can carry QR stickers:
  `VRTSAMP12` (sampler 12-pack), `VRTASST10` (assorted 10-pack).
- **Aeroccino split by condition** — `AERO3NEW` and `AERO3USED` — because new
  and used go to different buyers at different prices. Done as two catalog
  entries rather than adding a condition field to every machine, since this is
  the only product that needs it.
- **26 models still have no price** and will import at $0.

---

## Things verified against production (not assumed)

- Worker lockout: confirmed in code that workers land on `/scan` and are
  redirected back if they try `/admin`.
- Partner read-only: audited all 8 action files — 17 write actions, 17 admin
  guards, zero gaps.
- Every schema migration was run against the live database and inspected before
  deploying (role constraint widening, state migration, column drops).
- The full backup → download → restore loop.
- Per-client pricing: moved 5 units at a custom $195 (vs $220 catalog) and
  confirmed $975 revenue.
- Starting stage: created 4 machines as "Already tested" and confirmed they
  landed in Repaired, not Unprocessed.
- All test data was deleted afterward; production holds only the admin account
  and the VIPLiquidations client.

---

## Judgment calls worth revisiting

| Decision | Why | Revisit if |
|---|---|---|
| `buyers` table not renamed to `clients` | Live-table rename = risk for a label | Doing a bigger migration anyway |
| Colors collapsed in the catalog | Same price, simpler intake | A rare color starts selling much higher |
| Scan log kept its name (not "Activity") | The spec and every link call it that | You prefer the other word |
| Expense categories are a fixed list of 7 | Reliable grouping for the breakdown | You need custom categories |
| Hours derived from scans only | It's the spec's core idea | You hire non-scanning staff (see open items) |


---

## Session 2 — hardening, and an audit that found real damage

Everything below was built, changed or found after the first launch-ready build.

### Operating features

- **Verify-only scan mode (admin).** Reports where a machine is and writes
  nothing — no state change, no scan row. Proved by scanning a unit and showing
  `scans=0` unchanged afterwards. Built so a pallet of fresh stickers can be
  checked without advancing anything.
- **Label printing at volume.** The print page caps at 250 stickers and prints
  one model at a time; a Zebra `.zpl` export renders the QR natively via `^BQ`,
  which is what makes 6,000 units printable at all. Measured: 6,000 QR images in
  one page would have taken ~18s and 10MB and timed out on Vercel.
- **Sticker print log.** Every run records when, who, which batch and model, how
  many, and the first and last serial, with a link that regenerates the identical
  set. Serials never change, so a reprint is a replacement, never a duplicate.
- **Password reset by email.** `/forgot` → one-time link → `/reset/[token]`.
  Tokens are stored as SHA-256, expire in an hour, are single-use, capped at
  5/hour per account, and consuming one drops every session for that employee.
  Needs `RESEND_API_KEY` to actually send.
- **Catalog upload made safe to repeat.** Only the model number column is
  required. A blank or $0 price never overwrites a real one. The sheet is parsed
  in the browser and diffed against the catalog so every change is shown before
  anything is written, and condition-split rows (`AERO3NEW`/`AERO3USED`) are
  folded back into one product.
- **Price timeline.** `catalog_prices` says "from this day, this model sells for
  this much". Set Tuesday to $100 and Wednesday onward is $100 until a later day
  says otherwise. Set from the Fulfilled tab, where the day's sales actually are.
  Any change recomputes every stamp for that model from the timeline, so entering
  prices out of order cannot corrupt it. The earliest price also reaches
  backwards over sales that were never priced.
- **Condition as a property of the batch.** Refurbished or new-in-box is chosen
  once per batch at intake, never encoded in the model number. New stock runs its
  own two-step track and is counted separately in Inventory.
- **Batches, not just shipments.** A batch is a truck, existing stock already in
  the building, or a returns batch. `kind` records provenance; `track` still
  governs behaviour.
- **Multi-station workers.** Stations are checkboxes. Someone who cleans and
  packs must choose which they are before the camera will open, sees a coloured
  band naming it all session, and is validated server-side. The leaderboard
  follows the work performed, not the job title.
- **Returns that mean something.** A return takes the sale price back off
  revenue on the day it comes back, and records who tested, cleaned and packed
  that exact machine. Finance shows returns per person as a rate against what
  they handled — a raw count only ever indicts whoever does the most work.
- **Scanner made harder to get wrong.** The camera opens by itself; results stay
  on screen long enough to read; every result shows the serial; a rejection names
  the station that *would* take the machine and offers a one-tap switch when the
  worker holds it; trash mode is armed by sliding, not tapping, and disarms
  itself after every scan.
- **Timezone pinned to America/New_York**, in the app and in the SQL that buckets
  sales by day, so the dashboard's day and the day a sale is priced under agree.

### The audit, and what it found

Five parallel audits across the worker flow, money, access control, data safety,
and reported numbers. Findings were verified by reproducing them, not by reading.

**Fixed immediately, because they blocked real work:**

1. **Production silently rejected the `NEW` state.** Two migrations both declared
   the allowed states; `migrate()` runs top to bottom rather than in version
   order, so the older narrower list ran second and won. The whole new-in-box
   track would have failed at the scanner after the machine was handled. Only
   ever tested against SQLite, whose constraint comes from `CREATE TABLE` and was
   correct. The list is now declared once, last.
2. **No employee could be created.** 11 columns against 10 placeholders, and the
   catch reported every failure as "username already taken", hiding it.
3. **`catalog_prices` and `print_runs` were in no backup**, and the restore
   script would have failed on foreign keys against the current schema.
4. **Trash mode only disarmed on success.** After a refused trash or a dropped
   connection it stayed armed and the next machine scanned would have been
   destroyed — while the screen promised it turned itself off.
5. **"Switch station and scan again" carried armed trash into the retry.**
6. **The result timer was never cleared**, so a success wiped a later error early.
7. **Slide-to-arm could be triggered by the Enter key**, which is exactly what a
   barcode gun sends. Barcode-gun support was removed entirely; the warehouse
   uses phones.

**Found, verified, not yet fixed** — recorded in HANDOFF.md:

- No undo anywhere: no scan, unit, batch or condition can be reversed.
- Intake quantity is unbounded.
- Partners can write to the scan log and the print log.
- "Value produced" counts the full sale price at every stage (~3× overstated).
- "Machines handled" counts scans, not machines.
- Hours are first-scan-to-last-scan, so one scan a day reads as zero hours.
- Two workers scanning the same machine simultaneously are both credited —
  reproduced against the real Postgres.
- A returned unit that was never priced can strand a $0 sale off-screen.

### Backups

- The nightly Vercel cron writes into Supabase Storage — the same project as the
  database, so it does not cover losing that project.
- Added `scripts/backup-local.js`: pulls all 13 tables straight to this Mac,
  keeps 60 files, prunes the rest. Verified: 66 rows, 13 tables, 10.4 KB.
- Added a launchd job to run it every 4 hours. Vercel Hobby only permits one cron
  a day, so this is where frequency comes from.
- Added a git bundle of the whole history, verified by cloning it back — 40
  commits restored from one 413 KB file. The code has no remote; this is the only
  copy besides the working folder.

## Session 3 — the Manager role, channel money, batches, and a verify-only scanner

Driven by day-to-day use in the live warehouse. Every DB change was additive and
nullable, backed up first, run against production and inspected, then deployed.

### Money model — channels, fees, shipping (schema v20–v21)

- **Channel pricing.** Each model can hold an **Amazon**, **eBay** and **Single**
  price with a switch (`price_channel`) for which is live. The live one feeds the
  price timeline. `price_single` seeds from the old `avg_price` so nothing shifted
  for existing models.
- **Platform fees + shipping → net.** A per-channel platform fee % (set in
  Finance) and a per-model average shipping cost (`ship_avg`) come off gross:
  net = gross − fee − shipping. Reporting math only, reads backwards. Single-price
  models carry no platform fee; client bulk moves never do.
- **Postgres-vs-SQLite trap, twice.** Placeholders that SQLite doesn't type-check
  but Postgres does caused two prod-only 500s (a `salesByDay` ungrouped column;
  the fee `CASE` locking to integer). Fixed by computing the day as a plain inner
  column and `CAST(? AS DOUBLE PRECISION)` on both fee params. Lesson re-learned:
  test SQL verbatim against Postgres before deploying.
- **Finance streamlined to one ledger + one graph** with view toggles, instead of
  three separate tabs — one set of definitions, so the chart can't disagree with
  the ledger.

### Employee value = fixed + cleaned only (fixes a Session-2 finding)

Session 2 flagged "value produced counts the full sale price at every stage
(~3× overstated)." The owner's rule: this is a **refurbishing business**, so a
person's value is only the machines they **fixed or cleaned** — shipping and
new-in-box add no refurbishing value. `employeeProfit.produced` and the new
`valueProducedByPerson` both use this, so every value number on Team agrees.

- **Team "Value produced by person" graph** — bar per worker (fix+clean), a
  Today/7d/30d/All time toggle, and each bar ties out to that person's own page
  for the same window. Names click through to the person.
- **Employee scan timeline colour-coded by job** (tested/cleaned/new/shipped/
  trashed), legend doubling as a tally.
- **Inventory value on hand** — dollar value of everything still in the building,
  per stage and per model.

### The Manager role (schema v22) — floor ops, zero money

A fourth account type. Managers run inventory, scanning and QR, but see **no
money anywhere**: gated on `canSeeFinance()`, Finance route blocked
(`requireFinanceView()`), and money stripped from inventory, team, employee
detail, losses, clients, catalog and processed. They *can* do inventory writes
(`requireInventoryWrite()` = admin + manager); financial writes stay admin-only.
Creating one failed at first because the live `employees.role` CHECK constraint
didn't allow `manager` (widened in v22, same pattern as the v4 partner add) and
the save action silently coerced unknown roles to `worker` (fixed). Role now
shows as a **badge** next to the name for every account.

### Scanner — only workers move machines

Admin **and** manager scanners are now **verify-only and locked**: no toggle to a
moving mode, and `/api/scan` rejects admin/manager server-side (they read via
`/api/verify`). Removes the old admin move-toggle. Workers are untouched — the
change was scoped to leave the production flow byte-for-byte identical.

### Batches — provenance, grouping, view-only (schema v22)

- **`sources.created_by`** stamps who logged each batch (shown as name · role;
  existing batches backfilled to the admin).
- **`shipments` table + `sources.shipment_id`** — optional grouping so several
  batches roll up under one shipment, without touching the unique batch names.
- **Batch detail page is now view-only** — removed the model-reselect / add-units
  form; it shows shipment, creator, sticker history and machine breakdown only.
- **Intake defaults to "Existing stock"** (the daily case; trucks are the
  exception).

### Removed the "send back" / demote path (root cause)

The fulfiller "not new — send back" (NEW→UNPROCESSED) demote was removed from the
UI earlier but the server path lived on, so new-in-box units kept getting knocked
back and re-cleaned. Deleted the path entirely (scan.ts, /api/scan, ScannerClient,
i18n) so it can't recur.

### Data reconciliations (backed up, per-unit, approved before writing)

- Reconstructed the Pixie/Aeroccino "sent back" units against ground truth
  (18 Pixies, 5 sold today): the 5 sales were **real**, not artifacts — the units
  were just mislabelled refurbished. Relabelled the sold ones NEW, reverted the
  in-stock ones to new-in-box, scrubbed the bogus demote/clean scans. Batch #53
  ended at 13 new + 5 sold = 18.
- Kenwood new-in-box display fixed (inventory groups by model, no split "— NEW"
  row).

### Backups

- **Enabled** the 4-hourly local launchd job (`com.unlimitedapp.backup.plist`
  loaded); first run captured 1,594 rows across 14 tables. Off-site copy is the
  only one that survives losing the Supabase project.

---

## Session 5 — dispositions, stock pools, and the guardrails around them

### Pulling from stock became four piles, not one bin

`state = TRASH` used to mean "thrown out", and every expensive machine that came
off the line was written off at full retail. Most of them are worth something:
a broken Magnifica sells whole to a client who buys broken machines, a
Specialista is worth a warranty attempt, and the technician would rather strip
some for parts so he can build complete units.

So `TRASH` now means **pulled from stock**, and `units.disposition` records
which of four piles it landed in: `parts`, `salvage`, `warranty`, `trash`.

**The worker never picks the pile.** He says the machine is broken and the model
decides — `catalog.scrap_route`, set to `salvage` on every Magnifica (12 models)
and `warranty` on every La Specialista / Maestro (6). A reason can override the
model: the technician's **For parts** carries `disposition='parts'` so he keeps
it. That is the whole rule:

    disposition = tester ? (reason.disposition ?? model.scrap_route ?? 'trash')
                         : 'trash'

The first design had the worker choosing between several outcomes. It was
rejected as over-complicated — correctly. The value of this feature is that the
decision is *already made* by the time the machine reaches anyone's hands.

**Only real trash is a loss.** `lossPerSource` excludes the other three piles;
they are held goods. The Losses page says so, and links only to genuinely
thrown-out scans.

### Two guardrails, because cleaners never test

Cleaners only ever handle the cheap machines. Both guardrails key off the same
signal — a model having a `scrap_route` — rather than parsing model-number
prefixes, which was considered and rejected as a minefield (`ECAM`, `ESAM`,
`EC`… with no clean boundary).

1. A cleaner or returns worker **cannot pull an advanced machine from stock** —
   it goes back to the technician.
2. A cleaner **cannot clean an untested advanced machine** (UNPROCESSED →
   CLEANED is refused with `NEEDS_TESTING`). After the technician tests it, the
   cleaner takes it normally. New-in-box is never held: a sealed box needs no
   testing.

This is the operational heart of the app, so it was tested exhaustively before
deploying: 24 scan cases across every station × state × condition, plus 10
data-integrity assertions confirming a *rejected* scan leaves the unit
completely unchanged. All green.

### Terminology, changed everywhere at once

"Thrown out" was no longer true of most of what `TRASH` held. The umbrella is
now **Pulled from stock** (dashboard tile, throughput chart, processed page,
employee timeline); **Thrown out** was kept for the one pile that really is a
write-off (Losses, the all-time tile, the trash pile). The scanner's "Trash
mode" became "Remove mode" (`Modo retirar`) since a technician's scrap now often
*saves* the machine.

### Clients can buy the broken pile

The point of setting a machine aside is to sell it, so the client sale grew a
shelf picker: **Working stock** or **Sell broken**. Selling takes the units out
of `TRASH` into `BUYER`, which is what deducts them from the pile; the
`disposition` stays on the unit, so "sold broken" remains distinguishable from
"sold working" forever.

Three follow-on corrections, each from the owner using it:

- **The For-parts pile was removed from sale.** Those machines are the
  technician's to strip. It is absent from `STOCK_POOLS`, from the page query and
  therefore from the form.
- **Model numbers are shown on every row.** Three Magnifica Evos read
  identically by name (`ECAM29043SB` / `ECAM29063SB` / `ECAM29084SB`); a
  name-only dropdown made them impossible to tell apart.
- **Refurbished and new-in-box are separate lines**, priced from `avg_price` and
  `price_new` respectively. One blended "available" number would have let a
  sealed box be quoted at the refurb price.

The dropdown became a line-item table so one shipment can carry many models;
each books its own `bulk_moves` row and they share a `performed_at`. Broken
machines deliberately do **not** pre-fill a price — retail is meaningless for a
machine that doesn't work, and a wrong number nobody notices is worse than a
blank one.

### Inventory stopped growing downwards

Opening Returns or a scrap pile *appended* to the page, so it grew into an
endless scroll. It is now one main area that swaps between three lenses —
**In the building · Pulled from stock · Returns**. "Added today" became a link
rather than an inline expander, and "Left the building" was demoted to a footer
strip: it had been describing the scrap piles, which have very much not left the
building.

### Employee pages: the picker now drives the numbers

The date picker moved the graph while every figure beside it stayed pinned to
today / this-week / 30-days, so the two halves of the page silently disagreed.
Every figure now answers for the selected window. Today remains the default, so
landing on a page looks unchanged.

Added **This week** / **Last week** running Sunday–Saturday. "Last 7 days" was
the only weekly option and answers a different question: on a Thursday it counts
the previous Friday. With test data rising by one scan per day, this week (15)
against last 7 days (28) — nearly double, for what sounds like the same question.

### A link audit, because one was reported broken

Every navigation target in the app was checked against the real route surface.
No dead 404s, but nine defects — the worst being scan-log drill-downs that sent
a *day count* which the log re-anchored to today, so "Yesterday" showed today.
They now pass real dates.

The reported broken link turned out not to be broken: on a phone the scan log
was a 651px six-column table inside a 375px screen, leaving the employee name a
34px sliver at the edge of a sideways-scrolling table. Below `sm` each scan is
now a card with a full-size link.

### Rules written into AGENTS.md

- **Never change the scanner, the schema, or any write path without explicit
  permission.** Visual work stays free. The scanner is the operational heart of
  the warehouse; if it breaks the business stops.
- **Keep the documentation current in the same commit as the change**, never as
  a later sweep.

### Data corrections (backed up, verified after)

- 13 Magnificas Domingo had marked plain trash were moved into the Sell-broken
  pile — all 13 were tester-scrapped, so there was no ambiguity.
- One of those (`S59-ECAM29084SB-0007-CCAQ`) had actually been scanned **For
  parts** and was swept in with the broken ones by that same reconstruction. It
  was corrected to `parts`. Lesson recorded: a model-route sweep must never
  reclassify a unit whose *reason* already stated the intent.
- Deleted exactly one duplicate Opera unit (`S115-EC9555M-0001-VWBC`); the other
  unit in batch #115 and the batch itself were left intact.

---

## Session 6 — the bug sweep

Three independent passes over the whole codebase (logic/money, database
portability, permissions/UI). Roughly thirty findings; the ones that mattered:

### Managers could read money out of the page source

Every rendered dollar figure *was* correctly gated on `canSeeFinance` — but the
dashboard handed its whole series, `money` field included, to a client chart
component, and Inventory handed every model's `avgPrice`. Next serialises a
client component's props into the HTML, so hiding a value in the component does
not hide it from the reader: a manager could open View Source and read daily
revenue for any range the picker allows. The money is now removed from the data
server-side, not in the component.

### Production had lost its role constraint, permanently

`employees_role_check` was widened twice, each as a `DROP` + `ADD` pair sharing
one try/catch. On Postgres the first pair's ADD failed once a manager row
existed, the catch swallowed it, and the second pair's DROP then failed because
the constraint was already gone — taking its own ADD with it. Verified against
production: the table had no role CHECK at all, and every subsequent run
repeated the same failure. Now `DROP … IF EXISTS` with separately guarded
statements, so it heals itself. The same shape was fixed on `sources_kind_check`
before it could do the same thing.

The deeper lesson: a migration failed silently and nothing surfaced it.

### A return was counted twice, and sometimes not at all

Revenue queries filtered on the unit's *current* state, so returning a machine
erased its sale from the month it shipped — while the refund was subtracted
again on the return day. One $650 return moved the books by $1,300. Revenue is
now keyed on the fulfilment scan, which is immutable, so a sale stays in the
month it happened and the refund is the only deduction.

Separately, the returns worker's scan wrote no `returns` row at all: the machine
reappeared in stock with no refund booked and no reporting. The admin path wrote
one but never stamped `returned_at`, so its machines appeared in *no* view —
not the returns ledger, not stock, not inventory value — and moving them to the
returns track made them unsellable too. Both paths now write the same row, stamp
`returned_at`, and leave the unit in normal stock.

### Editing a price rewrote history

`recomputeStamps` re-stamped every FULFILLED unit from the price timeline with
no awareness of condition, so re-pricing a model rewrote new-in-box sales down
to the refurbished price — ten sealed units at $95 became $45, erasing $500 from
a closed period. The timeline records the refurbished price, so only refurbished
sales are re-stamped.

### Races

No state write re-asserted the state it had validated. Two phones on one sticker
both succeeded (counted twice, paid twice); two admins could sell the same units
(both bookings succeeded, stock went negative in effect). Every write now
carries `AND state = ?` and refuses when it matches nothing — cheap, and it
makes the transaction actually mean something.

### Credit followed the unit instead of the worker

The leaderboard read the unit's *current* track, so logging one return in July
retroactively moved that machine's June history out of the technician's,
cleaner's and packer's columns into Returns. And `NEW` was mapped to "tester"
although marking new-in-box is a cleaner-only action, so a cleaner checking in 40
sealed boxes appeared as 40 units of repair work — and dragged the repair-pace
average down with it. Credit now follows the worker who did it.

### Dates

`etDayStart` did day arithmetic in milliseconds, which breaks on the two DST days
that are not 24 hours long. Measured: at 23:30 on the 25-hour day "yesterday"
resolved to today (an empty range, and the previous day vanished from charts);
on the 23-hour day it skipped a day entirely. It now shifts the calendar string,
which is exact year-round. Charts also counted their 400-day cap forward from the
oldest day, so past day 400 they would have shown the *earliest* 400 days and
dropped everything recent, including today.

### Smaller, but wrong on screen

A mixed-price day showed `price × units` in the row and the true sum in the
header inches above — six at $180 and four at $260 read $1,800 against $2,120.
"Every machine in this pile (300)" claimed completeness on a pile of 412. The
scan log's stage filter had no NEW option, so filtering to NEW showed the
control reading "All stages". The Spanish rejection message still described
rules that no longer exist. Partners could write to the print-run audit log.
There was no minimum password length outside the reset flow, and no rate limit
on login — plus a timing difference that told an attacker which usernames were
real.

### Deliberately not changed

Cleaners keep marking machines new-in-box: it is their job. The audit flagged it
as a way past the advanced-machine testing gate, and it technically is — a
sealed box needs no testing, which is exactly why the rule exempts it. The fix
was to credit the work correctly, not to remove it.

### Verified

The full scanner matrix was re-run after every change: 24 scan cases across
every station × state × condition, plus 10 assertions that a *rejected* scan
leaves its unit untouched. All green, identical to before the sweep — the state
machine behaves exactly as it did.

---

## 2026-08-02 — Amazon becomes legible: `platform_map`, and 30 products added

### Why

The warehouse had been shipping blind. Amazon knew the order number, the
tracking number, the real sale price and the refund on every machine that went
out; none of it could reach the software, because Amazon calls a machine
`UVG-CAM51025MB` and we call it `CAM51025MB`. Nothing connected the two.

Airbyte now lands six Amazon streams in the `amazon` schema — 14,421 orders back
to Aug 2024, 14,450 order lines, 1,562 returns. This change makes them
addressable.

### What the data actually said

**Amazon has more SKUs than we have models** — 407 SKUs, 254 ASINs, against 87
models. Not relist noise: they are *condition grades* (`ULN-` = Used Like New,
`UVG-` = Used Very Good) plus genuine duplicate listings. So the map is keyed on
the **ASIN**, not the SKU: SKUs multiply per condition, ASINs do not, and a new
SKU on a known ASIN maps itself. eBay will plug into the same table.

**Condition comes from Amazon, never from the prefix.** `ConditionId` /
`ConditionSubtypeId` state it outright. The prefixes happen to agree — `ULN`→
Mint, `UVG`→Very Good — but a field that cannot drift beats a string we parse.

**Price belongs to the order line, not the SKU.** One SKU showed **106 distinct
prices** ($24.95–$269.70). This retires the day-price inheritance model: prices
will be *read* from `OrderItems.ItemPrice`, never assigned. Not done yet.

**New vs Used is the real price cliff**, holding the machine fixed: TrueBrew
$521 new → $336 mint → $299 very good. Mint→Very Good is ~10%, so collapsing
them into one "refurbished" grade loses almost nothing. Comparing *across*
products is a trap — "New" looks cheaper than "Used" overall only because the
retail goods are all new.

**Four TrueBrew listings are two machines.** `CAM51025MB` (no carafe, ~$300) and
`CAM51035MB` (40oz carafe, ~$375), each listed twice. The duplicate listings'
prices agree to within a few dollars, which is what confirms the mapping is
right. Many ASINs per model is the point of the table, not a fault in it.

**38 of 87 models have no Amazon match at all** — they sell on eBay. This is why
the models had to stay the source of truth: built on Amazon identifiers, those
machines (145 units on the shelf) would have had no identity.

### What was written

- `platform_map`, new table, 60 Amazon ASINs → our models. Owner reviewed and
  corrected every row; his seven corrections were applied verbatim.
- 30 new `catalog` rows: 21 machines we actively sell but never had (`ECP3630`
  at 661 orders — our highest-volume machine — was simply absent), and 9
  accessories/retail goods, held so the two warehouses can be merged later.

Coverage: 84% of orders, 84% of returns. The tail (194 ASINs) is not mapped.

### Verified

Catalog backed up first (87 rows) to `~/UnlimitedAppBackups/` and the scratchpad.
Everything ran in one transaction, inserts only.

After: **0 original rows modified, 0 missing**, 30 added, `scrap_route` intact on
18 models, all 1,642 units still resolving to a catalog row, 0 map rows pointing
at a non-existent model. Typecheck clean. `scan.ts` untouched — the diff is
`db.ts` alone.

*A first verification pass reported a changed row and a missing one. It had
picked up a July backup whose name sorts after the timestamped one. Re-run
against the correct file: clean.*

### Not changed, deliberately

The scanner. It reads exactly one catalog row — looked up from the serial that
was scanned — for a display name and `scrap_route`. It has no catalog list and
no picker, so 30 extra rows are invisible to every station.

---

## 2026-08-02 — `unit_order_link`: which order a machine was sold against

### The shape, before the content

The owner set a standing rule this session: **new knowledge is added beside
existing data, never written over it.** This table is the first thing built
under it, and the rule changed the design.

The obvious implementation was three columns on `units` — `order_id`,
`order_item_id`, `sold_net`. That was rejected. The pairing is an *inference*,
and columns on `units` would make it indistinguishable from fact to every future
query, while writing speculation into the table the scanner reads. A separate
table keeps `units` untouched, marks the guess as a guess, and lets a correction
supersede without destroying what it corrected.

### The rule

A fulfilled serial claims the most recent **unclaimed** Amazon order of its own
model and grade, placed within 21 days before it shipped. Oldest fulfilment gets
first refusal. No match → no row.

This is only defensible because being wrong is cheap. Within one model and
grade, net proceeds vary by **1–4%** on the machines we refurbish — measured, not
assumed: `ECP3420` ±1.1%, `EN85B` ±1.9%, `ECAM29043SB` ±2.7%, `M16307` ±3.5%. Two
identical machines against two identical orders can be paired either way for a
couple of dollars on a $370 machine. The wide ones (`AERO3` ±17%) are
multi-quantity orders, which is why net is taken per unit.

It is also self-correcting: a returned machine's RMA names its true order, so
`confirmFromReturn` supersedes the guess with a `confirmed` link.

### Result

82 live links of 176 fulfilments. The other 94 have no Amazon order to claim —
eBay, or New York. That is recorded as *no row*, never as a false link.

### Two problems the verification caught

**12 links claimed an order placed after the machine shipped.** The matcher
compared dates, so a machine that shipped at 9am could claim an order placed at
6pm the same day. Fixed to compare full timestamps; the 12 were **superseded and
kept**, not deleted, and 13 re-linked correctly.

**Only 32 of the linked orders carried money.** Not a fault: Amazon's financial
ledger lags the orders, posting at settlement. April is 311/331 lines, July
798/1558, August 0/81. Recent sales legitimately show no net yet and fill in on
their own — worth knowing before someone reads a fresh sale as broken.

### Verified

Full backup first. Everything in one transaction. After: `units` **1642 rows, 0
modified, 0 missing**; `scans` unchanged at 995; 0 links to a non-existent
serial; 0 links to a machine that was never fulfilled; 0 orders claimed twice; 0
serials with two live links; 0 orders placed after their machine shipped.
Typecheck clean.

`units` was never written to — not by the migration and not by the matcher.

---

## 2026-08-02 — Amazon's money on screen, and the sales-tax trap

### What was added

`/admin/finance/amazon` — every machine we shipped, the Amazon order it sold
against, what it sold for, Amazon's real commission, and what was actually kept.
Read from `ListFinancialEvents`, Amazon's own ledger. No percentages, no
averages, nothing typed by hand.

The existing Finance page is untouched and now says plainly at the top that its
figures are our estimates, with a link across. It stays as the only independent
check on the new numbers until eBay is connected.

### The sales-tax trap

The first version overstated every machine. Amazon's ledger records sales tax
twice — once as a `Tax` charge and again as a negative
`MarketplaceFacilitatorTax` withholding — because Amazon collects it from the
buyer and remits it itself. It was never our money.

Counting the charge without the withholding inflated net by the buyer's sales
tax: about $18 on a $299 machine, and $138,246.79 across the whole ledger
(against $138,328.07 withheld — the two cancel to within $82). `net` now includes
both, so a $299 machine with a $44.85 commission reads $254.15 rather than
$272.09. Verified: zero rows where net exceeds the sale price.

Net is also divided by `QuantityShipped`, so an order for two machines does not
credit both to one serial.

### Linking now runs on its own

`linkFulfilments` is called from `/api/amazon/sync`, which already runs daily on
Vercel Cron. It runs **before** the SP-API check and regardless of its outcome,
because linking reads the `amazon` schema Airbyte fills, not the SP-API — so it
works whether or not our own Amazon credentials are configured. A linking failure
is caught and reported without stopping the returns pull.

Airbyte itself moved to a 6-hour sync. Vercel Hobby allows one cron run a day,
which is why linking piggybacks on the existing route rather than adding one.

### What the page will not do

**Shipping is absent**, and the page says so. Labels are bought on FedEx
directly, so Amazon does not know what shipping cost — "you kept" is money after
Amazon's cut, not final profit.

**A machine with no link stays blank.** 94 of 176 have no Amazon order to claim
(eBay, or New York). They are never given an Amazon price that was not theirs.

**35 of the 82 linked machines show money so far.** Amazon posts at settlement,
days after the sale; the rest fill in on their own. The page states this rather
than showing a blank that reads as an error.

---

## 2026-08-02 — Making it hold up under data it has not seen yet

The owner asked the right question before we built anything else on top: what
happens when new orders arrive, and what breaks because nobody planned for it?
Auditing rather than reassuring turned up four things, three of them silent.

**Two machines could have claimed the same order.** The unique index was on
`(serial, platform)` — one link per machine — but nothing stopped two machines
pointing at one order line, which would have counted that revenue twice. The
matcher avoids it in memory, so it had never happened; a future change would not
have been so careful. `unit_order_link_one_claim` makes the database refuse it.
Checked for existing duplicates first: none.

**The matcher was loading every order ever.** 11,269 rows on every run after two
years, and climbing for the life of the business. But a machine can only claim an
order at most 21 days older than its own shipment, so anything before the oldest
*unlinked* fulfilment can never match. Bounded to that: **1,029 rows**, and it
stays flat no matter how long we trade.

**115 Amazon listings are selling that map to no model** — 881 order lines in the
last 60 days. Machines of those models can never link, and nothing anywhere said
so. As Amazon adds listings this would have quietly widened forever.

**A third `condition` value would silently link nothing.** The matcher buckets on
`NEW` and `REFURBISHED`. There is no third value today, and if one appears the
banner names it.

The first two are fixed outright. The last two cannot be fixed in code — they are
judgement calls for a person — so they are surfaced instead: `data-health.ts`
feeds a red banner on the money page whenever the sync has been quiet for more
than 14 hours (two missed 6-hourly runs), listings are unmapped, or a condition
is unrecognised. Silent when everything is healthy, because a warning that is
always on is a warning nobody reads.

That staleness check is the important one. Nothing breaks when Airbyte stops —
the numbers simply freeze, and a stale figure reads exactly like a true one.

---

## 2026-08-02 — Invoices: the paperwork, filed against the money

### The design decision

An invoice is a **document about an expense**, not a second kind of expense.

The alternative — an `invoices` table carrying its own amounts and dates — would
have created two sets of money that could disagree, and the Finance page would
have needed new arithmetic to add them up. Instead, filing an invoice records the
expense *and* attaches the file, so the deduction the owner asked for works the
day it ships: Finance already subtracts `expenses` by date and did not change at
all.

### Where the files live

Supabase Storage, not Postgres. A PDF in a column travels in every backup and
every dump; a few hundred invoices would slow the whole database for nothing.
Only the path is in the table.

The bucket is private, capped at 25MB, PDFs and images only. Nothing is reachable
by URL alone — `/api/invoices/[id]` authorises the caller on every request and
mints a link that expires in five minutes, so a link that leaks into a chat stops
working. Invoices carry vendor names, amounts, and sometimes bank details; they
do not belong on a public path.

Verified end to end before shipping: upload 200, **unsigned public fetch 400
(correctly blocked)**, signed download 200 with bytes matching exactly.

### Two things that had to be got right

**A half-succeeded upload.** The file is uploaded first, because that is the part
that fails slowly and for reasons outside us. If the database write then fails,
the uploaded file is removed — otherwise it would sit in the bucket as an invoice
nobody can see, reach, or know about.

**Removing an invoice.** Archives the row and leaves the document exactly where
it is, per the owner's standing rule that nothing is destroyed. The expense is
deliberately *not* touched: the money was still spent, and silently removing it
would change the Finance page behind somebody's back.

### Permissions

Admins file and remove. Anyone who may see money may read — partners can,
managers cannot, which is the rule Finance already follows rather than a new one.

### Two things fixed in passing

`SCHEMA_VERSION` said 33 while the docs claimed a v34; the one-claim index had
been added inside the v33 block, so a fresh install would have got it but the doc
was wrong. Now genuinely v34, covering both that index and `invoice_files`.

And backticks inside a SQL template literal broke the build again — the same trap
as the v27 work. A comment mentioning the bucket by name terminated the string.

### Same day — one form, not two

The upload went on its own page. The owner went looking for it in the Expenses
section, where recording money going out already lived, and found nothing.

That was a design fault, not a discoverability one: there were **two forms that
both created expenses**, and the one carrying the document was the one nobody
could find. Money going out now has a single home — the expense form on Finance —
with the invoice as an optional attachment.

Optional matters. Plenty of what goes out has no paperwork — petty cash, a
reimbursement — and those still have to be loggable without inventing a document
for them.

The Invoices page keeps its job: reading what has been filed, grouped by month.
It no longer creates anything, and `addInvoiceAction` was removed rather than
left as a second write path waiting to drift from the first.

Upload failures now say which thing went wrong — too large, wrong type, or the
upload itself — because "something failed" on a form with a file on it leaves the
reader guessing whether to fix the file, the amount, or simply try again. In
every one of those cases the expense is not saved either, so a failed attachment
never leaves a half-recorded expense behind.

---

## 2026-08-02 — Invented model codes removed

Nine catalog rows were withdrawn: `DJIBATMINI5`, `DJIBATMAVIC4`, `NESPTUMB540`,
`DRIZZMINI`, `CHEEZIT42`, `AMARAMELTS`, `UNIBABEPNK`, `UNIBABEBLU`, `PETSAFEWF`.

Every one was a code **I made up**. Their Amazon listings carry no manufacturer
model number anywhere — not in the SKU, not in the title — so filing them at all
meant inventing an identifier. That is a bad trade: a made-up code cannot be
verified against anything, it will not match what the next person invents for the
same product, and it looks exactly as authoritative as `ECAM29084SB` once it is
sitting in the table.

The owner called it before it spread. The catalog now holds 108 rows, every one
a manufacturer's own code.

The other 21 rows added the same day were kept: `ECP3630`, `COM530M`, `EN560S`
and so on are real De'Longhi, Nespresso, Braun, Dyson and Shark designations that
happened to be missing from our catalog, not inventions.

**The proper fix, which the owner is doing:** enable
`GET_MERCHANT_LISTINGS_ALL_DATA` in Airbyte. It lists every listing with its SKU,
ASIN and product ID — the UPC for most — which settles identity definitively for
these nine and for every future listing, instead of anyone reading titles and
guessing.

Removed under the standing rule: exported first to
`~/UnlimitedAppBackups/row-level-safety-copies/removed-invented-model-codes-*.json`
with both the catalog rows and their `platform_map` links, and a note saying why.
Done in one transaction behind a guard that would have aborted if any unit
referenced them; none did, and none ever had. After: catalog 117 → 108,
platform_map 60 → 51, units 1642 unchanged, scans 995 unchanged,
unit_order_link 94 unchanged, zero orphaned map rows.

The 164-return backlog worksheet was discarded unwritten for the same reason —
roughly half of its proposed codes were guesses.

---

## 2026-08-02 — Every Amazon listing now resolves to a model

201 ASINs mapped, 157 new catalog models created. Coverage went from roughly a
quarter of order lines to **99.3%**, and returns to **99.1%**. The May-onward
returns backlog is now **661 of 667 identifiable** — a worker opening a box will
be told what is in it.

### Where the codes came from, in descending order of trust

**Printed in Amazon's own title (43).** `EC9555M`, `AM06`, `BGR50`, `AV753`,
`ECAM23120SB`. Nothing inferred.

**Our own listing SKUs (52).** The unlock. `GET_MERCHANT_LISTINGS_ALL_DATA` lists
*every* listing on an ASIN, while the order history only carries whichever SKU
actually sold — often an opaque `T3-600W-4HB6`. The listings file exposed
`ULN-EC9335M`, `ULN-ENV135R`, `ULN-CGH1020D` sitting on ASINs we had written off
as unidentifiable.

**Researched (66).** Manufacturer designations confirmed online where possible —
`EN85B` verified on De'Longhi's own site. For Sonos, Dyson, DJI and Theragun the
product name *is* the model; there is no separate part number.

**Owner's judgement (30).** Narrowed but not pinned: which Midea variant, which
Roku year, which Vertuo colour. Published with his agreement that they can be
corrected later.

**House codes (10).** Products with no manufacturer model number at all — rice
cakes, four blankets, a tumbler. Prefixed **`UA-`** and grouped by type
(`UA-SNK-`, `UA-BLK-`, `UA-ACC-`). This is the second attempt: nine invented codes
were removed earlier the same day precisely because nothing marked them as ours.
The prefix is the fix — a house code that cannot be mistaken for a maker's part
number is a deliberate internal SKU, not a fake identifier.

### What the UPC hunt actually found

`GET_MERCHANT_LISTINGS_ALL_DATA` was enabled to get UPCs. It has none — all 466
listings return `product_id_type = 1`, meaning `product_id` merely repeats the
ASIN, because the listings were matched to existing Amazon catalogue entries
rather than created with a barcode. `item_name`, `image_url` and
`item_description` are all empty too.

It was worth enabling anyway, for the 52 ASINs its SKUs resolved.

### Owner's calls, applied

All three Drizzilicious listings collapsed to one `UA-SNK-RICECAKE` — same
product, three listings. `B0CWCHHDK5` (Magnifica Start, title states a frother
but not a colour) published as `ECAM22080B`, the black frother model.

### Verified

Backed up first. One transaction. After: **0 of the original 108 catalog rows
modified, 0 missing**; units 1642, scans 995, links 94, all unchanged; every unit
still resolving to a catalog row; zero orphaned map rows.

### Known imprecision, recorded deliberately

Nothing here was verified **against the specific ASIN** — Amazon's page does not
expose the model field to a fetch and the listings report carries no UPC. A
`RESEARCHED` code is the right model for that product, but inherits any error in
Amazon's own listing. The 43 title-sourced codes do not have this weakness, which
is why they are recorded separately.

---

## 2026-08-02 — The returns queue is fed, and feeds itself

`returns-sync.ts` had been written to call Amazon's Reports API and had never
run once: it needs SP-API credentials we do not have. So `return_requests` sat
empty — queue, counts, tracking lookup, all built and all starved — while
Airbyte quietly accumulated 1,567 returns two tables away. `returns-import.ts`
is the missing pipe.

**1,551 returns imported. 661 in the queue, 890 archived, $92,274.83 of refunds
on the live queue.**

### The archive split, and the bug it nearly became

The first import archived anything ordered before May 2026 — those boxes were
settled long ago and queueing 890 of them would have buried the 661 actually on
the floor.

That date was then **removed**. A fixed cutoff ages: a year from now "after May
2026" means everything, the queue silently fills with stale returns, and nobody
knows why. A rolling window would be worse — it would quietly close returns
nobody had dealt with. The rule is now simply **new to us means open**, and a
return leaves the queue only when a person processes it. The function behaves
the same on its thousandth run as its second.

### Autonomy

The import runs from `/api/amazon/sync` on the daily cron, beside
`linkFulfilments`, each caught separately so one failing cannot silence the
other. Neither depends on anybody running a script.

### Return reasons now mean something

`return-reasons.ts` sorts Amazon's 17 codes by fault. The finding worth money:
**21% of returns are the buyer changing their mind** — unwanted, ordered wrong,
found it cheaper — and no restocking fee has ever been charged on any of them.
At roughly $180 average that is on the order of $11k a year.

It cannot charge anything; Amazon gives a seller no API for it. It tells the
returns desk to do it in Seller Central. Advice, not an action.

Two codes get their own flag rather than a fee: `CR-SWITCHEROO` (52 — the buyer
returned a different item) and `CR-UNAUTHORIZED_PURCHASE` (20). Those are claims,
not restocking, and they are currently being absorbed silently.

### Why delivery dates are missing, definitively

Airbyte's own row metadata: `DESTINATION_SERIALIZATION_ERROR`, four date fields
NULLED on every row. Amazon sends `DD-MMM-YYYY`; the connector declared them
timestamps; Postgres refused; Airbyte nulled rather than dropped the row. Airbyte
Cloud offers no type override on a pre-built connector.

**The better source is the carrier.** 1,511 of 1,567 returns ship UPS and we hold
every tracking number. UPS's tracking API gives the real delivery event rather
than Amazon's copy of it. Recorded as the next piece of work.

---

## 2026-08-02 — The returns desk

A to-do list for the returns role, and the route stock takes back onto the shelf.
Two jobs, and nothing else shown as a task: **grade the box** and **refund the
customer**. Everything else on the page serves one of those, because the point of
returns is recovery — the refund is already spent, and only re-shelving the
machine earns it back.

### Three states, not four

    open      Amazon says it is coming.
    received  Graded, serial issued, back in stock. Now owes a refund.
    closed    Refunded.

"Arrived" was deliberately dropped as a state of its own, at the owner's
insistence and he was right: the worker is standing at the bench with the box
open, so scanning it in and grading it are one action. A separate step would have
invented something that does not happen on the floor.

### The backlog was closed, not queued

The import first produced 661 open returns. The owner stopped it: **most of those
boxes were physically dealt with months ago.** Presenting them as work would have
buried the handful that are real, and reconstructing five hundred already-handled
returns is not work worth doing.

So all 661 were closed as historical. Every one is still recorded — $233,915.95
of refunds across 1,551 rows, which the finances need — but the queue starts
empty and fills from today forward. Unprocessed boxes still physically on the
floor go in through ordinary intake as stock, not as reconstructed returns.

### Countdown, and what it runs from

Four days from when we first saw the return. Amazon's own clock starts at
delivery, which is one of the four dates the connector nulls, so first-seen is
the honest substitute — and the 6-hourly sync puts it within hours. Erring short
is deliberate: a deadline that reads sooner than the real one costs nothing, one
that reads later costs an auto-refund.

The badge in the corner turns red and leads with the overdue count.

### Two arrival paths, because both are real

A machine wearing our QR keeps its serial and its whole history — the existing
row simply moves back into stock. One without a sticker (sold before the scanner
existed, or the label is gone) gets a fresh serial through `createUnits`, which
already stamps `returned_at` for a returns batch. **No scanner changes were
needed for any of this.**

### Restocking fees surfaced, never charged

Amazon gives a seller no API to charge one, so the desk says *charge a restocking
fee* against the returns where the buyer simply changed their mind, and the
person does it in Seller Central. Advice on a screen, not a lie on a button.

### Not added to the nav

The bell is the door. The owner had already said the menu was overcrowded, and
the bell appears only for people who can act on it — a cleaner seeing "12 to
refund" can do nothing about it.

### One portability bug caught before it shipped

The desk originally read `amazon."ListFinancialEvents"` inline to show what a
machine sold for. That schema is Airbyte's and exists only on production
Postgres, so the page would have been unopenable on any fresh install or in the
sandbox — and it ran a JSON scan per row besides. The sale price is now fetched
separately, for one return at a time, and returns null rather than throwing.

### Verified end to end, in the sandbox

`.env.local` hidden so SQLite was used; production never touched. Desk renders
200 with no `amazon` schema and no returns. Seeded three returns and worked them:
countdown showed "2d overdue" and "4 days left" correctly, the restocking-fee and
switcheroo flags fired on the right rows, $1,191.50 read as at stake. Grading one
created `S1-ECAM29084SB-0001-3RN3` — CLEANED, returns track, `returned_at`
stamped — moved the return to `received` with the serial linked, and the badge
read "1 overdue · 1 to refund · 2 to grade". Marking it refunded closed it and
left the machine in stock.

Sandbox deleted, `.env.local` restored. Production after: units 1642,
return_requests 1551, open returns 0, zero test rows leaked.

---

## 2026-08-02 — The business was bought on 1 May 2026

The Amazon account carries two years of history. The company was bought on **1
May 2026**, so everything before that belonged to the previous owner: 7,036
orders, $1.16M of sales, 876 returns, $139,909 of refunds. Not our revenue, not
our losses, not our returns to process.

**This corrects an earlier reading.** The P&L report flagged that "the business
changed shape in May" — volume going from ~305 units a month to ~2,232. That was
not a step change in performance. That was the acquisition.

`business.ts` holds `BUSINESS_START` as one constant rather than a date typed
into each query, because getting it wrong in one place means a report that
quietly includes somebody else's company.

890 pre-acquisition returns were removed — exported first to
`returns-before-acquisition-*.json` with the reason. `return_requests` is now 661
rows, all against orders from 1 May onward, $92,274.83 of refunds.

Critically, **the import is now scoped too**. Without that the nightly cron would
have re-imported all 890 and silently undone the removal.

Airbyte keeps syncing the full history and that is correct — the raw `amazon`
schema is Amazon's record, not ours. Everything we derive from it starts at the
acquisition.

### A bug caught while answering a question about QR codes

The returns desk was setting `track = 'returns'` on recovered machines. Every one
of the 1,642 existing units is `track = 'main'`, and the Inventory page defaults
to `main` — so **every machine recovered through the desk would have been
invisible in stock**, which is the one place it most needs to appear.

Returns are not a parallel rail. They are ordinary stock carrying `returned_at`,
and `kind = 'returns'` on the batch is what stamps it. Intake already did this
correctly; the desk now matches.

### QR labels from the desk

Grading a machine that arrives without a sticker mints a serial, and a serial is
useless until it is on the machine. The desk now offers **Print its QR label**
straight from the confirmation, rather than sending somebody to find the batch in
Intake.

That needed a `?only=<serial>` filter on the print page: the standing returns
batch grows forever, so without it the link would have offered a sheet of every
return ever taken in.

The Intake returns batch was checked and is **already functional, not
cosmetic** — it writes `kind = 'returns'` to `sources`, `createUnits` reads that
and stamps `returned_at`, and the labels print from the real units of that batch.

---

## 2026-08-02 — The money page was measuring 2.6% of the business

The owner opened it, picked Last 30 days, and got the same number as before the
returns work: "you kept $7,191.70", with no returns line anywhere.

Both faults were real.

**It counted only what had been scanned.** 176 machines, against the **6,697**
Amazon has shipped since the company was bought. Scanning is how we track a
*machine*; the ledger is how we track the *money*, and the money exists whether
anybody scanned anything or not. The page was reporting a rounding error of the
business and calling it revenue.

**Refunds were absent entirely.** They run at **14% of gross — $117,176 since
May** — which costs more than Amazon's whole commission ($122,026). Leaving them
out overstated profit by six figures.

### What it says now, for the whole business since 1 May

    sold            6,697 units     $835,024
    Amazon's cut                   −$122,026
    refunded          711 returns  −$117,176
    fees credited back              +$15,021
                                   ──────────
    kept                            $610,843

Per model, with a returned-unit count and refund total on every row, sorted by
what was actually kept — because a model can sell well and still lose once
returns come off it. Anything returning at 25% or worse is marked.

### A cartesian fan-out, caught by checking the total

The per-model query first joined sales to refunds on SKU directly. Every sale of
a SKU paired with every refund of it, and the table reported **$23.6M of gross
against a true $835k** — 28× inflated, on a page that otherwise looked entirely
plausible.

Both sides are now totalled by SKU *before* they meet. Verified against the
independent summary: 6,697 units exactly, gross and fees and refunds all
matching to within $5 of rounding.

That is the argument for always reconciling a breakdown against a total computed
a different way. Nothing about the first version looked wrong.

### Known gap

**2,033 units (24%) come back as "unmapped"** — sold under a SKU that no longer
appears in the listings report, usually a deleted or inactive listing. The money
is fully counted; only the model name is missing. Stated on the page rather than
hidden.

---

## 2026-08-02 — Is the data live? Three pipes, three speeds

The owner asked whether the numbers keep themselves current. The honest answer
was: one pipe yes, two no.

**The money pages are genuinely live.** `force-dynamic`, no cache, no mirror
table. They query `amazon."ListFinancialEvents"` directly on every load, so the
next page view after an Airbyte sync shows the new figures. Nothing can go stale
because nothing is stored. (This is why the mirror table was not built — a cache
is a thing that can be wrong.)

**The returns queue was not.** It is derived, and the import ran only on the
daily cron, while Airbyte refreshes every six hours. A return could sit up to a
day before anyone saw it, against a four-day refund clock.

Vercel's Hobby plan allows one cron run a day, so the fix is not another cron:
**the desk refreshes itself.** Opening it pulls anything new if the last pull was
over thirty minutes ago. The person who most needs the queue current is the one
looking at it, and the cron remains the floor for when nobody is.

The marker is written *before* the work, so two people opening the page together
cannot both start an import, and a failure leaves it set — a queue a few minutes
stale beats one hammering the database in a retry loop.

### The distinction that matters most

**Marking a refund on the desk does not change the finance pages, and should
not.** The desk records *that a person did the job*. Amazon's ledger records
*that the money moved*. They measure different things and answer to different
authorities, and the day they are forced to agree is the day one of them starts
lying. Refunds appear in the finances when Amazon posts them, not when we tick a
box.

### The real lag, end to end

    Amazon settles a sale        ~12 days (median), Amazon's own pace
    Airbyte pulls it             within 6 hours
    Finance pages show it        next page load
    Returns queue shows it       within 30 minutes of somebody opening the desk

---

## 2026-08-02 — Every figure opens

The five lines on the money page are now clickable. Each gives the plain-English
meaning, the shape of it day by day, and the actual ledger entries underneath. A
number you cannot take apart is a number you have to take on faith.

`Amazon's cut` additionally breaks down by fee type, which settles a question by
showing rather than asserting: **commission is 99.7% of it** — $121,694 of
$122,026 — at an effective **14.57%** of sales. "Amazon takes about 15%" is true,
and now it is derived from what was actually charged rather than assumed.

Money leaving is drawn as bars below the axis, not as a positive line. A refund is
not a smaller sale; the shape should say so before the label is read.

### The label that mattered more than the feature

The owner asked why the page said Sunday when the data is delayed, and whether
Sunday's figure would fill in over the next twelve days.

It will not, and the page had never said why. **These dates are when Amazon
posted the money, not when the sale happened.** Proven rather than assumed: money
posted on 2 August came from sales made 18–24 July, 11.7 days earlier on average.
Sales made today have 40 order lines and $0 posted.

So a day's figure is *final the moment it appears* — it does not grow — and
today's sales will surface on a row dated about a fortnight from now. That is a
cash-basis view, which is legitimate, but reading it as "what we sold on Sunday"
makes every number mean something else. It is now stated at the top of the page
in those words.

The daily series reconciles to the summary exactly: $835,023.87 sold,
−$122,025.85 fees, −$117,176.27 refunds, $15,020.71 credited, across 94 days.

---

## 2026-08-02 — Finance is one page

There were two, and they disagreed. The old Finance page computed money from
figures a person typed — a per-model sale price that inherited forward day to
day, a platform-fee percentage, an average shipping cost. The Amazon page showed
what Amazon actually paid. Two pages meant two answers to the same question, and
the estimated one was wrong in ways nobody could see.

`/admin/finance` is now the whole thing:

    Amazon's own ledger      sold · fees · refunds · credits · net
  − our own costs            payroll · expenses
  = profit

Plus payouts (what actually reached the bank), per-model profitability with
returns taken off, and the expense form with its optional invoice. Each of the
five Amazon lines opens to show its meaning, its shape day by day, and the
ledger entries beneath it. `/admin/finance/amazon` is kept as a redirect so old
links still work.

### What was retired, and where it went

- `FinanceChart.tsx` and `ItemPricing.tsx` — copied to
  `~/UnlimitedAppBackups/retired-code/` with a README saying why.
- `setPlatformFeesAction` — deleted. The fee-percentage editor is gone.
- `getPlatformFees`, `platformCostsInRange`, `financeDailySeries` in
  `metrics.ts` — marked `@deprecated` and left in place rather than deleted,
  since the settings rows they read still exist.
- Database columns — **none dropped.** `price_amazon`, `price_ebay`,
  `price_single`, `price_channel`, `ship_avg` and the two `fee_pct_*` settings
  simply stop being read or written.

### The catalogue's prices, and the dangerous one

`avg_price` and `price_new` survive, relabelled as **client prices** — what a
client pays for a machine going out by the pallet. That is negotiated, per
shipment, and no API will ever supply it.

The channel prices, the channel switch and the average shipping cost are gone.
But the reason to remove the old editor was stronger than "it is an estimate":
`setItemPricingAction` pushed each new price into the `catalog_prices` timeline,
which **restamped past sales**. Editing a catalogue price silently rewrote what
historical machines had sold for. `setClientPricesAction` writes two columns and
touches nothing else.

### One consequence worth stating

Removing the fee percentage and the shipping average makes profit *look better*,
because two cost lines vanished with nothing yet replacing the shipping one.
Amazon's real commission replaces the fee estimate exactly. Shipping does not —
FedEx labels are bought directly and Amazon has no record of them, so shipping is
now **absent rather than wrong**, and the Profit card says so in those words.

---

## 2026-08-02 — Accrual/cash slider, and the last of the pricing

### Two ways to count the same money

A toggle top-right: **What we sold** (accrual, dated when the customer bought)
and **What Amazon paid** (cash, dated when it settled). Accrual is the default,
because "did we have a good week" is the question this page is mostly asked and
that is an accrual question. It is also what GAAP and IFRS require of a P&L.

The difference is not cosmetic:

    since 1 May      accrual $904,318 (7,395 units)   cash $835,024 (6,697)
    last 30 days     accrual $183,751                 cash $274,443

Cash over the last thirty days is *higher* than accrual, because most of what
Amazon paid recently was for sales made before the window. Reading one as the
other would be badly wrong in either direction.

Accrual gross comes from `OrderItems.ItemPrice`, which exists the moment an order
is placed, so recent days are complete rather than empty. Fees and refunds cannot
work that way — they only exist at settlement — so they are matched back to the
day the order was placed, which leaves the last fortnight's *costs* genuinely
incomplete. That is a real property of accrual accounting, not a defect, and the
banner states the settled share (**89.3%** today) rather than letting an
unfinished period look like a good one.

### The per-model table is gone

One table of every model against every column, at the bottom, that nobody was
going to read. Each figure at the top now carries its own slice instead, ranked
for the question being asked: **Sold** shows the biggest sellers, **Amazon's cut**
shows where the commission went, **Refunded** shows the worst returners with
their rate, **Amazon net** shows the best and worst earners together.

### Paid into the bank: two numbers, not three

"Last one" removed. The size of the most recent individual transfer is not a fact
anybody runs a business on. What matters is **in the bank** and **still with
Amazon**.

### The last of the pricing shenanigans

`lib/pricing.ts` deleted, with `DayPrice.tsx`, the processed page's day-price
editor and its actions. This was the most dangerous of them: setting a price for
a day applied it forward, **reached backwards** over any earlier sale left at $0,
and restamped `units.sold_price` on everything it touched. Typing a number
rewrote what past machines had sold for. It made sense when nothing else knew the
price; Amazon's ledger now does, and a rewritable history beside an immutable one
is not a feature.

`catalog_prices` (42 rows) is kept — it is a real record of what was decided and
when. Nothing reads it. All of it is documented in
`~/UnlimitedAppBackups/retired-code/README.md`.

### One remnant left, and it needs permission

`scan.ts:472` still stamps `units.sold_price` from the catalogue when a machine
is fulfilled. That is now actively wrong: `avg_price` was relabelled as the
**client** price, so every Amazon fulfilment gets stamped with a client figure it
never sold for. Nothing reads it — Finance uses Amazon's ledger — so it is
harmless today and misleading tomorrow.

It is scanner logic, so it stays until the owner says otherwise.

---

## 2026-08-02 — The fulfilment price stamp is gone, and the docs caught up

### The scanner no longer invents a price

`scan.ts` marked a machine `FULFILLED` **and** copied `catalog.avg_price` onto it
as `sold_price`. That was written when nothing else knew what a machine sold for.

Two things made it wrong. Amazon's ledger now carries the real figure per order
line, and `avg_price` was relabelled as the **client** price — what a bulk buyer
pays. So every Amazon shipment was being stamped with a bulk-buyer figure it had
never sold for. 168 machines carried one, totalling $33,019.84, and comparing
them against what Amazon actually paid showed some matching by luck and others
$100 out:

    S48-EC685M-0007-3VJU     stamped $249    Amazon paid $149
    S39-M16307-0001-DP77     stamped $389    Amazon paid $380
    S27-ECAM29043SB-0005     stamped $399    Amazon paid $399   (coincidence)

There were **zero** real client shipments — no `bulk_moves`, no `buyer_id` on any
unit — so all 168 were Amazon sales wearing a client price.

The scan now records that a machine shipped, and nothing else. `sold_price`
stays on the table and is still written by `bulkMoveToBuyer`, where a person
types the price actually negotiated. That is a real number about a real sale.

The 168 existing stamps are **left in place**, not zeroed — they record what the
old system believed — and exported to `sold-price-stamps-*.json`.

### Verified by driving real scans

Scanner logic is the one thing that must not break, so this was checked by
running machines through the sandbox rather than by reading the diff:

    UNPROCESSED -> REPAIRED   (tester)    accepted
    REPAIRED    -> CLEANED    (cleaner)   accepted
    CLEANED     -> FULFILLED  (packer)    accepted   <- the line that changed
    packer on an UNPROCESSED machine      rejected, "Nobody has worked on it yet"
    re-scan of a FULFILLED machine        rejected, "It already shipped"

Afterwards: 1 fulfilled, **0 with a stamped price**, and all six scans present in
the audit log with their from/to states intact. Production untouched — 1,642
units, 995 scans, no test serial leaked.

### Documentation caught up

The docs still described a world that no longer exists. The owner found it: the
README told you to upload a spreadsheet **with pricing**.

- `README.md` — catalogue upload no longer mentions a price column.
- `OWNERS_MANUAL.md` — §9 "The money model" rewritten from scratch. The
  "Setting what things sold for" how-to replaced with an explanation of why it
  was removed. Schema table corrected: `catalog_prices` marked retired,
  `avg_price` described as the client price.
- `SYSTEM_REFERENCE.md` — retired columns annotated in the schema block; the
  platform-fee paragraph replaced with Amazon's measured 14.57%.
- `HANDOFF.md` — the profit formula and the day-price line marked retired.

`BUILD_LOG.md` keeps its old entries unchanged. It is a history, and rewriting
history is the thing this whole session has been removing.

---

## 2026-08-02 — Refunds broken down by reason; the countdown removed

### CR-SWITCHEROO was misread, and it mattered

It was classified as buyer fraud — "they returned something else" — and marked
claimable against Amazon. **Both wrong**, and the owner caught it by asking a
question I should have asked myself: how would we even know?

The data settles it. Every `CR-` code is chosen by the *customer*, and all 52 of
these carry `Return_type: C-Returns`, `In_policy: Y`, `A_to_Z_Claim: N` and the
same mix of resolutions as an ordinary defective return. The customer is saying
**we sent the wrong item**.

So it is a picking error, not fraud, and not claimable from anybody: **52 of
them, $15,740.40 refunded**, spread across models (`DJIMINI3PRORC` 5, `ENV150B`
4, `ENV120C` 4) rather than concentrated in one bad batch. Reclassified as our
fault, labelled "We sent the wrong item".

An earlier claim in this log was also overstated: SafeT claims had never been
filed. Three were, and all three refused — one for
`SELLER_DID_NOT_REFUND_THE_CUSTOMER_WITHIN_PROCESSING_WINDOW`, which is worth
knowing before filing more. `claimable` is now scoped to damage and loss only.

### Refunds now say why

Opening **Refunded** breaks the money down by reason, with whose fault it was and
what to do about it:

    CR-DEFECTIVE            198   $22,463   24%   ours — test before reshipping
    AMZ-PG-BAD-DESC         114   $16,011   17%   ours — the listing was wrong
    CR-SWITCHEROO            37   $13,164   14%   ours — picking error
    CR-UNWANTED_ITEM        108   $12,151   13%   buyer — charge a restocking fee
    CR-DAMAGED_BY_CARRIER    48    $6,137    7%   claim it back
    CR-DAMAGED_BY_FC         59    $5,923    6%   claim it back

**Over half the refund money is our own fault** — faulty machines, wrong
listings, wrong items picked. That is a far more useful sentence than "refunds
were $92,275", and it was invisible until the reasons were counted.

Also on that panel: **who paid for the return label** — 509 seller-paid labels
costing **$4,315.27** since May against 158 paid by the customer. A real
recurring expense that appeared nowhere in the accounts.

### The countdown is gone

It ran from when we first saw the return. Amazon's real clock runs from
**delivery**, which is one of the four dates the connector nulls — and a customer
typically ships back 3–7 days after requesting. So a box could read "2 days
overdue" with five days still on it.

False urgency is worse than none: people stop believing the number, then stop
believing the ones that are real. And it was solving little — **Amazon refunds
70.5% of returns itself** (470 of 667) before anybody opens the box, so the
clock's practical job was only ever ordering the bench.

Replaced with plain **waiting time**, oldest first, which does that job honestly.
Anything over three weeks is marked, and the corner badge says "sitting weeks"
rather than "overdue".

Delivery dates were investigated and dropped: Airbyte keeps no raw table (the
original string is destroyed in transit, and `_airbyte_meta` records only that
the field was nulled), the XML variant of the returns report is not among the
available streams, and two carrier integrations for a number that mostly sorts a
list is not a trade worth making.

### The desk says why, too

The bench now opens with a breakdown of why the waiting boxes came back, coloured
by fault, with "charge a fee" and "claim it back" marked. A queue of boxes tells
you nothing; a queue that is 40% "we sent the wrong item" tells you where to go.

---

## 2026-08-02 — Finance redesigned: one question at a time

The owner tried to read the page and could not. Three complaints, all correct:
the accrual/cash slider made no sense, clicking "what we sold" showed no refunds
or fees, and there was simply too much on the screen.

### The slider was a mistake, and it was also broken

"What we sold" and "What Amazon paid" sound like the same thing, because they
nearly are — the distinction was *when you count it*, which the labels never
said. But the wording was the smaller problem.

**Accrual reported $0 of refunds.** Refund events could not be matched back to
their originating order line by `OrderItemId`, so the entire refund column
vanished and accrual profit was overstated by **$117,176**. The accrual daily
series also hardcoded `fees: 0, refunds: 0, credits: 0`, so every graph except
"Sold" drew a flat zero line. He was right that it made no sense; it literally
did not.

Removed rather than fixed. A toggle that changes the meaning of every number on
a page makes that page unreadable, and it doubled the code paths for a
distinction a business owner cannot act on. **One basis: the day Amazon settled
the money.** Every line is then complete and consistent, the twelve-day lag is
stated once at the top, and cash-in-the-bank is a section rather than a mode.

### The page now reads as four questions

1. **Am I making money?** — profit, one number, on a dark panel, with the one
   sentence of context that matters and an honest list of what is not in it yet.
2. **Where did it go?** — a waterfall read left to right: Sold − Amazon's cut −
   Refunds − Payroll − Expenses. Bar widths are proportional to each step's share
   of the money in, so a refund line nearly as tall as the commission line says
   so before a number is read. Five equal tiles implied equal importance and no
   order; this is one subtraction, in sequence.
3. **What should I fix?** — inside the refunds panel, because that is where
   everything actionable turned out to be. Only rendered when true.
4. **What is in the bank?** — transferred against still-with-Amazon.

Refunds and the commission credited back are now **one step**, not two. They are
the same event seen from two sides, and splitting them made the reader do
arithmetic to find the real cost.

Payroll and expenses fold away behind a summary line. They are reference, not
news, and they were taking a third of the screen.

The per-model table is gone from the page body and appears only inside "Sold"
(biggest sellers) and "Amazon net" (best and worst earners), where it answers a
question that was actually asked.

Result: **484 lines against 721**, and the detail queries only run when a line is
open, so the page is cheap at rest.

Verified against production, last 30 days: sold $274,443.85 across 2,206
machines, Amazon's cut −$40,358.29 (14.7%), refunds −$42,708.37 net of $6,054
credited back, Amazon net $191,377.19, of which $177,627.76 has been paid out
across 31 payouts and $13,749.43 is still with Amazon.

---

## 2026-08-02 — Finance rebased on order date; LESSONS.md started

### The owner reconciled against Amazon and found a 44% gap

He picked 3 July – 2 August and compared. Amazon Business Reports:
**$190,848.64**, 1,500 units. The page: **$274,443.85**, 2,206 units.

Nothing was miscalculated. The page dated everything by when Amazon *settled*,
and Amazon settles a median of twelve days after a sale — so a thirty-day
settlement window is mostly being paid for the previous month. Confirmed: the
sales behind that window ran from 1 June to 30 July.

**Every figure was individually correct and the page was still wrong**, because
the date on it did not mean what any reader would assume.

### Rebased on the order date

Now dated by when the customer bought, which is how Amazon's own reports count.
For the same window:

    units       1,510      Amazon: 1,500
    sold     $194,459      Amazon: $190,848.64

The residual is the timezone. Amazon Business Reports run on Pacific; this app
runs Eastern throughout. Same window on each basis:

    UTC       1,510 units   $194,459   +1.9%
    Pacific   1,492 units   $188,921   −1.0%
    Eastern   1,495 units   $189,658   −0.6%

Amazon's figure sits inside that band. The gap is a boundary, not missing money.

### And it exposed the real reason accrual had failed

Refunds were being matched to orders on `OrderItemId`. **Refund adjustment lines
carry `OrderAdjustmentItemId` and no `OrderItemId` at all** — so the join matched
nothing, returned $0, and profit was overstated by $117,176. A missing field does
not error; it returns zero, and zero looks like an answer.

Matched on `AmazonOrderId` instead, which refund events *do* carry: 1,543 of
1,570 refund lines now resolve to an order.

Sales are complete immediately but their costs are not, so the header states what
share Amazon has settled (**49%** for that window) rather than letting an
unfinished period read as a good one.

### LESSONS.md

The owner asked that every mistake be written down so it is not made twice.
`LESSONS.md` now holds thirteen, each with the rule it bought — a right number on
a wrong page, cartesian fan-outs, matching on a field that does not exist,
inventing identifiers, naming a code from the word alone, toggles that reinterpret
every figure, estimates beside measurements, writes that rewrite history,
hardcoded dates in ongoing logic, false precision, verifying the scanner by
running it, environment discipline, and the Postgres/SQLite differences.

`AGENTS.md`, `HANDOFF.md` and `README.md` all point at it.

---

## 2 Aug 2026 — every sale now resolves to a model

Two things, both about the same question: *which machine was this?*

**The two conflicting listings, merged.** The data-health banner had been
reporting two Amazon listings with no model. They were the two SKU conflicts
flagged during the original mapping pass and never closed:

- `B01I9981YU` — De'Longhi Livenza convection oven. `UVG-EO241250M` (Active),
  `UVG-EO241250` (Inactive), `ULN-EO241250M` (Inactive). 25 order lines,
  24 units, **$6,136.98**. → `EO241250M`
- `B01M715YU0` — Nespresso Pixie with frother. `UVG-124SAE` (Active),
  `ULN-EN124SAE`, `ULN-EN125SAE`. 3 order lines, 3 units, **$438.00** → `EN124S`

They looked like conflicts only because the SKUs carry a condition prefix.
**A condition prefix must never fork a model** — Amazon states condition in its
own field (`OrderItems.ConditionId`), and all of these are used machines. One
oven, one Pixie. `platform_map` 252 → 254, written inside a transaction against a
catalog-existence guard, with the table exported to
`platform-map-before-merge-*.json` first. Zero unmapped listings and zero
unmapped order lines in the last 60 days.

**And then the real one.** Chasing that led to the 24% "unmapped" row on the
per-model breakdown — 1,996 units, **$175,021**. Not a missing mapping at all.
`moneyByModel` resolved SKU → ASIN through `GET_MERCHANT_LISTINGS_ALL_DATA`,
which holds only listings that **still exist**. Any SKU deleted since it sold
resolved to nothing.

`amazon."OrderItems"` remembers every SKU ever sold. Unioning the two sources
rescued 47 of the 50 missing SKUs; the remaining 3 sold under ASINs we have never
listed. **The model breakdown is now 100% attributed** — 263 SKUs, 6,697 units,
$835,023.87, which reconciles to the gross on the finance page.

Recorded as `LESSONS.md` #14: a lookup table describes the present, and a past
event needs a source that describes the past. The tell is a single large
"unknown" bucket — treat it as an unfinished join, not a fact.

---

## 2 Aug 2026 — "Still with Amazon" was $18,000 of nothing

The owner checked the page against Amazon's Payments screen. Amazon said
**$3,070.82**. The page said roughly **$18,000**.

The page was computing `net(30 days, order date) − payouts(30 days, transfer
date)`. Both terms were correct and they describe different sets of money: the
first is what was earned on orders *placed* in the window, the second is cash
*sent* during it, most of it for sales from before. The difference is a residue,
not a balance.

The tell needed no data at all — **the number changed when the date range
changed.** A bank balance cannot do that.

Amazon states the balance outright and it was already synced. Every settlement
period is a row in `ListFinancialEventGroups`; the ones with no
`FundTransferDate` are unpaid. There are two open right now, $3,070.82 and $0.00.
That sum is exactly what Seller Central shows.

`amazonBalance()` now reads it, deliberately without a date range, and the card
shows three honest figures: **Paid out** (cash that left in the selected period,
$177,627.76 over 31 payouts in the last 30 days), **Amazon is holding**
($3,070.82, today, not date-ranged), and **Last payout**.

No data was changed; this is a read-only query and a card. Recorded as
`LESSONS.md` #15: never derive a figure the source system states outright, and
treat a figure that responds to an input it should not depend on as wrong
regardless of its total.

---

## 2 Aug 2026 — the finance page: one chart, every line

The owner: *"the profit number is static no matter what I select… some have
graphs, some don't. Let's just streamline the entire thing."*

He was describing a real inconsistency, not a preference. The page had three
interaction models fighting each other:

- **Profit** was the biggest number on the page and the only one you could not
  click and had no graph at all.
- The waterfall had five steps and **only three were clickable**. Payroll and
  Expenses were dead ends.
- `credits` and `net` had full definitions — labels, colours, blurbs — and
  appeared nowhere you could reach. Dead code that looked like features.
- The chart, when there was one, sat at the **bottom** of an opened drawer under
  two tables. The shape of the money is the fastest thing on the page to read and
  it was the last thing you got to.
- **Client sales were in the profit figure but nowhere in the waterfall**, so the
  subtraction shown did not produce the total above it.

### What it is now

**Every number on this page is a line on the same chart.** One chart, always on
screen, part of the headline card rather than a separate widget. Clicking any
waterfall step swaps which line it draws. Profit is the default, so the headline
and the graph under it are always the same thing. Clicking the open step returns
to profit — there is never "nothing selected".

Seven lines are selectable: profit, sold, Amazon's cut, refunds, client sales,
payroll, expenses. Client sales now appear as a waterfall step whenever they are
non-zero, so the row adds up to the headline.

**The chart draws daily bars and the running total together.** A headline figure
is the last point on a cumulative line, which is exactly why a headline alone
says so little. Bars carry the rhythm, the line carries the trajectory. No
daily/cumulative toggle — both fit on one chart, and a toggle would make the
reader hold two states in their head to compare them (`LESSONS.md` #6).

Bars are coloured by sign only where the figure can go either way. Colouring
sales by sign would say nothing; colouring profit by sign shows a losing day
inside a winning month without reading a number.

**The headline now compares itself to the previous window of the same length**,
skipped when that would reach back past 1 May and into the previous owner's
money.

**The waterfall's operator carries the sign and the tile shows a plain amount.**
Printing `−` between tiles *and* `−$1,234` inside one is a double negative.

### New code

`src/lib/finance-series.ts` — `financeSeries()` joins `dailyMoney` to daily
payroll, expenses and client sales. Profit cannot be drawn from Amazon's data
alone. Payroll is recomputed in SQL and was checked against `employeeProfit`
replicated in JS: identical to the cent on all eight days that had any.

`src/app/admin/finance/TrendChart.tsx` — replaces `MoneyChart`, which could not
draw profit at all: it chose area-or-bars once for a whole series from a
`negative` flag, and profit has days of both signs. `MoneyChart` is backed up to
`~/UnlimitedAppBackups/retired-code/` and removed.

### Verified

Against production, read-only, through a temporary unauthenticated harness that
ran the real query and was deleted afterwards:

```
days 30 (was 38 before the date fix)
sold     series 181088.82  vs page 181088.82  OK
fees     series -13930.64  vs page -13930.64  OK
refunds  series  -7901.23  vs page  -7901.23  OK
net      series 159256.95  vs page 159256.95  OK
payroll  series   4977.66  vs page   4977.66  OK
```

Charts: 30 bars each, running-total line present, zero "Invalid Date" ticks, the
zero reference line drawn, and a synthetic mixed-sign series confirmed green
above zero and red below.

### Two bugs the harness caught

Both are in `LESSONS.md` as #16 and #17. `something::date` comes back from
postgres.js as a **JS Date**, so `String(v).slice(0,10)` gave `"Sat Aug 0"` — the
axis read "Invalid Date" and a 30-day range silently became 38 buckets. And the
waterfall decided its operator with `value < 0`, so an expense line of exactly
$0.00 rendered as `+ Expenses $0.00`. A cost is a cost at zero; direction is now
declared, not inferred.

No data was changed. Every query here is read-only.

---

## 3 Aug 2026 — the finance page was down, and it was my fault

The owner: *"The finance page is constantly crashing… error 9572855050… it
doesn't load. What it loads, it usually crashes. The finance tab is currently
unusable."*

Two causes, both introduced by me in the last two commits.

### 1. A reserved word — this is what was actually crashing it

The SKU-mapping fix in `480e4fd` aliased a subquery `both`. **`both` is reserved
in Postgres.** `moneyByModel` threw `syntax error at or near "both"` every time
it ran.

I had verified that change before shipping — but with a *separate* script that
used the alias `b`. I tested one query and deployed a different one. That is now
`LESSONS.md` #18.

It hid for one commit because `moneyByModel` only ran behind a drill-down click.
The redesign in `9153c1d` made profit the default view, so it ran on **every**
page load, and the page died outright. Fixed: the alias is now `sku_model`.

### 2. A ten-second query on every load

`settledShare` was a semi-join written as `IN (SELECT …)` over a CTE that unnests
**every financial event we have ever received**. Measured:

```
window                old        new      result
3 Jul – 3 Aug       4,160ms     207ms     identical  (693/1423)
1 May – 3 Aug      10,577ms     148ms     identical  (6149/6882)
1 Aug – 3 Aug         923ms     138ms     identical  (0/81)
1 Jun – 1 Jul       5,787ms     166ms     identical  (3292/3295)
```

Rewritten as a `LEFT JOIN` onto a `DISTINCT` set, bounded to events that could
possibly settle the window — Amazon cannot post a shipment for an order that has
not been placed, with a week of slack for the Eastern/Pacific difference.

At 10.5 seconds the "since 1 May" view was past Vercel's function limit. Worse,
the query kept running on Postgres after the function gave up, so every reload
added another. That is why it degraded the more he tried.

### The fix I tried that made it worse, and reverted

`Promise.all` across the page's ten queries, and inside `payrollInRange` across
its per-worker joins. **The pool is five.** It exhausted it: backends sat in
`ClientRead` for over two minutes and the page stopped responding entirely
instead of merely being slow, and each wedged attempt left a stuck backend that
made the next attempt worse. Reverted to sequential, with a comment on both
saying why, so nobody re-applies it. `LESSONS.md` #19.

The speed came from fixing the slow query, not from firing everything at once:

```
30 days (default)   TOTAL 2,719 ms   settledShare 136 ms
since 1 May         TOTAL 2,964 ms   settledShare 132 ms
```

Both were verified end to end through a temporary unauthenticated harness against
production, read-only, deleted afterwards.

No data was changed.

---

## 3 Aug 2026 — the Amazon returns queue is retired

The owner: *"we honestly can't use Amazon's API for the returns, it's a bitch and
a half… I want you to remove the API bullshit."* Then, importantly: *"use
Amazon's API for the pricing metrics, but just not for the whole notification
awaiting checking."*

That split is the whole change. The **money** stays on Amazon; the **workflow**
comes off it.

**What the queue was doing.** `return_requests` recorded returns Amazon said were
*coming* — 664 of them. A row appeared when Amazon printed the return label, days
before the box landed, and then somebody was expected to watch it, receive it,
check it in and mark the refund. But that lead time is not a fact the floor can
act on. The box either turns up or it does not, and when it does somebody scans
it in. Watching for it was work that produced nothing.

**What is gone.** `returns-import.ts`, `returns-sync.ts`, `returns-desk.ts`, the
`/admin/returns/desk` page, `desk-actions.ts`, `actions.ts`, `ReturnsBell.tsx`
and its corner badge. Tables `return_requests` (664 rows) and `returns` (0 rows —
created and never once written to). `/api/amazon/sync` now does one thing:
`linkFulfilments()`.

**What is untouched, and this was checked before anything was deleted.** Every
refund figure on the finance page reads
`amazon."GET_FLAT_FILE_RETURNS_DATA_BY_RETURN_DATE"` directly out of the Airbyte
schema — `refundsByReason`, `returnLabelCosts` — and never read either dropped
table. `return-reasons.ts`, the fault classification and the 52 picking errors
stay exactly as they were. **No reported number moved.**

**The flow it leaves.** It was already built and had never been used: a source
whose `kind` is `returns`, intake against it, `createUnits` stamps
`units.returned_at`, QR labels print, the machine walks the normal path. Proof it
had never run: **0 units carried `returned_at`** and not one of 125 sources was
kind `returns`.

**Safety.** Both tables exported to `~/UnlimitedAppBackups/retired-tables/` and
verified by re-reading the files — 664 rows, ids 6..1554 — before a line was
deleted. `SCHEMA_VERSION` 34 -> 35, the drops guarded so a re-run is harmless.

**Tested in the sandbox, not on production.** `.env.local` hidden, the old tables
recreated *with rows*, then a fresh process run so `migrate()` fired: both
dropped, `units` / `scans` / `sources` / `unit_order_link` / `employees` /
`catalog` all intact. That test caught a real bug — two orphaned indexes on the
dropped `returns` table that would have crashed every cold start on SQLite.
Production row counts confirmed unchanged afterwards (664 still there; the drop
lands on deploy).

Still to build: the returns tally — refunded out, recovered, difference, and the
value sitting in returns on hand.

---

## 3 Aug 2026 — the owner can work his own returns bench

*"I'm the admin, I don't have the option to select returns… I should be able to
process returns if I want to test or want to actually process returns."*

He was right, and it was worse than a missing option: the station checkboxes were
**hidden for the admin role**, so there was no way to give himself Returns even
deliberately. And `/api/scan` rejected `role === 'admin'` outright, before ever
looking at what the account held. The owner could not process a return on his own
warehouse without borrowing a worker's login.

**One rule, applied properly.** The comment in that file already said *"your
stations decide what you can move"* — the code just did not mean it for admins.
Now it does. Partners are still refused outright.

Nothing was loosened to achieve it. An account with no station moves nothing:
`stationsOf` returns nothing, `stationOverride` stays null, `NO_STATION` is
raised. An admin behaves exactly as before until a station is ticked for them.
The station a phone claims is still checked against the account server-side, so
the new picker is convenience, never permission.

**Verify-only is now a switch, not a wall — and it still opens closed.** An admin
holding a station gets a slider at the top of the scanner reading either
"Verify only — scans just look" or "Live — scans move machines", plus buttons for
the stations they actually hold. It starts verify-only every time, because an
admin at the scanner is usually checking where a machine is, and a scan meant to
look must never advance a real unit.

**Verified by scanning, per LESSONS #11** — `.env.local` hidden, real units
created in a returns batch, real scans driven through `processScan`:

```
admin WITH returns station   UNPROCESSED -> CLEANED   MOVED        accepted=1
admin WITHOUT any station    UNPROCESSED -> UNPROCESSED  blocked   accepted=0, NO_STATION
returns batch                3 units, returned_at STAMPED
```

Production confirmed unchanged afterwards: 1,746 units, 1,038 scans, 8 employees.

**To use it:** tick Returns on the owner's account on the employee page. Nobody
has any station ticked today, which is why the scanner is verify-only for
everyone with an admin or manager role right now.

---

## 3 Aug 2026 — returns are a mode, not a dropdown entry

*"Instead of selecting returns batch from the dropdown that says type, it should
switch the mode… and it should be very clear that it's in returns mode."*

He was pointing at a real hazard. A returns batch was chosen by picking "Returns
batch" from a Type select sitting between three options that all mean *new
stock*, and nothing on the page changed afterwards. The only thing standing
between a returns batch and an ordinary one was whether somebody read a dropdown
carefully — and a mislabelled returns batch is wrong for good, because
`returned_at` is stamped at creation and never again.

**The switch changes the whole form.** Amber, a different heading, a different
question ("What came back?" rather than "How many of each are there?"), and the
Type picker disappears rather than sitting there contradicting it.

**One at a time by default**, which he corrected me on and was right about:
*"when items get returned, you process them one at a time. No one is gonna bulk
do QR codes for returns."* So in returns mode the return-ID box is simply there
on every row with nothing to click first, and **a blank quantity beside a filled
ID means one**. Typing the ID is the whole gesture. Several of one model can
still be logged together when that is genuinely faster, and above a quantity of
one the ID box steps aside — an RMA names a single machine, and offering it
against four would invite one number to be spread across machines that were
never part of that return.

**The ID is checked before it is stored.** `previewRef` asks Amazon first; a
number matching nothing is dropped rather than saved, so a typo cannot become a
link to a return that does not exist. If Amazon is unreachable the machine is
still created — the reference can be added later, and losing the unit over a
lookup would be absurd.

**Two batch lists, not one with a Type column.** Return batches have their own
card, with a count of how many carry a slip Amazon recognised. That count is of
*validated* references, so it says what can be priced rather than what somebody
typed.

Nothing about QR generation changed — returns print stickers through the same
path as any other batch.

---

## 3 Aug 2026 — the check rides on moving to the next box, and the returns tally

*"We don't need a sync button… when we enter the return ID and then you click to
the next item, then it should check the previous one automatically."*

Better than the button I proposed. A button is a step somebody can skip, and a
skipped check is exactly the phantom link the check exists to prevent. Leaving
the field is already the signal that they are done with it, so the check rides on
that and nothing has to be remembered. The border turns green with the reason and
the refund, or red with what is wrong — before the batch is even created.

The action is read-only: it looks up and reports, it stores nothing. The write
happens at batch creation and re-validates then, so a stale green cannot save a
bad reference.

### The tally, and a duplicate I nearly shipped

`returnsSummary()` **already existed** and already produced exactly the counts he
asked for — came in today, in stock, sold today, resold all-time. I had a
`returns-tally.ts` written before noticing. It was deleted rather than merged:
two functions counting the same thing is how the finance page ended up with
$23.6M of gross (`LESSONS.md` #2).

What was genuinely missing is that its **money is decoration**. Those tiles value
stock at `catalog.avg_price` — the estimate retired when Amazon's ledger arrived
— and at `units.sold_price`, which the scanner stopped stamping deliberately. So
`returnsMoney()` adds three real figures beneath them: **refunded out** (Amazon's
own number for the linked returns), **recovered by reselling** (what those same
machines fetched the second time, read through the order link the nightly matcher
already makes), and the **difference**.

It covers only machines carrying a return ID, and prints the denominator rather
than hiding it — "the 12 of 47 returned machines carrying a return ID". Half a
real number with its denominator showing beats a whole invented one.

Verified by running all three queries against production exactly as written, not
retyped (`LESSONS.md` #18). They execute and return 0/0/$0 — correct, because no
return has been logged yet. The first one logged will populate them.

---

## 3 Aug 2026 — the intake page, rebuilt

*"It is absolutely terrible… the big switch in the middle seems that if you
switch it, it's gonna turn on new stock, but instead it actually goes to
returns."*

He was right about the switch and about everything under it.

- **The switch.** A switch reads as *on turns the label on*, so flipping it
  looked like it selected new stock while doing the opposite. There is no correct
  label for a two-state control standing over four states. **Four cards now**, all
  on screen at once: Shipment, Delivery, Existing stock, Returns.
- **The Type dropdown** held three of the four kinds while the switch held the
  fourth — the same decision in two widgets. Gone into the cards.
- **The wall of SKUs**: a number box for every model in the catalogue, 260-odd,
  to log the two machines in front of you. **Now a search** — type, pick, it
  becomes a row with a quantity and a remove button. Enter takes the top match.
  Ten suggestions maximum, because a search returning two hundred rows is the
  same wall wearing a text box.
- **The shipment dropdown said "(optional)"** — for the tag he uses to judge
  whether a shipment made money. *"That's how we're gonna determine if this
  business makes sense at all."* Optional is how that tag goes missing. On a
  shipment a truck is now **required**: pick an existing one from chips or start
  a new one. No "none".
- **Both batch lists fold away.** They are reference, and open they pushed the
  form people actually use off the screen.

**Untouched on purpose:** the condition and start-stage picker — *"keep the
condition selection the same way because it's perfect"* — and QR generation.

**Field names were kept identical** (`kind`, `shipment_id`, `new_shipment`,
`qty_<model>`, `rma_<model>`), so a visual rebuild changed no server action and
no data. `ReturnsMode`, `ShipmentPicker` and `ModelQuantityGrid` are backed up to
`~/UnlimitedAppBackups/retired-code/` and removed.

---

## 3 Aug 2026 — client pricing off the catalog page

*"Remove the whole client price bullshit… we set the client price in the client's
tab on each individual product, so it makes no sense to have over there."*

He is right, and the code already agreed with him. `/admin/clients` takes a price
**per line on the move** (`price__<model>`); the catalog's "Client price" and
"Client price · new" were only prefilled suggestions. The real price has always
been the one typed when the machines actually go out.

Removed: the two columns, the `ClientPricing` editor, and the two price inputs on
the add-a-model form. Backed up to `~/UnlimitedAppBackups/retired-code/`.

**No data was touched.** `catalog.avg_price` and `catalog.price_new` still hold
every value — 44 models with a price, 6 with a new price, all 266 models intact.
Only the screens that edited and displayed them are gone, and the clients page
still reads them as a starting suggestion.

Same lesson as #7: an estimate sitting beside a real figure is how two numbers
start disagreeing. The estimates were already retired from Finance; this closes
the last place one could still be typed.

---

## 3 Aug 2026 — intake, second pass, and the last of the typed prices

*"Why is the model name first? First we name the batch, then we choose the
models."* Right, and it applies everywhere: you name the box, then you fill it.
The name now sits above the search.

**Trucks are numbered, never named.** The free text box is gone. A text box
invites "shipment 3", "Shipment 3 ", "3rd truck" and "SHIPMENT3" to become four
different trucks — and this is the tag used to judge whether a load made money,
so it has to be exact or it is worthless. The only two moves are now *add to a
truck that exists* or *start the next one*, and the next number is derived from
the highest already used, so Shipment 4 cannot exist before Shipment 3.

**A shipment batch names itself.** The form stopped asking, because a load is
already identified by its truck and a second name for the same thing is a second
way to get it wrong. The server derives it — `Shipment 3`, then `Shipment 3 ·
load 2` — which also keeps `sources.name` unique when one truck arrives as
several batches.

**Four drawers, one per kind.** Shipments, Deliveries, Existing stock, Return
batches. It was two lists with a Type column, so finding a delivery meant reading
every row of everything. Shipments nest **under their truck**, because the truck
is the thing being judged and a flat list had to be reassembled by eye.

### The nag that should not have survived

*"119 machines have no price set… this shouldn't exist because the pricing is set
by Amazon's API."*

He was right and it was worse than noise. That banner asked for work that must
not be done: it nagged for `catalog.avg_price`, an estimate retired when Amazon's
ledger arrived, and linked to a page where the field had just been removed — so
it pointed at a control that no longer existed, to set a number nothing reads.
The last survivor of the typed-price era. Removed.

---

## 3 Aug 2026 — "domingo batch" was never a shipment

*"It says one truck, Domingo Batch. That Domingo Batch was a regular batch for
existing stock."*

Two separate faults, one visible symptom.

**The data.** `sources` id 33, "domingo batch", logged 23 Jul, carried
`kind='shipment'` with `shipment_id = NULL` — a shipment belonging to no truck,
in a database where the `shipments` table is **completely empty**. It was
existing stock picked from the old Type dropdown, which is exactly the
mislabelling the four cards were built to stop: the dropdown showed one option at
a time and nothing on the page changed afterwards.

Corrected to `kind='existing'` inside a transaction, guarded on
`AND kind='shipment'` so a re-run does nothing, and asserted at exactly one row
or roll back. The row and its 6 units were exported to
`~/UnlimitedAppBackups/row-level-safety-copies/source-33-domingo-batch-before-kind-fix-2026-08-03.json`
first, with the reason. **Only the `kind` column changed** — all 6 units still
hang off the batch, untouched. Kinds now read: existing 126, delivery 3.

**The code.** The Shipments drawer grouped an untrucked batch under a placeholder
and then counted the groups, so one batch with no truck rendered as **"1 truck"**
against an empty `shipments` table. The count now counts real trucks only, and
the placeholder says what the row actually is — "Logged before trucks were
required" — rather than letting it pass for a load.

Picking a truck is required now, so no new row can land in that state.

---

## 3 Aug 2026 — the intake kind, made unmissable

*"Be very dramatic when we select one of the four boxes… I need to make sure that
the person understands that they selected that one."*

Right, and for a concrete reason: every question below that choice means
something different depending on it, and **a batch logged as the wrong kind is
wrong for good**. A quiet outline on one small tile was not carrying that weight.

Four things now change at once:

- the **whole form** takes the kind's colour, not just the card
- a **rail down the left edge** in the same colour, so the choice is still
  visible once the cards have scrolled off
- the chosen card **lifts** — scaled and shadowed — while the other three fade
  back to 60%
- the panel **flashes** on every change, because the panel is re-keyed on the
  kind, so it replays even if you looked away as you clicked

`prefers-reduced-motion` gets the colour change alone, which carries the same
information without the movement.

The footer line grew from a whisper to `Logging Existing stock` at full size.

---

## 3 Aug 2026 — the camera would not focus

*"Workers are saying they've been spending more time trying to scan an item than
cleaning… their cameras don't focus. Usually the issue is on Android."*

The cause was one line. The scanner called
`decodeFromVideoDevice(undefined, video, cb)` — **no constraints at all**, so the
phone chose for itself. On Android that routinely means 640x480 with **fixed
focus**: a sticker at arm's length never comes in, and no amount of waiting helps.

**Asked for properly now.** High resolution so a small sticker survives being
sampled, and continuous autofocus in the `advanced` block — where phones ignore
keys they do not recognise rather than failing, which is why the same request is
safe on both platforms.

**Tap anywhere to focus.** Continuous autofocus hunts the middle of the frame,
and a sticker on the corner of a machine often is not there. Android gets a real
point of interest; iPhone gets the mode bounced, which is enough to shake it off
a wrong lock. The whole picture is the tap target — someone holding a machine in
one hand should not have to hit a small control — and a ring lands where they
tapped so a tap that did nothing looks different from a tap that missed.

**A torch**, shown only where the phone reports one. A warehouse is not a photo
studio and half these failures are a dark sticker, not a soft one.

**A guide box** in the centre, because autofocus hunts the middle and saying
where the middle is saves the hunting.

### The iPhone half

Asking for "the back camera" on a recent iPhone can hand you the **ultra-wide**,
which physically cannot focus on something held at arm's length — it is built for
landscapes, and a sticker inside its minimum focus distance stays soft however
long you wait. iOS labels its lenses, so the plain back camera is now asked for
by name and anything ultra-wide, telephoto or depth is skipped.

Labels are only readable once camera permission has been granted, so the first
ever scan falls back to a plain `facingMode` request and every scan after that
gets the right lens. `autoPlay` was also added alongside `playsInline`, which iOS
wants before it will start a stream without a tap.

---

## 3 Aug 2026 — Android still would not focus: the lens filter was backwards

*"It's still not working on the Android… it just seems out of focus when you get
close to it. So I guess the camera switching is not working."*

He was right about the camera switching, and the bug was mine from an hour
earlier. The filter that was meant to skip the ultra-wide read:

```
/ultra|wide|tele|depth|truedepth/i
```

**On Android the main camera is usually labelled "wide"** — as opposed to "ultra
wide". So that pattern threw away the one lens that focuses close, then fell
through to whatever was first in the list, which is frequently the ultra-wide.
It was selecting exactly the wrong camera, with confidence. Now only
`ultra wide`, `telephoto`, `depth`, `monochrome` and `infrared` are skipped.

**Zoom is the real cure and was missing.** Every lens has a minimum focus
distance; getting nearer than it *guarantees* blur, which is precisely the
"blurry when you get close" being reported. A zoom slider lets the code fill the
frame from further back — inside the lens's happy range instead of under its
nose. Shown only where the phone reports the capability.

**And a lens switcher, because automatic selection reads labels and labels are
inconsistent between makers.** Rather than keep guessing better, the worker can
cycle to the next rear camera with one button, and the choice is remembered on
that phone. A control beats a guess.

---

## 3 Aug 2026 — the lens switcher could strand the scanner

*"I clicked switch camera and it read the QR code fine, but then I clicked switch
camera again and then it broke… there was no way to get out of it except for
reloading the page."*

Three faults, and the third is the one that made it unrecoverable.

**The camera was never actually released.** `controls.stop()` left the old track
live and the video element still holding the stream, so the request for the next
lens hit a camera Android considered busy and threw. Every track is now stopped
by hand and the element detached, which is what frees the hardware.

**400ms instead of 60.** The next request was arriving while the old lens was
still shutting down.

**And the retry could never succeed.** On failure the scanner showed its
permission prompt — but pressing it re-ran the same request for the same named
device, which was still dead, forever. It looked like a permission problem and
was not, which is why allowing the camera changed nothing.

Now a failure falls back to a plain "any rear camera" request before showing any
error, and the remembered lens is forgotten on the way out. A bad lens choice can
strand the scanner for one frame at most, and the phone that gets stuck is the
one that reloads itself.

---

## 3 Aug 2026 — a technician stuck on his own front camera

*"Domingo just said that it switched to his front facing camera, and he couldn't
switch it off. So make sure there's a switch button on every single one."*

Two faults, and together they built a trap.

**The switch list held rear cameras only.** So on an iPhone reporting a single
rear lens the button did not render at all — which is why iPhone showed zoom and
no switcher. It now lists **every** camera, front ones included. Automatic
selection still prefers a rear lens; the button only has to be able to *reach*
every camera, or it cannot rescue anybody.

**And the fallback path never built the list.** When a named lens fails the
scanner retries with `facingMode: { ideal: "environment" }` — `ideal` is a hint,
not a rule, so a phone is free to hand back the front camera. That retry started
a stream and skipped the enumeration, leaving the switch list empty. Wrong camera,
no button, no way out. Exactly what Domingo hit.

The camera list is now rebuilt after **every** successful start, including the
fallback. Labels only become readable once permission is granted, so doing it
after the stream is live is also when it works best.

**And it says so.** If the active track reports `facingMode: user` — or the label
looks like a front camera — a red banner reads *"This is the front camera — press
🔄 to switch"*. He sat there not knowing why nothing would scan; the software
knew and did not mention it.

The button now shows which camera is in use (`2/4`), and the controls sit outside
every role and station check, so every technician has them.

---

## 3 Aug 2026 — the button in the corner was flipping iPhones to the front camera

*"It's the button on the bottom right… that's what makes it flip cameras on
iPhone."*

He found it. There was a **second camera overlay** further down the file that I
had not seen when adding the new controls — a duplicate focus box, and a "stop
camera" button in the bottom-right corner.

Pressing it stopped the stream. Starting again re-ran lens selection **from
scratch**, and if the remembered lens no longer resolved, the retry fell through
to `facingMode: { ideal: "environment" }` — `ideal` being a hint, not a rule, so
the phone was free to answer with the front camera. Stop, start, front camera.

There is no reason to stop the camera by hand on a scanning page, so the button
is gone and the trap with it. The duplicate focus box went too; the guide box
added earlier already does that job.

**Two things make a restart safe now**, because "change station" still stops the
camera legitimately:

- The lens that **actually worked** is remembered, not the one that was asked
  for, so a restart reuses a camera proven a moment earlier.
- If it lands on a front camera anyway, it climbs off by itself — **once**. If
  the next one is also front-facing the red banner and the switch button take
  over, rather than the app cycling forever.

---

## 3 Aug 2026 — a cleaner can mark a tested machine new in box

*"Sometimes Domingo skims through it and decides that it's new and gives it to
the cleaners. So the cleaner should be able to mark as new."*

Marking new-in-box was allowed from `UNPROCESSED` only. That assumed the cleaner
is always the first person to look properly — but the tester sometimes passes a
sealed machine straight through as repaired without opening it, and the cleaner is
the one who notices it was never used. Refusing them then left no way to correct
it without an admin, for a mistake the cleaner had just caught.

Now allowed from **UNPROCESSED or REPAIRED**. Still cleaners only, and still
never from CLEANED, NEW, FULFILLED or TRASH: those are either already there or
already gone, and reopening them would be rewriting history rather than
classifying a machine.

The `UPDATE` is guarded on the state that was actually read rather than a
hardcoded `UNPROCESSED`, so two people scanning the same machine at once still
cannot both win, and the audit log records the real from-state instead of
claiming everything came from unprocessed.

**Verified by scanning** (`LESSONS.md` #11), sandbox, `.env.local` hidden:

```
cleaner, REPAIRED    -> NEW   cond=NEW   MOVED      <- the new case
cleaner, UNPROCESSED -> NEW   cond=NEW   MOVED      <- still works
cleaner, CLEANED     -> refused, MARK_NEW_BAD
cleaner, FULFILLED   -> refused, MARK_NEW_BAD
tester,  REPAIRED    -> refused, MARK_NEW_BAD
audit log records REPAIRED->NEW and UNPROCESSED->NEW, rejections accepted=0
```

---

## 3 Aug 2026 — shipments, built

A truck is bought in one go, so it has to be judged in one go. The inventory page
cannot tell you which machines arrived together, which is why *"that's how we're
gonna determine if this business makes sense at all"* had no page to live on.

**`/admin/shipments`** — one row per truck: paid, machines, earned, still here,
and **standing** (earned + still here − paid) in green or red, with the total
across every truck at the top.

**`/admin/shipments/[id]`** — standing first, then what it cost (expense lines
with their invoices, and a form to add another: the machines, the freight and the
duty are separate money), then every model that came off it with what it earned
and what is left.

**A truck with no cost entered says so**, in amber, on its own page — because a
load with no cost recorded shows pure profit and would otherwise read as the best
truck you ever bought.

**Admin only, three deep:** the nav item is hidden, both routes call
`requireAdmin`, and the intake action rejects `kind='shipment'` from a non-admin.
That last one *rejects* rather than downgrading — silently filing someone's truck
as "existing stock" would lose the tag the whole view rests on.

**Verified against production, read-only.** Both queries run exactly as written.
The cost path was exercised inside a transaction and rolled back: two lines on
one truck summed to $10,200, untagging left the expenses on the books with the
truck's cost back at $0, and production finished with the 0 shipments and 0
expenses it started with.

That probe caught a real defect — `expenses.entered_by` is NOT NULL and the
action was passing `null`, so the first cost anyone entered would have failed.
It records who added it now.

---

## 3 Aug 2026 — shipments, where they belong

*"I want it to be separate, a separate tab in the inventory, as this is a core
feature of the business… we should be able to create a truck without adding any
inventory."*

**It is an Inventory tab now, not a top-level nav item.** A truck *is* inventory —
the whole question is what came in on it and what left — so it sits beside Stock
and Intake rather than competing with them from the header. Managers see two tabs;
admins see three.

**A truck can exist with nothing on it.** Creating one used to require logging
machines through Intake, which had the order backwards: a truck is booked and paid
for long before anyone stands at a bench unloading it, and the cost could not be
recorded until the unloading finished. "Start a truck" now makes an empty one and
opens it, ready for its invoice.

**The invoice rides on the cost form.** A truck's paperwork is the proof of its
cost, so entering the number in one place and attaching the document in another
would be two screens for one fact. Same 25MB limit, same PDF-or-photo rule, same
Supabase bucket, and the file is removed if the rows fail rather than left
unreachable.

**And it shows where the work is stuck.** Unprocessed / tested / cleaned / new in
box, for the machines still unsold. A truck can look poor purely because nobody
has cleaned it yet, and that is a completely different problem from a truck that
was a bad buy — the standing figure alone cannot tell them apart.

Verified against production inside a rolled-back transaction: an empty truck
creates cleanly and every standing query returns zeros rather than failing on it.
Production finished with the 0 shipments it started with.

---

## 3 Aug 2026 — the truck page becomes the truck

*"This is replacing that, so you should remove that… I should be able to add
machines to this shipment. There's no option for it currently."*

Right, and the half-built version was worse than either whole: a truck was
described on Intake and judged on its own page, so **neither page was the truck**.

**The Shipment card is gone from Intake.** Three cards now — existing stock,
delivery, returns. The truck picker went with it.

**Machines are added on the truck's own page.** Same search-and-add, same
condition picker, and it goes straight to the sticker sheet like any other batch.
A second load onto the same truck becomes "Shipment 1 · load 2" by itself.

**The cost is one number in the corner.** It was a full expense sheet — a
description, a category from equipment / shipping / payroll / supplies, a date, a
table of lines. That asked the owner to do accounting on a warehouse floor for a
distinction nothing downstream reads. A truck is bought for a number: one amount,
one file, in a small box top-right. Once saved it collapses to the figure and a
**View invoice** link into the Finance invoices viewer.

It is still an ordinary expense with a `shipment_id` — it counts on Finance like
any other, and the truck page is a viewer for it. The rule from `AGENTS.md`
holds; only the screen got smaller.

**Verified in the sandbox:** two loads onto one truck named themselves
`Shipment 1` and `Shipment 1 · load 2`, 8 machines all UNPROCESSED and
REFURBISHED, serials issued and ready to print.

---

## 3 Aug 2026 — a truck's invoice is several sheets

*"The invoice should be able to hold multiple papers… I should be able to upload
multiple papers without anything breaking."*

A truck's paperwork is rarely one page — a bill of lading, a packing list, a
customs form — and they do not all arrive together.

**The file picker takes many**, and every page attaches to the same expense.
**And pages can be added later** without re-entering the price or creating a
second cost: once a truck has a cost, the corner shows *"View 3 pages"* and an
Add-pages box beneath it that touches no money at all.

**Validated before anything uploads**, so a bad page cannot half-upload — the
whole set is checked for size and type first, and the name of the offending file
is said back rather than a generic refusal.

**All or nothing on the way in.** If page four fails, the three already in the
bucket are deleted; if the database rows fail afterwards, every uploaded page is
deleted. A half-finished invoice never leaves files nobody can reach.

Verified against the guards as written: three PDFs accepted, mixed PDF and photos
accepted, an oversized page refused by name, a spreadsheet refused by name, empty
slots ignored.

---

## 3 Aug 2026 — closing a truck

*"Once it's done being QR coded, there should be a way to close the shipment.
From then on, it's just a visual explanation."*

**Closed means counted in, not sold and not cleaned.** A closed truck takes no
more machines and its paperwork is settled — there is no honest reason to alter
either once the load has been counted. What keeps moving is the standing: the
machines go on selling and the earned/projected split goes on changing, which is
the entire point of the page.

`SCHEMA_VERSION` 38 adds `shipments.closed_at` and `closed_by`, nullable, so
every existing truck is open.

**The screen hides the controls and the server refuses them.** Add-machines,
add-cost, add-pages and clear-cost all check `closed_at` first, because a hidden
control is not a rule.

**Reopening is offered.** Closing a truck early is an ordinary mistake, and being
stuck with a load missing half its machines is worse than the risk of letting it
be reopened. Who closed it and when is recorded either way.

Verified in the sandbox against the guard as written: open → allowed, closed →
refused, `closed_at` and `closed_by` both recorded, reopened → allowed again.

---

## 3 Aug 2026 — saving a two-page invoice crashed the page

*"I just clicked save after uploading two invoices, and the page crashed."*

**The cleanup could throw out of the `catch` block.** When a save failed the
action deleted whatever had already reached the bucket — but with
`Promise.all(paths.map(deleteOrphan))`, a rejected delete escapes the catch as an
unhandled error and 500s the whole action. "The invoice did not save" became a
crashed page, and it needed two files to show up because one file rarely leaves
anything behind to clean.

`forget()` swallows per-file failures now. A file left in the bucket is a
tidy-up problem; a crashed page is not.

**And the widget closes once saved**, which the owner asked for and which happens
to remove the two most fragile controls: a truck is bought for a number and its
paperwork proves that number, so once both are in there is nothing honest left to
edit. It collapses to the figure and *"View 2 pages"*. Getting it wrong is rare
enough to be worth reopening the truck rather than leaving an edit box on screen
forever.

---

## 3 Aug 2026 — the invoice crash was never in our code

*"It's still crashing when I click save on the invoices."*

It was. Everything I had looked at was fine:

- the storage bucket — a probe upload to `invoices/` returned **200**
- the database insert — the exact statement ran and committed in a transaction
- the action's error handling — including the cleanup fix from earlier, which was
  a real bug but not this one

**None of it ever ran.** Server actions cap the request body at **1MB** by
default, and every upload form in this app promises 25MB. A scanned invoice is
larger than 1MB, so the framework rejected the request before a line of our code
executed — which is why there was no validation message and no failed-save
redirect. Just a crashed page.

`next.config.ts` now sets `experimental.serverActions.bodySizeLimit: "30mb"`.
Thirty rather than twenty-five because the limit counts the raw HTTP body, so
multipart boundaries and field metadata ride on top of the files themselves.

This fixes the finance expense form too, which had exactly the same gap and would
have failed on any invoice worth scanning.

`LESSONS.md` #21: **an error with no error means the request never reached the
handler** — stop reading the handler and go up a layer.

---

## 3 Aug 2026 — tracking was accepted everywhere except the database

The owner found the return tracking number for one of the Theraguns and asked for
it to be attached. It resolved perfectly against Amazon — same item, same
model — and then the insert failed:

```
violates check constraint "unit_return_ref_ref_type_check"
```

`tracking` was added to the type, the parser, the lookup and the placeholder. The
**CHECK constraint was never widened**, so it still read `('order','rma')`. Every
part of the feature was verified except the one that writes, which means the
tracking option shipped broken and would have failed the first time anyone at the
bench used it.

This is `LESSONS.md` #18 — *verify the query you are shipping, not one like it* —
happening again one day after it was written. The parsing was tested, the lookup
was tested against production, and the insert was never once executed.

`SCHEMA_VERSION` 39 widens it. The Theragun is linked:

```
S160-G3PRO-0001-ZDVY  tracking 1ZY228K59075890964
  -> order 112-2130052-4436229 · CR-UNWANTED_ITEM · $261.61 refunded
```

Two of six returns now carry a reference.

---

## 3 Aug 2026 — the invoice never reached the server, and could not

Two wrong answers before the right one.

First I blamed the cleanup, which really could throw out of a `catch` and 500 an
action — a genuine bug, and not this one. Then the 1MB server-action body limit,
which was also genuinely wrong and also not enough. **Above both is Vercel's own
ceiling: a serverless request body is capped at 4.5MB, and that is the platform's
limit — `serverActions.bodySizeLimit` cannot lift it.**

A phone photo of an invoice is routinely 3–8MB. Two pages were over the limit
before a line of our code ran, which is exactly why saving "just crashed" with no
message: the request never arrived, so nothing of ours could report anything.

**The files no longer touch the server.** The browser asks for a one-shot signed
URL per page, uploads straight to Supabase, and sends the server only the paths.
The request stays a few hundred bytes however heavy the invoice is, the bucket
stays private, and the secret key never leaves the server.

Verified against production storage: signing returned 200 and a direct `PUT` with
the token returned 200 with the object key.

The lesson from #21 stands but was not followed far enough — *find the ceiling
every layer imposes*. I found the framework's and stopped, when there was a lower
one underneath it.

---

## 3 Aug 2026 — a two-page invoice read as twice the money

*"It says five thousand one hundred thirty five and five thousand one hundred
thirty five. There is only one invoice. The second one is a packing slip."*

**The money was never wrong.** One expense, $5,135, exactly as the Shipments list
showed. The invoices *page* was the liar: `listInvoices` returns one row per
**file**, and each row carried the parent expense's full amount — so filing a
packing slip behind a bill made the invoice read as $10,270, and the page total
inflated with it.

The amount belongs to the invoice, not to each scanned sheet. Pages are numbered
now (`ROW_NUMBER() OVER (PARTITION BY e.id)`), the amount, category and date show
only on the first, later sheets read *"page 2 of 2"*, and the total sums per
invoice rather than per file.

Before $10,270 · after $5,135, against the real rows.

Also renamed the expense: it said *"Shipment 1 — what the truck cost"*, which is
invented copy on a screen that only ever needs the truck's name. It is now
`Shipment 1`, in the database and for every truck logged from here.

---

## 3 Aug 2026 — the labelling kiosk

*"We have close to six thousand units we need to put a QR code on. I want it to
be as fast as fucking possible."*

At that volume every extra click is six thousand clicks and every extra page load
is six thousand page loads, so both flows finish in **one** round trip and open
the sticker sheet themselves.

**The scanner is a keyboard.** A USB barcode reader types the code and presses
Enter — so Enter *is* the action: scan a return label and it logs the machine as
unprocessed and prints, hands never leaving the scanner. **New in box** sits
beside it as one press, because the condition and the command are the same
decision and splitting them would be two actions where one will do.

The model stays selected between scans; only the barcode box clears and takes
focus back. A hundred returns of one model is a hundred scans and nothing else.

**Existing stock** needs no scanner at all: model, quantity, Enter.

The sheet opens in a **new tab** so the kiosk keeps its state — the next machine
is scanned while the last one prints.

Verified in the sandbox: three consecutive returns of one model produced
UNPROCESSED/REFURBISHED, NEW/NEW, UNPROCESSED/REFURBISHED, each with
`returned_at` stamped and its own batch; existing stock produced 40 serials in
one batch.

**Not built yet, and recorded in `ROADMAP.md`:** the kiosk as its own account
with its own sign-in and toggleable capabilities. It borrows an admin login for
now, which is enough to start labelling tomorrow but is not what was asked for.

---

## 3 Aug 2026 — the kiosk is its own account

I built the kiosk screen and then stopped, leaving the account and roles in the
roadmap. That was wrong: the owner asked for the whole thing and there was no
reason to defer it. Finished.

**A kiosk is a station, not a person.** `kiosks` (v40) holds a name, a short
sign-in code and comma-separated capabilities. `sources.kiosk_id` records which
station made a batch, so a run is attributed to *the returns bench* rather than
to whoever happened to log the PC in.

**It signs in at `/kiosk`**, outside `/admin`, and never sees the admin
navigation. The session lasts a year — a station should not be logged out because
a weekend went by.

**Capabilities are toggled at `/admin/kiosks`** and re-read on every action, so
taking Returns away from a station takes effect on its next press rather than at
its next restart. A hidden button is not a rule.

**The code is not a password and is not treated as one.** It is six unambiguous
characters typed on a shared warehouse keyboard. What protects the business is
the ceiling: a kiosk reaches no money, no staff records and no scanner, cannot
move a machine, and its print page will only render a batch that same station
created.

**Three return grades**, on the owner's correction: unprocessed on Enter (the
scanner presses it itself), **used** — CLEANED, ready to sell — and new in box.
Used is the one that saves the work: a machine that came back working and clean
needs neither testing nor cleaning, and without that button it walks the whole
cycle again for nothing.

Verified in the sandbox: a returns-only station reports `existing? false` while a
full one reports true; a code typed as `" ab3k7m "` normalises to `AB3K7M`; the
three buttons produce UNPROCESSED/REFURBISHED, CLEANED/REFURBISHED and NEW/NEW,
each with `returned_at` stamped; and every batch carries the station that made it.

---

## 3 Aug 2026 — the kiosk code was a bad idea

*"Can I just create a kiosk the same way I can create an employee, a username and
a password? You tell me. Do you think it's more optimal, this whole six digit
code bullshit?"*

No, and the reasoning behind it does not hold. I justified a six-character code
with *"it is typed on a shared warehouse keyboard"* — which is worthless, because
it is typed **once a year**. A password typed once a year is no harder than a
code typed once a year, it is stronger, and it means one way to sign in to this
system rather than two.

`SCHEMA_VERSION` 41: `kiosks.username` and `password_hash`, bcrypt, through the
same `hashPassword`/`verifyPassword` the staff login uses. Any kiosk created
before this keeps its old code as a username so none is stranded, and the admin
can rename it.

The admin page creates a station with a name, a username and a password, and can
set a new password later. The ceiling is unchanged and is still the real
protection: a kiosk reaches no money, no staff records and no scanner, cannot
move a machine, and its print page renders only a batch that same station made.

Verified in the sandbox: correct credentials sign in; `"  ReturnsBench "` matches
`returnsbench`; a wrong password and an unknown username are refused; the
password is stored bcrypt-hashed; and switching a station off refuses it on the
next attempt.

---

## 3 Aug 2026 — stations belong with people

*"Why do I have to go to admin slash kiosks? Why can't I just access it the same
way I would add an employee?"*

No reason. A station is an account, exactly as a person is, and it was sitting on
a URL you had to be told about — which is not somewhere anybody finds anything.

**Team** now has two tabs, **People** and **Stations**, on both pages, and the
Team item in the navigation stays lit on either. Adding a station is the same
gesture as adding an employee: a name, a username, a password.

---

## 3 Aug 2026 — the save worked; it just never said so

*"It seems the save button doesn't work when I tick truck stock. Unless it does
work, I don't even know, to be honest."*

It worked. `capabilities` on his station reads `returns,existing,shipment` in
production — the tick was saved the first time.

The problem was that saving redirected to the same page with the boxes already
ticked exactly as he had just ticked them, so **a successful save and a dead
button looked identical**. Assuming the button was broken was the reasonable
reading.

It now says what it did: *"Saved — this station can do: Returns, Existing stock,
Truck stock."* Setting a password confirms too, and the button reads *"Save what
this station may do"* rather than a bare "Save".

A form whose success looks the same as its failure is a broken form, whatever the
database says.

---

## 3 Aug 2026 — one login, not two

*"There's no point in having slash kiosk, it's a regular login like any other
login."*

Correct, and it explains why signing in had been failing: he was at `/login`,
which knew nothing about stations, while the station form sat on a page he had no
reason to visit. A second door for no reason.

**`/login` signs stations in now.** Same page, same form, same habit — the
credential decides where you land, not which page you start from. A person goes
to `/admin` or `/scan`; a station goes to `/kiosk`.

The station lookup runs **only after** the staff lookup fails, so a person's
login is never slowed or altered by it. Both share the same failure counter, so a
station's password cannot be guessed any faster than a person's.

`/kiosk` no longer has a login form at all. Arriving without a session — cookie
gone, or the station switched off — sends you back to the same door.

Verified in the sandbox: a person lands on `/admin`, `qrmonster` and `QRMonster`
both land on `/kiosk`, wrong passwords and unknown usernames are refused
identically, and a station switched off is refused like any bad login.

---

## 4 Aug 2026 — the label already knows which machine it is

*"There's no need to type the machine name. If you scan the tracking number, it
should automatically pull the data and auto-select the item."*

Right, and the old order was backwards: it asked the bench for a fact the barcode
already carries, six thousand times over.

Amazon states the **ASIN** on every return, and `platform_map` turns an ASIN into
one of our models. Checked before relying on it: **1,538 of 1,548 returns with a
tracking number — 99.4% — resolve to a model we carry.**

So the returns flow is now: **scan → the machine, the reason and the refund
appear → pick the condition → printed.** No model to choose. The condition is the
only thing left for a person to decide, because it is the one thing the label
cannot say.

The box clears itself after each print, so the next one is just another scan.

**The whisk is gone.** Batch 165, "Returns — Aeroccino 3 replacement whisk", one
unit, a test print — deleted with its unit, exported first. Nothing else touched:
139 sources and 1,908 units remain.

**Batches now name the station that made them**, with a "station" tag beside it,
rather than crediting a person who may have been nowhere near the PC.

One more backtick inside a SQL template literal — `LESSONS.md` #13, third time.
It ends the string and the file stops parsing.

---

## 4 Aug 2026 — a label can only be spent once

*"I just entered the test RMA number and it did success. We cannot have multiple
of the same things printed."*

Right, and nothing stopped it. There was a unique index making sure one *machine*
carries one live reference — a different sentence entirely, which never asked
whether that *reference* had already been used.

**Checked before anything is created**, at the scan and again at the press,
because those are two requests and a label could be spent in between. Refusing
after the unit exists would leave stock in the system for a box already counted.

**Not a flat "once".** Amazon says how many return lines a reference covers, and
an order id covers two or three on 3.8% of orders. The allowance is the number of
lines it actually names — so a genuine two-item return still works and a
double-scan still does not. A guard that stops legitimate work gets switched off.

The refusal names the machines already holding it, so the bench can go and look
rather than guess.

Verified in the sandbox:

```
single-line label   1st -> printed (1/1)     2nd -> REFUSED, names the serial
two-line order      1st -> printed (1/2)     2nd -> printed (2/2)
                    3rd -> REFUSED, names both
units created: 3 — the refusals made none
```

The same rule now applies on the intake form, because the same mistake is
possible there.

---

## 4 Aug 2026 — I deleted the model search making returns scan-first

*"I just clicked on existing stock and truck stock, and they both have nothing
that comes up."*

Mine, and a bad one. Rewriting the returns branch to be scan-first meant
replacing a region of the file, and the replacement swallowed the **model search**
along with it. The comment above it survived, which is why it read as intact.

Everything in the stock modes is gated on having chosen a model, and there was no
longer any way to choose one — so Existing stock and Truck stock rendered a mode
picker and nothing else.

Restored, and this time each mode was checked for the controls it needs rather
than trusting the diff:

```
returns   scan box · three condition buttons     ok
stock     model search · quantity · generate     ok
shipment  truck picker                           ok
```

A replacement that spans a region has to be verified by what the region now
*contains*, not by whether it compiles. This compiled perfectly and did nothing.

---

## 4 Aug 2026 — the kiosk prints 2 × 1 by default

The station was printing a three-across cut-out grid, which is not the stock in
the Zebra. It now uses the **same `label-2x1` markup and the same
`@page { size: 2in 1in }`** as the admin print page — shared classes, so the two
cannot drift into printing different labels for the same warehouse.

**By default, with nothing to choose.** The admin page offers sheet or roll and
defaults to sheet, which is right for a desk. A labelling station should not ask
a question whose answer is always the same: the roll is what is loaded, so the
roll is what it prints.

The print margins are zeroed the same way, because the browser's own padding
prints as a quarter-inch lead-in that pushes the first label across two physical
stickers.

On the printer itself the driver's stock size still has to be set once to
2.00 × 1.00 in, and the print dialog wants scale 100% and margins: none. That
part is on the PC, not in the app, and the page says so on screen.

---

## 4 Aug 2026 — the kiosk opens on stock, and the button says what it does

*"Does refurbished do unprocessed? If so, please rename it so it's very clear."*

It does, and it now says so.

`REFURBISHED` is the **condition** stored on the unit; what the operator is
actually choosing is where the machine *starts*, and REFURBISHED starts it at
UNPROCESSED. "Refurbished" was true about a column nobody at the bench reads.
The button says **Unprocessed** now — the same word the returns buttons use, so
one vocabulary across the whole station.

Nothing about the data changed: the unit is still stored as REFURBISHED /
UNPROCESSED, verified by creating one of each.

**And it opens on Existing stock**, which is the bulk of the work — six thousand
machines to label against a handful of returns a day. It falls back to whatever
the station actually holds if that capability has been taken away.

---

## 4 Aug 2026 — a mixed pallet is one batch

*"A lot of pallets are mixed. I would like to add multiple different models and
multiple quantities of each, and then print one batch with all those."*

It forced one model per batch, so a mixed pallet meant a print run per model and
a stack of sheets for one pallet.

**Add a model, then another, then print.** The quantity box has *Add to batch*
beside it; each addition drops onto a list and clears the picker for the next
one. The same model twice adds up rather than making a second line. Nothing
prints until the whole pallet is on the list, and then it is one batch on one
sheet.

Verified in the sandbox — three models, one batch, one truck:

```
Shipment 1 — 3 models, 20 machines
   CAM51025MB    5
   EC885M        3
   ECP3220      12
   tagged to: Shipment 1 — 20 machines
```

### And the truck was invisible

*"It doesn't show which shipment it's going to."*

The truck picker was gated behind having chosen a model, so a whole pallet could
be loaded without ever being told where it was going. It sits at the top of the
mode now, before anything else, reading **"Labelling for Shipment 1"** — and the
print button says it again: *"Print 20 labels for Shipment 1"*.

The tag itself was verified rather than assumed: the batch carries `shipment_id`,
and querying from the truck's side returns all 20 machines. If no truck is open
the mode says so instead of silently labelling nothing to anything.

---

## 4 Aug 2026 — partners can see the trucks, and the tag holds

*"Make sure the partner is able to see the trucks… and double check that the
truck QR codes have a separate tag that tags them to the truck they're on."*

**Partners read shipments now.** A truck is the clearest statement this system
makes about whether the business works — what a load cost against what it earned
— so a partner should see it.

Reading and writing are separate questions with separate answers: the pages call
`requireShipmentView` (admin or partner), while **every mutating action still
calls `requireAdmin`**. A partner sees no "Start a truck", no cost box, no add-
machines panel and no close button, and the server would refuse them anyway. A
manager sees no Shipments tab at all, and never a door they cannot open.

### The tag, checked in both directions

Not asserted — traced. From the truck down, every machine on Shipment 1:

```
batch 169  "5 models, 10 machines"  station 1   10 machines
batch 170  "La Specialista Touch x1"            1
batch 171  "2 models, 3 machines"               1   (two TrueBrew deleted)
total on trucks: 12
```

And from a machine back up: any serial names its truck. **Zero shipment-kind
batches are missing their tag.** The standing the page computes agrees: 12
machines, 12 unprocessed, 0 sold.

The tag lives on the batch (`sources.shipment_id`), not on the unit — so a
machine belongs to a truck because the batch it came in on does, which is one
row to be right rather than one per machine.

---

## 4 Aug 2026 — a return can be scrapped, and the two facts stay apart

*"If they come back defective and I test them and they look defective, I should
be able to mark them as trash."* And then, importantly: *"the return reason is
irrelevant to whether it's in trash or not. The processor has to mark it as
trash. Those are separate things."*

**A fourth button on returns: Trash.** The label still prints and the machine is
still counted as a return — the refund went out either way, and a machine that
cannot be resold is exactly what the returns figures need to show. It simply
never enters the work queue.

**Where it goes is decided by the model, not the person holding it** — the same
rule the scanner uses, so a return scrapped at the bench lands in the same pile
as one scrapped at the tester's station:

```
Aeroccino 3      -> TRASH  disposition=trash      (thrown out)
Magnifica Evo    -> TRASH  disposition=salvage    (sold for parts)
Specialista Opera-> TRASH  disposition=warranty   (warranty claim)
```

### And the returns page keeps them separate

The customer's reason comes from Amazon and is **theirs**. The scrapping is the
processor's verdict **at the bench**. A box can arrive marked "defective" and
work perfectly, or marked "didn't want it" and be dead.

So the new *Scrapped on arrival* card has two columns — **what the customer
said** and **what we did with it** — and neither is inferred from the other.
Showing one as though it explained the other would quietly turn a claim into a
finding. A machine with no return ID simply has no customer reason, which is
honest rather than a gap to fill.

---

## 4 Aug 2026 — the station remembers what it printed

A sheet jams, a label peels, somebody closes the tab — and the run was gone,
because the only link to it was the tab that opened when it printed.

Each mode now ends with **what this station has printed for that mode**. Today is
expanded, because that is what gets reprinted; everything older is one click
away rather than absent. It refreshes itself after every print, so the batch you
just made is at the top without reloading anything.

Only this station's own batches, for the same reason its print page is limited
that way: a kiosk is signed in all day on a shared PC and must not be a key to
the whole warehouse. Verified against production — the station sees its own 4
existing, 1 returns and 4 shipment batches, and **141 batches made by people or
other stations are not shown**.

### And the two corrections the owner asked for

The 32 TrueBrew logged as existing stock were off Shipment 1: the batch is
retagged and renamed, and all 32 origin rows read `SHIPMENT -> UNPROCESSED`.
Truck 1 holds 44 machines.

The Aeroccino return was found broken. It reads:

```
RETURNS     -> UNPROCESSED   by returns/existing inventory (station)
UNPROCESSED -> TRASH         by returns/existing inventory (station)
```

## 4 Aug 2026 — Scrapping a return says why, and a station is an actor

The kiosk could mark a return as trash but never asked why, so the one machine
it had scrapped sat in Losses as an unexplained write-off. It now asks — the
full active reason list, de-duplicated by label — and refuses to create anything
until a reason is given, the same "no reason, no trash" rule every other station
has always been held to. The reason is written onto the origin scan itself: the
row that puts the machine in TRASH is the row that says why, rather than a
second row explaining the first.

**Not the visible-to-a-person list.** The first attempt selected reasons aimed
at nobody in particular, on the reasoning that a station is nobody in
particular. That returned one reason out of four — "Broken beyond repair" is
pinned to five named cleaners, so it read as restricted. Filtering by visibility
would have quietly removed the reason the bench needs most. LESSONS #24.

**And a station is functionally an employee.** Chasing "it should say by the
kiosk everywhere" turned up the scan log joining `employees` with an inner join.
Every scan the kiosk had ever made — 129, its whole history — was missing from
the page whose entire job is who did what. Correct until v42 made
`employee_id` nullable, and silent from that moment. Now a LEFT JOIN naming
either actor, stations in the filter dropdown alongside people, tagged
*station*. LESSONS #23.

The Returns page gained a third column, so the customer's claim and the bench's
finding sit side by side without either standing in for the other.

## 4 Aug 2026 — QR coding as a metric, and the dashboard's own blind spot

Labels per hour, on the dashboard beside the three paces, broken down per
station. It counts origin scans — one row per sticker — which is why the count
equals the number of machines exactly.

**Measured per day and summed.** The first version took first-sticker to
last-sticker across whatever range was selected, which is right for one day and
badly wrong for a week: 169 hours of wall clock, mostly overnight, reporting 6
an hour for a bench doing 77. LESSONS #25.

Building it surfaced the same inner join as the scan log, this time in
`scansInRange` — the function feeding the entire dashboard. Every machine the
kiosk checked in was missing from "New checked in" and "Pulled from stock",
silently, since v42 made `employee_id` nullable. Fixed to a LEFT JOIN; the
per-person figures already skipped non-workers, so a station stays off the
leaderboard where it belongs while its work now counts in the totals.

`Scan` in `types.ts` had never been updated for v42 either — it still declared
`employee_id: number` and no `kiosk_id`. That is what let the joins look
correct: the type said the actor was always a person. Corrected at the root, and
the three places that genuinely need a person now say so.

## 4 Aug 2026 — The parts pile retired, and one stop per worker

Two changes to the scanner, both from the floor rather than from the code.

**"I will use for parts" is gone.** The owner's reasoning: a technician strips
the parts he wants and throws the shell out either way, so a separate pile was a
distinction nobody acted on. The reason now says why a machine is dead; the
**model** says where it goes. The reason row was retired rather than deleted so
the six machines scrapped under it still read correctly, and all 65 trashed
machines were re-routed by their model — 32 of them had never had a disposition
at all.

**A worker may correct his own stop.** A tester marks a machine tested and then
finds it is scrap; logging both made one decision look like two. Now, while the
machine is still standing where he put it and nobody has touched it since,
scrapping it rewrites that row rather than adding another.

This is the only place a `scans` row is rewritten instead of appended, which is
worth stating plainly because the rest of the system is strictly additive. The
owner asked for it — "the same way they can add, they should be able to change
it" — with the boundary that once the machine reaches the next station the stop
is no longer theirs. Replacing another person's stop is refused, both because it
is their work and because it would quietly remove their per-machine credit.

He also asked that it be watched, which is in ROADMAP with the query: if the
rate is high the cause is not clumsiness but something worth asking about. The
fix in that case is not to remove the ability but to record it — keep the
original row and mark it superseded, as `unit_order_link` does.

## 4 Aug 2026 — A return can come back on the sticker it left with

A machine came back still wearing our QR code. Printing a new one would have
created a second record for one physical machine — stock that does not exist,
while the original stayed sold and the sale never showed as returned.

Building it uncovered that the path was broken anyway: `scan.ts` still wrote to
the `returns` table, dropped in v35, so the employees' scanner threw on every
attempt to book a sold machine back in. Six such scans exist, all from before
the drop. Removed; the facts it wrote live on `units` and in the scan history.

The kiosk now checks our own serials before the carrier formats. It shows the
order the machine was sold against — which it reads rather than creates, because
the link was made the day it sold. Coming back does not reveal the order, it
confirms it, so the link is upgraded and the guess kept beneath it.

Refused when the unit is not FULFILLED: that is a sticker scanned off the shelf.

## 4 Aug 2026 — The return label can supply the order the sale never did

Three things from a bench session, in the order they came up.

**A missing order link was being reported as a fault.** It is not one. If the
machine was never paired to an Amazon order — sold before the QR run, or on a
day with more shipments than orders — the return label carries the answer:
Amazon's returns report holds the order id against the RMA or tracking number,
and the customer returned *that machine* against *that order*. That is stronger
evidence than the matcher's date-and-model inference, so it is written as
`confirmed`, with the order item resolved so the money lands on the right line.
The copy now says what is about to be recorded instead of warning about what is
absent.

**A one-character slip gave a dead end.** `S53-EN127S-0004-3Z6B` is read aloud as
"…zero zero four three z six b" and written as `0043-Z6B`: right characters,
wrong group boundary, and no amount of ignoring dashes will find it. The station
now narrows by batch — the leading `S53` is short and rarely wrong — and offers
the nearest serial within it by edit distance. Offered, never applied: a tie
returns the list, because guessing between two machines is how the wrong one
gets booked in.

## 4 Aug 2026 — Removing a machine is two taps, not three

Slide, open a dropdown, choose, scan. The middle step existed for no reason: the
reason list is short enough to show outright, and a native select costs two
touches to answer one question.

Worse, it left a state where the mode was armed and no reason was chosen.
Scanning there was refused — `TRASH_REASON_REQUIRED`, and the machine was
neither trashed nor advanced, so nothing was ever corrupted, and the logs show
it never actually happened. But it was a scan spent on nothing.

The reasons now appear with the slide, already open. Choosing one is what arms
the mode, so the empty middle state does not exist, and cancelling turns the
mode off instead of leaving it hanging. The server guard stays: the UI is not
the only way in.

## 4 Aug 2026 — The scrap question moved to after the scan

Remove mode asked "why" before the machine was known, so it had to ask blind:
one list covering every machine, chosen before anyone could see which machine it
was. Moving the question after the scan means the list can fit the machine —
which is what makes Domingo's problem cost nothing.

A machine worth money whole now carries a third option, **"I'm taking parts off
it"**, which takes it off the buyer's pallet. It is not a second question and
not a second screen: it is one more button in the same list, shown only where it
can be true. One tap either way, for every worker and every machine.

**Re-classifying.** A machine already pulled can be scanned again and moved
between piles — pallet to parts shelf when the technician decides to strip one
after all. Added beside the original rather than replacing it, because the
machine genuinely moved and both facts were true of their moment. Bounded by the
same station rules, so nobody can revise a decision they could not have made.

Two queries had to change with it: `lossPerSource` and `trashedUnits` joined
every removal row, which would have counted a re-classified machine once per
pile it had ever sat in.

And the five machines Domingo strips are off the buyer's pallet, which now reads
**25** — the number he counted on the floor.

## 4 Aug 2026 — Stations look like people, because that is what they are

The Stations tab dumped a card per kiosk with every control inline, which is
neither a list nor a record. It is now the People tab's shape: a table you scan
down — name, username, role, QR coded today, all time, status — with the
controls moved onto the station's own page, and "+ Add station" at the foot
where "+ Add employee" sits.

The definition is the point, and is now written down in HANDOFF §0b-i: **a
station is a team member that is not a person.** Name, login, role, work
attributed to it in the log. The only difference is that anybody may walk up and
use it, which is why it signs in as itself rather than borrowing an account. It
gets no money, no staff records and no scanner — that ceiling is what makes it
safe to leave signed in all day on a shared PC.

Its capabilities *are* its role, and are shown as such.

## 5 Aug 2026 — Machines that come off the truck already dead

A pallet routinely carries a few visibly broken machines. They had to be logged
as stock and then scrapped at the bench, which is two jobs for a machine nobody
was ever going to touch, and in between they counted as sellable inventory that
did not exist.

Truck stock now has a third button — **Broken** — beside Unprocessed and New in
box. The machines get their labels and are written off in the same motion: the
origin scan itself reads `SHIPMENT → TRASH`, carrying the reason, so there is
one row rather than a false life in stock followed by a correction.

They still count against the truck, which is the whole point: a load is judged
on what arrived, not on what survived, and that is the number that goes back to
the supplier. Where each goes is the model's call, the same rule as everywhere
else — a broken Magnifica is still worth selling for parts.

`StockGrade` is deliberately not a `UnitCondition`. Broken is not a state a
machine is stocked in; it is one that never joins stock.

## 5 Aug 2026 — Machines pulled from stock can be shipped

Magaly scanned a Magnifica that had been set aside for the broken-machine buyer
and was stopped at the door: "it's in the trash". It was not in the trash — it
was sold, as parts, which is a shipment like any other.

A fulfiller may now take a machine straight from TRASH to FULFILLED when its
disposition is `salvage`, `parts` or `warranty`. Plain `trash` is still refused,
because that one really was thrown out and the sticker should not be on anything
leaving the building.

No disclaimer and no extra tap, at the owner's request: it looks and behaves
like an ordinary fulfilment. The machine keeps its disposition afterwards, so
the record still says what kind of sale it was, and it drops out of the loss
figures the moment it ships — those key on state, not on disposition.

Nothing had to change about pricing: the fulfil scan stopped stamping a price on
2 Aug, so a parts sale is not marked at the catalog figure.

## 5 Aug 2026 — Broken on existing stock too

The Broken grade was restricted to truck stock, on the reasoning that a pallet
arrives with dead machines whereas existing stock is already here and gets
scrapped at the bench. In practice a shelf clear-out has the same problem from
the other end: labelling each dead machine into inventory and then scrapping it
one at a time is two jobs for a machine nobody will touch.

Now offered on both. Same behaviour — one row reading EXISTING → TRASH, the
reason attached, the pile decided by the model — and still per line, so marking
one machine on a mixed batch does not write off the rest.

## 5 Aug 2026 — Existing stock can be logged as already cleaned

A shelf of finished machines being labelled after the fact had to be logged as
unprocessed and then scanned through testing and cleaning to reach the state it
was already in — crediting work nobody did that day and putting finished goods
back in the queue.

Existing stock now offers four grades: Unprocessed, Cleaned, New in box, Broken.
Cleaned starts the machine at CLEANED, so it is ready to ship immediately.

Truck stock keeps three. A pallet does not arrive cleaned, and the button there
would only invite a mis-tap putting untested stock into the ready-to-ship pile.
Switching modes drops a grade the new mode does not offer, so it cannot leak.

## 5 Aug 2026 — Verify only is a station, not the absence of one

The admin scanner was read-only because the account had no station. That made
the rule an inference: "verify only" was a side effect nobody had chosen, could
not be seen on the account, and lived in the UI rather than in the scanner.

`verify` is now a station like any other — selectable, assignable, shown on the
record — and `processScan` refuses every move from it with `VERIFY_ONLY`,
server-side, because the phone is not the only way in. The owner's account holds
it. Schema v43 widens the `employees.station` CHECK to allow it; the sandbox
caught that constraint before production did, which is LESSONS #18 earning its
place a third time.

The old rule stays as a fallback: an account with no station still moves
nothing. And an admin holding verify plus a real station keeps the live switch —
holding only verify is the deliberate choice to look and never touch.

## 5 Aug 2026 — The print dialog opens itself

Choosing a condition already sent the worker to the sticker sheet; making them
press Print before the browser's own dialog answered no question. Six thousand
machines is six thousand taps for nothing.

It waits for every image to decode and one further frame to pass before firing.
The QR codes are server-built data URIs so they arrive inside the HTML, but an
img still has to decode before it paints, and the 2in x 1in page rules have to
land — printing mid-layout is how a label ends up across two stickers.

Scoped to the fresh-batch flow, which the kiosk marks with `since`. A reprint
from the history or an admin opening the sheet from a station's page carries no
`since` and waits to be asked: those are people looking, not people printing.

## 5 Aug 2026 — The returns screen says what the machine was sold as

A machine that went out sealed and comes back with the seals intact does not
need reprocessing — a new sticker and it goes back on the shelf. The bench could
not tell, so everything was treated as used.

The lookup now carries `soldNew` and the panel shows it in the corner: "Sold
new" or "Sold used". From `units.condition` when the machine still wears our
sticker, and from Amazon's `ConditionId` on the order line when it does not.
1,595 of 1,610 returns on file resolve.

**Read at lookup, never stored.** Receiving a return overwrites the condition
with the bench's grade, so the moment of lookup is the only one where the
original is still on the row — taking it then means no schema change and no
second copy of a fact that already exists.

Nothing about the printed label changed, at the owner's instruction.

## 5 Aug 2026 — The technician can mark a machine new in box

Mark-new was the cleaner's alone. The technician opens the pallets and is
usually the first to see a sealed box, so he had to leave it for somebody else
or log it wrong.

Given to the tester station, and shaped exactly like removing a machine: slide
arms it, the scan returns CONFIRM_MARK_NEW and writes nothing, one tap commits,
and it disarms on the answer or on cancel. The prompt has one option because
there is one answer.

It asks rather than acting on the scan because marking a machine new skips
cleaning outright and prices it as sealed — the same reason removing one asks
why. `confirmMarkNew` separates the question from the answer, so an armed scan
alone can never change a machine.

Packers and returns workers still cannot: by their point the box has been
handled. Nothing else about either station's flow changed — an ordinary tester
scan still goes UNPROCESSED → REPAIRED.

## 6 Aug 2026 — A cleaned machine can be marked new in box

Mark-new only accepted UNPROCESSED or REPAIRED. A cleaner who opened a box,
found the machine untouched and had already scanned it clean was refused — and
the machine shipped as refurbished, at a refurbished price.

It was not rare. One Maestro was refused three times across ten days by two
different people, both of whom knew it was new and could not record it. Iris was
turned away twice on 27 July and cleaned it instead; Magaly hit the same wall on
it this morning.

CLEANED is now accepted. FULFILLED, TRASH and BUYER still are not: those have
left the building, and calling one of them new would rewrite where it went
rather than say what it is.

The Maestro itself was corrected — Iris's scan now reads REPAIRED → NEW, which
is the move she was trying to make.

## 6 August 2026 — the CA suffix leaves the model numbers

Four models carried a trailing `CA`: `ENV120BCA`, `ENV120WGCA`, `ENV200WCA`,
`ENV92SBCA`. It means Canada — where the machine was bought — and nothing about
the machine. A model number is what the thing *is*, and the origin of a pallet is
not part of that.

It was also costing money. The base of a sellable SKU is the model number, so 56
Vertuo Next were generating `UVG-ENV120BCA`, which matches no listing anywhere,
while `UVG-ENV120B` sat Active on Amazon the whole time.

Renamed, not merged: none of the four target names existed, so nothing was
combined and no row was lost. 105 units, 3 prices and 5 platform rows moved with
them, inside one transaction.

**The serials still say `CA` and always will.** They are printed on stickers in
the building and cannot be reissued. Nothing reads a model out of a serial —
the scanner looks a machine up by the whole string — so those labels scan
exactly as before and resolve to the renamed model. The label and the model list
disagree on those 105 until they sell through, and that is the correct trade:
a sticker is a physical object, a model number is a fact.

Backed up first to `UnlimitedAppBackups/deletions/2026-08-06-ca-model-renames.json`.

## 6 August 2026 — the model list stops answering to Amazon

The catalog is now the master product list for every channel, not a mirror of
one seller account. Amazon becomes a *source* of data and a poor *authority* —
TikTok and Temu are next, and a catalog shaped by one channel's history would
hand them all of Amazon's naming accidents.

**A model gets a second name.** `item_name` is what Domingo reads off a screen:
"Vertuo Next Chrome". A marketplace needs the opposite — the long, keyword-heavy
title that ranks in search. One column was doing both jobs badly, and the kiosk
was showing 70-word Amazon titles. `catalog.listing_title` (v44) holds the long
one. **Nothing in the app reads it.** It is written once and handed to the
listing tool; dropping the column tomorrow would break no query.

**UPCs have to prove themselves three ways.** A valid GTIN check digit, a GS1
company prefix registered to that manufacturer, and — for De'Longhi, who embed
it — the model's own digits inside the code (`ECAM29043SB` → `044387`**`29043`**`2`).
Two of three is recorded; one of three is discarded.

That third test is not academic. Four codes came back check-digit valid and were
rejected on the prefix alone: `KF6050WH → 313018394345`, `KF5650BK →
7445002446471`, `D24527DZ → 781147980454`, `KMC011 → 672773756943`. Every one
belongs to no registered company. They are what a search engine returns when a
reseller invents a barcode, and every one would have gone into a live listing.

**Amazon cannot give us product data, and it is not a misconfiguration.**
`GET_MERCHANT_LISTINGS_ALL_DATA` returns `item_name`, `item_description` and
`image_url` empty on all 484 rows, with `product_id_type = 1` (ASIN) throughout.
Airbyte's metadata shows `changes: []` — nothing was dropped. These are offers
against ASINs somebody else created, so the title and barcode belong to the
detail page, not to us. Exactly one listing of 484 carries a description: the
one whose content is ours. Titles come from `OrderItems.Title` instead, which
covers 227 of 271 models. No merchant report carries a UPC at all.

**And a barcode is not derivable.** An ASIN is Amazon's own identifier; a UPC is
a GS1 barcode the manufacturer bought. There is no formula between them — only a
lookup, in a database that happens to know both.

## 6 August 2026, later — names come from the catalog, not from search

Thirteen models were added to close the last of the sales-attribution gap. The
first attempt named them by searching the web, which produced "Nespresso Vertuo
Evoluo silver" — a marketing line the catalog has never used.

The catalog already knew the answer. `ENV135GY` is "Nespresso Vertuo Graphite
Metal", so silver is **"Nespresso Vertuo silver"**. `ECP3220` is "DeLonghi Pump
espresso", so the red one is **"DeLonghi Pump espresso, red"**. Every new name
was derived from the sibling row instead, which is both faster and the only way
the list stays internally consistent.

Two of the sixteen candidates turned out to be **already in the catalog** —
`ECP3420` ("DeLonghi Bar Pump espresso, black") and `CKS1660D` ("Delonghi slow
cooker", 6 units on the shelf). They looked new only because their ASINs mapped
to nothing. The fix was a `platform_map` row, not a second catalog row. Checking
the existing inventory *first* is what catches that; had it not been checked,
the catalog would now hold two rows for one slow cooker.

One model was **held back rather than guessed**: a Braun 9-speed hand mixer whose
model code appears in no source I could find. An invented code is not an
identifier — it cannot be verified against anything, and two people inventing one
for the same product will not agree. One unsold unit is a smaller problem than a
fake part number in the source of truth.

## 7 August 2026 — a client named twice

"Dan Heisler" appeared twice in Clients, ids 3 and 4, created **1.26 seconds
apart**. The owner diagnosed it before I did: the Save button was slow, so he
clicked it again.

Neither row had a single unit or bulk move against it, so nothing was lost. But
two clients with one name is the beginning of a total that is right on neither —
half the sales under one, half under the other, and no screen able to say which
is the real one.

The fix is in three layers, and the ordering matters.

The **button** now disables the moment it is pressed. That is the polite fix,
and it is the least trustworthy: it only exists in one browser tab. A retried
request, a second device, or a back-then-forward would all sail straight past it.

The **action** checks for the name before inserting. That catches a repeat
arriving seconds later, from anywhere.

The **unique index** catches everything else, including two requests genuinely
in flight at once, which neither of the first two can see. It is on
`LOWER(TRIM(name))`, because "dan heisler " and "Dan Heisler" are one client and
a rule defeated by a trailing space is not a rule.

A repeat is deliberately **not** an error. The action redirects exactly as a
first save would — the client the person wanted exists, which is what they were
trying to achieve. An error message here would only teach people that the error
messages on this screen do not matter.

The duplicate was exported to
`UnlimitedAppBackups/deletions/2026-08-07-duplicate-client-dan-heisler.json`
before it was removed.

## 7 August 2026 — truck notes, sale invoices, and a filter that nearly ate a line

Three things asked for together, and one bug caught on the way.

**Truck notes are a table, not a column.** What gets written about a truck
accumulates — the condition it turned up in, a count that came up short, a credit
the seller promised. A single editable box would mean the second note destroys
the first, and a truck note earns its keep months later when it settles an
argument about what was said at the time. So they append, with a name and a time
against each, newest first.

**A client sale can carry an invoice, and it reuses the documents table.** The
alternative was a second table for sales paperwork, which would have meant two
upload paths, two archiving rules and two places to look. Instead `invoice_files`
learned a second parent: `expense_id` gave up NOT NULL, `bulk_move_id` joined it,
and a CHECK keeps exactly one of the two set. A sales invoice is now the same
kind of object as a purchase one, stored the same way, downloaded through the
same authorised route.

The upload is deliberately last in the action and deliberately unable to fail the
sale. The machines have already moved by then; losing that because a PDF would
not upload trades a missing document — which anybody can re-attach — for a
shipment that cannot be un-shipped.

**The filter on the client sale form nearly lost a line.** The table lists every
model with stock, which was fair enough at 39 rows and unusable at 300, so it now
narrows as you type. But hiding a row removes its inputs from the DOM, and with
them whatever had been typed in. Fill in 4 Dedicas, type "vertuo" to find the
next line, and the Dedicas would have silently vanished from the shipment.
Anything already filled in is now re-posted hidden, so narrowing the list can
never drop a line.

The table survived rather than becoming a dropdown, which was the original
design decision and still the right one: a dropdown sells one line at a time and
hides the model number and condition — the two things four near-identical
Magnifica Evos are actually told apart by.

## 7 August 2026 — freight on a client sale, and whose money it was

A pallet going out has a shipping cost, and sometimes the client pays it. Both
facts are worth recording; only one of them is money of ours.

**Freight we paid is an ordinary expense tagged to the sale.** Exactly the shape
a truck's cost already has — `expenses.shipment_id` for a truck,
`expenses.bulk_move_id` for a sale. It lands on Finance, in the right month, in
the Shipping category, **without a single existing query being changed**, because
it is the same kind of row every other cost is.

**Freight the client paid is not an expense at all.** It is written on the sale
and nothing sums it. Booking a payment somebody else made as our cost would
understate the profit on that deal, and profit per client is the whole reason
these numbers exist.

The alternative considered and rejected: one expense row carrying a `paid_by`
flag, with Finance filtering it out. Ten query sites across eight files read
`expenses`. Every one would have needed the same exclusion, and the one that got
missed would have overstated costs quietly and permanently. A column that must be
remembered in ten places is a bug with a delay on it.

Verified in the sandbox with both cases side by side: a $250 freight we paid and
a $180 the client paid. Finance totals $250. The $180 is on the sale, visible,
and counted nowhere.

## 7 August 2026 — 115 Braun machines get the grade they were sorted into

Every Braun machine scanned as `UNPROCESSED`, which did not match what the owner
remembered doing. He was right, and the record showed why.

The intake form opens on "Unprocessed — nothing done yet", hinted *"Normal. Use
this for every new truck."* It stays selected unless changed, per batch. On 5
August, **104 of 108 batches** went in that way — the default was never touched.

But the sorting was not lost, because it survived as the **batch boundary**. At
11:22 and 11:23 he made two batches holding everything like-new. At 12:53–12:56
he came back and made one batch per model for the used ones. His inventory sheet
then matched, line for line:

```
LIKE NEW   sheet 41   src295 + src296   41   every line exact
UVG        sheet 72   src303 … src309   74   six lines exact, one off by 2
```

Twelve of thirteen lines matched on the first comparison. That is what made this
a reconstruction rather than a guess — the alternative on the table was inferring
grades from a pattern, which would have written speculation into the scanner's
own table where nothing downstream could tell it from fact.

41 machines became NEW, 74 became CLEANED, each with a scan logged so the history
reads as an ordinary grading rather than an edit.

**The one apparent discrepancy turned out not to be one.** The sheet read 18
KF6050WH against 20 in the batch, and all 20 were graded CLEANED on the grounds
that the grade was right either way and a count question should not be settled by
deleting machines. The owner then confirmed 20 is correct — the sheet was written
before the last two and corrected afterwards.

So the run reconciles completely: **41 new, 74 used, 115 machines, every line
agreeing with the sheet.** Worth recording because the instinct to make the
database match the paper by removing two machines would have destroyed two real
units to fix a stale note.

## 7 August 2026 — the kiosk's condition buttons did nothing to what you could see

Two batches of three were marked new in box at the kiosk and saved as unprocessed.
The owner was certain he had marked them. He was right.

`addLine` stamps a line's grade at the instant it is added. The condition buttons
sit **below** the list, so the natural order is: search, add three, then tap "New
in box". Tapping it set the default for the *next* line and left the three on
screen exactly as they were. Nothing indicated it, and the machines were labelled,
printed and shelved before anyone could see the result.

The damage across four days: roughly **1,570 machines logged as unprocessed and 8
as new** — and every one of those 8 was a single-machine batch, most through the
returns flow, which has its own grade prompt and a separate code path. The stock
path had essentially never produced a graded machine, which nobody noticed because
unprocessed is the correct answer for truck stock and truck stock is most of it.

Tapping a condition now grades every line already on the sheet as well as the next
one. Per-line grading survives — a line's own badge still cycles it — so a mixed
pallet is still built deliberately rather than by accident of ordering.

Relabelling alone was rejected. The wrong order was the natural one and the
failure was silent; a clearer label documents a trap rather than removing it.

## 7 August 2026, later — the Braun correction is moved onto the day it belongs to

The regrade earlier today was right about the grades and wrong about how it wrote
them. 115 scans were inserted at 08:33 against the owner's account, so the
dashboard read 152 machines handled before ten in the morning — for machines
nobody had touched. Each one also carried two records: a wrong intake scan from
5 August and a fabricated one from today.

Corrected the way it should have been done first time: the **5 August intake
scans now record the condition the kiosk should have written** — `EXISTING → NEW`
for src295/296, `EXISTING → CLEANED` for src303–309 — and the 121 same-day
correction scans are gone.

Every one of those machines now carries exactly one scan, on the day it was
actually logged in. Today's total fell from 285 to 164 of genuine work; it reads
200 now only because 37 more real scans arrived while this was being fixed.

Unit states never changed — 74 cleaned, 47 new throughout. Only the story of how
they got there was wrong.

Recorded in `LESSONS.md`: a correction must not invent labour.

## 7 August 2026 — the strip pile gets a way out

Domingo strips broken machines for parts. Until today there was nothing he could
do with the carcass afterwards: it could not be sold — a machine with its lid off
is not sellable, which is exactly why the sale form deliberately never offered
that pile — and no scan could mark it as finally thrown out. Five machines were
sitting in that state, the oldest since 29 July, and the number could only grow.

**"I took parts off it, now I'm throwing it out."** Offered only on a machine
already in the strip pile, sends it to the bin. The history keeps the two steps
apart, so you can still tell a machine you got value out of from one that was
never worth anything.

The rule is a **column, not a constant**. `trash_reasons.requires_disposition`
says "only offer this when the machine is already on that shelf". The obvious
alternative was a second hardcoded reason id beside `STRIP_REASON_ID = 4` — but
that constant is the single reason routing could not be changed from the admin
page, and repeating the mistake to fix its symptom would have been the wrong
trade. Both `disposition` and `requires_disposition` are now editable there, so
the next stage in a machine's life is something the owner adds rather than
something we deploy.

**And a shelf is no longer somewhere you can arrive at twice.** Re-classifying a
scrapped machine onto the pile it is already on wrote a second identical scan,
so the machine read as handled again. It now refuses, in the worker's language,
the same way the scanner already refuses marking a NEW machine new.

Testing it caught a bug that was never going to show up in production as it
stands: the strip reason is appended by hand because its rule is about the model
rather than the shelf, and the de-duplication only covered the ordinary list. Had
anyone switched that reason on from the admin page it would have appeared twice —
two identical buttons, no way to tell them apart. Guarded now.

## 7 August 2026, later — the scrap track only runs one way

Reading back exactly what the technician sees, shelf by shelf, turned up three
options that could not do anything, and one that could do real damage.

**Options that could only fail.** A machine already in the strip pile was still
offered "I'm taking parts off it". The guardrail refused it, so nothing broke —
but the technician got an error for a button that should never have been drawn.
Same for a machine already on the buyer's pallet being offered reasons that
resolve, via the model, back to the buyer's pallet.

**The one that mattered.** A *stripped* machine was still offered "broken beyond
repair" — and that reason defers to the model, which still believes a Magnifica
is worth selling whole. Picking it would have moved a machine with its lid off
back onto the pallet as sellable stock. That is the exact thing the owner has
been describing for a week: stripping is destructive, and nothing may undo it.

Three rules now shape every list:

- nothing that lands the machine where it already is
- a stripped machine can only go in the bin
- the bin is the end — a binned machine is offered nothing at all

The escape hatch is not hardcoded shut: a reason marked
`requires_disposition = 'trash'` would reopen the bin, and that is now something
the owner can create from the admin page.

Also fixed: the reason list is drawn inside the camera box, which is a fixed 4:3
with the overflow hidden — so a fourth option was clipped with no way to reach
it. The list scrolls on its own now, leaving every other result's layout alone.

## The admin page disagreed with the scanner, in both directions

Domingo's phone was right; the page describing it was wrong. Two faults, one
cause — the page restated the scanner's rules instead of reading them.

It listed *"I took parts off it, now I'm throwing it out"* as a plain option of
his, when the scanner only offers it on a machine already in the strip pile. And
it did not list *"I'm taking parts off it"* at all: that row is `active = 0` on
purpose, the page filtered on `active`, and the scanner appends it by hand for a
technician holding a machine worth money whole. The result was a page that
promised a move he does not always have and hid the one he uses most.

`STRIP_REASON_ID` moved from `scan.ts` to `types.ts` so both read one constant.
Nothing else in `scan.ts` changed — the diff is the import line and the deleted
declaration, and the strip track was re-run end to end in the sandbox to prove
it: a fresh salvage-route machine offers the strip option, taking it lands the
machine in `TRASH`/`parts`, the pile then offers only its exit, the exit lands
it in `TRASH`/`trash`, and a binned machine is refused with `ALREADY_PAST`.

The destination note said *"Magnifica → Sell broken · Specialista → Warranty"*.
That was accurate when written and the catalog is editable, so it was a sentence
waiting to become false with nothing to catch it. It now counts models by
`scrap_route` on each render. The same applies to the strip card, which names
the live number of protected models and the two shelves it is refused on rather
than naming two families by hand.

## The kiosk opens on Returns

Owner's call. It opened on Existing stock because labelling is where the volume
is — six thousand machines against a handful of returns a day — but volume is
the wrong measure for a default. A labelling run is something a person sits down
to start and switches into once; a return arrives unannounced and is handled one
machine at a time. Defaulting to the interruption costs the run one tap and
saves one on every return.

The fallback is unchanged in shape, only inverted: a station not granted returns
opens on the first mode it actually holds. Verified all three ways in the
sandbox — all capabilities opens Returns, `existing,shipment` opens Existing
stock, `returns` alone opens Returns.

**Found while doing it:** the kiosk no longer remembers where it was. `d200ee2`
("Drop the kiosk's automatic catalog re-check", 5 Aug) removed the sessionStorage
that restored mode, truck and condition after the sticker sheet — collateral, not
mentioned in the message. All that survives is dead `restored` state and the
comment describing it. `OWNERS_MANUAL.md` still promised the feature; it now
records the loss instead. Not restored here, because that is a behaviour change
nobody asked for — but it makes this default matter more than it looks, since it
is what every page load lands on rather than only the first of the shift.

## The kiosk opens on Existing stock again, and Inventory says where the money is

Two owner requests.

**The kiosk default is reverted.** Returns lasted one commit. The argument for it
— a return is an interruption, interruptions deserve the default — is true and
still loses to the fact that labelling is what somebody sits at that screen all
day doing. Making the bulk case re-choose on every page load costs more than it
saves, and it costs it repeatedly, because nothing remembers the mode (see the
regression noted last commit). Returns is getting a station of its own, which
retires the question rather than answering it.

**"Where the money is"** is a button on Inventory → *In the building, by model*.
It ranks stock by value — units × price — with a running cumulative share.

The owner asked whether concentration meant quantity or dear machines and said he
was not sure. The answer is that it cannot be either, because they disagree
violently and the disagreement is the finding: the Vertuo Next Chrome is 1,077
machines, a third of everything in the building, and about a twentieth of its
worth; the Dedica Deluxe is 264 machines and the largest single block of money on
the floor. Units tell you what fills the shelves, price tells you what is dear,
and only the product tells you which pile hurts to be wrong about. Today four
models hold half the capital and eleven hold 80%, out of 86 — which is the
sentence the panel exists to produce, and a flat ranked list cannot.

A lens, not a feature: derived from the same `stockRows` the chart above it
draws, so the two cannot drift, and nothing is stored. Gated on `canSeeFinance`
like every other dollar on the page. Models with no price contribute nothing, so
the panel states how many units it is leaving out rather than implying coverage
it does not have — 514 units across 50 models, at the time of writing.

## The catalog import stops asking for prices that must not exist

The import preview warned "N models will still have no price" and listed them —
248 of them. It described a problem that stopped existing when `avg_price` was
relabelled as the **client** price, the figure a bulk buyer pays. Almost
everything here sells on Amazon and never to a client, so a blank client price is
the normal state for most of the catalog rather than a gap. The banner was asking
for 248 numbers that must not be invented, in amber, every time a list was
uploaded.

Removed, along with the `unpriced` computation behind it. This is the second time
the same banner has been retired — the Inventory version went on 2026-08-02 for
exactly this reason, and the comment there says so. The per-row "no price yet" in
the change table stays: that is a fact about a row being imported, not a demand.

`OWNERS_MANUAL.md` described the warning in two places, including a
troubleshooting row telling the reader to check the catalog for amber flags when
sales look low. Both fixed — sales come from Amazon's ledger, so a blank client
price cannot be the cause.

## A client sale can carry notes (v49)

`bulk_move_notes`, mirroring `shipment_notes` down to the column list. A table
rather than a column on `bulk_moves`, so several remarks accumulate and each
keeps its author and date — the same argument that built the truck notes, and the
same one the project makes everywhere: a correction sits beside what it corrects
rather than destroying it.

What forced it: Dan Heisler bought two Magnifica Plus at $50 on 7 August because
they had already been stripped for parts. The sale row holds the $50 and has
nowhere to put the reason, and in six months the $50 is the only thing left to
read — a price that looks like a mistake, with nothing to say it was not.

The notes render under the line they explain rather than in a column of their
own: most sales have none, and a mostly-empty column costs every row width to
serve a few.

Also worth recording, because the guardrail held and the sale still happened: the
strip pile is deliberately absent from `STOCK_POOLS`, so the sale form cannot sell
Domingo's parts stock. That sale was written directly instead. The UI guard is
untouched and still refuses it, which means the next one has to be written by hand
too. If selling carcasses becomes routine it should be a deliberate third pool
rather than something worked around.

## A mis-printed label is voided, not deleted (v50)

One label in twenty-five is printed by accident. The remedy was me deleting the
row by hand with a backup taken first, which is not a process — it is somebody
being careful, and it does not survive that somebody being away. The owner asked
for the sustainable version and named the failure he was afraid of: a bulk delete
taking a hundred serials with it.

**Voided, not deleted** — the carrier model. The row stays, the serial is never
reissued, the intake scan stays in the history, and it can be restored. That last
property is the whole argument: a wrong cancel is a click, not a restore from a
backup file.

**The design decision that mattered was `VOID` as a state rather than a
`voided_at` flag.** 41 queries across 14 files read `units`. A flag needs a
`WHERE voided_at IS NULL` added to every one of them, and the single query that
gets missed counts a cancelled label as real stock — exactly the failure the
feature exists to prevent. But 16 queries already say `state IN (...)`: they name
what they want, so a new state is excluded from all of them with no edit. It
fails closed. Only 5 queries ask the other way round, and those were found by
grep and fixed by hand.

The type system then caught what grep could not: `STATE_ORDER` is a
`Record<UnitState, number>` and refused to compile until `VOID` was added.

**No bulk, by instruction and by design.** One serial per action, and no bulk
caller exists — which is a better guarantee than a cap, because there is no code
path that could do it wrong. The confirmation names the serial rather than asking
"are you sure", so a mis-click is caught by reading.

The scanner refuses a voided label by name rather than as an unknown code: if the
sticker is on a real machine, the person holding it needs to know which machine it
claims to be. Verified end to end in the sandbox — void, scan refused with the
right message, drops out of stock, restore, and the full history intact.

**Noted for whoever hits it:** SQLite cannot alter a CHECK constraint and
`CREATE TABLE IF NOT EXISTS` leaves an old sandbox on the previous one. Postgres
migrates properly by DROP/ADD; a local sandbox predating v50 must be deleted and
rebuilt. The first version of this comment claimed SQLite "rebuilds from the
table definition", which is false, and the sandbox test failed on exactly that.

## 10 Aug 2026 — the kiosk can log a delivery

*"Add the deliveries tab to the kiosk. The fourth one… something comes in from
Instacart, not a shipment."*

Not a new feature. A **delivery** — stock bought in to resell, arriving by
courier rather than on a truck — has been a batch kind since v26. `sources.kind`
already permitted `'delivery'`, `createUnits` already wrote the
`DELIVERY → starting stage` origin scan, `labellingRate` already counted it, and
Intake and the Batches drawers already had a drawer for it. Three delivery
batches were in production before this.

The kiosk was the only surface that could not log one, so a delivery had to be
entered on the admin side by somebody who was not the person holding the box.

**What it is a lens on:** an intake batch, differing from existing stock by one
column. `kioskDeliveryAction` is `kioskStockAction` with a different `kind`
passed to the `addLines` helper that was already parameterised by it. No new
table, no migration, no `SCHEMA_VERSION` bump, and nothing in `scan.ts` touched —
the sandbox run produced `from_state='DELIVERY'` and "Logged in from delivery."
without a line of scan logic changing, which is the clearest evidence the
plumbing already knew about deliveries.

**Grades follow the truck, not the shelf.** Unprocessed, New in box, Broken — no
Cleaned. Bought-in stock arrived this morning from outside, so nobody here has
cleaned it, and the button would only invite the same mis-tap it is kept off the
truck to prevent. New in box stays, because bought-in stock is very often exactly
that.

**Batch names are prefixed `Delivery — `.** `sources.name` is unique across every
kind, so a delivery and a shelf of the same model logged the same day would
otherwise have been told apart only by a `(2)` suffix.

**Capability, not a mode switch.** `delivery` is a fourth entry in `CAPABILITIES`,
so the admin checkbox, the validation and `capabilitiesOf` all picked it up
without further change. Existing kiosks default to `returns,existing` and are
unaffected until somebody ticks it — which suits one-kiosk-per-purpose: an intake
station can hold `delivery` and nothing else. Four modes lay out 2×2; three still
lay out in a row.

**Found while doing it:** the two `(mode === "existing" || mode === "shipment")`
gates around the model picker and the line list were already dead. TypeScript
proved it — the enclosing branch narrows `mode` to exclude returns, so both were
always true. Removed rather than extended.

Verified in the SQLite sandbox with a kiosk holding all four capabilities: batch
`Delivery — DeLonghi Dedica Deluxe x3` at `kind='delivery'`, three units
UNPROCESSED/REFURBISHED, three origin scans reading `DELIVERY → UNPROCESSED`.
Production was never connected to.

## 12 Aug 2026 — the catalog page stops nagging, and folds up

*"The catalog should not say two hundred fifty seven models without client price.
The client price is irrelevant. We add that on purchase… I don't have to fucking
scroll every time I wanna add a model… the UPC should be standardized."*

Three asks. Two were straightforwardly right; the third was half right in a way
worth writing down.

**The banner is gone.** It counted models with `avg_price = 0` and then listed
every one of them by name — at 257 models, a wall of text across the top of the
page, on every load. The premise was wrong as well as the presentation: a client
price only matters when a machine goes out on a bulk move, and nearly everything
sells on Amazon, which carries its own price from the ledger. A blank client
price is the normal state of a catalogue row, not a fault.

This is **the second nag of the same species** to be removed from this page. The
first went on 3 Aug ("119 machines have no price set"). That one was removed for
pointing at a field that no longer existed; this one survived because it pointed
at a field that does. Both were asking the owner to do work that must not be
done. Worth naming the pattern: a page that counts blanks and calls them a
problem will be scrolled past, and then everything else on it is scrolled past too.

**Settings got a front door — which is what "the menu" meant all along.**
*"I want the menu to be proper"* was read twice as the catalogue list and twice
wrongly; the third reply — *"THE SETTINGS PAGE HASN'T CHANGED"* — settled it.

`/admin/settings` was a bare `redirect("/admin/catalog")`. Clicking Settings
dropped you into the model list with no way to see what else lived in there, and
`/admin/kiosks` was reachable only through a link buried on the Team page. Two of
the four sections were effectively hidden behind a menu showing the other two.

It is now an index page listing every section with a line on what it holds, and
`SettingsTabs` carries the same list on every page inside Settings: Settings ·
Catalog · Trash reasons · Stations · Test Lab. **Stations is gated on `isAdmin`**,
because `/admin/kiosks` calls `requireAdmin` and a tab that bounces the person
clicking it is worse than no tab at all. Test Lab keeps hiding itself when
`DATABASE_URL` is set, on the same reasoning.

Stations deliberately keeps its own **Team** heading rather than being copied
into Settings. A station is a team member that is not a person (HANDOFF §0b-i),
so it belongs under both — and the rule says one page read from two places, never
two pages kept in step.

**The catalogue also became a dropdown.** Separate from the menu, and from the
same session's earlier misreads. First attempt folded the table away: add-form on
top, catalogue in a shut `<details>`.

It is now a native `<select>` of every model, above the fields, and **choosing
one loads it in to be edited**. That is the half of the problem the fold never
touched: reaching an existing model meant scrolling the table to find it and
then retyping its model number by hand, exactly — and a typo did not fail, it
silently upserted a *second* model. The dropdown removes the scroll and the
retype together. A native select on purpose: it types-to-search, it is one tap
on a touchscreen, and it needs no filter box of ours to go wrong.

The form now says, when a model is loaded, that changing the model number adds a
new model rather than renaming this one. The key is the model number, so that
was always true and nothing on screen ever said so.

**The UPC standardisation was built and then pulled, unshipped, at the owner's
request** — *"don't push the UPC standardization right now"*. Recorded because
the analysis stands and will be wanted:

*"Standardise the UPC" cannot mean one length.* UPC-A is 12 digits, EAN-13 is 13,
and both are real barcodes. The 77 barcodes on catalog rows are 62 × 12-digit,
14 × 13-digit, 1 × 14-digit. The 13s are genuine European codes — `8021098…` is
De'Longhi's own GS1 prefix, the same one the three-way verification on 6 Aug
relied on — so squeezing one into 12 digits would destroy it. What *is* padding
is leading zeros: `00885609001548` is the 12-digit `885609001548`. The workable
version is therefore display and validation only — collapse padding, label each
row UPC-A or EAN-13, recompute the GS1 check digit on render, write nothing.

**Two barcodes fail their check digit** — `HM5100` and `MQ5000`, both stored as
`00210987…`, both predating the 6 Aug verification pass. A failing check digit
means the number is internally wrong, so reformatting cannot rescue it; they
need the real barcode off the box. Deliberately **not** corrected: guessing a
plausible barcode is precisely the failure the GS1 prefix test was built to
catch, and four reseller inventions were rejected that way already. Still true,
still unfixed, and now un-surfaced in the UI — it lives in `HANDOFF.md` instead.

Verified in the SQLite sandbox: picking a model fills the three fields from what
is stored and the button changes to *Save changes*. Production was never
connected to.

## 12 Aug 2026 — a client sale stops pretending it knows which machines went

*"When we send fifty units of one item, that means that we're breaking our serial
code system because we don't know which serial codes went and what serial code
stayed."*

He was right, and the first answer to it was wrong. Twelve pallets were going out
the next morning, no time to scan several thousand machines.

**What was actually broken.** `bulkMoveToBuyer` sells by model and quantity —
`bulk_moves` carries no serial at all — and tags the oldest N units BUYER. That
tag is a *guess* about which machines physically left. The count stays right; the
serials are fiction. A machine on the shelf scans as sold, a machine at the
client's scans as in stock, and there is no way to reconstruct which was which
later. Only 6 units were in BUYER at the time, so nothing was corrupted yet — one
sale of this size would have created roughly two thousand fictional records in an
afternoon.

Worse, it is the exact thing `AGENTS.md` forbids and `unit_order_link` was built
to avoid: *"storing that guess as columns on `units` would make it
indistinguishable from fact, and would write speculation into the table the
scanner reads."* The rule had been applied to Amazon orders and never to client
sales.

**The owner's fix, which is the right one.** Let the guess correct itself.
Scanning a BUYER unit is proof it never left, so the sale moves to another machine
of the same model and this one goes back on the shelf. Every correction is
permanent, the assignment sharpens as the shelf is worked, and when a model sells
out it is exact. An inference superseded by observation — the same shape as the
Amazon pairing, finally applied here.

**The invariant he insisted on, enforced rather than commented.** One unit out of
BUYER, one in, in the same transaction. Both `UPDATE`s re-assert the state they
read; `changes !== 1` on either throws. The model's BUYER count is measured before
and after and compared; any difference throws. A throw rolls the whole scan back,
so the shelf is exactly as it was. **Sell 50 of 100 and 50 remain, whichever
serials wear the tag.**

If there is no replacement, **nothing happens at all** — the scan is refused with
`SOLD_NO_SWAP`. Releasing a unit alone would add one to stock and take one off the
sale, which is the one forbidden outcome. That case means the sale quantity itself
was wrong, and it says so rather than quietly absorbing it.

**Two things that would have been silent bugs.** The promoted unit inherits the
**original sale timestamp**, not today's: `intakeReturn` prices a refund from the
unit's BUYER scan date and then the deal at-or-before it, so restamping would
refund a May machine at July's price — a defect already commented in that
function from the last time it happened. And the replacement must come off the
**same shelf** — same model *and* same pre-sale state, with the same disposition
when that state is TRASH — so a refurbished sale cannot quietly become a
new-in-box one at a different price, and a salvage sale stays in its own pile.

The returns station is excluded: a client machine genuinely coming back is
`intakeReturn`, not this.

**Verified in the SQLite sandbox**, three scenarios, driven through `/api/scan`
as a real worker rather than by calling the function directly:

- *Swap.* 6 units, oldest 3 sold. Scanning #1 released it to CLEANED and promoted
  #4. Sold 3 → 3, stock 3 → 3. The promoted unit's BUYER scan carried the original
  `2026-07-01` sale date. The released unit's history kept the original guess and
  gained the correction beside it.
- *No replacement.* All 6 sold, scan one: `SOLD_NO_SWAP`, sold 6 → 6, stock 0 → 0.
  Nothing written.
- *Afterwards.* The released machine scans normally again and routes to the next
  station.

No schema change, no migration, no `SCHEMA_VERSION` bump — the two result codes
are TypeScript only. Production was never connected to.

**What this does not do.** A machine nobody ever scans again stays a guess. That
is the honest state of it, and it corrects the instant anyone touches it. The
version that never guesses is scan-to-pallet at dispatch, which is still worth
building; this is the one that could be built and tested in an evening.

### The swap should never have spoken to the floor

*"Why are we notifying the scanners about this back end activity?"*

Right, and it was worse than noise: the first version ended the scan with a
notice explaining the reassignment and told the worker to **scan the machine
again** to actually do their job. A packer holding a box was being made to read
about client invoicing and then repeat themselves, for a correction they cannot
act on and have no stake in.

The swap is now silent. The unit is put back to its pre-sale state in memory and
`processScan` carries straight on, so the packer sees `CLEANED → FULFILLED` — the
ordinary result for their station — and nothing else. One scan, one action, as if
the machine had never been mis-tagged, which is exactly what should have happened.

The `SOLD_SWAPPED` result code is gone; nothing returns it. `SOLD_NO_SWAP` stays,
because a machine booked as sold with none left in stock *is* something the floor
must act on — put it aside, tell the office — and its wording was cut down to say
just that.

The correction still lands in the `scans` log, which is where the office reads it:
one row on the machine that stayed, one on the machine that took its place. That
was always the right audience.

Re-verified in the sandbox through `/api/scan`: a packer scanning a "sold"
machine gets `MOVED · CLEANED → FULFILLED` and the sold count holds at 3, with the
two correction rows in the log and the promoted unit still carrying the original
`2026-07-01` sale date. The no-replacement path still refuses and writes nothing.

## 13 Aug 2026 — eBay's account-deletion endpoint, so they stop blocking API access

*"can we add this somewhere so i can get ebay to stop bugging me so i can get api
access"*

eBay grants no production API access until you host a **marketplace account
deletion/closure endpoint** and pass their ownership challenge. It gates the
entire auto-relister — Phase 0 of the roadmap cannot start without it — so it is
worth doing exactly right rather than nearly right.

`src/app/api/ebay/notifications/route.ts`. One URL, two jobs: a GET carrying
`challenge_code` is eBay proving we own the endpoint; a POST is a real deletion
notification.

**The hash order is what everybody gets wrong.** SHA-256 of
`challengeCode + verificationToken + endpoint`, in that order, hex. Any other
order produces a perfectly well-formed hash that eBay rejects, and the only
feedback is "validation failed" — which is why the forums are full of it. The
sandbox test computes the wrong order deliberately alongside the right one to
show they differ:

```
right order (code+token+endpoint) : a1323eec7fb3bbde…   matches independently computed
wrong order (token+code+endpoint) : 4c6a4c828d479260…   what a plausible-looking bug returns
```

**The endpoint string must match the registered URL byte for byte**, so it is read
from `EBAY_NOTIFICATION_ENDPOINT` rather than rebuilt from the incoming request.
Vercel sits behind a proxy and a reconstructed host is not reliably the one eBay
called — that reconstruction is the second most common way this fails.

**`dynamic = "force-dynamic"` is load-bearing.** A cached challenge response is a
wrong challenge response on every validation after the first.

**A missing token fails loudly rather than hashing `undefined`.** Answering the
challenge with a confident wrong hash is worse than a 500, because eBay's error
message would not distinguish them.

**Public on purpose, and safe to be.** It is the only route in the app with no
auth check — eBay calls it with none of our credentials. It reads nothing and
writes nothing, so there is nothing behind it to protect.

**Nothing is stored.** We hold no eBay user data: this system stores machines,
serials and our own staff, and an eBay buyer never appears in it. So a deletion
notification is acknowledged 204 and logged to Vercel. Writing it to the database
would create a table of deleted users' identifiers — the exact opposite of what
the notification asks for.

Verified against a local server with a throwaway token: challenge hash matches an
independently computed SHA-256, POST returns 204, a plain GET returns a health
response. The temporary `.env.local` used for the test carried no `DATABASE_URL`,
so the sandbox stayed on SQLite and production was never connected to; it was
deleted afterwards.

**Left for the owner**, in this order — environment variables live in Vercel
*first*, then register the URL and token in eBay's developer portal. Registering
first means the challenge lands on an endpoint that cannot answer it.

### Compliance granted, and `EBAY.md` opened

The endpoint validated on the first real attempt — eBay checks the challenge
synchronously on save, so the green *"settings successfully saved"* **is** the
pass. The keyset `relister` was disabled until that moment.

**Worth recording, because it nearly cost an hour:** filling eBay's form
programmatically put the values on screen but never into the page's own state, so
Save submitted empty and flagged the token field red. Retyping as real keystrokes
turned Save blue and it went through. A red border on a box that visibly contains
text means the page thinks it is empty.

`EBAY.md` now holds everything the relister needs, deliberately with **no secrets
in it** — what each credential is, where it comes from, and the environment
variable it belongs in.

**The finding that matters most for Phase 0:** three things must exist in the eBay
account before *any* listing can publish — business policies (fulfillment,
payment and return, all three), an inventory location, and seller consent. Each
fails at `publishOffer` rather than at `createOffer`, so an offer can be built
happily and then refuse to go live. eBay's own docs call this out:

> *"a missing `merchantLocationKey` will not cause issues when creating an offer,
> but calling the `publishOffer` method will fail"*

Checking those three is cheaper than debugging our own code for a fault that is
not in it.

Also settled: the relister needs the **authorization code grant**, not client
credentials. Listing acts on behalf of the seller, so a machine-to-machine token
authenticates and then fails on every listing call. Scopes `sell.inventory` and
`sell.account`, requested together — adding one later means another consent round.

## 13 Aug 2026 — `auction_listings`, and the eBay account is fully unblocked

A long night that ended with eBay wired up and the one table the relister cannot
exist without.

**eBay, end to end.** Compliance held, so the `relister` keyset went live.
Credentials proved by minting an application token. A RuName could not exist
without accept and decline URLs that really respond, so those were built, and a
privacy page with them because eBay refuses a RuName without one. The owner
created the RuName, OAuth was enabled, consent granted, and the refresh token
exchanges cleanly for a user token carrying `sell.inventory` and `sell.account`.

**The prerequisite check paid for itself.** Three of four were already there —
18 fulfillment policies, 3 payment (one literally named "ebay auction"), 5
return. **No inventory location**, which fails at `publishOffer` rather than
`createOffer`, so it would have surfaced as our bug at the very last step.
Created `GROVELAND` from the same address Goflow holds. All four green.

**The design correction that mattered most.** I had concluded auctions could not
be relisted and that each run must be a fresh listing. The owner pushed back —
he relists the same listing daily and it is his main income — and he was right.
`RelistItem` in the Trading API is exactly "Sell similar", reuses the photos,
title and specifics, and returns a new ItemID. It responds to our OAuth token via
`X-EBAY-API-IAF-TOKEN`; traditional APIs take no scopes.

**A near-miss worth recording:** my first Trading API probe was
`GeteBayOfficialTime`, which returns **410 Gone**, and I nearly concluded the
whole Trading API was retired. It is not — `GetMyeBaySelling`, `RelistItem` and
`AddItem` all return 200. **Never diagnose an API's health from one dead call.**

**What the account actually holds:** 56 active listings, 415 unsold and directly
relistable, 71 sold. 445 auctions matched against stock.

**The owner's rule change, and it is a good one.** List from anything *in the
building* with more than five of that model, not only what is cleaned. It nearly
doubles what can run — `EC890M` has 147 in the building and 0 cleaned, `EM450M`
54 and 0 — and the buffer of five is what makes it safe, because if the reserved
machine dies on the bench the sold-swap moves the sale to another of the model.
Listings were starved of stock sitting fifty feet away.

**The playbook, reviewed.** Genuinely good — the economics are stated honestly
and the Wednesday→Thursday rule is a stable 7-day loop that keeps expensive
machines finishing on the two best days. Three faults that a human absorbs and a
bot cannot: the everyday column sums to **16, not 17**; "the batch is always
exactly 20" sits one line above "21 finishing every day"; and 16 expensive models
on 3-day cycles finish at **5.3/day, not 4**. The startup plan launches 11 of the
16 expensive models, so five would silently never run.

### The table

`auction_listings`, schema **v51**. A table beside `units` rather than a state on
it — an auction is not a place a machine *is*, so the scanner never learns a new
word, and an auction ending unsold closes a row instead of unwinding a state
machine. `scan.ts` untouched. Same reasoning as `unit_order_link`.

`relisted_from` exists because `RelistItem` returns a **new** ItemID every run;
without it there is no way to see that tonight's listing is the tenth run of the
same slot.

**The guardrail is a unique index on `serial WHERE status='live'`.** The relister
checks before it lists, but a retry, a double-fired schedule or two runners
racing would each list the same machine happily, and the second sale could not be
honoured. Ended rows are ignored, so it goes up again tomorrow.

Verified on a fresh sandbox built by the real `migrate()`: table, 13 columns and
all three indexes created; a second live row for the same serial refused
(`SQLITE_CONSTRAINT_UNIQUE`); a status outside the four refused; and after the
first ends `unsold`, the same machine lists again.

### The 15 slots go in, and two blockers surface

Loaded into production inside a transaction that refused to run if the table was
not empty, with a whole-row export taken first. 7.3 auctions finishing at 19:15,
7.0 at 20:30 — **balanced by auctions per evening, not by model count**, since a
2-a-day slot is worth two of a 1-a-day one. One slot blocked on stock (Dinamica,
zero in the building). The Maestro runs because its minimum is 1 rather than the
blanket 5 that would have starved it.

**The playbook, re-read properly — and a correction to yesterday's note.** The
everyday column sums to **17, not 16**: my earlier count treated the FOR PARTS
line separately and then reported the document as wrong. It was right. The 9 + 8
split at 7:15 and 8:30 also sums to 17 and is internally consistent.

What genuinely disagrees:

- *"The batch is always exactly 20"* sits one clause before *"= 21 auctions
  finishing every day (20 when there are no broken Magnifica Plus left)"*. The
  parenthetical is correct; "always exactly 20" is an older draft surviving.
- **The expensive fleet is three different numbers.** The table lists 16 models
  at "always 1 running". The daily arithmetic assumes 12 (4/day × 3-day). The
  startup plan — "4 Monday, 4 more Tuesday, the last 3 Wednesday" — assumes 11.
  Sixteen models on 3-day cycles finish at **5.3/day**, not 4.
- **The expensive machines have no finish time.** The 7:15/8:30 split covers the
  17 everyday only.

**Blocker 1 — Promoted Listings is unreachable.** The playbook requires 7% on
every listing. `GET /sell/marketing/v1/ad_campaign` returns **403, insufficient
permissions**: the refresh token carries `sell.inventory` and `sell.account`
only. `sell.marketing` cannot be added to an existing token, so this needs
another consent round. Until then a relisted auction may go up unpromoted, and
neither the runner nor a person can verify it from here.

**Blocker 2 — the listing's duration lies to the slot.** Opera `278269134219`
reports `ListingDuration: Days_3` while the playbook makes Opera a **1-day**
auction. `RelistItem` must therefore **override** duration and start price from
the slot rather than inherit them, or every relist quietly becomes a three-day
run and the daily cadence collapses. Photos, title, specifics, category,
shipping service and return policy do carry safely — which is why none of them
are columns on `auction_slots`.

Noted and not blocking: the listing's location reads Clermont, Florida while the
Inventory API merchant location is Groveland. Trading API listings carry their
own location.

## 13 Aug 2026 — the relister runs (as a rehearsal)

`src/lib/ebay.ts` talks to eBay and decides nothing. `src/lib/relist.ts` decides
and touches no HTTP directly. `/api/ebay/run` is the timer, and **Relist now**
on the eBay tab is the same engine for one slot.

**It maintains a target rather than following a clock.** "Opera, two running" is
the instruction; when one ends the count drops and the next pass puts it back.
Same outcome as relisting the moment an auction finishes, but it self-heals — a
missed run, a failed call or a machine sold elsewhere all correct themselves next
pass instead of leaving a gap nobody notices until the evening's takings are short.

**Duration and price are always sent, never inherited.** The live Opera listing
reports `Days_3` while the playbook makes it a one-day auction; inheriting would
have turned the daily cadence into a three-day one, silently. The SKU is set on
every relist too — that is how these listings come to have one at all, and how
Goflow will finally map them.

**A machine is reserved before eBay is called.** The row goes in with a
`PENDING-` id, then the listing is created, then the row is completed; if eBay
refuses, the row is deleted and the machine is free. The other order would leave
a live auction against a machine nothing had reserved, which could then sell on
Amazon while the auction ran. The unique index on `serial WHERE status='live'`
sits under all of it, so two runners racing cannot reserve the same machine
whatever the code above them believes.

**Manual relist ignores the target and the minimum, on purpose.** The Maestro
holds four and sells six; the owner putting one up tonight is a decision, not a
rule to enforce. It still cannot list a machine already on a live auction —
that guard belongs to the database, not to a preference.

**Dry run until `EBAY_RELIST_ENABLED=true`.** This creates real auctions and
takes real machines out of stock, so it stays a rehearsal until somebody turns it
on deliberately — the same way the Goflow push job was built read-only first.
`?live=1` is ignored unless the environment already allows writing.

Verified in the sandbox against three real slots:

- *would list* — Opera picked `D-EC9555M-2`, correctly skipping `-1` which was
  already on a live auction
- *at target* — once Opera had 2 of 2 live, it stopped
- *blocked: stock* — Evo held back at 3 in the building against a minimum of 5
- `auction_listings` unchanged after the dry run, and `?live=1` still refused

## 13 Aug 2026 — the relister learns what time it is

The runner was finished and had no clock. It relisted whenever it was called.

That is worse than it sounds, because **an eBay auction ends at the clock time it
began**. A cron firing at 2am would have put the whole evening's stock up to
finish at 2am, in front of nobody — every machine locked out of stock for a day,
every auction ending to an empty room. The owner caught it before it ran.

The fix is a 25-minute window per slot, read in New York time. Called every
fifteen minutes all day, the runner now does nothing 23 hours out of 24. The
window is deliberately **wider than the cron cadence**: a 15-minute cron against
a 15-minute window can drift past each other and miss the evening entirely, which
is a failure that shows up as silence.

Dry runs ignore the clock and live runs never do. That asymmetry is the point —
previewing has to show what tonight will do, and nobody is going to sit at the
screen at 19:15 to find out.

### "Relist now" became "Relist today"

Same mistake, one layer up. A manual button that lists immediately ends the
auction at whatever hour it was pressed. It now queues: the slot is marked due
and the runner puts it up **at its scheduled hour**.

It appears **only on a slot under its stock minimum**, because that is the only
case the rules hold back and the owner might reasonably overrule — the Maestro
holding four and selling six. On a healthy slot there is nothing to override, so
there is no button to press by mistake.

The override is stored as a **business date rather than a boolean**. A flag set
in June and never acted on would sit there waiting to bypass the stock minimum on
some unrelated evening in August. A date expires by itself at midnight. It buys
past `min_stock` and nothing else: a switched-off slot stays off, and the target
count still caps the evening.

### The 7% went on, and it goes on again every night

`sell.marketing` cost a second consent round — scopes cannot be added to an
existing refresh token, which is worth remembering the *first* time. All 17 slots
now carry campaign `13886011018` at 7%.

The part that would have been missed: **an eBay ad does not survive a relist.**
The relisted item gets a new item id, the campaign never hears about it, and
nothing errors — the auction simply runs unpromoted, and the only symptom is a
quiet evening. So the runner re-adds the promotion on every single relist, and
treats errorId 35025 ("already in campaign") as success.

A promotion failure is reported and **never rolled back**. By then the machine is
genuinely on auction; unwinding a live listing to fix an ad is the more expensive
mistake.

### Two listings, one model, two hours apart

The Opera and the Magnifica Evo 29084 are each listed twice — with box and
without — which is why `ebay_item_id` is unique in `auction_slots` and
`model_number` deliberately is not. Each pair is split across the two evening
hours so a model never bids against itself.

Seventeen slots, nine at 7:15 and eight at 8:30. `EBAY_RELIST_ENABLED` stays
unset, so all of it is still a rehearsal — by choice.

## Client paperwork: invoices and consignment agreements (v51)

Two documents from one set of facts. A **sale** is priced per unit and totals to
money owed. A **consignment** hands the machines over to be sold on, so it prints
quantities, states the split, and deliberately carries **no per-unit price** —
the price is not known yet, which is what consignment means. Printing a column of
dashes would suggest one exists.

**The address lives on the client, not on the document.** An address typed per
invoice disagrees with itself by the third one, and the disagreement is only ever
discovered by the person it was posted to. Our own end lives in `settings` as
key/value rows: there is exactly one of us, and a table with a single row forever
is a table nobody should have to read.

**Nothing is stored.** The deal already holds every fact the paper needs, so the
document is generated fresh each time — a corrected address or a fixed price is
right on the next print instead of frozen into a file nobody can edit. Rendered
as HTML rather than through a PDF library because it prints to PDF from the
browser, which is how the sample was made, and it stays editable by somebody who
is not a developer.

**Notes moved.** The after-the-fact note box under each move-history row is gone;
the note is now written with the deal and printed on the document the client
holds. A note added later could not be dated to what was agreed, and it never
reached the paperwork — the only place it would have mattered.

Verified against the supplied sample: consignment renders 626 units across four
lines with the fifty-fifty clause and the same two addresses; the sale mode
prices the same lines out to $69,374.

## The document is set in stone when it is generated (v57)

The first version rendered the document live from the deal on every request. The
reasoning was that a corrected address should be right on the next print — which
is exactly backwards for a document somebody already holds. The owner put it
plainly: *when an invoice is generated, it is set in stone.*

He is right, and the failure is not hypothetical. Fix a client's address and every
past invoice quietly changes to match. Two prints of the same order number stop
being guaranteed to agree. A document is a statement of what was agreed on a day;
it does not get to change its mind.

Generated once, at the moment the sale is made, and stored in `invoice_files`
alongside uploaded invoices — same bucket, same archiving, same download path,
because a generated document is the same kind of object as a scanned one.
`generated = 1` tells them apart so that regenerating can never overwrite a file
a person uploaded.

**Regenerate replaces**, as asked: the previous row is archived rather than
deleted. The client has one current document; what it replaced is still there for
whoever asks why a number moved. Verified against a real sale — generate, then
regenerate, leaving exactly one current row and one archived.

Back-end edits stay possible, which is what the owner wanted the exception for.

## Settings stops listing itself, and gains something to say

The Settings page listed Catalog, Trash reasons and Stations as cards — the same
three destinations already in the tab bar directly above them. One list of links
is a menu. The same list twice on one screen is noise, and it left Settings
looking like a page with no content of its own.

Three changes, all removals except the last:

**No Settings tab.** A tab pointing at the page you are already looking at does
nothing. The heading is the way back, which is what a heading is for.

**No Stations, anywhere in here.** A station is a team member that is not a
person, so it belongs under Team — where it already was. Listing it in Settings
meant two routes to one screen, and clicking it took you out of Settings
entirely, which is why it read as broken rather than as duplicated.

**The cards are gone.** The tab bar was always the menu.

**Settings now holds the company details** — the SUPPLIER block on every invoice
and consignment agreement. It was the last piece of the paperwork feature with an
action and no form. Read-only for anyone who is not an admin rather than hidden,
so a manager can see what documents say without being able to change it.

Worth stating on the page, and stated there: changing these does not alter a
document already generated. Those are stored files, fixed when they were made.
The new details apply to the next one.

**Verified by compile only.** The other session held the dev port, so these pages
were not rendered in a browser — build and typecheck pass, and the page is a form
over `settings` rows, but nobody has looked at it.

## 17 Aug 2026 — the matrix is gone

Inventory showed a stacked bar chart and, directly underneath it, a table of the
same 137 models with eight number columns. Measured before touching it:

- **On auction** was `0` on **137 of 137** rows
- **Free to sell** was identical to **In stock** on **137 of 137** rows
- **In stock** was the four stage columns added together, on every row
- 62% of the remaining cells were a zero

On the Cleaned filter, Cleaned / In stock / Free to sell were the same number
three times on all 41 rows — `137 137 137`, then `57 57 57`. The owner's words:
"it just makes no sense at all", and he was right about the column order too —
**In stock** was a total wedged into the middle of the breakdown.

Both are now one list. The row *is* the bar: its length is how big the pile is,
its segments are where those machines sit. Counts are written in words and only
where they are not zero. In stock became the big number on the right; free to
sell appears only when it differs from it; on auction appears only when it is not
zero, as a pill. 15 rows, then "show all".

One subtlety worth keeping: the chart filtered out models with no price, which
was harmless while a table below listed them anyway. It is now the only list, so
it takes `stockRows` — a model with no price is still machines on a shelf.

Same shape fixed in two more places: **Reserved for auction** (where "Reserved"
was the other two columns added up in front of you) and the **batch page**
per-model breakdown, which now uses the same row so both pages read alike.

**Corrected the same day.** Replacing the chart was overreach — the owner liked
it, hover and all; his complaint was the numbers under it. The chart is back
exactly as it was, and only the table is gone.

Which surfaced the thing that made the table worth having: the chart is sized by
value, and **only 37 of 137 models have a price**. Deleting the table alone would
have made **1,411 machines** vanish off the page. So there is now a **By value /
By how many** toggle — counts draw all 137 — and a line under the chart saying how
many machines the money scale cannot show, with the link to switch.

The batch page went back to its badges too; it never had the problem. The only
other change kept is **Reserved for auction**, where the "Reserved" column was the
other two columns added together in front of you.

## 18 Aug 2026 — the assistant printed a query at the owner instead of an answer

He asked which workers do the least, and got a screenful of SQL back. It was not
an error message and nothing had failed: the model had replied inside a ```sql
fence, and `parseReply` only ever stripped ```json. What was left over would not
parse as JSON, so it fell through to the branch that treats the reply as prose
and printed the query verbatim.

Now any language tag is stripped, and a reply that begins `SELECT` or `WITH` is
run as a query rather than shown. The query he pasted was tested against
production first and returns 8,862 rows correctly, which is what pointed at the
parser rather than at the SQL.

Also in this pass:

- **Ask history is per person and survives a refresh.** It was component state,
  so it lived in one browser tab and died on reload, and two people on the same
  laptop shared it. Keyed on the signed-in employee id in `localStorage` now,
  last 20 turns, with a Clear button. Deliberately not a table: a scratchpad of
  questions is not a business record.
- **The panel is smaller and it moves.** Down to 23rem wide from 30, 30rem tall
  from 38, and it scales up from the corner on open and back down on close
  instead of appearing and vanishing. Answers slide in, and thinking is three
  dots rather than the word.
- **A rule against em-dash asides**, in `AGENTS.md`. The owner has asked twice
  for the mid-sentence reassurance clause to stop.

### Same day, the next one in the same loop

Fixing the parser made the self-correction path reachable for the first time,
and it had never worked. When a query failed, the retry appended the failed
attempt as the model's turn and sent it — and Google refuses any request whose
last message came from the model. A flat 400.

The loop now appends the failed query as the model's turn *and* the error as the
person's, so the request ends where Google requires. `geminiCall` also checks the
last turn itself and appends a nudge if it has to: the caller is careful now, but
this failure is a hard error on a live question and the guard is one line.

When every attempt fails, the panel says which error rather than "I could not
work that one out", which reads like the question was at fault.

## 18 Aug 2026 — the Ask button was printing itself onto the first sticker

Every sticker sheet came off the printer with the first QR code covered by the
purple Ask button. The panel is fixed to the bottom-right of every admin page,
and the sticker sheets render inside that layout, so it sat on top of the sheet
exactly where the first label goes.

`.no-print` already existed in `globals.css` and the admin header already used
it, which is why the black header never printed. The Ask panel simply never got
the class. Both its roots carry it now, with a comment saying why, because a
covered code is a sticker nobody can scan and therefore a machine that cannot be
booked in.

Audited every other pinned element while there: the admin header is covered, and
the only other hit is a sticky table head inside a scrolling box on Finance,
which sits in the flow rather than over the page and does not print over
anything. Nothing else is pinned.

## 19 Aug 2026 — printing QR codes counted as testing machines

Reported from New York: the "Items processed by hour" chart showed items tested
on a day when nothing was tested, only checked in.

`createUnits` writes a first scan for every machine so its origin is on the
record, and that scan lands on REPAIRED or NEW when the batch is booked in as
already-repaired or new-in-box. The chart read `to_state` alone, so it could not
tell a tester's scan from a machine arriving.

`from_state` can. Only intake ever writes an origin there — SHIPMENT, DELIVERY,
EXISTING, RETURNS — and nothing else in the system uses those four words. That
is now `isCheckIn()` / `notCheckIn()` in `src/lib/work.ts`, beside `REAL_WORK`,
because both answer the same question: is this row a job somebody did?

Measured on live data before and after:

| | Florida | New York |
|---|---|---|
| old "tested", all time | 868 | 193 |
| of which were check-ins | 455 | 193 |
| corrected "tested" | 413 | **0** |
| overstated by | 52% | 100% |

Check-in now has its own amber bar on the chart, its own tile on the dashboard,
and is excluded from the tester leaderboard and from the pace averages. Amber
deliberately: it sits next to Tested, and a second blue would rebuild the
confusion this removes.

The "New checked in" tile is now "Marked new in box", because with check-ins
lifted out it means what it says. `verify-dashboard` passes on all four windows,
which required fixing the JS reference implementations too — they are a second
copy on purpose, and a fix to one that is not made to the other is caught there.

**Not changed, deliberately:** piece-rate pay in `finance-series.ts` counts the
same states. No worker is affected today, because every check-in on record was
done by the kiosk, Yehuda67 or Jason, and the pay query only counts workers. The
day a worker runs intake, that becomes a decision about what intake is worth,
which is the owner's to make and not a bug to quietly patch.

## 19 Aug 2026 — eBay showed New York Groveland's reserved machines

Reported: the relister showed an Arte Evo reserved while viewing New York.

The data was clean — no non-Groveland unit has ever been on an auction. The page
was the problem. `/admin/ebay` never called `currentWarehouse`, so it leaned on
the warehouse-1 defaults in `sellableByModel` and `reservedUnits` and drew
Groveland's listings, free stock and reserved machines under a New York header.
Its live-auction count had no warehouse filter at all.

`relist.ts` had the rule right, as a local `const GROVELAND = 1` with a comment
explaining the decision. That is exactly why it broke: the rule bound the runner
and nothing else. It now lives in `warehouse.ts` as `EBAY_WAREHOUSE_ID` /
`sellsOnEbay()`, imported by both, and the page returns an explanation instead of
a relister. All seven mutating eBay actions go through `requireEbayWarehouse()`,
because hiding a page does not stop a form post.

Written up as a rule in `AGENTS.md` ("Florida and New York stay separate, on
every screen") and as a row in `GUARDRAILS.md`.

**Same day, the QR metric was corrected twice.** The first pass named it "checked
in" and gave it its own tile. Both were wrong: "QR codes per hour" already
existed as a metric with its own tile, so the second one was the same number
under a second name and left the tile row ragged. The bar is now "QR coded", the
extra tile is gone, and the count stays in `byStage.QR_CODED` only because the
hero total and the chart need it.

## 19 Aug 2026 — one colour per action, everywhere

The owner: "colour is pretty important in the software." He was looking at a
dashboard where the QR tile's dot was burnt orange (#c2410c) while the QR bar
beside it was amber, and where "Average time to repair" was a different blue
from "Units tested".

Two tables were the cause. `STAGE_COLORS` drew the charts; a second `DARK_DOTS`
held lighter steps of the same hues for the dots on the dark hero panel. Same
idea, two values, and nothing kept them in step. `processed/page.tsx` even
carried a comment saying its palette matched the dashboard tiles while holding
different numbers.

There is now one table, `src/lib/colors.ts`, with no "use client" so server pages
can import it. The dashboard tiles, the processed chart, the pace page and the
drill-downs all read from it.

Merging the tables meant every value has to work on white *and* on slate-900,
which changed two:

- `tested` #2a78d6 -> **#3987e5**, the brighter blue the dark panel already used
- `packed` #4a3aa7 -> **#6f5fd6**, because the old violet all but vanished on dark

`qrCoded` amber is unchanged and is now also the QR tile's dot. Nothing else
moved.

## 19 Aug 2026 — Settings opened on the one thing nobody opens Settings for

The owner: "when I go onto the settings, I immediately get the company details.
I don't know why the fuck that matters... And then when I click on catalog or
trash reasons, all of a sudden that page disappears."

Both halves were the same mistake. Settings *was* the company address form, with
Catalog and Trash reasons as tabs above it — so opening Settings showed the item
opened about twice a year, and clicking either tab made that form vanish, which
reads as the page breaking rather than as navigation.

A note in the old file explained that Settings had previously been a menu of
cards pointing at its own tabs, and that the duplication was removed so the page
would not "look like it had no content of its own". That was the wrong
conclusion: the page genuinely has no content of its own, and dressing it with
the company address to disguise that is what produced this.

`/admin/settings` now redirects to the catalog. Company details keep their own
tab, last, because that is how often they are wanted. "Settings" in the tab bar
is a heading rather than a link, since a link to a redirect is not a link.

### Same day — and the company save landed you on the catalog

Moving Settings to a redirect broke the save it used to hold.
`updateCompanyAction` finished by sending you to `/admin/settings?msg=...`, and
`/admin/settings` now redirects to the catalog — so the write succeeded, the
confirmation was swallowed by the second redirect, and you arrived on a page you
had not asked for. It looked exactly like a form that does not save.

It does save: all six `company_*` keys are in `settings` with real values. The
action now returns to `/admin/settings/company` with its message, the same way
saving a client returns to that client.

Two smaller things while there: the fields carry `disabled` as well as
`readOnly` for non-admins, because an input that looks editable and silently
refuses typing is worse than one that plainly cannot be used; and a non-admin now
gets "Only an admin can change these" instead of a form with no button and no
explanation.

**Clients needed nothing.** That page is admin-only, its fields are always
editable, and its action returns to the client with "Saved." It is the pattern
the company page now follows.

## 19 Aug 2026 — "name, username and password are required" was the fallback for everything

The owner, adding a team member: "it says name, username, and password are
required... it's just really fucking wrong."

It was. The banner had three branches — duplicate username, weak password, and
an `else`. Everything else landed in the `else`, which said "Name, username and
password are required." The action already took care to pass a real reason
along when the INSERT failed; the page threw it away and printed that sentence
instead, sending the reader to check three fields that were already filled in.

The schema is fine and the write path is sound: every column the INSERT names
exists, nothing NOT NULL is omitted, and the only unique constraint is on
`username`. The bug was entirely in the reporting.

Now:

- **The message names the field.** "Still needs a password", not all three.
- **A real failure says what failed**, prefixed `real:` by the action.
- **Nothing typed is lost.** The error redirect used to drop every value, so ten
  filled fields came back empty because the eleventh was wrong. Name, username,
  email, phone, wage, bonus, role, stations and language all come back.
- **The password field states the 8-character minimum** and carries `minLength`,
  so the browser objects before a round trip does.

Checked by running the banner's branches over every error the action can now
produce; all six read as the truth, where all six previously read as the same
wrong sentence.

### The real cause, once the message stopped lying

`Could not create that account: INSERT has more target columns than expressions`

Thirteen columns, twelve placeholders, in `createEmployeeAction`. Adding a team
member had never worked. The old banner reported it as "Name, username and
password are required", which is why it survived: it looked like a validation
message about fields that were plainly filled in.

Fixed, and swept: all 60 literal INSERTs in `src/` now balance. The first sweep
reported 26 "mismatches" by counting question marks, which is wrong — `accepted`
is often the literal `1`. Counting value expressions instead gives zero.

`scripts/check-inserts.mjs` runs in `prebuild` and fails the build on any
mismatch. Verified by putting the original bug back and watching the build
refuse, then restoring.

## 19 Aug 2026 — an All view, and the default that showed New York someone else's reservations

Two things, and the second explains why the first had to be built carefully.

**The stock screen showed New York a Groveland reservation.** An Arte Evo in New
York read as reserved because a Groveland Arte Evo was on an auction. The data
was perfect: no New York unit has ever been attached to a listing. Three calls on
the inventory page — `reservedByModel()`, `reservedUnits()` and the held counts —
took the default warehouse rather than the one being viewed. Same failure as the
eBay page a few hours earlier, in a different file.

The defaults are now gone from `reserved.ts` entirely. The parameter is required,
so forgetting it fails the build. Verified by removing one and watching tsc
refuse.

**The All view.** Stored as warehouse id `0` in the existing cookie, which is
what makes it safe: `currentWarehouse` looks the cookie up among real buildings
and falls back when it finds none, so every page that has not been taught about
the combined view keeps showing one building rather than an empty one. Nothing
had to change for that to hold.

It reads and never writes. Combined figures come from running the ordinary,
warehouse-scoped queries once per building and merging in memory, so no query
reads across buildings.

**Counts add; averages do not.** Over 1 Jul – 20 Aug, Florida shipped 427
machines and New York 7. Averaging the two averages gives 443s per shipment; the
truth is 480s. `paceByStage` already returns sample counts, so the combined
figure is the real weighted mean.

## 19 Aug 2026 — the phone could not reach the navigation

"When I go on mobile, the New York and Florida and the admin thing just blocks
up the top tabs, so it's impossible to scroll Inventory, Dashboard, Clients."

Two separate causes, and only one of them was the header.

**The header put everything on one line.** Logo, then the tabs, then the
warehouse switch, the role badge and the account menu. At 375px the right-hand
cluster took most of the width and the tabs were squeezed into a strip too
narrow to read. `flex-wrap` plus `order-last w-full` on the nav is the fix: on a
phone it drops to a full-width row of its own and shares the line again from
`sm:` up. The warehouse switch reads "FL"/"NY" on a phone and the full names on
a desktop — shortened, not hidden, because hiding a control means the floor
cannot do the thing at all.

**Eighteen tables had no horizontal scroll container**, so they pushed the whole
document sideways. The header is stuck to the top, not to the left, so a page
sliding right carried the navigation off the edge with it — the tabs were
unreachable because of a wide table further down the page, which is why fixing
one screen would not have held.

One global rule instead of eighteen wrappers: under 767px a table becomes its
own scrolling box, and `html, body` refuse to be wider than the screen. It
covers every table in the application including ones not yet written. Confirmed
in the compiled CSS:

    @media (max-width:767px){main table{max-width:100%;display:block;overflow-x:auto}html,body{overflow-x:hidden}}

Written up in `AGENTS.md` as "The phone must never scroll sideways", with the
rule that anything added to the header goes in the top row and never alongside
the tabs.

## 19 Aug 2026 — All now means all, on every page

The combined view only ever worked on the dashboard, because that was the only
page taught to fan out across buildings. Everywhere else still called
`currentWarehouse`, which falls back to the reader's own building when the
cookie names something it cannot find — so Inventory on "All" quietly showed
Florida.

Sixteen functions had a hard `warehouse_id = ?`, which returns nothing for `0`.
Rather than sixteen branches, every scoped filter became
`warehouse_id = COALESCE(NULLIF(?,0), warehouse_id)`: a real id filters as
before, `0` compares the column to itself and matches everything. One token, the
same parameter count, 23 filters converted at once.

Nine read pages now derive `scope` from the view and pass it down: inventory,
clients, losses, labelling, scans, pace, processed, employees, finance. Writes
still use `here`.

The dashboard's own fan-out-and-merge was deleted in favour of the same
mechanism, so there is one code path rather than two. Pooled averages come out
correct for free — SQL averages across both buildings' rows instead of averaging
two averages.

Checked figure by figure against each building:

    inventory units       FL 6128 + NY 752 = 6880   all-> 6880  ok
    scans in range        FL 8677 + NY 760 = 9437   all-> 9437  ok
    leaderboard scans     FL 1976 + NY   8 = 1984   all-> 1984  ok
    added today           FL   25 + NY 752 =  777   all->  777  ok
    ... every figure: All == Florida + New York

## 19 Aug 2026 — cancelling a label was Groveland-only without saying so

"Why can't I void labels in New York? I can't find the feature."

It was on the page and refusing to draw. The card lists machines still in state
UNPROCESSED, and a fulfilment-only building books everything in as NEW — so New
York had 1,113 untouched labels and zero offered, and the card hides itself when
its list is empty. It read as missing rather than as empty.

The rule is now the one the comment always claimed: still in the state intake
put it in, with the intake scan the only scan on it. Both the page query and
`voidUnitAction` changed together, since the guard lives in both on purpose.

    cancellable   before      after
    Groveland      3,717      4,317
    New York           0      1,113

TRASH (189) and BUYER (8) stay excluded — a scrap reason is a decision, not a
misprint.

**Two further bugs found while making the change:**

- The void scan hardcoded `from_state = 'UNPROCESSED'`, so cancelling a New York
  label would have written a history line claiming a state the machine never
  held.
- **Restore set the state back to UNPROCESSED unconditionally.** Restoring a
  cancelled New York label would have put the machine into a state its building
  is not allowed to hold. Restore now reads the state back off the void scan and
  falls back to UNPROCESSED only for labels voided before that was recorded —
  which is every existing VOID unit, all of them Groveland, all correct.

### Same day — restore removed

"Remove the option to restore, it makes things messy and prone to accidents,
they can just print a new one."

`restoreUnitAction` is gone and the Restore button with it. The reasoning holds
up: undo sat one row from Cancel on a list that runs to sixty-nine rows, and the
misclick it invited put a machine back into stock rather than taking one out —
the opposite mistake, and invisible afterwards. Printing a fresh sticker recovers
a mistaken cancel at no cost and leaves the history truthful.

The cancelled list stays on the page as a record. It now reads "Cancelled (n)"
rather than "still here, still restorable", and the card says a cancel cannot be
undone before anyone clicks.

The state-aware work done on restore earlier today went with it, which is fine —
it existed to stop restore corrupting a New York machine, and there is no
restore now. The void scan still records the true `from_state`, because a
history line that claims a state the machine never held is wrong regardless.

## 20 Aug 2026 — a model knows what kind of thing it is (v63)

Scrapping is a coffee-machine idea: a dead Magnifica is worth its parts or
nothing, and the trash reasons, salvage and warranty routes were built for that.
The catalog could not tell a Magnifica from a Mavic, so every model carried the
same disposal choices. The owner: "we are not throwing out, for example, broken
drones." They get put aside.

`catalog.category` added, nullable, and backfilled by a guesser that reads the
model number before the item name. That ordering matters — the first attempt
read names only and filed a Lattissima as a spare part, because its description
mentions Nespresso pods, and a Braun blender as an accessory because the copy
says "with plastic jug". DeLonghi and Nespresso machine prefixes are a far better
signal than marketing text.

    coffee 171 · appliance 87 · electronics 40 · accessory 15
    on hand: coffee 4,183 · appliance 952 · electronics 794 · accessory 2

Backed up before the write, count-checked at exactly 313, and diffed against the
file: **0 fields changed outside the new column.** All 18 models that already
carry a scrap route are coffee, so nothing was disturbed.

The catalog page gains a Kind picker and shows "Put aside — not scrapped"
instead of the scrap route for anything that is not coffee.

**Still to do: the scanner itself.** `scan.ts` still offers trash reasons on
every model regardless of category. That is the change that actually stops a
technician scrapping a drone, and it touches the scan state machine, so it is
waiting on an explicit go-ahead.

## 20 Aug 2026 — DJI drones consolidated

Six catalog rows describing four drones, with model numbers from two different
conventions. The Amazon ASINs already had the variants right; the model numbers
were the mess, which is why the fix was a rename rather than a re-mapping.

    M1615K        -> merged into DJIMINI2COMBO  "DJI Mini 2 SE Fly More Combo"
    M16307        -> DJIMINI3                   "DJI Mini 3"
    DJIMINI3      -> DJIMINI3RCFMC              "DJI Mini 3 with DJI RC Fly More Combo"
    DJIMINI3RC    -> unchanged                  "DJI Mini 3 with DJI RC"
    DJIMINI3PRORC -> retired (no units, not sold)
    DJIAIR3S, all Mini 4 -> untouched

`DJIMINI3` had to be freed before it could be reused, so the Fly More row was
renamed first and the plain Mini 3 moved into the vacated number second.

Whole rows from all nine tables holding a `model_number` were exported to
`~/UnlimitedAppBackups/deletions/2026-08-20-dji-consolidation.json` before the
transaction: 7 catalog, 7 units, 15 scans, 7 platform_map, 1 catalog_price. Every
delete count-checked at exactly 1. Afterwards: **0 units pointing at a model that
no longer exists.**

**Serials keep their original model number** — `S154-M1615K-0001-34EE` still
reads M1615K while pointing at DJIMINI2COMBO. A serial is generated once and
never changes; the sticker on the machine says M1615K and rewriting the row would
make the database disagree with the shelf.

**Goflow cannot be fixed through the API.** The products endpoints are create,
read, pricing and tags — there is no way to edit a product's item number or name.
The eight affected product records are listed in HANDOFF.md for the GUI.

## 20 Aug 2026 — the relister: dead links, stuck switches, and an override that should not exist

Three complaints, all real.

**"Waiting to be packed" is accurate.** Both sold machines are still in
Groveland and neither has shipped:

    S23-EC9555M  Opera, with box    CLEANED       1 order link
    S57-EC890W   Dedica Duo white   UNPROCESSED   0 order links

The second is the machine flagged on 19 Aug: sold on eBay having never been
tested or cleaned. Still not shipped, so still catchable.

**The links went to strangers because they point at ended auctions.** A slot
stores the item id of its most recent listing, and `runRelist` updates it after
each relist — but when that auction ends, eBay stops serving the page, and the
url eventually lands on a search or on somebody else's item. Five of the
seventeen slots currently point at an ended listing. The id is now only a link
while the auction is live; otherwise it reads "… · ended".

**Six listings were ON with zero sellable stock** — Cool Touch Fryer, both
Dedica Duos, Dinamica Plus, Magnifica Plus, Magnifica Start. The toggle has
refused to switch a listing on without stock since 18 Aug, but nothing turned
one off when the stock ran out, so they failed silently every night while the
screen said they were running. The runner now switches such a listing off and
says so.

**"Relist today" is gone.** It queued a listing to go up despite being under its
stock minimum — an override for the one rule that stops a machine being sold
before it exists.

### Same day — two listings of one model were cancelling each other out

The owner asked whether an unshipped sale blocks a relist. It does not: the
runner counts only `status = 'live'`, so a sale drops the count and the next run
puts a fresh auction up with a different machine. Selling and shipping are one
system, keeping auctions running is another, and they do not touch.

But the question uncovered a real fault beside it. `auction_listings` recorded
the model and nothing about which listing put the auction up, so the live count
was per MODEL. Two listings share EC9555M and two share ECAM29084SB:

    Opera (no box) wants 1 + Opera (with box) wants 2   = 3 asked for, 1 running
    Magnifica Evo (no box) wants 2 + 29084 wants 1      = 3 asked for, 1 running

One live Opera made both Opera listings believe they were at target.

**v64 adds `slot_id`.** Written at reservation time, before eBay is called.
Backfilled on 22 existing rows: 14 matched by eBay item id (an item id belongs
to exactly one listing, so the match is certain), 5 by a model with only one
listing, 3 left null. A null counts for nothing rather than counting for the
wrong listing.

Effect, measured before and after on live data: "Magnifica Evo 29084 (with box)"
goes from wrongly at-target to relisting, and "Opera (with box)" from 1 to 0
against a target of 2. `auction_listings` backed up to
`~/UnlimitedAppBackups/deletions/2026-08-20-auction-listings-before-slot-id.json`
before the column was added.

## 21 Aug 2026 — "not processed yet" over work that had been done

Three faults on one line of the returns ledger.

1. **The returns bench is a kiosk.** `JOIN employees` is an inner join, so every
   kiosk scan was dropped and the assessor's name came back null — 46 of 127
   returns mislabelled by this alone. Now left-joins both employees and kiosks
   and takes whichever is present.
2. **`>` on two timestamps from one clock read.** `returned_at` and the
   assessment scan are written in the same transaction off a single `nowIso()`,
   so they are equal to the millisecond and a strict comparison excluded the
   scan that did the work.
3. **TRASH did not count as assessed.** Scrapping a returned machine is a
   decision about it, and the person who made that call is what "processed by"
   is asking for.

After: 56 returns show who assessed them, 71 read "not processed yet", and
exactly 71 are genuinely still UNPROCESSED. The figures agree.

## 21 Aug 2026 — the partner can set a price

The owner: the partner buys the product, so he is the one who knows the number.

Deliberately NOT a new cost field. The owner confirmed there is one price per
model for now — "it is simply one number so that we can see the inventory" —
and whether it comes to mean cost or sale price is undecided. Adding a second
column today would have pre-empted a decision he has not made, and the whole
point of consolidating five price columns into `avg_price` yesterday was to stop
having numbers nobody can define.

So: no schema change. `canSetPrice()` and `requirePriceWrite()` admit admin and
partner, `setModelPriceAction` uses the latter, and the catalog page shows the
editor and the Missing Prices card to both. Everything else on that page stays
behind `canWrite`, which is admin-only.

Checked afterwards: admin yes, partner yes, manager no, worker no — a manager
sees no money anywhere else and a price field would be a door around that. The
other 44 admin and manager actions are untouched.

### 21 Aug 2026 — the Specialista Touch could not identify itself

A return came in and the bench was told to pick the model by hand. `EC9455M`
existed in the catalog but had no Amazon mapping — the only Specialista without
one — and a return resolves its model through ASIN → `platform_map`.

`B0F6DY1DGR` → `EC9455M`, backed up first, verified by re-resolving that exact
tracking number. Order 113-4712415-0937048, sold $641.11, unwanted item.

Two ASINs remain unmapped and have been returned before: the DJI Mini 3 Pro
(retired 20 Aug, 9 returns all from May, five of them switcheroo fraud) and a
Braun MQ9199XL. Both need one human decision each.

**On automating this:** measured, not guessed. UPC match 0, model-in-title 0,
model-in-SKU 0 against the 54 unmapped listings — Amazon puts the ASIN in
`product_id`, `item_name` is null on unmapped rows, and their SKUs are
generated. The one signal that works is our own convention: 101 of 251 mapped
listings carry the model number in the seller SKU. A nightly mapper keyed on
that would be deterministic, and it needs the listing to be *created* with the
right SKU. Proposed, not built.

## 24 Aug 2026 — an auction lets go when the goods leave

Fifteen sold auctions were holding machines, four for orders that had already
shipped. The reservation only ended if the packer scanned the one serial the
auction named, and he ships whichever machine of the model is finished.

`SCHEMA_VERSION` 65. `auction_listings.status` gains `shipped`, plus
`shipped_at` and `tracking_number`. eBay's `ShippedTime` is the end of a sale —
it means the label was used and the parcel is moving — and it is taken as such
regardless of which serial went out. That is the rule client sales have always
run on: one serial is one machine of that model and they are interchangeable.

**The machine's own state is deliberately untouched.** A machine leaves stock
when somebody scans it out, because that is the only moment anyone saw it go.
This ends the reservation; the scan ends the machine.

Two bugs found underneath, both in `KNOWN_ISSUES.md`: the duplicate-link check
asked a narrower question than the unique index, which killed the whole run on
its first row once eBay changed its order-number format; and `xmlTags` could not
read a tag with an attribute, which is why every `current_price` and
`sold_price` is null while `bid_count` was always right.

Verified in the SQLite sandbox with `.env.local` hidden: 18 assertions across
six cases, including a reproduction of the stale-order-number failure and a
check that a dry run writes nothing. `check:work`, `scope:check`, lint and
`npm run build` all clean.

**Not done:** the 15 existing rows are untouched. Releasing them is a production
data fix and needs its own backup and its own decision.

**Same day, third cause.** `getSellerOrders` asked for 200 entries per page and
read page one. eBay caps a page at 100 and returns oldest first, so past 100
orders in the window the newest ones — the ones with sold auctions behind them —
were simply not in the response. 115 orders, two pages, thirteen unmatchable
machines. It now walks `HasMoreOrders`. Deployed and confirmed: the four
machines whose orders had shipped released themselves on the next cron run,
carrying eBay's own `ShippedTime` and FedEx tracking number.

## 24 Aug 2026 — naming the machine that actually went out

The auction reserves one machine; the packer ships whichever of that model is to
hand. Both are correct, and the count never depended on the two agreeing — the
machine leaves stock when it is scanned out, exactly as on every other channel.
Confirmed against production: each of the four eBay shipments had a matching
FULFILLED scan of the same model on the same day.

So this adds attribution, not arithmetic. `attributeShippedAuctions` matches an
eBay shipment to the earliest unclaimed FULFILLED scan of that model on that
day, and moves the order link onto the serial that really left. The placeholder
link on the reserved serial is superseded rather than deleted, so a correction
can be compared against what it corrected. It matters on a return: the serial
that comes back is the one that went out.

**It is deliberately allowed to fail.** Attribution is a nicety and the stock
count does not rest on it, so the call is wrapped: a failure is reported beside
the run rather than ending it. A day with no unclaimed scan is reported too,
never guessed — that case means a parcel left without being scanned, which is
the one thing here that would overstate stock, and picking some other machine
would hide it.

Six cases in the SQLite sandbox, including a second run being a no-op and a
scan already claimed by an Amazon order not being stolen.

**Same day, the eBay page.** Three collapsible sections in the order the evening
runs: Listings (open, it is the working list), Reserved for auction, and a new
Sold and shipped. The last one holds nothing — those machines are already out of
the building — so it is a record rather than a queue, and it shows the serial
that ACTUALLY went out where attribution has named it. "not matched" is left
visible on purpose: it means no unclaimed scan was found for that day, which is
the one case where a parcel may have left without being scanned.

Opened at 1280 and at 375. No sideways scroll; the table scrolls itself.

## 24 Aug 2026 — the relister was losing a night in four, and "2 at a time" was never possible

Two listings were live on eBay that the app had no slot for, so nothing was ever
reserved behind them: the TrueBrew `CAM51025MB` (278307499038) and the Magnifica
Evo `ECAM29034SB` (278307576655), both put up by hand. Both now have slots, at
20:30 daily, $299 and $249. The 29034 keeps a minimum of 1 rather than the usual
5 because only two are cleaned; at 5 it would have refused to list and then
switched itself off. The TrueBrew's listing carried the SKU `UVG-CAM1025MB`,
missing a digit — the runner writes `skuFor()` on every relist, so that corrects
itself the first evening it runs, and the listing needs re-mapping in Goflow
afterwards.

**"Magnifica Evo (no box)" was dark for a day and it was the clock, not stock.**
Its start crept 20:40 → 20:45 → 20:46 → 20:50 across 19–22 Aug, so the auction
finished at 21:00 on the 23rd, five minutes after the 25-minute window shut. The
slot read "at target" the whole time the window was open, the auction then ended
unattended, and nothing replaced it until the next evening. Linea Classic lost
22 Aug the same way. Every slot does this on roughly a four-night cycle, because
the drift is structural: eBay ends an auction 24 hours after it starts, and the
replacement cannot go up until then, so the start time can only ever move later.

The fix is to stop the old auction rather than wait for it. When the only thing
holding a slot at target is its own auction, that auction is within 90 minutes of
finishing, and **it has no bids**, the runner ends it and relists immediately —
so the replacement starts at the slot's hour and the drift never accumulates. An
auction with a bid on it is left alone: ending it would destroy a live sale to
keep a schedule tidy, and eBay refuses to end a bid-on auction in its last 12
hours in any case, so this agrees with that rule rather than leaning on it.

**`running` is capped at 1 in code rather than rewritten in the data.** It can
only ever be 1 — one slot is one listing, and a listing cannot be live twice — so
the rule belongs beside the fact it follows from, not in a column somebody can
set back. Set to 2 it did not run two auctions, it ran none: every window it
tried to relist the item that was still up, and eBay refused. Slots 1, 5 and 6
had carried 2 since 13 Aug and had never reached it. "How many at once" is off
the settings form entirely, so saving a slot now posts nothing for it and the old
value corrects itself.

Opened at 1280 and 375 as admin and as partner. The listing cards read `1/1` and
`0/1`, the schedule line no longer claims "2 at a time", the settings drawer
still lays out cleanly with the field gone, and there is no sideways scroll.

## 25 Aug 2026 — New York does the full range, and two guardrails turned out to be fiction

The owner is now selling broken stock to other sellers and taking consignment out
of New York, so New York needs every condition and every station, not just
finished goods. `warehouses.refurbishes` is 1 for both buildings. Backed up
first; one row changed, nothing else touched.

**Looking for what to unlock found that nothing was locked.** New York's limits
were supposed to come from `stationsAllowedAt` and `statesAllowedAt` in
`warehouse.ts`. Neither was ever called — exported, never imported. `GUARDRAILS.md`
listed both as live protections, and the data disproved them: New York held five
units in `VOID`, a state `statesAllowedAt` excluded for a fulfilment-only site.

What actually held New York to finished stock was staffing. All three of its
workers carry `stations=fulfiller` and nothing else, and `processScan` gates on
that. That guard is real and tested; the building-level one never ran.

Both functions are deleted rather than wired up. Wiring them would have
restricted nothing here — New York now refurbishes, so both buildings would pass
— while newly restricting any fulfilment-only site added later. That is a
behaviour change nobody asked for, introduced by code that had never once
executed. `GUARDRAILS.md` now carries the rule that is actually enforced, which
is that a worker may only do the stations they hold.

`warehouses.refurbishes` stays. It still describes what a site does and it labels
the building switch. It is not a guard and no longer pretends to be.

**New York's floor still cannot test or clean**, because those three accounts
hold `fulfiller` only. That is a staffing decision and is one line per person
when the owner says who gets what. Admin work — intake, sales, paperwork — is
unaffected and works in New York now.

## 25 Aug 2026 — a pallet of broken machines is one batch, not thirty-two scans

The owner had 32 broken Magnifica Evo 29063SB arriving into New York to be sold
whole to a client. Everything downstream of that already existed — `bulk_moves`
sells the `salvage` pool, and `/api/sale-document/[id]` prints the invoice — but
there was no way in. Intake offered unprocessed, already-tested and
already-cleaned, so a broken pallet had to be logged as unprocessed and then
scanned to trash one machine at a time before a single one could be sold.

`START_STAGES` gains a fourth entry, **"Broken — to sell whole"**, and
`createUnits` gains a `disposition`, written only when the unit lands in `TRASH`.

**The disposition is the whole point.** TRASH is not the bin, it is the scrap
shelf, and `disposition` says which pile. A TRASH unit with a NULL disposition
sits on no shelf a sale can reach and reads as thrown out, so it would appear on
the Losses page as money gone — stock bought to resell, booked as a loss. Intake
always writes `salvage`, explicitly, rather than reading the model's
`scrap_route`: that field answers where a machine goes when a technician condemns
it at the bench, and it is NULL for most models.

**The kiosk is deliberately untouched.** It never shared this control — it has its
own grade picker and does not import `START_STAGES` — and it already sets
`disposition` from `scrap_route` after creating, which is the right rule for a
machine that arrived and was found dead. The owner asked that its behaviour not
change and it has not.

Verified end to end in New York on the sandbox: 32 units logged as one batch land
`TRASH`/`salvage` with a single `EXISTING → TRASH` check-in scan each; the
Clients page then offers "Sell broken 32"; selling all 32 at $45 writes one
`bulk_moves` row (pool `salvage`, order VIP-BROKEN-001, $1,440) and moves every
unit to `BUYER`.

The invoice itself was not rendered locally. The preview server runs with a
mangled `HOME`, so pdfkit cannot find its font files; the same call renders a PDF
correctly under plain node, and nothing in this change touches `sale-document.ts`.

## 25 Aug 2026 — a client is not a building's client

The owner: clients "should exist everywhere. The history is not there because
it's not from that warehouse, but they should still exist everywhere." Right, and
`buyers.warehouse_id` was doing two jobs at once.

**One was visible.** `clientTotals` filtered `WHERE b.warehouse_id = ?`, so New
York's Clients page was empty. Both clients on file were added in Florida, so
from New York you could not sell to a company you already deal with.

**The other was not, and it was the dangerous one.** `bulkMoveToBuyer` read the
client's building and drew stock from *there*, whatever building the admin was
standing in. Sharing the list without touching that would have meant a New York
sale silently loading Florida machines and marking them sold — stock moving
between warehouses on paper while neither floor changed.

So: a client is shared, a **sale** belongs to a building.

- `clientTotals` lists every client and joins only the sales made in this
  building, filter on the JOIN so a client with nothing here shows zeroes rather
  than vanishing. Both freight subqueries are filtered the same way.
- The Clients history joins `buyers` unfiltered and narrows on `m.warehouse_id`.
- `bulkMoveToBuyer` takes the acting building as a parameter; the action passes
  `currentWarehouse(admin).id`, never a combined-view scope.
- A new client is no longer stamped with a building.
- `buyers` is out of the scoped-table lists in both `scope-audit.js` and
  `audit-invariants.mjs`.

**The audit invariant was asserting the opposite of this.** It checked that every
sale sat in its client's building, which only held while clients were pinned to
one. It now checks the thing that still has to be true: every machine in `BUYER`
has a sale of its model, to its client, **in its own building**. The first draft
of that joined units to moves on buyer and model, which would have failed falsely
the day one client bought the same model from both docks — the `NOT EXISTS` form
does not.

Nothing needed backfilling: every sale so far was made in its client's building,
so `bulk_moves.warehouse_id` was already right on every row. `npm run audit`
passes against production, new check included.

Verified in the sandbox with a client and a sale in each building. New York lists
both clients, Test Broken Buyer showing its $1,440 New York sale and Florida
Client at zero; Florida lists both, the other way round, with Florida's own
working-stock count beside them.

## 25 Aug 2026 — each dock prints its own address (v66)

With New York selling as well as shipping, one company address meant a New York
invoice printing the Groveland street. Right company, wrong dock.

The address moves onto `warehouses`, because that is what it describes. The
company **name** stays a single `settings` row: there is still exactly one of us,
and two copies of one name is two names that will disagree.
`companyDetails(warehouseId)` joins them, and `sale-document.ts` passes
`bulk_moves.warehouse_id` — which is only reliable because the sale started
carrying its own building earlier today.

**Blank falls back per line, not per block.** A building with no address prints
the company settings, so this was safe to ship before anybody typed New York's
in. A building with a street but no ZIP prints its own street and the shared ZIP,
rather than reverting the whole address to the other dock's. Groveland was seeded
from the existing settings by the migration, and only `WHERE address1 IS NULL`,
so re-running can never overwrite something typed since.

The Settings > Company tab now has the shared company block and one address block
per building, all fillable, saved by one button. Empty is stored as NULL rather
than "", so clearing a field restores the fallback instead of printing an empty
line on an invoice. The boxes show what is actually stored, never the inherited
value — a box showing an inherited address looks set, and clearing it would read
as deleting something that was never there.

Verified in the sandbox: Groveland pre-filled from the old settings, New York
blank; typing a New York address saved it; the two sales on file resolve to the
right supplier each (New York's to Brooklyn, Florida's to Groveland); blanking
New York falls back to Groveland; street-only prints street plus the shared city,
state and ZIP.

The PDF itself was not rendered locally — the preview server runs with a mangled
HOME so pdfkit cannot find its fonts. The address selection was verified against
the database instead.

## 25 Aug 2026 — invoices could not be produced at all: pdfkit was being bundled

Reported from production while making a document for a client:

```
The document could not be produced: ENOENT: no such file or directory,
open '/ROOT/node_modules/pdfkit/js/data/Helvetica.afm'
```

pdfkit draws with the standard PDF fonts and loads their metrics at runtime with
`fs.readFileSync` off its own `__dirname`. Next bundles server dependencies by
default, and bundling rewrites `__dirname` to something that does not exist — so
every invoice and every consignment agreement died before drawing a single line.

`serverExternalPackages` now lists `pdfkit` beside `better-sqlite3`, so it stays a
plain `require` and finds its own files. `outputFileTracingIncludes` maps `/*` to
`./node_modules/pdfkit/js/data/**/*` as well: marking it external stops the
rewrite, but nothing in the source imports those `.afm` files by path, so the
tracer had no reason to ship them. 632KB, on every route, against an invoice that
cannot be printed.

**I had this reproduction twice today and called it a local quirk both times.**
It failed identically under `next start` — a real production build — and I
attributed it to the preview server's environment because plain `node -e` with
pdfkit worked. That was the tell, not the alibi: pdfkit works fine until Next
bundles it, so "works in node, fails under Next" was the diagnosis sitting in
front of me. A failure that reproduces in a production build is a production
failure, whatever machine it is on.

Verified under `next start` against the sandbox: the ENOENT is gone and the route
now runs past `buildPdf` to the storage step, failing only on the sandbox having
no storage credentials — which means the PDF itself was produced.

## 25 Aug 2026 — the client paid the freight and the invoice never asked for it

The owner: "when the shipping is paid by the client, it should be a line item for
the price of shipping. I don't know why it's not there."

It was not there because the document had no concept of freight at all.
`client_freight` appeared in the sale form, the table and the Clients page, and
in none of `sale-document.ts`, `document.ts` or `pdf.ts`. The invoice billed the
machines and totalled them, so a sale where the client owed $600 of shipping went
out short by exactly $600.

The reasoning that put it there is in the schema comment: *"Not our money and
never an expense — booking it as one would understate the profit on the sale."*
That is right about our books and says nothing about what the client owes.
Whether freight is our profit is bookkeeping; whether the client is billed for it
is billing. Two questions, one answer applied to both.

**And a second fault underneath it: the document was generated BEFORE the freight
was recorded.** `generateDocument` ran, then `UPDATE bulk_moves SET
client_freight`. Adding a row to the template alone would have fixed nothing —
the stored PDF was built from a sale whose shipping did not exist yet. The
freight write now happens first.

Shipping prints as its own row above TOTAL and is counted in it, with no quantity
and no unit price, because it is a charge and not a machine. Freight WE paid
passes `null` and the row does not appear: it stays an ordinary expense against
the sale, which is where every finance figure already reads it. Consignment
prints no shipping row at all — it carries no money, so there is no column for a
charge and no total for it to join.

Verified by rendering both PDFs and decompressing them to read the text back.
Client pays: `... 32 $45.00 $1,440.00 · Shipping $600.00 · TOTAL 32 $2,040.00`.
We pay: no Shipping row, `TOTAL 32 $1,440.00`.

Only affects documents generated from now on. Ones already stored are fixed
files, which is the point of storing them; regenerate from the Clients page if an
old one needs the line.

## 26 Aug 2026 — Consignment tab (v67)

The owner asked for a working scaffold, not a mock: outstanding for goods already
with a seller, grouped by who owned them.

The existing Clients "consignment" is a *document kind* on a pallet that already
left (`deal_kind`, sale_price 0, `bulkMoveToBuyer` tagging units). That stays.
What was missing is the books after: how many are still out, what the seller
reported as sold, which wires came in, and what is still owed.

New tables sit beside the old ones. `shipments` is inbound trucks. Wires are not
expenses. Report prices are not written onto `bulk_moves.sale_price`. Creating a
placement never calls `bulkMoveToBuyer` and never touches `units`. Remaining is
placed minus sold, so there is no second "stock at VIP" counter.

Splits live on the placement so we are not stuck at 50. Default is 50/50 with
the seller; if the provider is not us, our remainder splits with them (50 of
that remainder is 25/25 of the whole).

The tab is gated like Finance. Money stays off `clientRevenueInRange` until the
owner says otherwise.

### The recon key, confirmed 26 Aug 2026

The owner settled what a match is: *"We place 200 Nespresso, they report 200
Nespresso sold. That is the match."* Product and quantity. Serials stop at the
dock, which is the rule `AGENTS.md` already states for anything that has
shipped, so nothing here pairs a machine to a sale and there is no
one-serial-one-sale requirement to satisfy. That is how it was already built;
what changed is that it is now written down and tested, and no `consignment_*`
table may gain a serial column without the smoke test failing.

The confirmation also exposed a bug, by making the question worth asking. If
unmatched is leftover *quantity of a product*, then a match cannot consume more
of a product than is still out. It could: 250 reported against 200 placed was
accepted and left the placement reading **-50** remaining. Because a provider's
headline sums its placements, that -50 came off genuinely outstanding stock on
other placements, so the figure understated what was out and nothing errored.
Refused now in `createReportAction`, summed across the whole submission because
two lines can each fit and still not fit together, and shown in the preview
before the click. The excess stays unmatched, which is exactly what the owner's
sentence says it is.

### Where a placement comes from, 26 Aug 2026

The owner made the split explicit, and it turns the Clients link from an option
into the main road: **our own product already has a path.** A lot shipped
through Clients with `deal_kind = 'consignment'` has already moved its stock and
already generated its Sale & Profit-Share Agreement. Importing it must read all
of that, not ask him to re-key 535 quantities he has typed once already.

So the form is now two paths rather than one form with a link buried among the
fields, because the two must not be confused:

- **From Clients** — provider forced to us (the goods were ours), seller and
  quantities read off the `bulk_moves` group, the agreement linked where it
  already sits on `invoice_files`. Not copied into `consignment_files`: two rows
  for one document disagree the day one is regenerated, and the rule here has
  always been one row read twice.
- **Manifest** — pre-software lots and third-party goods. These have no Clients
  order and **must never be given one**, so nothing on this path can reach
  `bulkMoveToBuyer`.

Importing is refused twice: the picker hides an imported lot, and a unique index
on `(bulk_move_buyer_id, bulk_move_at)` (v68) catches the stale tab that never
reads the picker again. Provider is decided server-side rather than trusted from
the form, or a posted id would pay a third party a share of our own machines.

He may also download our sheet and upload it. Parsing that PDF back into lines
would be guessing at data we already hold exactly, so the filename is matched
against the generated documents and the answer is *which lot it is*, with the
import offered instead.

### What the 20% actually is, 27 Aug 2026

Worth writing down because the owner asked and did not know the answer himself:
the 20% is **not a company fee and not new**. It is a term of the old VIP
consignment orders, roughly #1 to #5, where Unlimited took the cost of the
goods back first, a 20% selling and fulfilling fee came off for VIP doing the
selling, and the remainder was split 50/50. Orders #6 onward dropped all of it
for a straight 50/50 of gross.

That is exactly why the number lives on the placement rather than in a config
or a constant. It describes deals that were signed, not a rate the business
charges, and a placement created today defaults to `straight` with a fee of 0.
Anyone reading a 20% in the code and generalising it into a company-wide fee
would be inventing a charge nobody agreed to.

One thing recorded so it is not "fixed" later: the fee is a percentage of
**gross**, so taking it before or after the cost recovery gives the same
answer. The order in the code is not a claim about the order in the
negotiation. Charging it on the post-cost figure instead of on gross *would*
change the answer, and that is not what the deals say.

### The real documents, 26 Aug 2026 (v70)

Reading the actual VIP x Unlimited deals, settlements and bank receipts changed
four things, and each one was a figure that would have been quietly wrong.

**Two term regimes, both live.** Orders #1–5 are a waterfall: platform fee off
the gross, our base cost back, then split. #6 onward are a straight split of
the net, which is exactly what `generateDocument()` prints. A hardcoded 50/50
would have overpaid or underpaid every older deal and errored on none of them.
`terms` and `platform_fee_pct` live on the placement; the base cost is the
per-line `cost` that already existed. Loose pods (*sueltas*) need no special
case: a line with no cost recovers nothing and splits the rest, which falls out
of the same formula.

**Refunds come off before the split.** Stated on the settlement: 8,766 less
2,676 is 6,090, and the supplier's half is 3,045. Splitting the gross would
have paid out on money that went back to a customer. Apportioned across every
line of the settlement by what it sold, matched or not, because a settlement
can cover "5 selected SKUs of 83" and its refunds belong to the whole document.

**A wire settles a settlement, not a placement.** Their memo is a date range,
not an order number, and the 20 Jul wire of $3,045.00 is the 13–17 Jul payout
exactly. One placement sells across several shows and one show sells from
several placements, so a placement was the wrong thing for a payment to pay
down. Allocations now carry `report_id`, and what a payment pays each provider
follows that settlement's own split between them.

**Names are evidence, not proof.** A deal says "Nespresso Vertuo (Chrome)"
where the settlement says "Nespresso Vertuo Next (Machine Only)". The old
scorer measured shared words against the *longer* name, so that real pair
scored 22 out of 100 and was never even offered. It now scores against the
shorter name and is capped below the auto threshold, so a name can only ever
suggest and a person confirms.

**The arithmetic left SQL.** With two regimes and an apportionment it could no
longer be checked by eye, and the placement list held a second copy that would
now disagree with the totals. It is one pure function in
`consignment-math.ts`, tested against the figures printed on the real
documents, and every screen reads one book.

**Two leftovers from that move, both found by re-reading rather than by a
failing test.** `shares()` was still exported from `consignment.ts`: dead, but
a complete-looking split function that knew nothing about the fee, the cost
recovery or refunds. Nobody called it, and the next person to need a split
would have found it and believed it. Deleted.

And the placement header printed `seller 50% · us 50%` for every deal. On a
waterfall that is a description of splitting the whole gross, which is not what
happens and not what was agreed: the fee and the cost recovery came first and
the page said nothing about either. It now reads "20% fee, cost back, then
split", with the percentages named as applying to what is left. **The figures
were right the whole time; the sentence above them was wrong**, which is the
harder kind to notice because nothing reconciles a caption.

### The real Drive confirms the shape, 26 Aug 2026 (v69)

The live VIP x Unlimited Drive has three folders: Deals (Consignment Orders),
Settlements (Sales Breakdowns), Payments (Wires). They are the three objects
already built, which is the strongest evidence so far that the model is the
business's own and not one imposed on it.

The one thing missing was the shipping invoice. It exists in real life on a
brokered pickup, and the owner was explicit that it is **not** a fourth thing to
reconcile. So it is proof and a cost on a placement: a `consignment_files` row
carrying `doc_type = 'shipping_invoice'`, beside the manifest, appearing in no
figure. `doc_type` exists because `kind` only says what a document hangs *off*,
and a placement can now hold two documents that mean different things.

Offered in both modes, because a brokered pickup happens whether the lot came
from Clients or from a manifest.

**Freight is recorded and not netted**, and that is a deliberate refusal rather
than an omission. Whose cost a pickup is has not been decided, and deducting it
would answer that question silently, in the owner's money. The placement page
says the freight is not taken off any share, so the gap is visible rather than
inferred. The smoke test asserts that filing a shipping invoice moves no figure.

**Caught in review, worth recording:** the mode toggle was disabled when nothing
was left to import. That produced a button that ignored the click with no way to
say why, and it hid the one sentence that explained the situation. A control
that cannot explain itself is worse than one that reports an empty list.

## Delete an unmatched consignment placement (27 Aug 2026)

Yehuda imported VIP ORDER #009 as placement id 1 by accident. Production had no
way to remove it, and the unique index on `(bulk_move_buyer_id, bulk_move_at)`
blocked a second import.

**Admin-only delete on the placement detail page**, with a two-step confirm and
danger styling. Refused when any line has `sold_qty > 0`, when a wire is
allocated to the placement, or when a report still references its lines. Deletes
`consignment_placements`, its lines, `consignment_files`, and storage objects.
Does not touch `bulk_moves`, `units`, Clients sales, or `sale_price`, so the
Clients lot stays and can be imported again.

## Document the Consignment tab + UX rebuild brief (27 Aug 2026)

Docs-only PR. No product code.

**HANDOFF.md** now carries: how the live tab works (VIPLiquidations, Drive
read-only, two ingest paths, terms, settlements, wires, delete, historical
ingest plan); **OPEN — Consignment UX rebuild** quoting Yehuda's 26 Aug night
complaint (Dan Heisler default, From Clients vs Manifest confusion, Placement
wording, split terms); and **Where the Consignment tab lives** — verified file
map for Claude in Cursor.

**OWNERS_MANUAL.md** — operational consignment section expanded; admin recovery
SQL fixed to `Yehuda67`; schema version corrected to 70.

**ROADMAP.md** — pointer to the open UX work.

Stale fixes: HANDOFF admin login `Yehuda67`; top nav lists Consignment.

**Not built (Claude's job):** Settings → Companies, real sellers vs clients,
Deal/Settlement/Payment labels, simplify or collapse ingest paths.

## 27 Aug 2026 — Consignment: the three folders are the page

The owner, back from trying Cursor: the tab is right in substance and wrong to
look at. *"It's just a really bad design. It's very not intuitive... There's
three steps. There's three columns, three pillars. The placements, the reports,
and the wires."*

He is describing the model the docs already state — Deals, Settlements, Payments,
the three folders of the real VIP Drive — and the home page was not showing it.
**It was one table of providers and three buttons.** With three placements, two
settlements and two wires on file, the page displayed not one of them: the three
objects this entire tab exists to track appeared only as verbs in the top-right
corner, and two thirds of the screen was empty. To see a placement you had to
know to click a provider first.

So the three are the page, laid out in the order the money actually moves: goods
go out, a settlement says what sold, a wire pays for it. Each column carries its
own recent list and its own add button, so the action sits with the thing it
creates rather than in a row of three rival buttons where nothing said which came
first. Numbered 1-2-3, because the order is the model.

**The redesign exposed a real contradiction and it is now fixed.** "Paid in" read
$0.00 while the Wires column beside it showed $3,498 and $3,045. Both were
correct: `paidIn` counts what a wire has been **allocated to a settlement**, and
neither had been. The tile was stating a total without saying which total. It now
names the unallocated remainder, and "Owed to us" names the unmatched report
lines. Two zeros that looked like a broken page now say what to do next.

**The tab moved right of Finance, behind a divider, in violet.** Consignment is
goods that are not ours, sold by somebody else, settled on paperwork rather than
on our own scans. Between Team and Finance it read as one more view of our own
operation. The divider is a hairline rather than a margin: this row scrolls
sideways on a phone, where extra space just reads as the row having ended.

`recentPlacements`, `recentReports` and `recentWires` are new in
`lib/consignment.ts` — small, recent, every provider. Placement figures come from
the same `loadBook` the provider totals do, so a placement cannot read one way on
the home page and another way one click deeper.

Nothing about the model, the arithmetic or the schema changed. This is the same
book, shown as what it is.

Opened at 1280 and 375 against seeded data — three placements, two settlements,
two wires. Columns stack in pipeline order on a phone and nothing scrolls
sideways.

### Two of the owner's four complaints, from the handoff that landed mid-rebuild

The Cursor agent's `OPEN — Consignment UX rebuild` section reached `main` while
this was being built, and it carries the complaints in the owner's own words.
Two are fixed here.

**"Placement / Upload report / Record wire — he hates Placement and wants Deal /
Settlement / Payment to match the Drive folders. Standing request."** The columns
now say Deal, Settlement, Payment. The tables and the code still say placement,
report and wire, and should: renaming a schema to follow a label is how a
migration gets written for a word. **The screen is what he reads.**

**"New placement → Seller defaults to Dan Heisler. Nonsense on open."** It did.
`listSellers()` was `ORDER BY name` and the form took `sellers[0]`, so the first
client alphabetically was silently proposed as the consignee of somebody else's
goods. Dan is a bulk buyer who has never taken a consignment.

Nobody is pre-selected now — the field opens on "Who is selling these?", because
a form that opens with the wrong answer already filled in is worse than one that
opens empty: a wrong default looks like a decision somebody made. And
`listSellers()` orders by how many deals each has actually taken, so
**VIPLiquidations — 3 deals** leads and the clients follow. `buyers` really is
both lists today, so this cannot tell a client from a consignee by type; what it
can do is say who has done this before and put them where the eye lands.

**Still open, and larger than a layout pass** — a real seller concept separate
from clients, Settings → Companies with several addresses each, and collapsing or
explaining the two ingest paths. Those are in the handoff and are not attempted
here.

## 27 Aug 2026 — Consignment is a tally, not a feed

The owner, on the version that listed recent documents in three columns:
*"everything should be tallied up. We're not here to show individuals unless you
click open."* He is right, and it is the same point he made about the money:
what he opens this tab for is what a counterparty is holding and what they have
paid, **lifetime**. What happened on the 22nd is proof, and proof belongs behind
a disclosure.

So the page is now one counterparty's running total. A **seller selector** picks
who — two sellers' books added together is a number that describes nobody — and
whoever has actually taken goods leads the list.

**"Unallocated" is gone, and it should never come back.** It came from
allocating a payment to a settlement, which the owner had already ruled out:
*"they might send one wire for two shows or half a show's wire and half a show's
wire. The money's not gonna add up. It's about the items adding up."* A figure
computed from a rule nobody follows reads as an error in the data when it is an
error in the screen. **"Unmatched" is gone too** — it named a problem and offered
no way to fix it, which is worse than silence.

**The layout states which things relate.** Deals and settlements are stacked on
the left because they reconcile against each other by item; the difference
between them is what is still out. Payments sit alone on the right because they
are a separate reckoning that only accumulates. Every list scrolls inside its own
256px box, because there will be hundreds of these and the page must not grow
with the paperwork.

Each row says whether its PDF is filed. A figure with no document behind it is
one nobody can check, so its absence is stated rather than implied.

`consignmentTally(scope, sellerId)` is the one query behind it.

## Every consignment figure now has its document behind it (27 Aug 2026)

The VIP Liquidations book was already complete and reconciled — 8 deals, 29
settlements, 9 wires. What was missing was the proof: 16 of the 46 originals
were filed, so most rows on the tally read "no PDF".

All 46 are now attached. **Every deal, settlement and wire has its Drive original
against it, byte for byte** — nothing was regenerated, because the Drive rule
sheet forbids rebuilding a document and the original is what makes the figure
checkable.

**The bug that made this take two passes was a title spelled two ways.** The same
PDF arrives from Drive with a real em-dash in its name, or with the mojibake a
UTF-8 title read as latin-1 produces. `_files.mjs` de-duplicated on the filename,
so those were two documents to it: 26 rows got filed against 16 documents, and
ten had to be deleted from the table and from the bucket afterwards.

Two changes so it cannot happen again:

- **`_files.mjs` keys on the record, not the filename.** One placement, one
  document. A record already carrying a file is skipped whatever the incoming
  file is called.
- **`harvest.py` normalises the title before using it as an identity.** Every
  dash variant, and the mojibake triple, collapse to a plain hyphen. It collapses
  whitespace and nothing else — padding the hyphens spaces out the leading ISO
  date and the date stops being readable at all, which is a different way to lose
  every document.

Verified against production afterwards, not against expectation: every record has
exactly one file and none has two, and all 46 stored objects were fetched back
and their byte counts compared against the row. 46 fetched, 0 wrong.

The book itself is unchanged: 2,946 units placed, 2,093 sold, $86,044.91 gross,
$44,647.65 received.

## The tally opens its documents, and the provider is the control (27 Aug 2026)

Two things were wrong with the consignment tally, and the owner named both.

**Nothing opened.** *"When I click the PDF, it should open. When I click the
order, it should open."* Every row carried a badge saying whether its document
was filed and then refused to show it, which made the badge a taunt: the whole
point of attaching 46 originals is that a figure can be checked. `TallyDoc`
carried `files: number`, a count, which could answer "is there one?" and nothing
else. It now carries `fileId`, so the row can go there.

The row label opens the record (`placements/[id]`, `reports/[id]`) and the badge
opens the document at `/api/consignment-files/[id]`. Payments have no page of
their own, so the label opens the document directly rather than being a dead end.

**The seller was the control and the provider was not.** Backwards. *"The only
seller is really VIP Liquidations... the seller's never gonna change. The
providers will change."* So the seller is stated in the sentence under the
heading and the provider is the `<select>`. `consignmentSeller()` reads whoever
has actually taken goods rather than hardcoding an id, so it stays right if a
second one ever appears and invents nothing if the table is empty.

**Only deals carry a provider, and the screen says so.** `consignment_placements`
has `provider_id`; a settlement says what sold and a wire says what arrived, and
neither names whose goods they were. Deals narrow with the same
`COALESCE(NULLIF(?,0), col)` token the warehouse scope uses. Settlements and
payments stay the whole book, and say that where the number is, not in a footnote.

**"Still out" per provider is `null`, not 0.** Sold reaches a provider only
through a report line matched to a placement line, and **no line is matched
today** (0 of 175). Printing 0 sold against a provider whose goods plainly sold
is not a smaller truth, it is a different claim. So the band reads "Not known
yet" and says why. The day the lines are matched it starts answering on its own,
with no code change.

Verified on the sandbox at 1440px and at 375px (no sideways scroll), with a
second and third provider present so the narrowing was actually exercised. The
signed-URL path was proved separately against production: six files sampled
across all three kinds, every one signed, fetched and opened. A further check
confirmed **every one of the 46 documents sits on the record its own title
names** — order number for deals, date for settlements, date and amount for
wires.

## Order #9 gets its document, and the sweep learns to read it (27 Aug 2026)

Order #9 came in through Manifest without its PDF, so it was the one deal on the
tab with nothing behind it. Its document was in Drive all along, in the drive
root rather than the Deals folder, which is why the sweep never saw it.

It was also named differently. Every other deal is `Consignment Order #7.pdf`;
this one is `2026-08-13___Consignment_Order__9.pdf`, with no `#`. `harvest.py`
read the order number with a pattern anchored on `#`, so even handed the file it
would have filed it against nothing. It now reads `(?:order|deal)\D*(\d+)`,
which handles both spellings. A plain `(\d+)` would have matched the year.

47 documents, 47 records, none doubled. The file was fetched back through a
signed URL and opens: 12,943 bytes, `%PDF-`, matching the row.

**They open inline, which is the whole point.** The stored objects carry
`Content-Type: application/pdf` and no `Content-Disposition`, so the link opens
the document in the browser's own viewer and downloading is the viewer's own
button. No separate download route, and nothing that hands you a file when you
asked to look at one.

## The Ship button did nothing when a line asked for more than the shelf (27 Aug 2026)

Reported as "I'm selecting consignment, I'm clicking it and nothing happens". It
is not about consignment. It happens whenever a line asks for more units than are
on that shelf, which is exactly what you are doing when you are short.

The quantity cell carried `max={r.have}`. Three other things in the same form say
over-asking is fine:

- the total clamps with `Math.min(n, r.have)`, so the button already reads
  "Ship 8 units" when you typed 20;
- the amber banner says **"One line asks for more than is on the shelf — only
  what's there will move"**;
- `bulkMoveToBuyer` moves what it has and reports the rest, which is how the
  "1 is on an eBay auction right now" message exists at all.

`max` disagreed with all three. The browser refused to submit, and because the
invalid cell sits in a table that scrolls itself on a phone, the validation bubble
had nothing on screen to point at. No message, no submit, dead button.

`max` is gone. `min="0"` stays. Nothing on the write path changed: the server was
always the thing deciding how many actually move.

Reproduced before the fix (`formValid: false`, *"Value must be less than or equal
to 8"*), and after it a real submit of 20 against a shelf of 8 shipped 7 and said
why: **"Only 7 were available on that shelf (20 requested). 1 is on an eBay
auction right now and cannot be sold twice."**

**The rule this bought: a limit the page has already talked you out of must never
also be enforced silently.** If a form explains that it will do something
sensible with your input, it has to accept the input.

## Ship was pressed four times and moved 802 machines instead of 421 (27 Aug 2026)

Reported as "the PDF total is double". The PDF is right. The shelf was not.

`VIP ORDER #010` has 31 `bulk_moves` rows at one moment. Run-length encoding the
1,337 bulk-move scans shows why: the same models repeat, in the same order, four
times over, each run smaller than the last.

```
 1. ENV120C ×101 | 2. ENV120B ×33 | ... | 21. EC9255M ×48     <- press 1, 421 units
22. ENV120C ×101 | 23. ENV120B ×1  | ... | 26. EC9255M ×48     <- press 2
27. ENV120C ×101 | 28. ECAM29084SB ×4 | ... | 30. EC9255M ×38  <- press 3
31. ENV120C ×31                                                <- press 4
```

Models that had run out simply produced no row, because `bulkMoveToBuyer` only
writes one when `moved > 0`. Each press took whatever was still on the shelf.
421 were meant to go. 802 went. `bulk_moves` and `units` agree exactly on 1,337,
so nothing is double-counted anywhere — the machines really moved.

**The cause was a plain `<button>`.** `SubmitButton` has existed for exactly this
since the day the client "Dan Heisler" was created twice 1.26 seconds apart, and
its own comment says so. It was never carried to the one form that moves stock,
which is the form where an extra press is most expensive: a pallet is hundreds of
round trips and takes real seconds, and the page said nothing while it worked.

`SubmitButton` gained an optional `disabled` so it could take over from the
hand-rolled `disabled={totalUnits === 0}`, and the Ship button now uses it.
Verified in the browser by sampling the button every 25ms across a press:
`Shipping…|disabled=true` on the first frame, and the sale completed.

**The rule: any button that starts a server action disables itself.** Not the
small ones, not the ones that felt fast in dev. If it writes, it guards.

Still open, and worth its own decision: `performed_at` is noon of the chosen
date, so a *genuine* second shipment to the same client on the same day also
merges into one document. The browser guard does nothing about that.

### Undone, 27 Aug 2026

The owner's pallet sheet totals **421**, which is press 1 exactly. Presses 2-4
were reversed: 381 units returned to the shelf, the 10 duplicate `bulk_moves`
rows deleted, and the 381 bulk-move scans deleted with them.

**The scans had to go, not just the rows.** They carried `accepted = 1` and
`bookkeeping = 0`, so they counted as work somebody did, and `npm run audit`
asserts that an accepted scan actually moved a machine. Left behind they would
have credited 381 machines of work that never happened — the same failure as 18
Aug. They are preserved in the backup file, which is where a retired row belongs.

**Each unit went back to the state its own scan recorded**, read from
`scans.from_state` per serial rather than assumed — some were CLEANED and some
NEW, and guessing one for all would have quietly promoted 100-odd machines.

Verified: 381 restored, every other column byte-identical, drift 0. Order #010
now reads 421 units across 21 lines, VIP holds 956, and `npm run audit` passes
every invariant including "an accepted scan actually moved the machine".

Backups: `2026-08-27-vip010-duplicate-presses-{units,scans,bulkmoves}.json`.

## A payment says when, not just which (27 Aug 2026)

The Payments rows were labelled with the bank confirmation number alone —
`TZ2J53AER`, `T4CHSN8R8`, `xmx2t02gw`. That identifies a wire and says nothing
about it. Nine of them in a list is unreadable, and the one thing anybody is
scanning for, the date, was the one thing missing.

The date now leads the label: **`2026-06-10 · TZ2J53AER`**. It is inside the
link rather than beside it, so the whole thing is one target on a phone.

Deals and settlements are untouched. A settlement's label already *is* its date,
and doubling it would be noise. Deals still show only an order number, which has
the same weakness, but that was not what was asked.

Checked at 375px: the longer label does not clip and nothing scrolls sideways.

## A deal imported from Clients already had its document (27 Aug 2026)

`VIP ORDER #010` was created as a client sale, which generated its agreement, and
then imported into Consignment. The tab said **no PDF** about a document that had
existed since the moment the sale was made.

The import carries `bulk_move_buyer_id` and `bulk_move_at`, which is the sale.
The sale's document is an `invoice_files` row against one of that sale's
`bulk_moves`. Nothing joined the two, so the proof was one hop away and invisible.

**It is not copied into `consignment_files`.** The row already exists, and two
rows for one document is two things to keep in step — the trap this codebase
names as "if the same fact can be reached from two screens, it must be one row.
Not two rows kept in step, one row, read twice." A deal now resolves its document
in order:

1. an uploaded original, which is the signed agreement and wins;
2. failing that, the current generated document of the sale it was imported from.

Filtering on `archived_at IS NULL` means **regenerating the sale document changes
what the Consignment tab opens**, with nothing to synchronise. That mattered
immediately: #010's document was regenerated from 802 units to 421 an hour
earlier, and the tab follows it.

`TallyDoc.fileId` became `fileHref`, because a deal's proof now lives at one of
two routes and an id could no longer say which.

Checked against production: all ten placements resolve to a document, none to
none. #010 resolves to `/api/sale-document/17`.

A backtick inside the SQL comment broke the template literal on the first
attempt. Fourth time on this codebase. **No backticks inside a template literal,
including in comments.**

## The Jul 28 - Aug 21 gap, filled (27 Aug 2026)

Four settlements and three wires, from the documents Kevin sent. The last
settlement on file was 24 Jul and the last wire 28 Jul, so a month was missing.

| Settlement | Units | Gross | Deducted | Payout |
|---|---|---|---|---|
| 28-31 Jul | 189 | $6,349.34 | — | $3,174.67 |
| 3-7 Aug | 188 | $4,808.61 | — | $2,404.31 |
| 10-14 Aug | 398 | $16,256.15 | $482.10 refunds | $7,887.03 |
| 17-21 Aug | 473 | $21,565.24 | $640.00 allowance | $10,462.62 |

The wires tie to them to the cent, and not one to one: **11 Aug ($5,578.98)
covers two settlements at once** — 28-31 Jul plus 3-7 Aug — which is the pattern
the owner described in the first place. 17 Aug pays 10-14 Aug, 25 Aug pays
17-21 Aug.

**17-21 Aug needed a decision.** It carries two deductions the schema has one
field for. The 70-unit Vertuo Next reversal is already inside the product lines
("Product figures reflect the 70-unit adjustment"), so the ADJUSTED quantities
are what was recorded: 473 units, $21,565.24. The $2.00-per-unit machine
allowance ($640.00) went in `refunds`, because that is what the field means —
money off the gross before anybody's split. Together they reproduce $10,462.62
exactly.

**Wires record the transfer amount, not the total.** KEMAZ adds a $1.00 send
fee; it is their money and never arrives, and the schema says so.

The script refused to write unless every payout fell out of its own lines, and
unless no period or confirmation number was already present. Verified afterwards
by recomputing each payout from the stored rows.

### Two things found while verifying

**The smoke test had a check that could never pass.** `check("no unit went to
BUYER", after.buyer, 0)` compared against a literal 0 while every check around it
compared against the starting fingerprint. Any sandbox that had ever sold to a
client failed it forever. What is being asserted is that consignment moved
nothing, which is `before.buyer`. Fixed; `check:consignment` is ALL PASS again.

**Placed is 3,902, not the 3,367 predicted.** The 2,946 quoted earlier covered
orders #001-#008 and did not include #009's 535. Still out is **561**.

## The gap documents, filed (28 Aug 2026)

Every settlement and wire added yesterday now carries Kevin's original. Six
documents attached, each verified by hash: uploaded, downloaded back, md5
compared, and only then given a row. A file that did not arrive intact must not
get a row saying it did.

Coverage is now **33 of 33 settlements** and **11 of 12 payments**. Deals read 9
of 10 in a raw count, but #010 is not missing — it resolves through its client
sale's document, which is the join added yesterday.

**The one genuine gap is the 25 Aug wire ($10,462.62).** It exists only as a
screenshot. Rule 3 of the Drive sheet forbids reconstructing a document from one,
and the same logic applies here: a rebuilt receipt is not the receipt. It needs
the bank PDF.

### Drive: three of six, and why it stopped there

`create_file` takes base64 inline, so uploading means reproducing the encoded
file verbatim in a tool call. That is fine for a small document and reckless for
a large one: a single substituted character yields a same-length, corrupt PDF, in
a folder other parties treat as a source of truth for money. The MCP exposes no
`md5Checksum`, so there is no cheap way to prove the upload landed byte-perfect.

Uploaded and size-matched exactly:

- `2026-08-17 to 2026-08-21 — Sales Settlement.pdf` (6,669)
- `2026-08-11 — Wire Payment $5,578.98.pdf` (8,206)
- `2026-08-17 — Wire Payment $7,887.03.pdf` (8,197)

Still to go: the three large settlements (39,737 / 38,535 / 56,280 bytes).

The browser route was tried and abandoned: Drive builds its file input only when
the native picker opens, and simulating a drop still needs the bytes in the page,
which is the same problem.

### How the large files finally reached Drive (28 Aug 2026)

The Drive MCP's `create_file` only takes the file as base64 **inside the tool
call**, which means transcribing it. Up to roughly 11,000 characters that comes
out byte-perfect; at 53,000 it does not, and Google rejected the attempt outright
as invalid base64. Retrying is a coin flip, and a same-length corruption would
have passed silently into a folder the counterparty reads as truth for money.

The way through was not a bigger transcription. It was **never transcribing at
all**:

1. Stage the files under their final names in a directory the session may read
   (Downloads is not one; the working directory is).
2. In the Drive tab, click **New -> File upload**. Drive builds its own
   `input[type=file]` in the DOM at that moment.
3. Remove any other file input so the element is unambiguous, then hand the
   extension the **paths on disk** — it reads the bytes itself.
4. Drive picks up its own input and uploads.

Byte counts on Drive match the originals exactly: 39,737 / 38,535 / 56,280.

**The lesson: when a tool wants a large blob as a parameter, stop feeding it the
blob and find the path that moves bytes instead.** The first synthetic
drag-and-drop attempt failed too — Drive ignores an untrusted `drop`; using its
own upload input is what worked.

## 28 Aug 2026 — the consignment tab learns to open twice, and the 561 turns out to be wrong

Two things happened in one sitting: an audit of the matching, and a rebuild of
how the tab discloses.

### The audit

`0 of 199` settlement lines are matched to a deal line. Not "few" — none, ever.
The reason is structural rather than neglect: `suggestMatch` auto-matches only
on a SKU or model number agreeing (score 80+), and a name resemblance is capped
at 79 on purpose, because a deal saying "Nespresso Vertuo (Chrome)" against a
settlement saying "Nespresso Vertuo Next (Machine Only)" is evidence and not
proof. **Not one of VIP's 199 settlement lines carries a SKU.** So nothing can
ever reach the threshold, every line falls to the name score, and every line
waits for a human confirmation. There was also no screen anywhere that showed a
match, which is why nobody knew.

Matching does not feed the headline numbers at all. Placed is every deal line
summed, sold is every settlement line summed, still-out is the subtraction.
Unmatched product is fully counted in both. Matching only drives the
per-provider figure, which is why choosing a provider prints "not known yet".

**And the still-out number is wrong.** Pods are counted as units on both sides
and do not mean the same thing:

| | placed | sold | difference |
|---|---|---|---|
| machines | 3,696 | 2,548 | **1,148** |
| pods, sleeves, samplers | 206 | 793 | **-587** |
| combined, which is what the tab prints | 3,902 | 3,341 | 561 |

Minus 587 is impossible, and the impossible number is cancelling 587 real
machines. A deal writes "Box of loose pods - 1" and "Pod sleeves - 58"; a
settlement writes "10 CT Nespresso Vertuo Pods Assorted - 453". 762 Vertuo pod
bundles were sold and no Vertuo pods were ever placed as a line, so there is no
conversion factor to recover, now or later. Pods reconcile in dollars or not at
all.

Grouped by product, 31 of 34 groups reconcile. The three that do not are worth
keeping written down: **Braun small appliances** is 32 short because "Braun
(assorted models) - 67" is a bucket that has to cover several models at once;
**Hoover** is 8 short (10 "washers" placed against 18 carpet cleaners sold); a
**Triforce blender** sold once on the 20 Jul settlement and appears on no deal.

### The rebuild

A product-by-product table was proposed for the front page and rejected the same
hour. The owner: *"why am I seeing these microstages on the main page they must
be within their respective stage."* He is right, and it is the same lens rule
this codebase already runs on. A product breakdown is not a fourth thing beside
deals, settlements and payments. It is what each of those three is made of.

So the tab now opens twice. A section opens to its documents; a document opens
to its items. `TallyDoc` grew a `lines: TallyLine[]`, filled by three flat
queries — one for deal lines, one for settlement lines, one for wire
allocations — grouped in memory afterwards. One query per document would be 55
round trips today and hundreds later, and running them concurrently would nest
`Promise.all` across the pool, which is what took the dashboard down on 17 Aug.
Sequential and flat is neither.

The last column of an opened document is the matching, shown where it happens
rather than on a page of its own. A deal line says how much of it has sold; a
settlement line says which deal it draws from. Today every one of them reads
**"not linked"**, and printing that is the whole point: the state was previously
invisible, and invisible is why it stayed at zero for three months.

Payments open to the settlements they cleared, where somebody has recorded that.
Nobody has: `consignment_wire_allocations` is empty for all 12 wires. That is
deliberate and is not to be backfilled — *"they might send one wire for two
shows or half a show's wire and half a show's wire. The money's not gonna add
up. It's about the items adding up."* The section reads allocations and never
derives one.

**Still open, in order:** pods out of the unit count; a place to record what the
seller wrote off and what we replaced without paperwork; and the buckets
themselves, so "Braun assorted" can legitimately absorb several models.

## 28 Aug 2026 (later) — buckets, and the number finally agreeing with itself

The morning's audit said line-to-line matching had never run: 0 of 199, three
months, no screen able to fix one. The afternoon's job was to work out why the
effort had failed, and it turned out the effort was fine and the design was not.

**Line-to-line asks for a precision the paperwork does not have.** "Nespresso
Vertuo Next (Machine Only)" sold 1,716 units against five different deal lines,
so there is no single right answer to pick. `Braun (assorted models) — 67`
cannot point at a model at all. And it is 199 decisions now plus six per
settlement forever, which is a cost that never stops.

The owner named the fix without naming it: *"we have to have a more free way to
track these items that doesn't have to coincide with an actual item from
database."*

**So a NAME goes in a bucket, not a line in a line.** VIP writes 85 distinct
product names, we write 77, both land in about 34 buckets. A name repeats — "10
CT Nespresso Vertuo Pods Assorted" is on 19 separate settlements — so mapping it
once maps all 19 and every settlement that has not arrived. 162 one-time
decisions instead of an unbounded stream, and the ongoing work is only names
nobody has seen before.

Two tables, `consignment_buckets` and `consignment_bucket_names`, SCHEMA_VERSION
71. **Neither line table is ever written.** A settlement line keeps saying what
the settlement said and the classification sits beside it, joined at read time,
so a re-classification cannot destroy a document and a wrong bucket costs one
click. That is also what makes asking a person for 152 mappings reasonable.

`kind` is the pod fix, and it is the honest half of it. A machine goes out one
and comes back sold one. A pod goes out as a box nobody counted and comes back
as a 10-pack. 762 Vertuo pod bundles were sold and **no Vertuo pods were ever
placed as a line**, so there is no conversion factor to recover and there never
will be. A consumable bucket reports revenue and refuses to report a holding.

### The join is in JS, on purpose

Normalising a name needs a regex replace. Postgres spells it `regexp_replace`;
SQLite does not have it. This app runs both. The whole book grouped down is ~162
names, so `nameKey()` is the single definition of sameness, used at write time
and read time, with no second one in SQL to drift from it.

### One number, one source

Seeding produced 36 buckets, 152 names, 0 unmapped, and machines placed 3,696
less sold 2,548 = **1,148 still held**. Merging Braun into one bucket turned the
morning's impossible -32 into +144, exactly as predicted.

Then the tab still said **561**, because `stillOut` was computed on the home
page as `placedUnits - soldUnits` over every line. Two screens, one question,
two answers — the first failure this codebase names. The headline now calls
`holdingByBucket`, the same function the breakdown calls. Verified on the
sandbox: home and breakdown both print 104.

Two buckets still do not reconcile and are left showing, because a negative is
the only self-check the reconciliation has: **Hoover** (10 placed as "washers",
18 sold as carpet cleaners) and a **Triforce blender** sold once and never
placed.

### Found while checking, not fixed

`scripts/scope-audit.js` cannot see a file whose comments contain apostrophes.
Its extractor treats `'` as a string delimiter, so "VIP's" and "De'Longhi" in
prose scramble the pairing and hide every query in the file. Proved by deleting
a `wh()` call from the new lib and watching the audit still report zero. The
file now carries a `scope-ok:` note so it is accounted for deliberately.
AGENTS.md treats a zero from that script as proof; it is proof only for files
the parser parsed. In KNOWN_ISSUES.

`npm run check:consignment` needs Node 25 — `better-sqlite3` is compiled against
NODE_MODULE_VERSION 141 and the `node` on PATH is v22. Run it with
`PATH=/opt/homebrew/opt/node/bin:$PATH`. ALL PASS there.

## 28 Aug 2026 (evening) — warranty switched off, and a wrong turn on the way

Owner: *"can we just remove the warranty option for now and put it in the notes...
essentially the Specialista acts the same way as the Magnificas."*

The six EC9xxx models move from `scrap_route = 'warranty'` to `'salvage'`, which
is what the twelve Magnifica and ESAM models already carry. Warranty stops being
reachable: no catalog row points at it, and nothing was on the pile, so no
machine moved. The disposition, the labels and the truth-table rows all stay, so
pointing a model back at `warranty` turns it on again with no code change.

**The wrong turn is the part worth recording.** He said "throw those out" and
"the bin", so the first attempt set the six models to `trash`. That would have
been a quiet regression: `protectedModel` in `scan.ts` is
`scrap_route === 'salvage' || 'warranty'`, and it is the condition that puts
**"I'm taking parts off it"** on the tester's screen. Routing them to `trash`
would have removed the strip button from every Specialista, which is the exact
capability he was asking to keep — his own words, once he corrected me: *"he is
able to select the Magnifica as parts, then 'I took parts off it, I wanna throw
it out'."*

Corrected to `salvage` and verified field-by-field against the same backup taken
before the first write, so the round trip cost nothing. But the lesson is that
**"throw it out" is a destination, not a route.** Domingo still gets the machine
to the bin; he does it in two scans through the strip pile, and that path only
exists because the model is protected.

Both writes: whole rows exported first, transaction with a count check, then a
diff against the backup asserting `scrap_route` was the only field that moved.
Models named one by one rather than `WHERE scrap_route = 'warranty'`, so a
seventh model added tomorrow cannot be swept up by a script written today.

## 31 Aug 2026 — a manager may edit the model list

Owner: *"can you give Jason the ability to edit the models... I'm starting to
remove myself from the business in a managerial sense."*

`canEditCatalog` (admin or manager) now covers `upsertModelAction` and
`setCategoryAction`. Everything else on that page stays where it was, and the
line is money: a manager sees none anywhere in this application, so
`setModelPriceAction`, `setClientPricesAction` and the sheet upload stay admin
(or partner, for the one price field). `setScrapRouteAction` stays admin for a
different reason — it is not a description of the model, it decides where the
scanner sends a scrapped machine.

Two things had to move for the permission to be reachable at all. The Settings
link in the account menu is admin-only, so a manager had no route to the page;
he now gets a direct **Models** link. And `SettingsTabs` accepted `isAdmin` and
ignored it, which was harmless while only admins could open any of it — a
manager would have seen three tabs that each bounce him back to the dashboard.
Non-admins now see Catalog and nothing else.

**Deleting turned out to be a question with no code behind it.** He asked for a
delete that tells a manager to request one from an admin. Nothing in the
application deletes a catalog row — `importCatalogAction` upserts and never
removes — so there was no button to guard. Rather than build a delete in order
to refuse it, that is now a GUARDRAILS row saying it is withheld from everyone
and that adding one later is a decision, not a gap. Units outlive the decision
to stop buying a model, and a deleted row would leave stock pointing at nothing.

**Backups were already covered.** He asked for periodic model backups to roll
back from. Vercel cron hits `/api/backup` nightly at 22:00 UTC and that route
discovers tables from the database itself, excluding only `sessions` and
`password_resets`, so catalog has been in every nightly dump all along. Prices
also keep their own history in `catalog_prices`. Said rather than built.

Verified by logging in as a manager on the sandbox: added a model (5 to 6), and
the page renders no price column, no sheet upload, no scrap-route control and
one tab.

## 31 Aug 2026 (later) — an order can carry a manifest

Owner: *"the items are already stated on the invoice, but the manifest will show
which pallets have what. I wanted to have them connected for ease of accounting
purposes... it should be just a separate input where we could attach a second PDF
to the order."*

`invoice_files` gains `doc_type` (v72). Not a second table and not a column on
`bulk_moves`: that table already owns the private bucket, the signed download and
the archiving, and a manifest is the same kind of object as the invoice beside
it. Existing rows default to `invoice`, which is what all of them are.

The upload goes to storage on a signed URL rather than through the server action,
because a pallet manifest is often a big scan and anything over 4.5MB dies in
Vercel's request ceiling with no error at all. That is how expense invoices
failed silently once already.

Two self-inflicted build breaks on the way, both in comments, both already
documented and both hit anyway:

- **Backticks inside a template literal.** Fifth time on this codebase. The
  comment is inside the SQL string, so a backtick ends it.
- **An apostrophe inside a SQL comment.** `scope-audit.js` treats it as a string
  delimiter, and writing "the order's second document" took the audit from 0
  unreviewed to 2 by mis-slicing the statements around it. Rewriting the comment
  without the apostrophe put it back to 0.

Both are now called out in the comment that caused them, which is the only place
somebody editing that line will look.

## 1 Sep 2026 — the Returns tab took seven seconds, and it was one query

Owner: *"when I click the return button it takes six to seven business days to
load. It's absolutely unexcusable."*

It was `ledgerReturns`, and it was structural rather than incidental. The query
ran **seven correlated subqueries per row** against the Amazon returns export,
plus an eighth into `OrderItems`. With 172 returns on the book that is about
1,400 passes over a 1,892-row table that has no index usable here — the match is
`UPPER(TRIM(CASE ...))` across three different columns, so there is nothing an
index can sit on. Three more subqueries per row read the scan history.

Rewritten to aggregate once and join once: `amz` walks the export three times,
one per key a reference can legitimately be, and groups as it goes; `ref_type`
then picks the right one at join time. `work` does the same for scans in a
single grouped pass. `soldAs` gets its own CTE on the same three keys.

Measured on production, same 300-row limit:

| | before | after |
|---|---|---|
| ledgerReturns | 6,702 ms | 438 ms cold, 118 ms warm |

**Verified field by field, not by eye.** Old and new run side by side, joined on
serial, all sixteen fields compared: 172 rows both, **0 differences**.

One subtlety the rewrite had to keep. `processedBy` is not the earliest
assessment scan — it is the earliest assessment scan *that carries a name*,
because the returns bench is a kiosk and 46 returns were assessed with only a
`kiosk_id`. `MIN(scanned_at)` would have picked a different row. It is an
`ARRAY_AGG(... ORDER BY scanned_at) FILTER (...)` taking the first element, which
is the same rule written as one pass.

Also recorded: the Returns lens cannot be opened on the local sandbox at all.
`returnsMoney` reads the `amazon` schema and, unlike `ledgerReturns`, is not
wrapped in a try/catch, so SQLite throws. Pre-existing, now in KNOWN_ISSUES, and
the reason this change was verified against production instead of by opening the
page.

## 1 Sep 2026 (later) — the returns graph, which was one argument

Owner: *"the returns tab is not a separate product tab. It's with every other
product, but it's just a separate filter... I want a graph similar to the graph
on the main page, colour barred for the returns so we know exactly what we
have."*

He is describing the architecture the page already had and the display it did
not. `/admin/returns` has redirected to the Inventory lens for a while, so
returns were never a separate inventory — but the lens showed the ledger and the
money and never showed the stock.

The whole feature is one optional argument. `inventoryCounts` gains
`returnsOnly`, which appends `u.returned_at IS NOT NULL`, and the Returns lens
renders the same tiles and the same bar chart the building lens does. Nothing was
copied: no second counting path, no returns-shaped component, no third place a
machine can be counted. The stage tiles became clickable on returns for free,
because they were already links that carry the lens.

**Two numbers that disagreed, caught by building it.** The Returns tab read 8 and
the new ALL STAGES tile read 0. Returns sit on `track = 'returns'` and the page
defaults to `main`, so asking for both matched nothing. The tab's own count has
never filtered by track and is right not to — a return moved onto the main track
is still a return — so the lens now passes no track at all. `returned_at IS NOT
NULL` is the whole question, so it is the whole filter, and the two figures can
no longer drift because they are the same question asked once.

Also fixed on the way: `returnsMoney` ran a Postgres-only query (FILTER,
timestamptz, now()) unguarded, so the entire Returns lens threw on SQLite and
could not be opened locally at all. The Amazon block beside it had been wrapped
since it was written. Now both are, which is what made it possible to verify this
change by opening the page instead of reasoning about it.

## 1 Sep 2026 (later still) — returns are inside the building total

Owner: *"add total to the In the building tab so that it's clear that everything
is in there including returns."*

Two things, one of which was mine from an hour earlier.

**The bug I introduced.** The lens tabs read their counts off `rows`, and I had
just narrowed `rows` to returns on the returns lens. So standing on Returns made
the "In the building" tab report the returns figure and "Pulled from stock"
report zero. Tab counts now come from their own small aggregate that no lens can
move. Caught by him asking the question, not by me.

**Track was hiding stock.** `track = 'returns'` is real and load-bearing in
`scan.ts`, where it gates which station may touch a machine. It is not a fact
about where stock is — a returned machine on the returns bench is physically in
the building and is worth money — so no count on this page filters by it any
more. Production is unaffected: every unit there is on `main` today, and the 140
returns were already inside the 5,739. The sandbox went 14 to 22, which is the
correct number and was wrong before.

The headline now says it in words rather than leaving it to be assumed:
"Everything in the building, including 8 returns on the bench", with the number
linking to the Returns lens. The thing people assume is not true is exactly the
thing worth printing.

## 1 Sep 2026 — brand filter, and why there is no DJI tab

Owner wanted DJI visible: *"that is something that could sell us fast, and then
we need to know."* He floated a DJI tab and asked for the best place to put it,
with the standing instruction *"I don't want redundancy... things shouldn't be
repeated twice if they could be inside each other."*

A DJI tab would be the Inventory page with a different WHERE, and next month a
Nespresso tab beside it. So: a brand dropdown on Inventory, and the answer to
"what DJI have we got" is one selection rather than one more screen.

**Derived from the item name, on his call.** The alternative was a `brand`
column and 317 rows to fill in before anything worked. `src/lib/brand.ts` is an
ordered list of patterns; first hit wins. 287 of 317 models match.

The ordering matters in exactly one place and it is deliberate: 25 models say
both Nespresso and their maker, because Nespresso licenses the build to
De'Longhi and Breville. Nespresso wins, which is how the floor talks about them.
The cost is that "only the Breville ones" cannot be asked, and both are in stock.
Written down rather than discovered later.

The filter is applied once, to `rows`, immediately after they are fetched.
Everything downstream — tiles, bars, value, table — narrows with them. Applied
lower down it would have left the tiles counting one thing and the table another,
which is the drift this page has been bitten by twice already this week.

Two copy bugs caught by opening it: with a brand selected the headline still said
"everything in the building, including 8 returns", and the tile blurb still said
"everything in the building". Both now name the brand. A filtered page that
describes itself as unfiltered is a lie the reader has no way to catch.

## 1 Sep 2026 — the admin's scanner holds every station

Owner: *"me as the admin and only the admin should have the ability in my own
scanner to switch between modes. It should by default be in verify only... I
should be able to do whatever I need to do, say, testing, scanning, or throwing
things out."* And, firmly: *"do not start fucking with the Teams scanner logic.
This is just for the admin."*

He was locked in verify because his `employees` row holds no stations at all, so
`canGoLive` was false and there was nothing to switch to.

**Derived from the role, not written to his row.** He suggested ticking the
stations on the Team page and that was the other way to do it. It is worse in
three ways: the row is read by the Team page, the leaderboards and
`npm run audit`, so it would change what the business thinks he IS in order to
change what his phone lets him DO; it would need repeating for every station
added later; and being data, it could drift. One line on the scan page instead,
branching on `role === "admin"`.

The switching UI already existed and was simply unreachable. `canGoLive`
renders a panel with a verify/live toggle and a chip per station — built for
"an admin who also holds a real station", a case that had never occurred. Three
small changes made it reachable:

- `holdsVerify` no longer locks the admin, so `lockedToVerify` is false and the
  panel renders.
- The multi-station chooser is skipped when `canGoLive`, because the panel is
  already that question and answering it first would open him on a live station
  before he chose to be on one.
- `effectiveStation` keys off `usesAdminPanel` rather than `isAdmin`, since the
  prop named `isAdmin` has always meant "locked to verify, nothing to switch to"
  and that is now a different thing from "is the admin".

Every branch is gated on a flag only an admin can have, so a worker's path is
byte-identical. Verified by logging in as a two-station worker: still asked which
station before the camera opens, no panel, no toggle. And the station is checked
again on the server, so the picker is convenience and never permission.

### The server had to agree, which the page could not do alone

The panel worked and the scan still came back *"Your account has no station
assigned."* The page had been made to offer four stations; `/api/scan` was still
checking `stationsOf(user)` against the employee row, finding nothing, dropping
the override, and raising `NO_STATION` downstream. The picker on the phone is
convenience by design and the route is the permission, so the route had to learn
the same rule.

Rather than write the rule twice, it moved into `scannerStations` in
`src/lib/types.ts`, beside `stationsOf`, and both the page and the route call it.
Two copies of a permission rule is one copy going stale.

This reverses something the route stated deliberately — *"to move machines an
admin must be given the station deliberately, on the employee page, like anybody
else"* — so it is now a GUARDRAILS row rather than a deleted comment. The old
rule was made on purpose and somebody may want it back.

Verified in both directions, because only one of them is the interesting one:
the admin scanned a returns-track machine as `returns` and it moved UNPROCESSED
to CLEANED; a worker holding only `tester` and claiming `returns` had the
override dropped and was refused with WRONG_TRACK.

## 1 Sep 2026 — matching removed, both attempts

Owner: *"the entire consignment system is ass... I will delete every single
matching feature right the fuck now. The matching is bullshit. It doesn't work.
It's very simple. We're gonna have a count of the items that we provide and the
items that they sell."*

Two systems went, four days apart in age:

**Line-level matching**, which pointed a settlement line at a deal line. It never
ran on real data. `suggestMatch` auto-filled only on an agreeing SKU or model
number, and not one of VIP's 199 settlement lines carries a SKU, so every line
fell to a name score capped below the auto threshold and waited for a person
nobody had asked. 0 of 199 for three months.

**Buckets**, built on 28 Aug, which mapped product names into owner-named
groups. That one worked — 36 buckets, 152 names, 0 unmapped, 1,148 machines held
— and was thrown out anyway. Worth being honest about: it answered the question
correctly and the owner did not want the question asked that way.

Gone: `/admin/consignment/buckets`, `/admin/consignment/holding`,
`src/lib/consignment-buckets.ts`, the bucket server actions, `suggestMatch` and
its scorer, the match dropdown in the settlement upload, the "Match" and
"Matched to" columns, the unmatched and overmatched warnings, and the "Sold so
far" / "From deal" columns added to the tab three days ago.

**Nothing was dropped from the database.** `placement_line_id`,
`match_confidence`, `consignment_buckets` and `consignment_bucket_names` all
remain and are now empty of readers. Dropping them would destroy the only record
that the idea was tried twice, which is exactly what the next person needs to
know. Exported first to
`2026-09-01-consignment-matching-retired.json` and pushed.

The tab is back to placed minus sold. The document rows still open to their
items, because that part was never matching — it is just reading what a document
says.

### The quantity question, answered before anything was deleted

He asked whether the per-line quantity could be found automatically. Measured
rather than guessed:

- **Their side: yes, completely.** All 7 consumable names they sell carry the
  count in the text — "10 CT", "30 CT", "14 Capsules" — and 793 of 793 items
  parse. Machines are one each, nothing to parse.
- **Our side: no, and it is not a parsing problem.** None of our 6 consumable
  names carry a count. "Box of loose pods" has no number in it because nobody
  counted the box. 251 items, zero parseable.

So half the equation automates today and the other half is fixed by writing the
count on what we send. That is a data-entry change, not a software one, and it
is the next thing to settle.

## 1 Sep 2026 (evening) — the consignment design, written before it is built

Owner, after the second matching system was removed the same afternoon: *"every
single invoice that I provide, those item names get linked to SKUs. Those SKUs
are the same SKUs that get linked to the sales breakdown line items. So on the
left side we have the sales invoice, on the right side the sales breakdown, and
they both connect to the matching SKU, and that way we determine exactly what is
settled and what is not."*

**The design in one line: both sides link to a SKU; neither links to the other.**

That is the difference from everything that failed. Line-to-line matching needed
a shared identifier across two documents that share no vocabulary, and there
isn't one. Buckets inferred the grouping, and an inferred grouping is one nobody
trusts. Here the owner assigns the SKU, once per name, and the two sides never
touch each other — they meet at the spine.

Two asymmetries in the design that are correct and worth not smoothing over:

- **The left side learns permanently.** Our product names come from our own
  inventory and do not change, so a name-to-SKU link is made once and applied
  forever. The screen must say **Linked** and offer unlink, so an automatic link
  is always visible and always reversible.
- **The right side is manual every time.** VIP's listing titles churn — eleven
  distinct names for the Vertuo Pop. So the owner links their lines by hand on
  every upload, and links the **quantity** at the same time, because their pack
  sizes vary and no rule can read one reliably.

Step one is done and is data, not code: `VIP-provided-products.xlsx`, every
product we have ever provided in our own wording. 75 products, 5,618 units. 42
carry a SKU already because we stated a model number on the line or the catalog
name matched exactly; **33 are blank and are the owner's to fill in**, and the
sheet says for each one why it could not be resolved rather than guessing.

Nothing was built. Documented and specified first, on his instruction.

## 2 Sep 2026 — the SKU spine, built (v73)

The design written the night before, now in the app. Three things landed:

**1. The model list.** `consignment_skus` — a code, a product name, a category,
notes, and an `active` flag. Editable under Consignment: add, rename, reorder,
retire, and import a CSV or Excel sheet with a code column and a product column.
It lives under Consignment rather than beside `catalog` because it is the
vocabulary of one reconciliation, not a list of what we stock: it has rows for
pods and for RANDOM, which are not products with a model number.

**Retire, never delete**, and the CSV import is deliberately incapable of
retiring anything. A settlement from June linked to a model we have stopped
carrying still says what it said; a row missing from a later spreadsheet is a row
somebody left out, not an instruction. Delete exists only for a row nothing
points at yet, and the action checks that rather than the page.

**2. The link, in its own table.** `consignment_line_sku` — `(side, line_id)`
unique, pointing at a `sku_id` with a `qty` and who confirmed it. `line_id`
carries no foreign key because it names a row in one of two tables depending on
`side`; that is the price of one link table instead of two nearly identical ones,
and it is paid at read time.

**Nothing is ever added to `consignment_placement_lines` or
`consignment_report_lines`, and nothing ever will be.** Those rows say what a
document SAID, and a document does not change because we changed our mind about
which model it meant. The link sits beside them and is joined at read time, so
relinking can never damage the record of a document, and a mis-link is one row to
correct rather than a document to re-import.

**`qty` is separate from the line quantity on purpose.** A settlement line
reading "45 x 10 CT Vertuo Pods" is 450 capsules of VERTPOD. The line says 45
because that is what the document says. The person types 450, because that is
what it is.

**3. The link screen**, `/admin/consignment/link/[side]/[id]`. The document PDF
on the left, its lines on the right, stacked on a phone. The PDF being on screen
is a requirement of the job rather than a nicety: the settlement's own wording is
the only thing that says what a line means, and a title in a table with the PDF
one tab away is a title being guessed at. One page for both sides, because
reading a deal against its manifest and a settlement against its breakdown is the
same job and two pages would be two places to fix it.

Reachable from every deal and every settlement, old and new alike. There is no
import step and no cutoff, because the link is a row beside a document rather
than something the upload had to do — so the June settlements open and link
today.

### The two decisions this stands on

**A link is never applied without a person.** Where this exact product name has
been confirmed to a model before, the row opens with that model pre-selected and
the badge says **Suggested**. Suggested counts nowhere. Every figure in the
feature filters `confirmed_at IS NOT NULL`, so a suggestion can be wrong all day
without moving a number.

This is a deliberate change from the 1 Sep sketch, which had our own invoices
auto-link and show **Linked**. They do not. A link that applies itself is exactly
what made the last two versions untrusted, and pressing Confirm on an
already-correct row costs a second where a figure nobody agreed to costs the
whole tab. There is a "Confirm every line with a model chosen" button so a page
of correct pre-selections is one press rather than twenty.

**Suggestions are exact, never fuzzy.** The most recent confirmed link whose line
name normalises to the same key — lowercase, alphanumerics only — on the same
side. No similarity score, because a similarity score is precisely what produced
199 settlement lines waiting on a person who was never asked. Our own names do
not change, so our invoices arrive nearly all pre-selected; the titles VIP writes
change every show, so theirs mostly do not, and an empty dropdown is the right
answer rather than a wrong one.

The lookup is **derived rather than stored in a third table**: a third table
would be a second copy of a fact the links already state, and the day it drifted
nobody could say which was right. Normalising happens in JavaScript because
`regexp_replace` does not exist on SQLite and a nest of `REPLACE()` calls would
be a second implementation of the same rule that could disagree with the first.
The whole book is a few hundred rows.

### What it produces

`/admin/consignment/by-sku`: provided, sold and outstanding per model, confirmed
links only. **Beside every figure is the number of lines nobody has linked yet**,
and the lines that belong to no model get their own row at the bottom of the
table, so the columns plus that row come to the whole book. A partial total that
does not say it is partial is the failure this feature exists to end.

There is **no backfill**. Every link is a decision a person makes, so an empty
table is the correct starting state and 0 confirmed is the honest figure until
somebody sits down with the PDFs.

## 2 Sep 2026 (later) — the owner's list, and the code that joins it to our own deals

Two things landed on top of the morning's build, both from the owner handing over
the **"model standardization"** sheet.

**1. The list is his, and it ships with the app.** 44 models under his nine
headings, seeded into an empty `consignment_skus` on boot from
`src/lib/consignment-sku-seed.ts`. A spine that has to be typed in by hand before
anything works is a feature that does not work on the day it ships, so it arrives
with the deploy the way the trash reasons and the company provider row do. It is
seeded **only into an empty table and never updated**, because the moment
anybody renames a row in the app, the app is the list and a seed that kept
writing would undo them every night.

Three rows on his sheet carry no code: Backbone One, the Blue Yeti X and a case
of gloves. They are real goods that were really provided, so leaving them out
would mean those lines could never be linked and their units would sit in the
"not linked to any model" row forever with nothing to move them to. They were
given codes here, and each row says in its notes that the app assigned it.

The sheet's **"Units provided" column is deliberately not stored.** That is the
figure `By model` computes from confirmed links, and a stored copy would be a
second number for one fact that nothing keeps in step. The screen already says
how many lines it counted and how many are still unlinked, which is the honest
version of the same information.

**2. The codes ARE our model numbers, so our own deals identify themselves.**
This is what the sheet is called "model standardization" for. Our manifests print
`model_number` on every placement line, and the list is keyed on that same
number, so a line reading `EC685M` now opens with the Dedica Deluxe already
chosen and the row says why: *"This line prints the code EC685M, which is that
model."*

**This is not the matching that was thrown out.** That fell back to a name score
on every line, capped below its own auto threshold, and left 199 rows waiting for
a person nobody asked. This is an equality between two identifiers. It still only
ever pre-selects, it is still marked **Suggested**, and it still counts nowhere
until a person confirms it. A confirmed name outranks a code, because if somebody
once decided a wording means something other than the code beside it, they had a
reason.

Their side is unchanged and stays a reading job: VIP prints no code of ours, so
an unfamiliar title opens an empty dropdown until somebody links it once.

**Nine codes on the sheet match no model we carry** and the Model list screen
says so per row. Most are correct as they stand: pods and the RANDOM oddments
have no model number. `EO24OVEN` is the one worth a look, because the Livenza
oven we carry is `EO241250M`.

### Two fixes from reviewing the morning's work

**The bulk confirm was a loop over the single-row action.** On a 199-line
settlement that meant a permission check, a warehouse lookup, a line lookup, a
model lookup and four cache invalidations per row — roughly a thousand round
trips against a pool of five, to save one document, which is the shape of the
outage on 17 Aug. Everything constant is now resolved once, rows are validated
against sets held in memory, and the writes go in a single transaction. Bad rows
are dropped and counted rather than failing the batch.

**The two document pages were scanning the whole book to print one badge.**
`linkProgress(side, 0)` reads every line in the building; a page about one
document wants `docProgress(side, id)`, which is one row.

### A note on the debugging, because it cost an hour

Chasing a phantom: the browser tool used to read the DOM was returning a stale
document, which made a working page look like it had never hydrated. Several
"fixes" were made against that false reading before a screenshot showed the page
rendering and behaving correctly the whole time. **Confirm a UI failure visually
before believing a DOM query about it.**

## 2 Sep 2026 — the linking, in use for the first time

The SKU spine went in on `consignment-sku-linking` and the owner used it. Four
things came back, and three were real bugs.

**Units placed and sold now count confirmed links only.** *"I want the units
placed to go off of the quantity of units that are linked. If it's unlinked, it
doesn't count."* So `consignmentTally` sums `consignment_line_sku.qty` where
`confirmed_at IS NOT NULL` rather than the line's own figure. `unitsRaw` carries
what the document said, so the label can read "0 units placed · 463 more not
linked yet" and a zero is never mistaken for nothing having been sent.

**A quantity must never carry between documents, and it was, by three routes.**
*"The quantity changes every invoice, so that should never be the case."* He is
right and it would have been expensive: the last invoice sent 33 drip makers, so
the next one arrived pre-filled with 33 whatever it actually said.

`confirmedByName` fed two callers and only one was fixed first time round, which
is why he saw it again after the first attempt:

- `linkRows`, on load.
- `suggestionForLine`, after an unlink, which returned the remembered row
  untouched.
- and the client itself: `initial()` read `row.suggested?.qty`, and unlinking
  restored it.

All three now take the model from history and the quantity from the line in
front of them. The server enforces it and the client repeats it, so no future
server path can leak another document's number onto a screen.

The copy said "Carried over from a line confirmed on X", which described exactly
the behaviour that was wrong. It now says the model was remembered and the units
are this document's own. The warning that compared the two quantities is deleted:
they can no longer differ, and a warning that can never fire is one nobody
believes when a real one appears.

**Back went to the provider.** Opening a deal from the Consignment tab and
pressing back landed on "Unlimited Appliances Corp", a company nobody was looking
at, with no way home. It goes to Consignment now; the provider is still named
lower down, where it is information rather than an exit.

**Back is a button, not a word.** *"It's a small little word. It should be a
bigger button, like a full on button."* One definition, `backCls` in
`components/ui.tsx`, used by all nine consignment pages. The reason is the floor:
this is used on a phone with one hand holding a machine, and a 12px line of blue
text is not a target.

**The bare number beside Save on the model list is sort order**, and now says so.
Unlabelled next to a button it read as a quantity, which is the one thing it is
not. He asked what it was, which was the bug.

Also `.omc/` is gitignored. The plugin writes session state into the project and
it was appearing in every `git status`.

## 2 Sep 2026 — the consignment tab loses three of its four doors

*"There's one, two, three, four buttons. There's one for items, one for the
order number, one for the PDF, one for the 0 of 3 link. It's all bullshit."*

One document had four things to press and they went to three places. The order
number and the PDF badge went to the deal page, the linked badge went to the
link screen, and the items disclosure opened a list underneath. So:

- **The order number opens the link screen.** That is where the work is.
- **The linked badge states, it does not navigate.** It sits beside a label that
  already goes there, and two links to one place is a choice nobody wants to
  make.
- **The PDF badge and the items disclosure are gone.** The link screen shows the
  PDF beside the lines, which is the same two facts in the place they are used.

The deal page still exists and still opens from a URL, but nothing in the tab
walks there. Its title is now the order number with the seller underneath, so it
reads as the document it is rather than as the company.

**Line order follows the file.** `linkRows` read `ORDER BY id`, which is insert
order and only accidentally the file's. Both sides now read `ORDER BY sort_order,
id`, the column the importer already fills. *"It's kind of mangled. It's in the
opposite."*

**One PDF, not two.** A deal imported from a client sale can generate its
agreement, and it was doing so beside the file somebody had already uploaded:
the same document twice under two names. The generated copy is now a fallback,
offered only when no file is filed against the deal.

Note for whoever edits that query next: `consignment_files` has **no**
`sort_order` column. Only `consignment_placement_lines` and
`consignment_report_lines` carry one. Ordering the file list by it throws
`no such column` at request time and takes the whole link page down, which is
what loading the page caught before this shipped.

**Dead code went with it.** `TallyDoc.lines`, the `TallyLine` type, the three
per-document line queries in `consignmentTally`, and the `Lines` component that
rendered them are deleted. That is three queries fewer on every load of the tab.

## 2 Sep 2026 — 162 links confirmed in bulk, and what they exposed

*"Link all the ones that you're a hundred percent confident about on both sides.
If you're not sure, leave it for me to finish."*

162 links written and confirmed against production, leaving 75 for him. The bar
was one of three things and nothing softer: an exact model code on the line, a
product name matching exactly one model on the list, or a name identical to one
he had already confirmed himself. No similarity scoring. That is the rule that
produced 199 rows waiting on a person who was never asked, and it stays retired.

Whole-table backups before each of the two transactions, in
`~/UnlimitedAppBackups/deletions/`. Zero pre-existing rows altered either time,
checked by diffing the table against the file afterwards rather than against
expectation.

**Pods multiply, and the rates are now written down** in `OWNERS_MANUAL.md`
rather than being re-derived from precedent every time. He gave them directly:
10 CT is ten, 30 CT is thirty, a sleeve ten, a Vertuo sample pack twelve, an
OriginalLine sampler fourteen, a box of loose pods 500 "for now". And: every pod
is Vertuo unless the line says OriginalLine.

**What was deliberately left.** Each of these has more than one honest answer, so
none of them was guessed:

- **Dehumidifier DDX45E** (9 lines) — the only SKU is `DDX45PE` and reads
  *Humidifier*. One letter apart is exactly the kind of thing to put in front of
  a person.
- **Vertuo Pop+ with no colour** (9 lines) — beige and white have no model at
  all, and an unqualified Pop could be any of three.
- **Backbone One for iPhone** (7 lines) — the only Backbone model is USB-C
  Android. That is the Lightning one.
- **Braun blenders, choppers, grinders, processors, hand mixers** — no models
  exist for them yet.
- Bare "Dedica", "Airwrap Styler", "Silver Magnifica Evo w/ Milk Frother",
  "Therabody Pro Smart", and everything with no model on the list at all.

**The link exposed a real gap**, which is the point of doing it: Vertuo capsules
come out 12,680 sold against 5,848 placed. That is in `KNOWN_ISSUES.md` with
both candidate explanations and a warning not to "fix" it by changing the
multipliers, which are corroborated by the per-capsule prices.

## 2 Sep 2026 — Pods come out of the unit count

*"It shouldn't be mixed in with the other units sold in the consignment tab. It
should be a separate number... it's adding up the item numbers too much."*

The tab had one unit total on each side of the book, and pods were inside it.
That was never a rounding problem. A settlement line reading "45 x 10 CT Vertuo
Pods" links as 450 capsules and one box of loose pods is 500, against machines
counted in ones and twos — 12,680 capsules sold against a few hundred machines.
"Still out" was answering a question about capsules under a label about units,
and the machines the tab exists to track could not be seen in it at all.

**Two figures now, and no combined one to print by accident.** `Tally`,
`TallyDoc` and `SkuSettlement` carry `units` and `pods` as separate fields.
Consignment prints units and pods still out side by side, with placed and sold
under each; Deals and Settlements each carry both totals; a document row in the
list shows "24 units · 450 pods". **By model** foots its own table twice.

**The heading is the whole rule.** A model counts in capsules when it sits under
the owner's `PODS` heading, decided by `isPodCategory` in TypeScript and
`podSql` in SQL, both from one constant. No new column, no flag to set, nothing
to keep in step — the model list already says what a thing is and this reads it.
The list marks the rows it catches, so somebody renaming a heading can see what
the rename does before doing it.

**A subtraction that pods had already broken went with it.** "How much is not
linked yet" was the document's own total less the linked total. A pod line links
as ten or five hundred times its own number, so on a fully linked deal that
subtraction went negative and the screen reported hundreds of unlinked units on
a document with none. It is now counted on the lines themselves — the quantity
printed on lines nobody has confirmed — and the tab says "5 lines covering 469
on the paperwork are not linked to a model yet."

**The provider-narrowed sold figure was summing the container count.** It reads
`consignment_line_sku.qty` now, the same source and the same pod rule as every
other figure. That path is dormant — it needs a report line matched to a
placement line and none are — so nothing on screen moved; it simply will not
wake up printing 45 where the rest of the book prints 450.

**The shortfall is not clamped.** Vertuo still reads more sold than placed, so
pods still out is negative and the tab says so in red with one sentence under
it. `KNOWN_ISSUES.md` carries the explanation. Hiding it would have left no
screen anywhere saying what the bulk link found.

Proven by 22 new assertions in `scripts/consignment-smoke.mts`, which link a
machine and a pod line on both sides and check that 450 lands in pods and never
in units, and by opening all three pages against the sandbox with
`scripts/pod-fixture.mts` — the local database has no confirmed links, so
without a fixture the pages render zeroes and prove nothing.

## 2 Sep 2026 — an X on a line that is not consignment goods

*"Order number 8 has replacement water tanks. That is not a consignment sell, it
was for damaged product, so I should be able to delete that box and not have it
count as items sent out."*

He is right, and there are several across the book: replacement parts, warranty
swaps, a box sent to make somebody whole. They ride in on the same invoice as
the goods and counting them says we placed twenty machines when we placed none.

**Built as a row beside the line rather than a DELETE**, which is the one place
this departs from what he asked for, so it is worth saying why. The invoice
still lists the line and the link screen has the PDF open next to it. A line
that vanished from the screen would leave it disagreeing with the paper in
somebody's hand, and re-importing the document would silently bring it back. A
row beside it gets the same outcome he asked for — it stops counting as items
sent out — and adds an undo.

From the floor it reads as a delete: press the X, say what it is, the line goes.
It reappears under "1 line is on the document and not counted", struck through
with the reason, who did it and when, and **Put back**.

**The reason is required** at three levels: the column is NOT NULL, `dropLine`
refuses an empty string, and the action refuses before it reaches the database.
A figure that fell by twenty with nothing attached is one nobody can defend when
it is questioned.

**One fragment, fourteen queries.** This is `scans.bookkeeping` again: a row that
exists and must never be counted. That went wrong in August by being fixed query
by query from memory, so nothing here is remembered per query — `droppedSql`
is written once and every count pastes it. Units placed, units sold, pods, the
open counts, the total line counts, `docProgress`, `linkProgress`,
`settlementBySku` and `linkLines` all filter on it.

**Dropping a line drops its link, in one transaction.** Leaving a confirmed link
behind a line that no longer counts is exactly the half-state that gets found
six months later.

**`money` deliberately still reads every line.** The deal's cost is the
document's own total. A tab disagreeing with the invoice would be worse than a
cost figure that includes a replacement part, and the unit counts are where the
question actually was.

Verified end to end in the sandbox: the deal denominator went 4 → 3 on the
remove and 3 → 4 on Put back, and the page holds at 375px.

## 2 Sep 2026 — the count said seven and six rows were on the screen

*"I'm X-ing some line items and somehow the X disappears and the item stays."*

Reproduced in under a minute once the right sequence was tried: **load the page,
then press Put back.** The restored line rendered as nothing at all. The header
counted seven lines, six were drawn, and the seventh was in neither list.

The cause is one line of React, and it is the ordinary version of a bug worth
recognising. `state` is seeded once:

```
useState(() => Object.fromEntries(rows.map((r) => [r.id, initial(r)])))
```

`rows` is not seeded once. It changes under that map every time a line is
dropped or put back, because both call `router.refresh()`. A line put back
therefore arrived in `rows` with no entry in `state`, and the render said
`if (!st) return null` — so the row silently drew nothing rather than failing
loudly. A missing key is not an error in JavaScript, which is exactly why this
kind of thing reaches a screen.

Rows now read through `rowState(row)`, which falls back to the server's own view
of the line. A row can always draw itself; a row already being edited keeps its
unsaved state, because an existing key still wins.

**The same read was in the bulk button.** `confirmAllSuggested` filtered on
`state[r.id]`, so a restored line would have been skipped by "Confirm every line
with a model chosen" without saying so. That is the worse of the two: losing one
row out of twenty in a bulk action is invisible. It goes through `rowState` now.

**Two other things this turned up.** A failed drop reported itself through
`setBulk`, which prints at the top of the page beside the bulk button — a
refusal about a line nobody is looking at. Errors now appear inside the reason
box on the row itself, and a failed Put back prints in the removed-lines
section. Nothing was wrong in the database: production had three correct rows
with their links cleaned up. It was only ever the screen.

## 2 Sep 2026 — The consignment tab, stripped back

The pod split shipped the day before wearing a violet hero panel, two competing
giant numbers in violet and amber, a red one whenever a figure went negative,
and three lines of eleven-pixel copy under every total. Owner:

> "The number is misaligned with the purple number... there's a lot of copy that
> we don't need... the red and purple lettering is bullshit... it's unintuitive.
> It's hard to look at."

Every word of that is right, and the misalignment was the tell. Two stacked
number-over-label pairs of different digit widths do not line up with each
other and never will; putting them side by side made the arithmetic look broken
when only the layout was. Four rules came out of it, and they are written into
the page's own doc comment so the next person adding a figure here inherits
them:

- **One figure per pane, with its noun on the same baseline.** `24 units placed`,
  not `24` over `units placed, lifetime`. There is one `Figure` component and
  everything on the screen is an instance of it.
- **Colour is for links, not for numbers.** Every figure is slate. A violet,
  amber or red number is asking to be read as a warning, and none of these are
  warnings — a negative pod figure is a paperwork question `KNOWN_ISSUES.md`
  explains, not an alarm on a warehouse screen.
- **One grey line under a figure, not three.** Pods, cost and what is still
  unlinked join with dots. A fourth thing replaces one of them or goes on its
  own screen.
- **Pods are stated, never subtracted, on this tab.** The subtraction lives on
  **By model**, which is where somebody has gone to look at pods on purpose.

**The violet hero panel is gone.** It carried six figures, three of which the
panes below print again. A hero that repeats the page is a second place for one
fact to be read, and it made the tab twice as long as its content. What is left
is a rule under the title: the still-out figure, with placed, sold and the pod
counts in one grey line beneath it.

**Three panes across instead of two-plus-one.** Deals and settlements shared a
column because they reconcile against each other and each was tall enough to
need the room. Four lines each, they are not, and stacking them left Payments
alone beside half a page of nothing. They are equal height with the disclosure
pinned to the foot, so the row reads as three things of one size.

**Copy cut, not reworded.** Gone: "units they are still holding", "More was
reported sold than we have a record of placing", "N lines covering M on the
paperwork are not linked to a model yet" (now "469 unlinked"), "pods placed,
lifetime", the violet step circles, and on **By model** the amber banner that
said what the two tiles above it, both column headings, and the row at the foot
of the table already said. Four statements of one fact, and the loudest was the
redundant one.

Checked at 375px: the panes stack, nothing scrolls sideways, `scrollWidth`
equals `clientWidth`.

**A note on the record.** The pod split itself is in commit `6787e56`, whose
message describes a different feature — the two landed in one commit from
parallel sessions. The reasoning for the pod work is in the entry above this
one, in `GUARDRAILS.md` and in `OWNERS_MANUAL.md`; it is only the git message
that does not mention it.

## 2 Sep 2026 — A receipt for the money, and a settlement label that fits

Two things off the consignment tab.

**A long period took the row's link with it.** A settlement is labelled with its
period, and the label, the linked count and the figures all sat inside one
`truncate` span. "2026-08-20 to 2026-08-24" is twenty-four characters of mostly
repetition, so on a narrow pane the ellipsis ate the link and the row stopped
saying what it was for.

Fixed at both ends. **Only the name truncates now** — the badge and the figures
are their own `shrink-0` spans, so what gets shortened is the one thing that can
afford it. And the label itself is built where the two dates are rather than
concatenated in SQL: `dateRange` drops what repeats, so the same period reads
`Aug 20–24, 2026`, and a range crossing a month or a year says only as much as
it has to. Payment rows take the same treatment: `Aug 14, 2026 · WIRE-8120`.

**The payments tab held half the paperwork.** Owner:

> "That is the proof of funds sent that he sent to us. I would like to be able to
> generate a proof of received... she sends me a proof of funds, I upload it to
> the payments tab, and then I want to generate and store a sort of file that I
> can send to him which says hey, thank you, we received the funds."

The document he is describing has a name: a **payment receipt**, an
acknowledgement of funds received, issued by whoever got the money. It is the
counterpart to the bank confirmation the payer sends, and neither substitutes
for the other — his says the money left, ours says it arrived.

**It is a lens on the payment, not a second record of it.** Every fact on the
receipt is already on the `consignment_wires` row: amount, date, their
confirmation number, their memo, who paid, which building. So there is nothing
to store, no "receipt issued" flag, no `doc_type` of `receipt`, and no schema
change at all. It renders on the way out at
`/api/consignment-receipt/[id]`, and the receipt number is derived from the
payment's id so two prints of one receipt cannot disagree.

**Why this differs from the client invoice, which IS stored.** An invoice quotes
a client address and prices that change afterwards, so paperwork somebody holds
must not silently rewrite itself. A wire is an amount that arrived on a day.
Correct it and the receipt should follow, because the earlier one was wrong.
That is written into `GUARDRAILS.md` so the distinction survives.

**What it looks like.** The invoice letterhead, deliberately, because it goes to
the same counterparty from the same company. Received-from on the left because
the question the document answers is whose money it was; receipt number, date,
bank confirmation and their memo as labelled rows; the amount in a band; and
under it the amount spelled out — "Three thousand forty-five and 00/100 dollars"
— which is on every official receipt for the reason cheques carry it. It closes
by saying what it is not: a receipt for funds already received, not an invoice,
nothing due on it.

**The stored-copy version was considered and not built.** It needs
`consignment_files.doc_type` widened, a `generated` column and an `archived_at`
column, which is a schema change and a mutation, and it buys an archived copy of
a document that is already reproducible. Worth doing the day a receipt has to be
frozen at the moment it was sent; not before.

Both checked by opening the tab and the PDF.

## 2 Sep 2026 — A receipt may only state what the record holds (schema v75)

Thirteen receipts went out and were then read against the bank. Two of the
findings were not wording problems, they were the same structural bug twice:
**the template was supplying facts the database never held.**

> "'received by wire' is hardcoded on every receipt, and it's wrong on most of
> them. Only the June–early July payments were actual wires. Jul 28, Aug 11 and
> Aug 17 came in as Bank of America P2P pushes; Aug 25 and Aug 31 were internal
> BofA transfers. R-000009 actually contradicts itself — the body says 'by wire'
> while its own Payer's reference field says 'ACH, KEMAZ checking'."

> "'RECEIVED BY: Unlimited Appliances Corp' on R-000012 and R-000013, but that
> money went into Torch12 Corp's Bank of America account. This is the one to
> care about... this is a document asserting that an entity received funds the
> bank says it didn't."

The second is right to single out. The first is imprecision; the second is a
piece of paper that fails the only test a receipt exists to pass.

**The rule, and it is the whole change.** Every clause on a receipt comes from
the record or is absent. Nothing is defaulted, because the default *was* the
bug: `?? company.name` on the receiving party is how a document comes to name a
company that never saw the money.

Missing facts degrade quietly — no method recorded and the sentence reads
"received on 25 Aug 2026", claiming no rail at all. **One fact refuses instead.**
A payment that does not say which account it was deposited into produces no
receipt, and the route answers with a sentence naming the fix rather than a 500.
An unissued receipt is a task; a wrong one is a liability.

**Schema v75**, additive and idempotent throughout, no backfill:

- `consignment_deposit_accounts` — the accounts money lands in. Entity, bank,
  and the **last four digits only**. `createDepositAccountAction` strips every
  non-digit and keeps four, and there is deliberately no column that could hold
  a whole account number, so there is nothing here to leak.
- `consignment_wires.method` (CHECK over the eight rails) and
  `.deposit_account_id`.
- `buyers.legal_name` — we say VIPLiquidations, the bank says KEMAZ GROUP INC,
  and a receipt carrying one of those cannot be tied to the other.
- `employees.title` — `role` is an access level. "Admin" under a signature line
  on a document sent to another company says nothing.

**No backfill on purpose.** Which rail a payment took and which account it
reached are facts only somebody holding the statement can supply. Defaulting
them would have been the original mistake with a migration attached. The cost is
in `KNOWN_ISSUES.md`: the thirteen existing payments issue nothing until each is
opened and filled in, which is seconds each and is the feature working.

**"RECEIVED BY" became "DEPOSITED TO", which is the more careful thing to say.**
Where the money landed is checkable against a statement; who "received" it is a
claim about a legal entity. So the block names the destination account and the
acknowledgement is made by the company issuing the document: *"Unlimited
Appliances Corp confirms that the sum above was received from VIPLiquidations by
bank-to-bank (P2P) transfer on Aug 14, 2026, deposited to the account of Torch12
Corp at Bank of America (ending 4471)."* Every clause in that sentence can be
checked, and none of it puts words in anybody else's mouth.

**The three additions asked for, one of which needed nothing new.**

- **What the payment is applied to** was already in the database.
  `consignment_wire_allocations` has recorded it since wires were built; the
  receipt simply never read it. It now prints an APPLIED TO block listing the
  settlements by period with what each received, and states any remainder as
  "not yet applied" rather than hiding it.
- **Issue date, separate from date received.** Several of the thirteen went out
  two months after the money landed and a single date implied otherwise.
- **"Issued by name, title"**, the modern stand-in for a signature. It is the
  person who asked for that copy, so a reprint dates itself and names whoever
  reprinted it. That makes a second copy honest rather than a duplicate of the
  first, and it is the one part of the document that is not stable between
  printings — noted against the guardrail, which previously claimed the whole
  thing was.
- **The payer's legal name** prints under the trade name when they differ.

`wire-method.ts` exists as its own file for a dull but real reason: the payment
form is a client component, and importing the receipt module from it dragged
`better-sqlite3` into the browser bundle and stopped the build.

Verified by opening the payment screen, saving through it, and rendering the
receipt for a payment deposited to a second entity — the PDF names Torch12 Corp,
Bank of America, account ending 4471, the P2P method, both payer names, the
settlement it was applied to, the unapplied remainder, and the issue block.
Clearing the method removes the Method row and the words "by wire" from the
document entirely, which was checked by reading the rendered PDF rather than the
code. The sandbox was restored to exactly its prior state afterwards.

## 2 Sep 2026 — The thirteen payments, read off the proofs

The receipt work of an hour earlier left the method and the deposit account
empty on every existing payment, deliberately: neither is guessable, and a
default would have been the original bug with a migration attached. Owner:
*"you have access to my computer, fix it."*

**The answer was already in the app.** Every one of the thirteen payments has
the payer's own bank confirmation filed against it in `consignment_files`. Those
documents state the rail, the recipient, the recipient's bank and the last four
digits of the account. Nothing had to be inferred and no bank had to be logged
into.

**Two things the review had wrong, and both came from the same misreading.**

- *"Jul 28, Aug 11 and Aug 17 came in as Bank of America P2P pushes."* They are
  ACH. Each proof says "Your ACH transfer is submitted" and names WELLS FARGO
  BANK, NA as the recipient bank. **The Bank of America letterhead is KEMAZ's
  sending bank**, not ours — which is the whole trap.
- *"R-000009 actually contradicts itself — the body says 'by wire' while its own
  Payer's reference says 'ACH, KEMAZ checking'."* The reference was the accurate
  half. The body was the invention.

The review was right about the one that mattered: 25 and 31 August went to
**TORCH12 CORP ...5719** at Bank of America, both as internal transfers from
KEMAZ CHECKING 9987.

**What the documents actually say**, now recorded:

| Payments | Rail | Deposited to |
|---|---|---|
| 1–8, 10 Jun to 20 Jul | wire | Unlimited Appliances Corp · Wells Fargo ...5064 |
| 9–11, 28 Jul to 17 Aug | ACH | Unlimited Appliances Corp · Wells Fargo ...5064 |
| 12–13, 25 and 31 Aug | internal BofA transfer | Torch12 Corp · Bank of America ...5719 |

**The file names lie and this is worth writing down.** Eight proofs are named
"Wire Payment" and three of those are ACH transfers. Every value was taken from
the body of the document.

**How it was written.** `scripts/fill-payment-methods.mts`, kept as the record of
what was done. Whole rows exported to
`~/UnlimitedAppBackups/deletions/` before the first UPDATE; two transactions;
**each update asserts the payment's confirmation number matches the document it
was read from** and throws if not, so an id that had moved could not write the
wrong rail onto the wrong payment; a count check rolls back anything other than
thirteen; and afterwards every column that was not being written is diffed
against the backup rather than against expectation. Reported: no drift.

`buyers.legal_name` for VIPLiquidations is set to KEMAZ GROUP INC. That is the
one value taken on the review's word rather than read off a document — the
proofs show the account nickname "KEMAZ CHECKING 9987" and not the entity name.

**Left empty on purpose.** Applied to is blank on all thirteen because no
allocation rows exist, and inventing them would put a guess inside a document.
That and the issuer's name, which currently prints the login "Yehuda67" with no
title, are in `KNOWN_ISSUES.md`.

## 2 Sep 2026 — Nobody signs the receipt

The issue block named whoever asked for the copy, which is how the owner's login
came to be printed on paperwork going to another company. *"Take out Yehuda67,
we don't have to mention anyone."*

Right on the face of it, and right underneath as well. A person's name on this
document is not something the counterparty can check against anything, and it
was the only field that made two prints of one receipt differ for a reason
nobody cares about. The footer is now one line: **Issued 2 Sep 2026 by Unlimited
Appliances Corp**. The company is the party acknowledging the money, and it is
already named twice above.

`employees.title` was added an hour earlier for exactly that signature line and
now prints nowhere. It stays: it is nullable, empty on every row, and dropping a
column from production is a larger risk than leaving an unused one. The type
comment says so plainly so nobody wires it back up expecting it to appear.

## 2 Sep 2026 — Download all, and a zip written by hand

*"Make me a button in each tab that exports all files, eg all settlements deals
etc, in a zip folder. Make it intuitive and the button non massively
intrusive."*

**Where it went.** On the right of the "N documents" line in each of the three
panes, as a text link the size of that count. That row is the only place on a
pane already about the documents, so the control is next to the thing it acts
on and needs no label explaining itself. Up beside "+ New deal" it would have
competed with the pane's one figure for a job somebody does once a quarter. It
appears only when there is something to download.

**No dependency, which is the part worth defending.** Everything this packs is a
PDF or a JPEG and both are already compressed, so deflating them again saves a
percent or two and costs a library, a cold start and a supply chain. Every entry
is *stored*: the bytes go in as they are and `src/lib/zip.ts` writes the
container around them. That is about two hundred lines of a format that has not
moved in thirty years, and it is testable in the only way that counts —
`scripts/zip-check.mts` (`npm run check:zip`) builds an archive and hands it to
the system `unzip`, which verifies every CRC and extracts it. Reading our own
bytes back with our own code would only have proved we agree with ourselves.

The test also covers the cases that bite: a file whose own bytes contain the
local-header signature, two documents with the same name (a counter, not a
silent replacement — `bofaPrintOrSave.pdf` really is the name of two of them),
and `../../etc/passwd`, which is stored as `etc/passwd`.

**Two things the real data taught the naming**, both found by building the
archive and looking at it rather than by reasoning:

- Half the stored filenames **begin with their own date**, so the prefix printed
  it twice, and a settlement printed it three times: `2026-06-09 Jun 9, 2026 -
  2026-06-09 - Sales Settlement.pdf`. A settlement's label *is* its period, which
  the ISO date already states, so it contributes nothing and is left out.
- Several names carry **mojibake** — `2026-07-20 â€" Wire Payment` — an em dash
  written as UTF-8 and read back as Windows-1252 before it ever reached us.
  Re-reading the string's own bytes as UTF-8 puts it back, and the repair is only
  accepted when it produces no replacement characters, so a name that was always
  fine is untouched. Nothing is corrected at the source: a stored filename is
  what the file was called.

They now read `2026-08-25 ielrl2yxl - Wire Payment $10,462.62.pdf`.

**Payments carry both halves.** Their proof of sending is the filed document and
our receipt is generated, so both go in with the receipts under `Receipts/` and
the two are never confused. A payment whose receipt will not issue is absent
rather than represented by something invented.

**An empty archive has two causes and they are not the same problem.** Nothing
filed is a fact about the book; nothing fetched is file storage being
unreachable. The first answers 404 and the second 503 naming the count, because
the first version returned "no documents" for both and sent somebody looking in
the wrong place.

**Guarded.** The building is read from the signed-in user rather than a query
parameter, or anybody reaching the route could ask for the other warehouse's
paperwork by editing a number. `side` is checked against a fixed list. A file the
bucket will not hand over is counted and reported in a header rather than
quietly missing from the archive.

Measured against production: deals 10 files in 5s, settlements 33 in 14s,
payments 26 in 9s, every archive verified with `unzip -t`.

## 2 Sep 2026 — Show the document, do not link to it

*"I want the PDFs displayed like they are on the linked page. I want to see it."*

The linking screen has put the PDF beside the lines since it was built, and that
is the whole reason that screen works: the document and the rows are read at the
same time. Every other record page offered a filename in blue and made somebody
open a tab to find out what it was.

**One viewer, four screens.** `src/components/DocumentViewer.tsx` is the pane
that screen already had, lifted out: the tabs, the "open in a new tab" escape and
the empty state. The deal, settlement and payment pages use it, **and so does the
linking screen** — it does not keep a private copy, because four iframes with the
same job drift apart and this repo has said so about counts often enough that it
applies to components too. Only the height is the caller's business: the one
beside a table of lines wants the window, the one under a payment's details wants
enough to read a bank confirmation.

**A payment shows both halves of its paperwork.** Their proof says the money
left, our receipt says it arrived, and the reason to open a payment is usually to
hold one against the other; two links made that two tabs and a memory test. The
receipt tab appears only when the receipt will actually issue, because a tab that
opened a 409 would be worse than no tab.

**A deal leads with its agreement** when it came out of a Clients sale, then the
manifest and any shipping invoice, each named by what it *is* rather than by its
filename — which is how the list above it was already labelled.

The tab index is clamped rather than trusted. A file list can shrink between
renders — a document removed in another tab, a receipt that stopped issuing — and
an index past the end renders a blank frame with no way back to a working one.

**A note for anybody verifying this by screenshot.** Chrome's PDF plugin does not
draw into captures: a full-page PDF photographs solid black and one in an iframe
photographs blank white. The linking screen, which has worked for weeks,
photographs exactly as blank as these do. That comparison is the check — not the
screenshot on its own.

## 3 Sep 2026 — The X nobody could see

*"Get those 2 replacement lines off invoice 002. I tried deleting, now no X."*

**The X was there and it worked.** Three lines had already been dropped off that
invoice, the most recent one minutes before the message. What was wrong is that
the control is `text-slate-300` on white — about 1.5:1 against the background,
which is decoration rather than a button. Somebody who had used it three times
still reported it did not exist, which is as clear a verdict as a control gets.

It is a bordered chip now, reading **× Not goods**, in slate with a border so it
looks like something to press before it is hovered. It still turns red only on
the way to doing something. One control, seven rows, no extra copy anywhere else.

**And the count was wrong by more than was asked.** VIP Order #002 lists *seven*
lines beginning "Replacement —", not two: warranty swaps for damaged product,
sent alongside the goods. Three had been removed by hand; four were still
counting as items placed. All four are gone from the count now, with the reason
recorded on each, and every one has Put back.

`scripts/drop-vip002-replacements.mts` is kept as the record. **It matches on
what the document says, never on an id alone** — a line is a target only when its
own text begins with "Replacement", so an id that had shifted could not take an
unrelated line out of a total. Whole rows exported to
`~/UnlimitedAppBackups/deletions/` before the first write, one transaction, and
every document field diffed against the backup afterwards. Reported: no drift.

The invoice now reads 130 units and 1,000 pods across its three real lines — 100
Vertuo Chrome, 30 Specialista Arte Evo, and two boxes of loose pods — with
nothing unlinked. Placed units across the book went 3,840 to 3,827.

**Worth knowing for next time:** removing seven lines meant seven clicks and seven
typed reasons on one invoice. The reason is required on purpose and should stay
required, but doing a whole invoice's worth of them one at a time is the part
that grates. Not built, because it was not asked for.

## 3 Sep 2026 — A dashboard is not a settings screen

Four things off one message, and the last of them is a rule rather than a change.

**Deposit accounts and providers are off the tab.** *"Why is there a settings
page on the main page? It doesn't make any sense."* They are two lists set up
once and then left alone, and they were occupying half the screen somebody opens
every day. They are at `/admin/consignment/settings`, linked beside By model and
Model list.

**The provider filter is gone, and that is the fix rather than a retreat.**
*"I selected a provider, everything stayed the same."* True, and the reason is
structural: a settlement never says whose goods sold and a wire never says whose
goods it paid for, so the control could only narrow the deals figure. It moved a
third of the screen and left the money and the sold total exactly where they
were — which reads as broken whether or not the code is doing what it says.

The per-provider figures already existed, at
`/admin/consignment/providers/[id]`: still out, sold, paid, owed to us, what we
owe them, and every placement, report and wire naming that provider. **Nothing
linked to it.** Settings does now. That is "each provider has their own", and it
is honest about what it can work out, which a filter over the whole tab cannot
be.

**Still out is a table now.** It was one big figure with a grey sentence under
it: `3,827 placed · 2,456 sold  Pods 7,528 placed · 13,594 sold`. *"The specific
models left, it needs to be more clear... the pods are not very clear... I don't
like these little all the same coloured copy."*

Three of three. Six numbers in running text have to be read left to right and
parsed; the same six under **Placed / Sold / Still out**, with **Units** and
**Pods** as rows, are read by looking. The fix is alignment, not colour —
everything on it is slate, units carry the weight because that is the question
the tab answers, and pods sit underneath in the same columns at half the size.

**And a round of copy went.** The sub-label under each pane ("What we placed with
them" under DEALS, and its two siblings — *"it already says deal, settlement and
payments"*), both paragraphs under the settings forms, the page subtitle
explaining what consignment is, and the explanatory prose on the payment screen.
*"I open my software and I feel like I'm reading Harry Potter the ninth
edition."*

That is the second time this tab has been thrown out for the same reason, so it
is a guardrail now — **a screen states, it does not explain**. The test before
adding a line of copy: does it say something the labels and figures beside it do
not? If it explains *why*, it belongs in `OWNERS_MANUAL.md`. What survives is an
empty state, a refusal that names its fix, and a warning about something that
would be read wrong otherwise.

## 3 Sep 2026 — Still out reads as a sentence, and a colour collision in the header

**Third attempt at one block, and the first two both failed the same way.** It
began as a big figure over a run-on grey line, became a bare three-column table,
and the second was worse than the first: *"the numbers are just disconnected...
it looks like a bunch of numbers on a spreadsheet. I don't know which is what."*

Both versions made the reader assemble the meaning out of loose figures. The
table aligned them but never said how they related, so six numbers sat in a grid
with nothing joining them.

**A row is a sentence now, and the box says it is one statement.**

> **Units** — 3,827 placed *less* 2,456 sold — **1,371**

The words are the join, the answer sits at the end where the eye finishes, and
the card around it separates the whole thing from the panes below. Pods are the
same sentence underneath at half the weight. It is the pattern Inventory already
uses for "in the building", so the two screens now agree.

**The header had two amber chips touching.** The role badge was amber for admin,
and it sits directly beside the warehouse switch, where amber already means
Florida. That is the header teaching a colour and then breaking it two
centimetres later. All three role badges are neutral now: the buildings own
their colours, and who you are signed in as is not a status.

**What was looked at and deliberately left alone.** Dashboard, Inventory,
Clients, Team and Finance were each opened and read. They are in good shape —
the dashboard's dark hero with its area chart, the stat strip, Inventory's
summary card and stage cards, the Clients two-column layout. Changing them to
show effort would have been churn, and the brief said not to over-optimise.

**One thing checked and found not to be a bug**, recorded so nobody else chases
it: the Dashboard and Inventory charts photograph as empty boxes. They are
Recharts client components and a screenshot taken before hydration catches the
container without the bars. Reading the live DOM shows two chart surfaces and
thirty-four bars on the dashboard. **The charts are fine; screenshots of them
are not evidence.**

## 3 Sep 2026 — The documents are simply there

*"Remove the whole auto opening closing when I click the documents. It raises
and lowers, and it raises and lowers. When you open the consignment page the
documents are displayed."*

The list sat behind a `<details>` disclosure, and the reasoning written down at
the time was that a pane must not grow with the paperwork — thirty-three
settlements would push everything below them off the screen.

**That reasoning was already satisfied twice over.** The list has its own
`max-h-64 overflow-y-auto` box, so the pane is the same height whether it holds
three documents or thirty-three; the disclosure was protecting against something
the scroll box had already handled. All it added was a decision to make on
arrival and a page that jumped every time somebody made it.

So the list is open, the count and **Download all** sit on a plain header row
above it, and nothing toggles. The three panes stay the same height as each
other because the scroll box has not moved.

Worth noticing about the original: the comment justifying the disclosure was
correct about the risk and wrong about whether anything else already covered it.
A reason written down at the time is not the same as a reason that still holds.

## 3 Sep 2026 — The owners' pie: model and arithmetic (schema v76)

The design of the previous entry, with its two open questions answered and one
of its errors corrected by a test.

**The rule that came back is bigger than either question.** Asked whether
freight comes off the pool and whether base cost recovery was finished, the
answer was that these are the wrong shape of question:

> "It's not 100% set in stone. In some cases someone will provide free shipping,
> in some cases they won't. This is just a metric that has to be able to be
> changed by us to match what is happening in the real world."

> "Base cost recovery is dead for now, but it could be brought back, so the
> option needs to be there. I don't want to be stuck and have to message you
> when something comes up."

So the design holds **no policy**. Freight comes off the pool by default and
`freight_from_pool` turns it off per deal; `terms` keeps `waterfall` on the form
even though nothing uses it; every owner's percentage is per deal and editable.
Where the doc asked which behaviour to pick, both behaviours exist and the deal
says which it is under.

**`consignment_placement_owners`**, one row per owner per deal, us included —
`consignment_providers` already flags exactly one row as us, so our slice is an
ownership row and the arithmetic has no special case for "ours". A row rather
than columns because three partners on a truck is three rows and a fourth needs
no migration. The old `provider_id` and `provider_of_remainder_pct` are
superseded and **not dropped**, so an old figure stays checkable.

**The backfill is exact, which is the only reason there is one.** Production has
eleven deals, every one ours at 0% partner. Each becomes a single owner row at
100%, `INSERT ... WHERE NOT EXISTS` so a re-run cannot double a slice, and every
provider figure comes out unchanged — verified before and after.

**`remainder` is a trap, and the design document fell into it.** In `Split`,
`remainder` is the figure the seller's cut comes *out of*, not what is left after
it. The doc labelled it "the owners' pool", which hands every owner exactly
twice what they are owed. The smoke test caught it on the first run: a $100,000
truck produced a $100,000 pool, two owners at $50,000 each, and VIP's $50,000
conjured out of nothing.

`poolOf(split)` now exists so nobody repeats it by reaching for the nearest
plausible field, and the test asserts `remainder` and the pool **separately** so
the distinction cannot quietly rot. This is the second time on this feature that
writing the test first would have been cheaper than writing the prose first.

**Money is divided by largest remainder.** Three owners on a third of $100 get
33.34, 33.33, 33.33 — not three lots of 33.33 with a cent lost. A partner who is
owed money is entitled to notice. Percentages are also **normalised rather than
trusted**: divided by their actual total, so a deal mid-edit at 99 or 101 neither
invents nor loses money.

**Both of the owner's own deals are asserted end to end.** The 50/50 truck pays
$25,000 each on a $100,000 sale; the $115,000 buy at $15,000 in pays $13,043.48
of a $100,000 pool. Those two assertions are the real test of this model — if a
real payout ever disagrees with them, the model is wrong and not the payout.

**Not built yet:** the ownership editor, attribution of settlement money to
deals, the owed-to/owed-by ledger, outgoing wires, and the provider selector
that all of it finally makes honest. `CONSIGNMENT_SPLITS.md` §5 onward.

## 3 Sep 2026 — The pie, the ledger, and paying partners

*"Why is that next? Do it now. I'm not asking for half features."*

Fair. The previous entry shipped a schema and an arithmetic function and called
it progress, which left a model nobody could use. This is the rest of it.

**The ownership editor.** `OwnersEditor` on the deal page: rows of owner and
percent, a donut, a running total that must reach 100 before it will save, and —
the part that matters — **the share-of-gross figure beside every row**. The
percentage people negotiate is not the percentage they receive: a partner's 40%
is 40% of the pool but 20% of the sale once the seller has taken half. Showing
only the first invites somebody to promise a share they did not mean, so both
sit on the row and both update as it is typed.

**Attribution, derived rather than stored.** `attribute()` walks every confirmed
settlement link back to the deals that placed that model, oldest first, and
money follows units so a line split across two deals splits its gross the same
way. It reports what it could **not** trace as plainly as what it could — on
production, $121,593 traced and $10,037 not. Nothing is written down: an
attribution row would be a second record of something the links already
determine, and the day it disagreed nobody could say which was right.

**The ledger.** Earned, paid and owed per owner, on the tab and on each
provider's page. Each settlement line is split under **its own deal's terms** —
which is why attribution has to happen first, since two deals in one settlement
can be on different terms — then freight comes off that deal's pool if it
shares freight, then the pie divides the rest.

**Outgoing wires.** `direction = 'out'` has been in the schema since v70,
described then as *"schema-ready, first UI is incoming"*. That UI now exists on
the provider page, prefilled with what they are owed. Recorded against a running
balance, not allocated: *"the money's not gonna add up. It's about the items
adding up."* Overpaying is allowed and shows as a negative — a figure somebody
can see and correct beats a refusal that hides a mistake already made at the
bank.

**Two real holes the tests found**, both of which prose review had missed:

- **A deal created by the app got no owner row.** The v76 migration backfilled
  the eleven that existed; `insertPlacement` did not. So a new deal's money was
  attributed to a deal nobody owned and then distributed across an empty pie —
  which is to say it vanished. The assertion that caught it was "we earn
  something before any partner is added", which came back false. `insertPlacement`
  now seeds the deal's own provider at 100%, exactly the behaviour before
  ownership existed.
- **A module-level counter was being mutated during render** to generate row
  keys, and a prefix sum in the donut was being accumulated the same way. The
  React compiler was right to object; both are pure now.

**The assertion worth keeping** is that the pie moves money between owners and
never creates any: hand a broker 40% of a deal and our earnings fall by exactly
what theirs rise, the book's total is unchanged, and the seller's cut does not
move. That is the one check that would catch a split paying out more than came
in.

**Verified by hand as well.** The editor was driven in a browser: rows add, 60
reads as 30% of gross and 40 as 20%, the total turns green at 100, the donut
splits, and putting the same owner on twice is refused by name. The one thing
that could not be driven is the native `<select>` dropdown, which macOS renders
outside the page — an automation limit, not a code one, and the save path is
covered at the data layer instead.

**Still not built**, and said plainly rather than left implied: the manual
override on an attribution — FIFO decides and nobody can correct one chunk by
hand — and the provider selector, which attribution now makes honestly possible.

## 3 Sep 2026 — The provider selector, third attempt

*"We are now missing the provider selector. Make sure it's there and it works."*

It had been built twice and removed once. Both times it moved the deals list and
left the money and the sold total exactly where they were — *"I selected a
provider, everything stayed the same"* — because a settlement never says whose
goods sold and a wire never says whose goods it paid for. On 3 Sep it was deleted
outright, on the grounds that a control which does nothing is worse than no
control.

**What changed is attribution, not the dropdown.** A settlement line linked to a
model can be traced to the deals that supplied that model, and a deal now says
who owns it. So `providerBook()` can answer honestly, and every figure on the tab
narrows.

**Weighted by ownership, not counted whole.** A partner on 40% of a truck placed
40% of it. Counting the whole deal for each owner would make the tab's totals
exceed what exists the moment two people share a truck.

**Three figures refuse to narrow, and say so.** Refunds name no deal. Unlinked
settlement lines name no model. Money in from the seller names neither — so
narrowed, that pane switches to money *out* to this provider, and the noun under
the figure changes from "received" to "paid to them", because *"what have we paid
them"* has an exact answer where *"what did VIP pay us for their goods"* does
not. Printing the book's refunds beside a narrowed gross would be the old lie in
smaller type.

**The gap is stated.** Sold counts only what traced back to a deal: on production
2,464 units sold and 2,418 traced. The still-out card prints the difference, so
the discrepancy between the narrowed and unnarrowed totals reads as a job — link
the lines — rather than as a bug.

Verified on the real book (Unlimited on 11 deals: 3,827 units placed, 2,418
traced sold, $121,806 gross, all reconciling with its ledger row to the cent) and
in a browser on seeded data, where a 60/40 deal of 60 units showed 36 units to
one partner and 24 to the other. A provider on no deals shows zeros, which is the
exact failure of the first two attempts, and is now an assertion.

**Two testing lessons, both in `LESSONS.md`.** A smoke run leaked its fixtures
into the sandbox because it was started while a dev server held the same SQLite
file, and every later run absorbed the leak into its own baseline — so the test
kept passing about a warehouse that was not where it started. It now asserts the
absence of its own fixtures by name. Then the restore point taken to clean that
up was a plain `cp` of a WAL-mode database, which silently copied a much older
version; the checksums matched while the contents were wrong.

## 3 Sep 2026 (evening) — Four columns, and the deal becomes the unit of account

The owner laid out the whole business rather than a screen, and most of what
had been built that morning was the wrong shape for it.

**The $56k that made no sense.** *"It says their share of the book is $56,000
but we earned $77,000."* Both were right. $77,528.33 is money VIP wired.
$56,856.30 is half of **only the settlement lines somebody has linked to a
model** — not what we earned, but what the paperwork can prove we earned. On
this book that is 86% of it, so the derived figure sat $20,672 under the bank
and read as an error. The proof it is a paperwork gap: all the gross, less
refunds, halved, is $74,565 — within three thousand of what actually arrived.

So the tab opens with **Where the money stands**: sold, traced, untraced,
seller's cut, our side, cash in. **A derived figure never appears beside real
cash without the gap that explains the difference**, and the untraced row is a
to-do list — link the open lines and it shrinks.

**Four columns, not three.** *"Units sent received by VIP, units sold by VIP,
payments sent to us, then outgoing payments of people that we wired that are
part of deals."* Three of them only ever said what the counterparty owed us.
The fourth is what we owe, and without it the page could not close its own loop.
The owners table at the bottom is gone: *"delete the owners thing on the bottom
of the page."* It answered "who do we owe", which the fourth column now answers
where somebody is already looking.

**Ownership moved from the deal to the line, and from percentages to money.**
Two changes, both because a truck can be mixed:

- **`placement_lines.provider_id`** — whose goods a line is. A percentage of a
  whole deal cannot say "the 200 Vertuos are Avi's and the 7,500 pods are ours",
  and that is a real truck.
- **`placement_owners.invested`** — what each partner paid. *"When we include
  the total deal cost and how much each person invested, you automatically get
  the percentages."* Right, and money is the better thing to store: $15,000 of a
  $115,000 truck is checkable against a bank transfer; 13.04% quietly becomes
  wrong the day the cost is corrected. **Whatever nobody funded is ours** —
  computed, so it cannot be forgotten, and marked in the editor as "the rest,
  ours".

**A person's answer now beats the inference.** `report_lines.placement_id`, set
from a dropdown on every settlement line: *"When I upload a statement from
Kevin, I should be able to select which deal each line belongs to."* Oldest-
deal-first stays as the fallback and always will, because nobody is going back
to label 199 historical lines. Where somebody has said, the guess does not run.

**The partner page stopped being the whole ledger with a name on top.** *"When I
click on Unlimited Appliance Corp I see a bunch of line items. It just hurts my
eyes."* It listed every placement, report and wire in the book on everybody's
page. It is now five figures, a bar of where their money came from, and only
their own deals.

**Every deal has its own reckoning** — sent, sold, gross, the seller's cut,
what is left to divide, and each owner's share of it — read from `dealBook()`,
the same function the tab and the partner pages read, so the figures cannot
disagree across screens. Cross-checked against the ledger on the real book:
$132,277.55 traced and $56,856.30 of pool, matching to the cent.

**A testing lesson that had already bitten twice.** Two smoke runs crashed
mid-way and left their fixtures in the sandbox; the absence assertion added this
morning caught them, but it only runs at the end, and a crash never reaches it.
The test now **sweeps up after any unfinished run before it starts**, keyed on
the fixture names rather than on ids a crashed run never recorded.

**Not built, and it needs a decision:** refunds as attributable line items. The
owner asked for it and said plainly he was not sure how it should work, and he
is right to hesitate — whether a refund reduces units *sold* or units *placed*
depends on where the machine physically ends up, and guessing corrupts the
still-out count on every deal.

## 3 Sep 2026 (late) — The lists that were missing

*"Where are the people? Where are the deals breakdown? Where are the bar charts
for who owns how much of the deals?"*

They existed, and that was the problem: **one deal's page, and one person's
page, reachable only by drilling in.** He had asked for *"a deals page which
shows all the deals"* and *"a people's page that shows who is involved in the
deals"*, and got per-record screens instead. A chart you have to navigate to
before you can compare anything is the same as no chart.

- **`/admin/consignment/deals`** — every deal, one row each, with its own
  ownership bar and every figure on the face of it: cost, sent, sold, gross,
  what is left to divide, and who owns what percentage of it.
- **`/admin/consignment/people`** — everybody in on a deal, sorted by stake
  rather than alphabetically, with deals, units sent, put in, earned, paid,
  owed, and a bar of which deals their money sits in.

Both are the first two links on the tab, ahead of By model and Model list,
because they are the two questions this section exists to answer.

**The reconciliation strip is gone.** *"The box on the top that you added is
absolute bullshit. Remove that right the fuck now."* It answered a real question
— why the earned figure sits below the bank — but it answered it as seven rows
of arithmetic across the top of a page somebody opens to do something else. The
gap it explained is still visible where it belongs, on the settlements pane.

**The ownership bar draws the pie, not the earnings.** A deal that has not sold
yet still has owners, and drawing it by what it earned leaves it blank, which
reads as "nobody owns this" rather than "nothing has sold".

## 3 Sep 2026 (night) — A deal is an agreement, not an invoice

*"How do I edit the deal ownership percentage? How do I edit the total deal
size? There's a lot of things that you just left me to figure out."*

Both questions had the same answer and it was a bad one: **ownership was buried
on an invoice page, and the size could not be edited at all.** But the deeper
problem was the model underneath them, which he named exactly:

> *"It's not a specific deal, it's more of like a lifetime deal with that
> person. I should be able to apply the first 11 invoices to one VIP deal in
> which we both are 50-50, and then add different people to the deal."*

A deal was one shipment. So a partnership running across eleven shipments had to
be typed eleven times — eleven chances to type it differently — and there was no
object anywhere that stood for the agreement itself.

**`consignment_deals` is that object.** It has a name, a worth, and owners.
Invoices point at it. Settlement lines point at it. Everything else follows:

- **Ownership is edited on the deal**, once, and applies to every invoice in it.
- **The worth is editable**, because most consignment invoices carry no cost and
  a partnership whose worth nobody can state is one whose split cannot be
  derived from what each person paid in. Empty means "add the invoices up",
  which is the better answer whenever it exists.
- **Invoices are added and removed on the deal page** — *"apply the first 11
  invoices to one VIP deal"* — rather than one invoice at a time.
- **An invoice page now asks one question about ownership**: which deal is this
  part of.

**The backfill collapses rather than multiplies.** Production's eleven invoices
all carry exactly one owner row — us at 100% — so they are one agreement and
become one deal, with every figure unchanged. Where owner sets differ, each
invoice keeps its own deal instead: merging two different agreements would pay
somebody out of a truck they were never in. The sandbox, which has three
different owners, correctly stayed at three.

**Terms stay on the invoice, and that is not a compromise.** VIP's split is
agreed per shipment and a deal can run for months, so rolling the split up to
the agreement would make one number stand for several that are allowed to
differ. Each attributed chunk is split under its own invoice's terms; the deal
only divides what is left.

**A stated deal no longer names an invoice, because a deal has many.** Which
shipment inside the agreement supplied the units stays an inference — oldest
first, asked only within the deal the person named — and the money lands on the
right agreement either way, which is the figure anybody is owed against. If the
named deal has run out on paper, the remainder still goes to it: the paperwork
is what is incomplete, not the person.

**Proved end to end** before shipping: make a deal, apply two invoices ($43,880
of stock between them), split it 50/50 by hand, switch it to money — $20,000 of
$43,880 reads 45.58% with the rest ours — then state the worth as $50,000 and
watch it become 40/60. Rolled back byte-identical.

**One bug caught by opening the page**, which is the whole reason for the rule:
the invoice's deal selector defaulted to "Not in a deal yet" on an invoice that
was plainly in one. `getPlacement` was not selecting the new column — the patch
had landed on `placementsForProvider`, a query four functions earlier with a
nearly identical first line.

## 3 Sep 2026 (late night) — The seller is a party

*"VIP is not gonna be set in stone as 50% always — he is simply part deal owner.
It doesn't matter if he sells it or buys it, it's irrelevant."*

That one sentence removes a whole layer. The money came apart in two steps: the
seller took a cut, and then the owners divided what was left. **There was never a
reason for the first step to exist.** A deal's takings are divided among its
parties, and VIP is one of them, usually at 50%.

One rule instead of two — and it generalises for free the day goods go to
somebody other than VIP, which is the point of a brokerage.

**The figures do not move, and that is checkable.** An owner who held 40% of the
pool held 40% of the half that was left, which is 20% of the takings. So the
migration scales every existing slice by the share that was *not* the seller's
and adds the seller at their own split. Production came out at
$56,856.29 / $56,856.29 — the same to the cent as the two-step arithmetic.

**A thirteen-cent bug the change exposed.** With both parties at 50% the ledger
and the deal page disagreed: $56,856.42 against $56,856.29. Neither was wrong
exactly — the ledger distributed one settlement line at a time and the deal page
distributed once per deal, and 142 roundings landed differently. **Two answers to
"what is Avi owed" is one too many**, so `ledger()` now reads `dealBook()` rather
than computing it again. The smoke test asserts they agree to the cent.

**The nav says what the section is for.** *"The deals and the people buttons are
main buttons — they do not belong next to the model list in settings."* Deals and
People are buttons at the top now; By model, Model list and Settings are small
grey text below, because they are machinery.

**The provider selector is gone.** *"There is no point in that, because the page
will always stay the same. You can look at deals and people to filter down."* A
dropdown that reorders one page is a worse version of a page per party, and both
of those now exist. Arriving from a person's page still narrows the tab, which is
the useful half of what the control did.

**One percentage per row, not two.** The ownership editor showed a share of the
pool and a smaller share of the sale, which only made sense while the seller took
a cut first. A percentage is now a percentage of everything the deal takes.

## 3 Sep 2026 (later still) — Four figures that were lying

All four came from the same habit: computing something that ought to be stated.

**"$44,033 cost" on a deal with no cost.** *"I don't know where the fuck you
pulled that out of."* It was the sum of `qty × cost` over the invoice lines —
**46 of 90 lines, the rest having no cost at all** — presented as the price of
the goods. A consignment line's cost is a figure somebody put on paperwork, not
what a deal was bought for. `dealCosts()` now returns what somebody typed and
nothing else, and a deal with no cost says "no cost recorded".

**VIP owed $56,856.29.** *"It's impossible that we both have $56,000. It's not
true."* Making the seller a party was right; booking their share as a debt was
not. **Their cut never reaches us** — it comes off before the money is sent — so
it was claiming we owe VIP money we have never held. The seller's row is `owed =
0` and reads "kept". Our own row reads "—" for the same class of reason: we
cannot owe ourselves.

**A stake derived from money.** *"Each one of the parties is gonna have an
investment amount or whatever — none of this amount is stake ownership."* For a
day the percentages were computed from what each partner paid in, with the
unfunded rest becoming ours. It reads well and it is wrong: people take a share
for work, for finding the goods, for carrying the risk. Two columns now, and
neither computes the other — the stakes must make 100, and what somebody put in
is recorded beside their stake and left alone.

**VIP offered as a supplier.** *"VIP Liquidations is impossible because they are
the seller. They are not a provider."* The "whose goods" picker listed every
party. It now excludes `is_seller`: that box asks whose goods went out, and the
seller is who they went to.

**And two screens that had grown into copies of another one.** The People page
carried a bar of each person's deals, so the same deal was drawn once per person
holding a slice of it; a person's own page carried the chart and the list again.
*"I don't know what you duplicated."* Where a stake sits is a fact about a deal
and the deals page answers it once. People is one line each — deals, put in,
earned, paid, owed — and a person's page is four figures, the deals they are on
as plain links, and the form to pay them.

**The deal was named after its parties**, "VIP — everything so far", which reads
as though the deal were the two companies. *"Our name is Unlimited Appliances —
it is not us. We are a party just like anyone else."* A deal is product and a
split, so it is named for what it covers: "Everything so far".

## 3 Sep 2026 (last) — Every line belongs to a deal

*"Every line item on an invoice, every line item on a settlement belongs to a
deal, and that deal is owned in percentages by different people. That's how
simple it is."*

The settlement side had this. The invoice side asked a different question —
*whose goods is this line* — which was a second way of saying the same thing and
a worse one: **whose goods it is follows from the deal, because the deal is
where the parties are.** Both sides now name a deal, and the picker on an
invoice line defaults to "the invoice's deal" rather than to a person.

**A mixed truck is lines of one invoice pointing at different deals.** So supply,
placed counts and attribution all group by `COALESCE(line.deal_id,
invoice.deal_id)`. Grouping by invoice — which is what they did until now — put
a whole mixed truck onto whichever deal the invoice happened to name, which is
exactly the case the feature exists for.

The assertion that matters is that re-pointing a line moves goods and never
makes any: the book held 452 units before and after, with the line's own goods
landing on the deal it names and coming off the one it left.

`consignment_placement_lines.provider_id` from v77 is left in place and no longer
read. It was a right instinct expressed against the wrong object, and the column
is the only record of anything anybody set through it.

## 3 Sep 2026 (night, second pass) — The money was wrong, and so was the picture

**The base price was being given away.** *"Why does it say $113,000 is the total
to divide? It's not true, we received about $77,000."*

He was right and the arithmetic proves it. Five of the eleven invoices are
waterfall terms carrying **$44,033 of base cost**, and every split was being run
with `baseCost: 0` — so our own cost recovery was never taken. Turn it on and
our side goes from **$56,856.29 to $73,667.13** against **$77,528.33** actually
wired, the remaining $3,861 being the settlements nobody has linked yet. That is
the whole discrepancy, and it was one hard-coded zero.

**Recovered cost goes back to whoever bought the goods**, not to the shop: it is
repayment before profit, and the seller took delivery rather than paying for
anything. So it is divided among the supply-side parties by stake, which on a
deal with one supplier is all of it to that supplier.

**And the deal's size is the base price**, which is what he asked for and also
what makes the recovery legible: the same $44,033 appears as the goods' price
and as the cost coming back.

### The picture

**"Units 3,827 placed less 2,456 sold" is an equation, not an answer.** The
question is how far through the stock is, so it is a bar now: what has gone,
what is still sitting there, with the figures under it for anybody who wants
them.

**Pies under the columns**, asked for by name: what percent of what we sent
belongs to which deal, the same for what sold, and for money out, who got it.
Money *in* gets none — it all arrives from one seller, so its pie would be a
single ring saying 100%, which is decoration.

**The first column is Invoices, not Deals.** A deal is an agreement; that column
lists shipments, and calling both "deals" is what made the distinction hard to
hold on to in the first place.

**People is a name, a number and a pie.** *"I want their name and their number
under, and maybe a pie chart from different deals."* The number is what they
earned; the pie is which deals it came from. A party with nothing sold yet gets
their stake drawn instead, because an empty chart says "no deals", which is a
different and wrong claim.

**Nobody is labelled any more.** The "us" and "buys from us" chips are gone:
*"These people are parties. I don't know why you're putting them into boxes."*
Where the difference still matters — money that is kept rather than owed — the
row says so in words.

**The pay form moved off a person's page** to `/admin/consignment/pay`, reached
from the column that counts these payments. *"That is already on the paid out
column on the main page."*

## 4 Sep 2026 — The shoes had nowhere to land

*"I linked the PSUDO shoes to the deal but the deal did not display the amount
or the price. Something is wrong with the link."*

Something was. The settlement line was linked to a model **and** assigned to the
PSUDO deal, and attribution threw it away — because that deal has no invoice
yet, and the code needed a placement to hang the chunk on. **$8,038 of shoes
sat in "traced to nothing" while the person who knew where it belonged had
already said so.**

That is the app overruling somebody who is right. A settlement often arrives
before the paperwork for the goods, and a stated deal now takes the line whether
or not an invoice exists. The invoice was only ever wanted for its terms, so a
deal without one falls back to a straight split and no base cost — all a deal
with no paperwork can honestly claim. `Attribution.placementId` is nullable and
says so.

**The deal's cost was following the invoice, not the line.** Same bug in a
second place: a line of a mixed truck that names its own deal carries its base
price there too. Both now group by `COALESCE(line.deal_id, invoice.deal_id)`.

### The $80,000 question

*"It says we did $80K on Coffee Appliances when we really received $77K."*

The number was right and the label was not. **$80,090 was the pool — the part
divided by stake — and the base price comes back on top of it**, so the card's
own party rows added to $113,712 under a headline of $80,090. Of course that
looks wrong. The headline is now what the deal actually handed out, pool plus
recovery, and it matches the rows beneath it. For the record: our share is
$73,667 against $77,528 received, the difference being the settlements nobody
has linked.

### The invoice form asked the wrong question

*"It says who is selling these. It doesn't really matter who is selling these —
what matters is who's buying and who's providing. Isaac and Avi went 50-50 on
this one, so they're not a provider, it's a mix of both."*

Exactly the case a single provider field cannot describe. So the invoice no
longer asks it: **Seller became "Going to"**, which is the one thing an invoice
genuinely records, and **Provider became Deal** — whose goods these are follows
from the deal's parties, and a deal can have several. An invoice can now join an
existing deal on the way in rather than always making its own.

**The seller-split and provider-share fields are gone** with it. They set who
took what before parties existed; every share is a stake on the deal now, and
two places to say the same thing is one place to get it wrong. Terms stay,
because they still decide whether the platform fee and the base price come off
before anything is divided.

## 4 Sep 2026 (later) — $7,000 of freight, named nowhere

*"It says $403 on the shoes. I don't know where that 400 is coming from. I don't
know what the fuck is going on."*

Neither did the screen, which was the whole problem. The chain:

```
gross              $8,038.31
less refunds         −625.21   (that settlement had $1,510 of refunds on $19,414)
less freight       −7,000.00   (entered on the invoice "psudo deal")
= shared out          $413.10
```

Every figure correct, and **not one of the deductions appeared anywhere**. The
card showed a large gross and a tiny share with nothing between them, which is
indistinguishable from a bug. **A figure nobody can trace back is worth less
than no figure.**

So `DealRow` carries `refunds`, `platformFee` and `freight` beside the gross, and
the deal page prints the whole chain as rows — what sold, each deduction with
where it came from, base price coming back, shared out. The list cards carry the
short version. The smoke test asserts the deductions reconcile with what was
handed out, and that freight larger than the sale leaves nothing rather than a
negative.

**Freight was also unfixable.** It is set once on the upload form and was then
shown on no screen and editable on none — a number that could quietly take a
whole sale and could not be corrected. It is now on the deal page against each
invoice, with the **everybody shares it** switch beside it, because freight off
the pool means every party carries a share of it and freight off nobody means
whoever paid it simply paid it. Both happen.

**Worth saying out loud to whoever reads this next**: $7,000 against an $8,038
sale looks less like freight than like what the shoes cost. If that is what it
is, it belongs as the base price on the invoice lines under waterfall terms,
where it comes back to the people who bought them before anything is split —
rather than as freight, which is simply taken off the top and shared away.

## 4 Sep 2026 (evening) — Reading the settlement instead of arguing with it

Both documents were downloaded and read. They settle every question asked.

**The purchase invoice** (ReallyTech #04531, 19 Aug): 9,000 PSUDO shoes at $1.50
= **$13,500**, plus $8,000 of electrolyte sticks, $21,500 total. So the shoes
cost $1.50 each and the $7,000 in the freight box is neither the freight nor the
cost of the shoes.

**VIP's settlement** (24–28 Aug) prints a **Supplier column against every SKU**:

```
PSUDO Shoes    465    $8,038.31 revenue    $3,554.16 supplier
TOTAL          755   $19,414.09           $8,952.05
```

**We were ignoring that column and recomputing the figure from a 50/50 model**,
which gave $3,706.55. Near enough to look right and wrong enough to be wrong —
and on that settlement the seller's actual share runs 42% to 50% by line and
46.1% overall, so no single percentage reproduces it.

**A figure the counterparty has stated is not ours to derive.**
`consignment_report_lines.supplier_amount` holds it, and where it is filled in
the seller's cut is simply the difference from gross, nothing is computed, and
the rest goes to the supply-side parties alone — sharing it with the seller's
stake as well would pay them twice for one sale. Entered on the settlement's own
screen, in a box called **We get**, straight off the document.

With the eight figures typed in, the shoes come out exactly right: VIP kept
$4,484.15, Avi and Isaac take $1,777.08 each, and $1,777.08 × 2 is $3,554.16.

**Where the refunds were coming from.** *"How the fuck are you calculating
refunds? We did not make any refund logic."* A settlement carries one refund
total for the whole document, and the app spread it across every line in
proportion to gross — including a shoe line belonging to a different deal with
different owners, which took $625 off it. **That moves money between deals on a
guess.** A line the settlement has already priced needs no guess, so priced lines
are now out of both the total and the share.

**And the deal page is one page again.** *"It's extremely complex for no reason.
A deal is a deal — you open the deal page and everything should be there."* The
paperwork sits on the right in the same viewer used everywhere else; the money is
one column of rows from what sold down to what each party got; the shares are
edited in place; the invoices are listed with their freight rather than behind a
link to another screen. Five explanatory paragraphs are gone: a row that needs a
sentence under it is a row that is named wrongly.

## 4 Sep 2026 (night) — Colours you can tell apart, and less of everything else

**The palette was pretty and useless.** Muted teal, slate, ochre and plum sit
within a few degrees of each other and read as one grey smear at chart size.
Owner: *"I can barely see the colours because they're similar. I want to know
exactly who is who."* Eight saturated hues spread around the wheel now, and
legibility beats taste on a chart somebody reads money off.

**"Shared out" was jargon.** *"I don't know what that means."* It is what the
deal paid its parties, so that is what it says.

**Pies are much bigger** — the default is 132px rather than 76, and the legend
is normal text rather than 11px grey. The People cards are two across instead of
three, with a 140px pie and the money at 2.6rem.

**Three things that said the same thing twice, removed:**

- The **bar inside the shares editor**, which drew the shares the page's own pie
  was already drawing directly above it. *"The bar chart is just a repetitive
  pie chart."*
- The **name and cost boxes** at the top of a deal, restating the heading.
  *"What are those boxes doing for me? We already inputted that data."* Renaming
  is behind one control now.
- The **person page**. Clicking a name led to four figures and a list of deals —
  everything the card already shows. *"It brings me to this page that doesn't
  provide any more data than what I see on the cover of the person."* A page
  that repeats the card is a page that exists to be clicked. Deleted, and every
  link to it repointed.

**The shares editor closes once it is set.** *"Once I click save it should close
into a dropdown and shouldn't be displayed any more — it's already displayed
visually."* A deal with no shares yet still opens ready to type, because there is
nothing above it to read instead.

**The add-invoice dropdown only offers invoices in no deal.** It was offering
every invoice in the book, so the PSUDO deal proposed adding VIP ORDER #11 from
the coffee deal. An invoice already in a deal is moved from that deal, not
poached from this one; with nothing free, the control does not appear at all.

**"Machines sold" is "Items sold."** The book carries shoes now.

**And the People page says what is missing.** VIP reads $45,158.83 — the ledger
and the deals agree to the cent — but $10,962 of settlements is still linked to
no deal, so nobody's figure includes their share of it. That is now printed at
the top rather than left to be discovered as a discrepancy.

## 4 Sep 2026 (late) — A colour belongs to the party, not to the position

**It was a defect, not a preference.** Owner: *"I'm looking at different pie
charts for the people and the deals — different parties, different colours on
every pie. It doesn't make any sense."* The colour came from the slice's index
within its own chart, so Avi was teal on one card and orange on the next, and
reading two charts side by side meant re-learning the legend each time.

`colourFor(key)` hashes the subject's own id instead, so a party keeps one
colour for as long as it exists. **Keys are namespaced** — `party-3`, `deal-3` —
because ids collide across the two and the same number landing on the same hue
in two different kinds of chart is the confusion this was meant to remove.
Verified across pages: VIPLiquidations is `#0d9488` on every deal card, and each
deal holds its own colour on every person.

The multiply-before-modulo matters: consecutive ids, which is exactly what a
small book has, would otherwise land on neighbouring hues and undo the spacing
the palette was picked for.

**Red opposite blue read as a contest.** *"It makes it look like it's a
competition."* Fair — a two-party fifty-fifty deal is the commonest chart here
and it should look like a split. Teal, violet, orange, sky, gold, pink, lime,
indigo: far enough apart to tell at a glance, with no pure red and no pure blue.
And **no neutral in the set** — a grey among seven colours always looks like the
one that failed to load, and it had landed on the biggest holder.

**The legend was being cut off on the tab.** A 132px ring beside a legend in a
quarter-width column leaves nothing for the names, and they truncated to almost
nothing: *"I cannot see the words — since the pie chart is so big the words get
cut out."* `stack` puts the legend under the ring, and the tab's rings are 92px,
so the full deal names read across the whole column.

## 4 Sep 2026 (very late) — "Work it out" was the app shrugging

**The inference had an answer the whole time and refused to show it.** Owner:
*"What is that bullshit — work it out? Why do they all say work it out?"* The
control offered a blank labelled "Work it out", which reads as "nobody knows",
when the app knew perfectly well and would have said Coffee Appliances for
almost every line. It now names what it concluded — **"Worked out: Coffee
Appliances"** — so a shrug becomes a statement somebody can agree or disagree
with.

**And two hundred lines is not a thing anybody should click through.** A
settlement carries one agreement's goods almost all the way down, so there is
one control for the whole document now. It leaves stated lines alone, because
the shoes and the coffee arrived on the same settlement and a bulk action that
overwrote a judgement would undo exactly what it is meant to save.

**All 206 non-shoe settlement lines are now on Coffee Appliances**, as asked,
backed up first. The effect is the point: **untraced fell from $10,787.48 to
$0.00** — every sale in the book now belongs to a deal. Our earnings read
$78,720.58 against $77,528.33 received, so VIP is $1,192 behind rather than us
being unable to account for $10,787.

**Two bits of clutter off the tab.** The price against each invoice row is gone:
*"There's no need for the price — these are invoices, that column is basically
just for units."* The base price that matters is the book's total and it is on
the line above. And the pods row is the same size as the items row; a
half-height bar and a smaller number said pods matter less, which is a
judgement a screen has no business making.

## 4 Sep 2026 — One way to print a sticker

The sticker page offered three: a letter-size cut-out grid, 2×1 labels, and a
`.zpl` file for the Zebra's own driver. Owner: *"Delete everything else — it's
just a waste of space, we don't use anything besides the 2×1."*

**And the grid was the default**, so the everyday path was: open the page,
realise it is the wrong thing, click across to 2×1. The stock in the printer has
been 2×1 for months. A chooser between one real option and two dead ones is a
chance to pick wrong, every single time, forever.

Gone: the layout toggle, the `.zpl` download, and the whole cut-out grid
rendering. `layout` is out of the URL too, and an old bookmark carrying
`?layout=roll` simply gets the labels rather than a 404.

**Kept**, because they are the useful part of the page: printing one model at a
time — a run containing a single model cannot end up on the wrong machine — and
the pagination that stops a thousand QR images timing out the request.

**Also removed: the blue "Printing on the Zebra" instruction box** (scale 100%,
margins none, stock 2.00 × 1.00in). Those are one-time driver settings, already
made. Easy to put back if it turns out somebody new needs it.

`/api/labels` still exists and is no longer linked from any screen. The print-run
history records `format` and offers a reprint link, so old Zebra-file runs keep
working; deleting the route would break a record of something that happened.

## 4 Sep 2026 — the fingerprint reader gets a landing strip

The ZKTeco terminal's Cloud Server Setting screen says `Data of Mode: ADMS`,
which settles the protocol question: **the device is the client and we are the
server.** It dials us over plain HTTP every few seconds, forever. Nothing here
polls the reader, nothing holds a credential for it, and there is no SDK.

Step one is deliberately a tape recorder rather than a parser.

- `src/app/iclock/[...path]/route.ts` answers the handshake, the command poll
  and the data push, and writes every request verbatim to `device_pushes`.
- `/admin/devices` shows what arrived, newest first, raw.

**It is a catch-all path on purpose.** Firmware differs on where it posts:
`/iclock/cdata`, `/iclock/cdata.aspx`, `/iclock/ratelog`, `/iclock/fdata`,
`/iclock/querydata`. Catching all of them means an unexpected dialect is
recorded instead of 404'd, and a 404 is the one answer that makes a terminal
stop trying.

**The handshake is the part that goes wrong quietly.** A device that gets a bare
`OK` to `GET /iclock/cdata?options=all` will connect, report itself connected on
its own screen, and never send a single record. It wants the settings block:
`GET OPTION FROM:<SN>`, then `Stamp`, `OpStamp`, `ErrorDelay`, `Delay`,
`TransTimes`, `TransInterval`, `TransFlag`, `Realtime`, `Encrypt`, `TimeZone`,
`OPERLOGStamp`. `Realtime=1` is what makes a punch arrive as it happens instead
of being batched. `Stamp=9999` asks for the whole backlog, which is what a first
capture wants and is the first thing to change once records are being stored,
or every reconnect replays everything.

**No parser yet, and that is the point.** Field order and table names vary by
model. A parser written now would be written against the manual rather than
against this device. Read the capture, then write it.

**The endpoint is public and has no session**, because the terminal has no way
to hold one. So it writes to exactly one table, reaches nothing else, and never
returns a 500: a terminal that gets an error backs off and on some firmware
gives up, so losing a capture row is cheaper than losing the device.

Not yet decided, and next after the capture is read: which building a terminal
belongs to, and what a punch means to this business.

## 4 Sep 2026 — The team page becomes a payroll sheet

**Two numbers on that page were invented and one device on the wall knew better.**

**"Value produced" is gone from everywhere.** Every worker carried the retail
value of the machines they cleaned or repaired, and a net line of that minus
their wages. Owner: *"Our finance metrics per item are not set in stone, so that
entire metric is bullshit. Strip it from everywhere."* He is right, and the
reason is worth keeping: **a figure built on catalog prices nobody has agreed to
is worse than no figure, because it looks like a fact.** Deleted —
`valueProducedByPerson`, `TeamValueChart`, the profit column, and the
output-vs-pay card on each person. `employeeProfit` no longer prices anything;
what survives of it is `machinesMoved`, a count of things that happened.

**The hours were a guess too.** They were the gap between a person's first and
last scan of the day, which counts lunch as work and misses the hour before the
first machine. There is a ZKTeco reader on the wall now, posting ATTLOG batches
to `/iclock/cdata`. That route was written to record and understand nothing; this
is the part that understands.

**Three decisions in the parser, each because the obvious thing is wrong:**

- **Pair punches in time order, ignore the device's in/out flag.** People press
  whichever key is under their thumb. Trust the flag and one wrong press turns a
  day into sixteen hours or none. Ordering is a fact; the flag is a button. The
  byte is stored anyway, so a better rule stays possible.
- **Two presses within a minute are one press.** The real capture has somebody
  at 00:22:26 and again at 00:22:35 — a finger that did not read the first time.
  Counting both books a nine-second shift and inverts every pair after it.
- **An odd punch leaves the day open and uncounted**, and the page says so. A
  half-finished day is something a person can fix; a day quietly rounded to a
  plausible number is not.

**A PIN is not an employee id.** The reader numbers its own users as an admin
enrols them, in whatever order people walk up; the ids here were handed out over
years by a different process. On the real data PIN 2 has five punches, and
employee 2 is Brenda — who has never touched it. So the mapping is typed in, on
the page, and **an unclaimed PIN is reported as unclaimed** rather than paying
somebody else's hours to whoever shares the number.

**Ingestion runs on page load** because there is no job runner here and it costs
one query when there is nothing new. It is an upsert keyed on the punch, so it
cannot double-count, and the whole history can be re-parsed after a parser fix
without anybody unpicking what the old one wrote.

**The page now answers the question the accountant opens it for**: hours in the
window, payroll owed, who worked — then a row per person, expandable to the days,
each day showing its sessions. A day with a lunch break reads
`08:02–12:04, 12:41–17:15  8.62h`, which the old first-to-last guess would have
called 9.22 hours.

**And one real bug fell out of testing it.** The roster query was
`WHERE warehouse_id = ?`, which matches nobody when the combined view passes 0 —
so on "All" the table was empty while the summary above it, already using the
COALESCE form, reported "1 of 3". A page disagreeing with itself is how it got
noticed.

**Still estimating from scans: the Finance page's payroll series.** It computes
hours the old first-to-last way in SQL, so it will not agree with this page.
Worth switching to the punches, and deliberately not done in the same pass.

### The same afternoon — and Finance now reads the same clock

Left as a flag an hour ago, which was the wrong call: the Finance page worked its
payroll out from the scan log while the Team page read the reader, so the two
would have reported different wages for one week. **One of them would have been
wrong and there was no way to tell which.**

`clockedHoursByDay` is the one place either gets hours from now, and all three
estimates went through it — `payrollInRange`, the finance daily series, and the
daily rows in `metrics.ts`. Piece pay still comes from the scans, because the two
halves of a worker's pay are two different facts: a shift is time on the clock,
a piece rate is machines moved.

**A worker with no PIN contributes no hours at all**, rather than falling back to
the old estimate. The temptation is the fallback — the total then "looks
complete" — but it mixes a measured figure and an invented one under one heading
with no way to tell them apart. Payroll reading low is a question somebody asks;
payroll reading plausibly wrong is not.

**Which means until PINs are assigned, hours read zero everywhere.** On the book
today that is every worker: piece pay still lands ($160 of it), hours do not.
The Team page names the unclaimed PIN so the fix is one box.

### And the reader had already said every name

*"You can't pull that data for me? Each user has a name and user id assigned to
them on the physical machine."*

He was right, and the app was asking for something it already held. The terminal
sends its roster as `USER PIN=5	Name=Domingo	Pri=0…`, and those lines arrive
**inside OPERLOG batches** — not in a table called USERINFO, which is where a
parser written from the manual would look. Only ATTLOG was being read, so six
names sat in a capture from the device's first day while the payroll page asked
somebody to type the numbers in.

**All six matched on the first attempt**: Jason, Yehuda, Jancinto, Magaly,
Domingo, Iris — each of them exactly one person on the roster.

**Matched only where the name is unambiguous.** The device holds first names and
payroll holds full ones, so a first name identifying exactly one active employee
is a match anybody would make by hand. A name matching two people, or none, is
left alone: paying one Beza another Beza's hours is the precise failure this
exists to avoid. **A PIN already assigned is never overwritten** either, because
silently correcting a deliberate fix is worse than leaving a mismatch visible.

**And the device can now be asked.** ADMS is pull-only from our side: the
terminal polls `/iclock/getrequest` every few seconds asking whether there is
work for it, and the answer was always nothing. **That is the whole reason it was
never asked anything.** A queued command goes out as `C:<id>:<CMD>` and the
result comes back on `/iclock/devicecmd`, so "Ask the reader again" refreshes the
list when somebody is enrolled on a Tuesday rather than waiting for a reboot.

The unclaimed-PIN card became a roster: every person the reader holds, matched or
not, with the unmatched in amber. Verified against a seeded device naming
somebody who does not work here — that PIN stays amber and its punches stay out
of the payroll.

## The team page is two kinds of people (4 Sep 2026)

> "Isaac and Yehuda do not have their hours tracked because they are
> partner/administrators. They'll get paid, but they shouldn't have that number.
> Don't make a separate page for Isaac — just make a separate section in the team
> page. We're not part of the team, we're separate."

The page had one table and everybody was in it, so the two owners sat in the pay
run with no wage and no punches, dragging blank rows through a total that is
meant to be the week's payroll.

**Owners and admins now have their own section at the top**, above the hours, and
it says in words why there is nothing beside their names. Everybody paid by the
hour is below it. The totals count only the second group, so "payroll owed" is
finally the number the accountant is looking for.

**One definition, not four.** `PAYROLL_ROLES` and `isPayrollRole()` live in
`lib/timeclock.ts` and every screen asks them. Writing the same rule out
longhand is what had gone wrong already: Finance selected `role = 'worker'` and
had therefore **never once included Jason Beza, a manager on $17/hr**. Nobody
had noticed, because a missing row does not look like an error — it looks like a
shorter list. `metrics.ts` and `finance-series.ts` now select `role IN ('worker',
'manager')`, and Jason's hours have been in payroll since.

**The hours follow the person.** They were only ever on the team page, which
meant opening somebody told you less than the list you came from. A worker's page
now carries hours, pay and days worked in the stats and a day-by-day in-and-out
table below. An owner's page carries none of it, on the same role test, so the
gap is deliberate rather than empty.

**The PIN stops being furniture.** Once the reader has matched a name the row
reads "✓ on the reader" — *"once it's saved we don't need to display it at all
times."* The input only appears for somebody unmatched, which is the only case
where a human still has anything to decide. Editing a person offers the field
too, refusing digits that another employee already holds; **that check runs
across both buildings on purpose**, because one physical reader has one set of
numbers and a Florida and a New York account both claiming PIN 5 would read each
other's punches. It carries a `scope-ok:` note saying so, and the audit is back
to zero unreviewed.

**And the heading went.** *"I think we should remove the word team on the left
side."* The People/Stations tabs sit where it was and name the page themselves.

Verified on a seeded sandbox holding an admin, a partner, a manager and a
worker: the partner's page offers no clock and no hours, the manager's offers
both, the payroll table lists only the manager, and nine hours punched by the
admin stay out of the total.

## The reader stopped labelling punches (6 Sep 2026)

> "I changed the settings on the hardware to only record punch in, not to label
> the punches — just to scan the punches, and if it's within four minutes of each
> other it won't scan the punch. There's going to be one punch in the morning,
> one punch in the afternoon, and that's the timing in between. There's no more
> labeling punches."

**The pairing already worked this way**, which is the one piece of luck here. It
has never read the device's in/out flag — it sorts a day's presses and takes them
in twos — because firmware disagreed about that field from the start. Turning
labelling off changed nothing about how a shift is worked out. The punches on
file prove the flag was always noise: the same person's presses on 4 Sep carry
`0`, `4` and `255` for events that are all the same kind.

**The four minutes did need matching.** Our filter was sixty seconds, and the
real punches show why that is not enough: 12:28:39, 12:32:16, 12:32:24. At sixty
seconds the middle press survived, so the day read as a 12.10h shift, then a
0.49h shift, then a press that could not be paired and left the day **open and
worth nothing**. At four minutes it is one repeat, dropped, and the day closes.
`DEDUPE_SECONDS` is now 240 and both callers take the default, so the timesheet
and Finance cannot drift apart.

Keeping our own filter alongside the device's is deliberate: the history recorded
before the setting changed still has the repeats in it, and a reader that is
re-flashed comes back with factory settings. Nobody works a four-minute shift, so
the window costs nothing.

### What the data actually said, which was worse

Pulling the device's traffic to check the new format turned up something else.
**The reader had not uploaded a punch since 17:28 on 4 September** — through the
whole of Friday the 5th — while polling us every few seconds the entire time. It
had made 11,943 requests and posted nothing.

**A quiet reader and a quiet week are the same empty timesheet.** Nothing on
screen distinguished them, so a week of missing punches would have looked like a
week nobody worked and been reconstructed from memory at payroll.

`readerHealth()` now reads when the device last spoke and when it last handed
over a punch, and the team page says so in red past a day: *"The reader has not
sent a punch in 40 hours. It is still connected, so these hours are missing
rather than unworked."* Connection and payroll are two questions, and only one of
them was visible.

`npm run reader` prints the same thing from the command line — what the device
has sent, the newest raw bodies, who is enrolled — for when the answer is needed
before anybody opens a browser.

Verified end to end on a sandbox holding the new format: three unlabelled presses
with a repeat 2m28s in, statuses 255/0/4, come out as one day, 08:01–16:30,
8.48h, $144.16 — the same figures on the team page and on the person's own page.

## The punch log, and owners stop being staff (6 Sep 2026)

### Every press, and the hours it makes, on one page

> "Is there a way you can add raw scan logs that I can just look at the actual
> data if I have to — raw and processed."

There already was a page for the raw half, `/admin/devices`, and it was useless.
It listed the newest 200 requests, and **11,943 of the 11,979 rows on file are
the terminal asking whether there is work for it** — an empty GET every few
seconds. So the newest 200 were always 200 polls, and the punches sat thousands
of rows back where nothing on the page could reach them.

It is now the **Punch log**, and it reads in two halves. The top is worked out:
each person's day, the presses that make it, the hours at the end of the row.
The repeats that were ignored are shown struck through, so the sum can be read
rather than taken on trust — `WorkDay` carries a `dropped` list for exactly this.
An unmatched PIN appears too, tagged, because a press by somebody the roster does
not know is the row most worth seeing and hiding it would only make this page
agree with the payroll by hiding what the payroll hides.

The bottom is the traffic itself, byte for byte. Anything carrying a body is
shown; the empty polls are one click away, since they answer the other question —
whether the device is alive at all.

It also runs `ingestPunches()` and `syncDeviceUsers()` on load. Without the
second, every row read "unclaimed PIN" purely because nobody had opened the team
page first, which is a page disagreeing with itself for no reason a reader could
ever guess. "See every press" links to it from the reader card on Team.

### Owners are a section, not an explanation

> "Take out owners and admin and take out the bullshit copy — not paid by the
> hour so no clock and no payroll line. Take that whole bullshit out, just make
> them have their own section."

Gone: the title and the sentence under it. The separation was already doing the
work; a line underneath explaining an arrangement he made himself is the page
talking to itself.

> "They are not workers, so when you click on them link it to the people's page,
> so you can see the deals they did or the money owed."

Right, and the old link was actively wrong: it went to their employee page, which
holds a wage they are not paid and a clock they do not punch. A name in this
section now goes to their party card on the consignment People page, which holds
what they are actually owed.

**The two lists do not agree on spelling.** The roster says "Yehuda67" and
"isaac lapidus"; the parties say "Yehuda" and "Isaac". Comparing a name token
with the trailing digits of a username stripped matches both of those and nothing
else — and, as with the reader's PINs, it links **only when exactly one party
matches**. Anything else lands on the list, because putting somebody on the wrong
person's money is worse than one more click. Verified against the real five
parties: Yehuda67 → Yehuda, isaac lapidus → Isaac, and Unlimited Appliances Corp
correctly matches nothing. The cards carry `id="party-<n>"` so the link lands on
the right one.

## Refunds become lines, and "0 of 0" stops lying (6 Sep 2026)

### The link on a partner's name is gone

> "Remove the link for now. It shouldn't be applicable."

It went to the party card on the consignment People page, on the reasoning that
a partner's money lives there. Both destinations were wrong for different
reasons: the employee page holds a wage they are not paid, and the party page is
matched on a first name that two different records happen to share. Plain text
says the true thing.

### The pseudo shoes placement: what actually went wrong

It reported **"0 of 0 confirmed"**, which reads as a linking job nobody started.
It is not. Reading the data:

- All eleven VIP invoices carry a manifest — 10, 10, 5, 13, 19, 1, 1, 4, 9, 15
  and 3 lines each.
- **Placement 13, "psudo deal", has none at all.** It is the only one.

Nothing was ever booked in against it, because it was raised to hold the shoes,
and the shoes only exist as a *settlement* line — 465 PSUDO Shoes on report 34,
attributed to deal 2. Money came in for goods that were never recorded arriving.

So there is no linking to do and there never was. **"0 of 0 confirmed" was a lie
by omission**: it described a task, when the truth is an absence. The page now
distinguishes the two, and says the invoice has no manifest and that what it
sells is attributed through its deal instead.

### A refund is a line item, not a rate

> "I should be able to add a line item that says refund in the settlement, and
> then link the amount of refunds and the product, to understand that that would
> deduct."

A settlement carried one `refunds` total for the whole document, spread across
its lines in proportion to gross. That is a guess, and it had **already moved
money between deals** — the shoe line absorbed part of a refund raised against a
different deal with different owners, which is what prompted *"how the fuck are
you calculating refunds?"* on 4 September. Naming the product, the money and the
deal removes the guess entirely.

**It is its own table, and that was the important decision.** A refund could
have been a row in `consignment_report_lines` behind a `kind` column, and
**fifty-three places read that table**. Every one would have had to learn that
some of its rows are not sales, and the first one anybody missed would count a
refund as revenue — silently, exactly the way a bookkeeping scan once counted as
work and put a cleaner on the technicians' leaderboard. Nothing that reads sales
can see `consignment_refund_lines` at all.

While a settlement carries stated refund lines, its document-level total stops
being apportioned. Two sources for one fact subtract it twice.

A refund naming no deal is shown in amber as **"no deal — deducts from
nothing"** rather than being quietly swallowed, because a settlement and the
deals under it silently failing to add up is the failure this whole area keeps
producing.

The smoke test now proves the part that matters. It is not that a refund
subtracts — that is one line of arithmetic — but that it subtracts from **one
deal only**: *"a stated refund lands on its deal"*, *"and comes off what there is
to divide"*, *"and no other deal is touched by it"* (0 leaked), *"removing the
line puts the money back"*. The sweep clears refund rows too, so a failed run
cannot fold a leftover into the next run's baseline.

### Naming the absence was not fixing it

> "There's still no line where I can add the shoes. There should be an option to
> add a line item so that I can link, I can confirm what's on the invoice. What
> the fuck are you doing."

Fair. The previous entry diagnosed the pseudo deal correctly — placement 13 is
the only one of twelve with no manifest — and then changed the *message* from
"0 of 0 confirmed" to a sentence explaining the absence. That is a better
sentence and it is not a fix. The invoice was still a dead end, because **a
manifest could only ever arrive whole, at creation, from a parsed document**.
There was no way to add a line to one, so the deal raised to hold the shoes
could never be given the shoes.

There is now an **Add a line** form under Placed: item, quantity, and optionally
a SKU and a cost each. The row it writes is the same row a parsed invoice
writes, so it links to a model on the master list exactly like any other, and
the sold side matches against it normally.

Verified on an invoice with an empty manifest: it reads "Nothing booked in yet",
adding *PSUDO Shoes ×465* flips the page to **"Link these lines to models (0 of
1 confirmed)"**, and the line appears on the linking screen ready to confirm.

**Remove refuses on a matched line.** A placed line that a sold line points at
is load-bearing — deleting it would orphan the match and change what a deal is
owed without saying anything. The control is hidden and the action returns
before the DELETE, the same rule the existing whole-placement delete follows.

### The form existed. It was under a PDF.

> "I still am not able to add a line item on the psudo placement. What the fuck
> are you doing?"

The form shipped and rendered — he is an admin, `canWrite` passes, the page is
`force-dynamic`, and the deploy contained it. **It was in the third column of a
grid underneath a document viewer seventy per cent of the screen tall.** On the
one invoice with no manifest, that meant scrolling past a full-height empty PDF
frame to reach an empty table. Twice he looked and twice it was not there.

The lines now sit **above** the document. The thing you act on goes above the
thing you consult. That is the whole fix for the reported bug, and it was a
layout mistake, not a missing feature — which is worth writing down, because
"it works, he must be looking in the wrong place" was the wrong instinct and
cost two rounds.

### The rest of what he actually asked for

> "Add a line item, remove line items, add a line item that is a return which
> would deduct from items placed, also I can select which deal a line item is
> part of."

**A return is a negative quantity, not a second kind of row.** Every count of
what an invoice covers is `SUM(l.qty)`, so one negative line deducts everywhere
at once and cannot drift out of step. A `kind` column would need the subtraction
repeated in each of the thirty-five places that read this table, and the first
one missed would quietly count a return as stock — the same trap that kept
refunds out of `consignment_report_lines`. The row shows a **return** badge and
its quantity in red, with the invoice's covered total in the footer.

**Per-line deals were already in the database and had never been reachable.**
`consignment_placement_lines.deal_id` has existed since v77 and attribution has
always read `COALESCE(l.deal_id, p.deal_id)` — a line naming its own deal
already outranked the invoice around it. Nothing on screen ever let anybody set
it. There is now a select on every row; blank means "same as invoice", which is
not the same as belonging to no deal.

Verified end to end: 465 placed, a 20 return and 10 on another deal give a
covered total of **455**, the return renders badged and red, the per-line deal
persists and shows selected, and the smoke test now holds it — *"a return
deducts from what the invoice covers"* and *"removing it puts the count back"*.

### He was on the deal page the whole time

> "Am I retarded? Because I am looking at the pseudo deal and I do not see a
> line item I can add. What am I missing?"

No. **The editor was on the invoice page and he was on the deal page**, where an
invoice is a small blue link labelled by its order number. Three rounds of
"shipped" against "still not there" were that one gap, and both earlier fixes —
writing the form, then lifting it above the document viewer — landed on the page
he was not looking at.

The wrong instinct, twice, was to trust the code over the report. The form did
render and he genuinely could not reach it; for any useful definition it was not
there. When somebody says a thing is missing and the code says it exists, the
gap is the route to it, and finding that route is the job.

His rule for this area, given weeks ago and still right: *"A deal is a deal. You
open the deal page and everything should be there."*

So `PlacedLines` is now a component and the deal page renders it under each of
its invoices, headed *"What VIP ORDER #003 covers"*. Same add, same remove, same
return, same per-line deal. The invoice page keeps it too, for when that is where
you already are.

Loading the lines is a plain sequential loop over the deal's invoices rather than
a `Promise.all`. `dealBook` above it is already holding connections, and nesting
concurrency across the pool is exactly how eleven queries wanting five
connections once stopped the dashboard loading altogether.

Verified against the shape of the real thing: a deal whose only invoice has no
manifest renders *"What VIP ORDER #003 covers — Nothing booked in yet. Add the
first line below."* with the full form beneath it, which is what the PSUDO deal
will now show.

### The Invoices column does not open the invoice page

> "The issue is the invoices page. When you click on the pseudo deal on the
> invoice column, which is the first column, it says zero out of zero linked...
> We need a way to add line items and remove items from the invoices."

Here is the line that cost four rounds, in `consignment/page.tsx`:

```ts
const to = linkHref?.(d) ?? recordHref?.(d) ?? d.fileHref;
```

The Invoices column supplies **both**, and `linkHref` wins. So clicking an
invoice on the consignment home goes to `/admin/consignment/link/placed/<id>`,
the **linking screen** — never to the invoice's own page. The `0/0` beside the
row is that screen's confirmed-of-total badge.

The editor was written for the invoice page, then moved above the document on
the invoice page, then added to the deal page. **He was on the linking screen
every single time**, and it was the one page that had no way to add anything —
which is precisely why an invoice with no manifest was a dead end there.

Four rounds of him saying "it's not there" and me answering "it's shipped" were
one unread line of routing. The lesson is not subtle: when somebody reports a
control missing, the first thing to establish is **which URL they are on**, and
that is answered by reading the link that took them there — not by re-reading
the page you already believe in.

`PlacedLines` now renders on the linking screen for `side === "placed"`, above
the panes, because with an empty manifest the panes have nothing to show and
adding the first line is the only useful action on the page.

Verified on an invoice with no manifest, at the URL the Invoices column opens:
it reads *"What this invoice covers — Nothing booked in yet"* with the full form;
adding *PSUDO Shoes ×465* puts the line into the linking panes ready to confirm
against a model, and the badge on the consignment home moves **0/0 → 0/1**.

### Two corrections to the invoice editor

> "There is no reason for a deduction to appear on the placement page.
> Deductions only appear on the side of the settlements — these are things that
> we sent them."

Right, and it is the cleaner model. An invoice records what left the building,
and nothing that leaves un-leaves. Money coming back is a refund on the
settlement, which is where `consignment_refund_lines` already puts it. A negative
line on an invoice would have been a second, competing way to say the same thing
on the wrong document — and I had built it there because his earlier sentence
*"a return which would deduct from items placed"* described the effect, not the
place. The Type box is gone from the invoice side, along with the smoke-test
assertion that guarded it: a test for behaviour the product deliberately no
longer has is worse than no test.

> "The item placed is not a random number — it should be the drop-down of my
> model list."

Also right, and it fixes something worse than a bad input. A typed name is a
string that then has to be linked to a model by hand — the exact job the linking
screen exists to do — so the old free-text box created work on the page meant to
finish it. **The item is now chosen from the model list, and choosing it writes
the line and confirms the link in one action.**

The difference is visible on the consignment home: adding a line used to move an
invoice's badge from `0/0` to `0/1` — present but unlinked, still needing a
second pass. It now goes to **`1/1`**. Verified: choosing ENV120C wrote *Nespresso
Vertuo Next (Chrome)* ×465 with a `consignment_line_sku` row carrying
`confirmed_at`, and the badge read 1/1.

Only active models are offered. A retired model is not something anybody should
be able to send more of.

## Cleaning out the consignment pages (6 Sep 2026)

A long list, and most of it the same complaint: controls that are always on
screen for decisions that are already made.

**Invoices are in upload order.** *"For some reason the pseudo deal is right in
between the nine and ten. It makes no sense — they are uploaded in order."* The
column sorted by `placed_on`, and the pseudo invoice was raised after #11 but
dated 24 August, so it filed between #009 and #010. Three queries now order by
id, which is the sequence the eye is following.

**A confirmed line closes.** *"Once these items are confirmed they should close
out and just be displayed... they should not have all the options to edit unless
you click the edit tab. It's a waste of space and it is prone for errors."* Two
dropdowns, a units box and a confirm button, on a row whose decision is already
made, are four ways to undo it on the way past. A confirmed row now prints the
model, the units and the deal, with one **Edit** button; confirming closes it
again.

**The invoice-level deal is gone.** *"There should be no option that says the
invoice's deal — each line item is assigned to a different deal."* The data
already agreed: attribution reads `COALESCE(l.deal_id, p.deal_id)`, so a line
naming its own deal always outranked the invoice's. Two places to say one thing
meant the invoice-level answer quietly stood in for every line nobody had set,
which is how a mixed truck lands entirely on one agreement.

**No bulk assign on settlements.** *"There is a button that says put every
unassigned line on a deal... we do line items. We don't do everything at once."*
It is precisely the control that puts the shoes on the coffee deal in one click.

**No line items on the deal page.** *"That entire box that displays the line
items and lets the user fuck up everything is just dumb. Take it out."* A deal is
read to see how the money divides; a hundred editable rows underneath are noise
and a way to break the figures above them. The lines belong on the document.

**Smaller things:** the "What this invoice covers" caption is gone (the table is
already beside its PDF); adding a line folds behind a **+ Add a line** button
instead of a permanent form; the people page's per-person sentence is figures
only now; and the PDF frames open with `#view=FitH&navpanes=0`, which fits the
page to the frame's width and drops Chrome's sidebar — most of the grey surround
was the viewer's default zoom, not the frame.

**Partners were already right.** Verified rather than assumed: a partner opening
an invoice gets the lines and no controls — `canWrite` is admin-only and
`canSeeFinance` admits partners, so the read-only view falls out of the existing
rules.

**And the settlement assignment he asked for was already true**: 206 lines on
Coffee Appliances, the one PSUDO Shoes line on PSUDO. Checked before writing
anything, and nothing was written.

### And the second deal dropdown

> "We need to reduce redundancy — why are there two deal dropdowns?"

On an invoice there were two, both setting the same line's deal on the same
screen: one on the lines table and one on the linking row beneath it. The
table's stays, because it sits with the line's own item and quantity; the
linking row's is now settlement-only, where there is no such table and it is the
only place the question is asked.

Verified per side: the invoice page shows three line-table selects and no
linking-row ones; the settlement shows two linking-row ones and no table. Neither
page asks the same question twice.

### One list, and everything dangerous behind Edit

> "The line of the box at the top that shows the item and the deal and the
> quantity is already in the box on the right — the line items. So we can remove
> the box on the top for all invoices."

Right, and it had been true since the box arrived: it listed the same lines the
linking pane lists, three feet apart, each with its own controls. The box is
gone. The one thing it could do that the pane cannot — add a line that is not on
the document — survives as **+ Add a line** in the pane's header, which is what
he asked for two rounds ago and I built as a permanent form instead.

With the box gone the deal dropdown comes back to the linking row, where it is
now the only one on the page.

> "The 'not goods' button should also be behind the edit button. It should not
> be available right now."

Dropping a line from every count is the most destructive control on the screen,
and it sat one stray click from rows that were already settled. It now appears
only while a row is open.

> "The button 'confirm every line with a model chosen' — I don't know what that
> is, I don't know what its purpose is. Probably remove it."

Gone, with its state and its action import. A control whose effect nobody can
name, that commits every suggestion on a document at once, is the fastest way to
confirm a guess. Lines are confirmed one at a time, which is the only way anybody
can say they read them.

Verified on an invoice with one confirmed line and one open: the top box is gone,
**+ Add a line** is there, the bulk button is gone, *Not goods* appears only on
the open row, the confirmed row reads *ENV120C · Nespresso Vertuo Next (Chrome) ·
200 units* with one **Edit**, and the page carries four selects — the open row's
model and deal, and the add form's two.

## A settlement can take goods back off an invoice (6 Sep 2026)

> "We place 1000 Nespresso, and then in a settlement we have to deduct 400 for
> refunds — that has to deduct from one of the invoice line items."

The most important thing outstanding, and it now works exactly like that. On the
settlement: **Goods returned against an invoice** — pick the line that came back
and how many. The picker prints what is still out on each line, so the number is
chosen against a fact rather than from memory.

**It is stored as a negative placement line on that invoice**, against the same
model, linked and confirmed like any other. That single choice is the whole
design: placed quantity is summed in **eight** different places — units, pods,
open lines, cost, and the FIFO supply attribution walks — and every one of them
is a `SUM`. One negative row deducts in all eight at once and cannot fall out of
step. A returns table would have needed the subtraction written into each, and
the first one anybody missed would go on counting goods that came back as still
being out there. It is the same reasoning that kept refunds *out* of
`consignment_report_lines`, applied in the opposite direction.

`from_report_id` (v85) records which settlement raised it, so it lists there and
can be undone from there, and an ordinary invoice line is not that button's to
delete.

**It refuses to take back more than went out**, net of anything already
returned. An invoice that has returned more than it placed is a figure nobody can
defend, and it would push a negative supply into attribution.

Verified end to end on his own numbers: 1000 placed, 400 returned from the
settlement, **600 still out**; the return listed on the settlement with an Undo,
visible on the invoice, and 601 refused.

### "Same as invoice" is gone from the deal dropdown

> "What does it actually do for us? We haven't sent the invoice — remove the
> option from the dropdown."

It inherited `p.deal_id`, a field he can no longer see or set, because the
invoice-level deal was removed a commit earlier. An option resolving to something
invisible is a way of not answering the question. Every line names its own deal,
and the placeholder is a disabled "Choose a deal".

## The PDF frame is the shape of the paper (6 Sep 2026)

> "There's a lot more space than the PDF is displayed. It looks goofy and is a
> waste of space... it just looks stupid on the same page and it's too small."

Fitting the page to the frame's width was half a fix. **The frame itself was a
slice of the viewport** — a wide, short box set by `h-[60vh]` and friends — and a
portrait page centred in a landscape box leaves grey down both sides however it
is scaled.

The frame now takes the proportions of US Letter (`aspect-[17/22]`, width-driven
so it is as large as its column allows) and `view=Fit` puts exactly one whole
page in it. The page fills the box because **the box is the page's shape**, and a
second page is a scroll away rather than shrunk in beside the first.
`navpanes=0` and `toolbar=0` drop the thumbnail rail and the strip above it,
which were eating the height this is trying to give back. `heightClass` is gone
from all five callers, because a height that is not the paper's height is the bug.

The linking screen's PDF column **stops being sticky**: a paper-shaped frame on a
wide screen is taller than the window, and a sticky element taller than the
window pins its top and hides its bottom — the half you scroll down to read.

## "We get" comes off the line (6 Sep 2026)

> "Take out the 'we get' option in the line items — that is determined by the
> deal."

Removed from the screen, **not from the record**. `supplier_amount` still exists,
every figure already entered still wins over the computed split, and a collapsed
row still prints it. What changes is that a new one cannot be typed.

**This is worth him knowing, because it is the case that went wrong before.** On
the 4 September settlement VIP's own Supplier column said **$3,554.16** and the
deal's percentages computed **$3,706.55** — VIP's share ran 42% to 50% by line
and 46.1% overall, so no single percentage reproduces it. Where a document prints
a figure, the deal's percentages will not match it. Said plainly rather than
buried, so the decision can be reversed if that is not what he meant.

## A refund is units, not money (7 Sep 2026)

> "I'm not trying to deduct the money from the refund, because that money was
> never sent in a wire — the money has just been deducted from the money before
> we received it, so the money is not a variable."

The half-built version deducted from the settlement **and** the invoice **and**
moved money. All three were wrong together, and the money one was wrong on its
own: the settlement states its net payout, the books already agree with it, and
subtracting again would take the same money off twice.

What was actually broken is the count:

> "It's not accurate to compare those 600 against the 600 sold of [which] 300
> have been refunded... I would think to myself, how did 50% of my items
> disappear? They did not disappear."

A machine that came back defective is not stock sitting with the seller. So
**Refunded units** on the settlement page writes one negative
`consignment_placement_lines` row against the model, on the invoice that supplied
it, and nothing else. Placed quantity is a SUM in eight places, so the deduction
lands in all of them at once.

**Built as a feature, not a one-off**, because it is asked for per settlement,
per model, over and over: *"make it a logic so that we can do it repeatable in
the future."* `from_report_id` says which settlement raised each line, so the
control offers only what is left — 425 of 465, then 385 of 465 — and the same
units can never be taken twice.

Four faults in the earlier version, found by review and fixed before it ran:

- **Undo deleted every refund on the settlement**, matching on `from_report_id`
  alone. It now deletes one row by its own id.
- **The combined view could write across buildings.** It passed `scope` (0 on
  the all-warehouses page) into the invoice lookup; writes use `here`.
- **A refund could deduct off another seller's invoice** — the supply query never
  compared `seller_id`.
- **It gave up if the oldest invoice was drawn down**, which is precisely the one
  attribution has already consumed. It now walks on and spreads across invoices,
  and refuses rather than half-doing it.

Both writes are in one transaction. Verified end to end on the sandbox through
the real screen: 1000 provided → 960 on a 40-unit refund, sold side and prices
byte-identical, 500-of-465 refused, undo back to 1000 with no orphan links.

## Off the network and merely quiet are different faults (8 Sep 2026)

> "Can we fix or diagnose the team section? We just had three logins and nothing
> appeared on the software."

Nothing was wrong with the setup. The reader had stopped talking on **Sunday
6 Sep at 18:19 local** — 19,008 polls every ten seconds, no gaps at all, then a
clean stop. Thirty-seven hours of silence. The three presses were sitting in the
device's own memory waiting to upload.

**The page said the opposite.** `readerHealth()` only ever asked when a punch had
last arrived, so the banner read *"It is still connected, so these hours are
missing rather than unworked. Check that attendance upload is still switched on
at the device"* — and **"it is still connected" was hardcoded**. It sent somebody
to check an upload setting on a box that was not on the network at all.

`offlineHours` now sits beside `quietHours`, at a **2-hour** threshold rather
than 24: the device polls every ten seconds, and unlike the punch figure there is
no evening or weekend that explains a gap away. The banner prefers it, and says
that presses taken while it is off are held on the device and arrive on
reconnect — so nobody goes looking for lost hours that are not lost.

Checked while there: every person is enrolled correctly. Jacinto clocks in with a
**passcode** rather than a finger, which is why he has no template and is not a
gap — `verify` and `status` are recorded and read by nothing, so a passcode press
produces the same row as a fingerprint press.

## A stray request could hide a dead reader (8 Sep 2026)

> "I don't understand why the punchclock is not showing. It is setup and working
> and everyone has punched in today."

Both true at once. The reader records every press in its own memory, so it beeps
and shows the name and from the floor it *is* working — it simply could not hand
anything over. Its last request was still Sunday 6 Sep 18:19 ET; nothing since,
not even a heartbeat.

The app was proved innocent by calling the live endpoint from outside: handshake
correct, row written, 0.25s. What the device's own last request revealed was the
cause — `x-forwarded-for: 172.56.76.73`, a **T-Mobile cellular address**, geo
Atlanta. The reader talks over a mobile connection, not warehouse broadband, and
that connection died on the Sunday evening. Its `host` header was
`unlimitedapp.net`, so nothing was misconfigured.

**And making that call broke the thing that reports it.** `readerHealth()` read
`MAX(received_at)` across every row of `device_pushes` with no serial filter, so
two diagnostic requests instantly moved "last contact" to now and the page
declared a dead reader healthy. The endpoint is public and unauthenticated by
necessity, so any passer-by could do the same by accident.

Contact now counts only from a serial that has POSTed a named table — ATTLOG,
OPERLOG, USERINFO. A passer-by does not. Verified three ways on a seeded sandbox
through the real page: real device silent 37h plus a stray hit one minute ago
still shows offline; a healthy device raises nothing; and the punch-quiet case is
unchanged.

## "0.00 hours" while the team is standing there (8 Sep 2026)

> "It still says 0 hours although they clocked in already. Saying 0.00 hours
> when they logged in already makes no sense."

He is right, and the code was also right, which is what made it confusing. A
shift is worth hours only once it is closed — `pairPunches` gives an unfinished
session `hours: 0` and marks the day open — because paying an unfinished shift
means guessing when somebody will leave. That is correct for payroll and it is
the wrong answer to the question actually being asked at ten in the morning,
which is *who is here and since when*.

So both are answered now, and kept apart. `TimesheetRow` gains `openSince` and
`elapsedNow`, and a green strip at the top of Team lists everybody currently in,
with their punch-in time and time so far. **Nothing there is added to any total
or to anybody's pay** — the hours and payroll figures below are untouched, still
closed shifts only.

**On the clock means today, not merely open.** An open day from last Tuesday is
somebody who forgot to clock out — a different problem, with its own warning
already — and counting it here would print a shift ninety hours long. The check
is that the newest day *is* today and its last session has no out.

Verified against production's real punches: the six who clocked in between 07:26
and 07:32 each show their in-time and elapsed, a person who clocked out shows
4.00h paid and does not appear on the clock, and an open day from 1 Sep does not
appear either.

## The open-day warning was counting people who were at work (8 Sep 2026)

> "6 days with a punch in and no punch out. Those hours are not counted. Remove
> bullshit copy."

Two faults in one line. It counted **today**, so a morning with six people
clocked in announced six problems — about the same six the new green strip was
already naming, three inches above. And it explained itself twice in a sentence
nobody needed.

`openDays` now excludes today. Somebody on the clock has an open day by
definition; what is left is the case worth a warning, a day that has ended with
nobody having clocked out of it, which really does cost somebody hours. The copy
is now "N days never clocked out. Not counted."

Checked four ways: on the clock now counts 0, a forgotten 1 Sep counts 1, both
together count 1, a normal closed day counts 0.

## A running shift is worth the hours it has already run (8 Sep 2026)

> "Hours · today 0.00h, Payroll owed $0.00"

Seven people had been in since half past seven. The rule was that an unfinished
session is worth nothing, on the reasoning that guessing when somebody will
leave puts fiction in payroll. The reasoning is sound and it was answering the
wrong question: nobody is guessing the future, they are counting hours already
stood. **An hour worked is owed whether or not the person has gone home.**

So an open session **on today** accrues up to now, done inside `pairPunches` —
the one function Team, Finance and the punch log all read, so no two screens can
disagree about the same morning. An open day from last Tuesday still counts
zero: there the original objection does hold, because nobody knows when they
left, and accruing it would bill a ninety-hour shift.

Three pieces of the page went with it, all for the same reason — they existed to
work around the zero:

- **The "On the clock now" strip is gone.** *"Remove the green strip, it's
  useless — when was the last time I needed to see 0.09 hours worked."* It was
  a second place to read a number the hours column now states properly.
- **"Worked 0 of 8" is now "Here now".** *"I don't know what 'Worked 0 of 8'
  means."* It counted people with closed shifts, so every morning before the
  first person left it read 0 of 8 with eight people in the building.
- **A green dot** beside anybody currently in, with *"in 07:26 · 1.04h so far"*
  next to it. *"Make it intuitive and easy to see who is here at the current
  moment."*

## The reader's PIN list was a list, not information (8 Sep 2026)

> "Remove the 'On the fingerprint reader' section, we can see the ID on each
> employee page."

It listed every PIN the device holds against the name it has for them — the same
pairing the employee's own page shows and the PIN column already carries.

Two things survived, because both are alarms rather than a listing: a punch on a
PIN nobody carries is somebody's hours going nowhere, and "Ask the reader again"
is how a newly enrolled person gets matched at all. `syncDeviceUsers()` still
runs on every load for that reason; only its return value went.

## Team is the books, so it goes behind the books' door (8 Sep 2026)

> "And make sure only admin and partners can see."

It was `requireView()` — admins, partners **and managers** — with `canSeeFinance`
hiding the wage and pay columns from the manager. That is the wrong shape: the
page is wages, hours and payroll owed from the top down, so hiding two columns
left a manager everybody's attendance with the point cut out of it, and left the
attendance itself visible to somebody whose job is the floor.

Both `/admin/employees` and `/admin/employees/[id]` now use
`requireFinanceView()` — the helper Finance already uses, not a new rule — and
the nav entry carries `money: true` so the tab is never shown to a manager.
Without that last part the tab stayed visible and bounced them to `/admin`,
which reads as the app being broken rather than as a door that was never theirs.

`/admin/devices`, the raw punch log, was already `requireAdmin()`.

Checked by logging in as each: a manager is redirected away from Team and
Finance and still gets Inventory; an admin gets all three.

## Tidying the Team page (8 Sep 2026)

> "In 07:26 · 1.10 hours so far — it's just a whole lot of numbers that look
> super messy... we already have the hours on the right side so we don't need a
> display on the left side."

Four cuts, all of the same kind: the same fact was being stated more than once.

- **The clock-in is a column now.** It read *"in 07:26 · 1.10h so far"* inside
  the name cell — three numbers in a cell meant for a name, with the Hours
  column saying the second one again. It is an **In** column beside Hours;
  together they read as a row of figures instead of a sentence.
- **The per-person day dropdown is gone.** *"It also says what time you clocked
  in on the one-day dropdown below, so maybe we should remove it."* On a
  one-day range it repeated the row above it.
- **The green dot stays**, and is the only marker in the name cell.
- **Admins and partners get the dot too.** *"Add green next to my name."* They
  are on the reader like anybody else.

**"Here now" counts the team, not the principals.** It read *"7 of 6"* — the
numerator counted an admin who was clocked in, the denominator was the payroll
list. Both sides are now the same list: enrolled on the reader, active, paid by
the hour. *"Make it 6 of 6, don't count me."* So the dot and the headcount answer
two different questions, and only the headcount is filtered.

## Principals get their page back (8 Sep 2026)

> "My bad on removing the profile links from Isaac and Yehuda, add that back.
> They are still on the team and I should be able to edit them by clicking on
> them."

The name in the principals card briefly linked to the party card on the
consignment People page — a different person's list that happens to share a
first name — and on 4 Sep was made plain text because that destination was
wrong. Removing the link solved the wrong half: the destination was wrong, not
the idea of having one.

It links to their own employee page now, where the account is actually edited.
The old objection stays true and is handled there rather than by taking the door
away: the wage on that page is not what they are paid, which is the whole reason
they sit in this card and not in the payroll table.

## The 205 refunded units, entered (8 Sep 2026)

Counted off the two settlements that carry a Refund Log, and entered as units
off the provided side — no money, per the rule set the day before.

| Settlement | Model | Units |
|---|---|---|
| 17 Jul | ENV120C | 46 |
| 17 Jul | VERTPOD | 70 capsules |
| 17 Jul | BRAUNMIX | 1 |
| 10 Aug | ENV120C | 10 |
| 17 Aug | ENV120C | 70 |
| 1 Jul | ENV92B | 4 |
| 25 Jun | ENV92B | 1 |
| 10 Jun | ENV92B | 1 |
| 9 Jun | FH50141FDI | 2 |

**Pods are capsules, not lots.** The 17 Jul log refunds four "10 CT" orders and
one "30 CT" order: five orders, **70 capsules**. The CT is part of the product
name and is the only place the count appears.

**Eight of them belong to earlier settlements than the one reporting them.** A
refund log covers a window that ends before its own settlement period — 17 Jul
deducts refunds from Jun 9 to Jul 14 — so six Vertuo POP+ and two Hoovers had
no sold line on the settlement that listed them. The order **date** printed
against each one settles it without guessing: every one falls on a settlement
dated that same day which sold that exact model with the units to cover it.
Four POP+ dated 1 Jul to the 1 Jul settlement, one dated 25 Jun, one dated
10 Jun, two Hoovers dated 9 Jun.

**Independently verified.** A second pass re-derived both logs from the PDFs
without reference to these figures and matched each document's own stated total
to the cent: 60 orders / $2,676.00 and 10 orders / $482.10.

Result: Chrome still-out falls from **507 to 381**, Vertuo Pop from 22 to 16.
Every `refunds` column is untouched. `FH50141FDI` (−10) and `VERTPOD` (−7,572)
were already negative before this — more sold than any invoice ever placed — and
the deduction makes those pre-existing gaps slightly larger rather than creating
them. Backups in `~/UnlimitedAppBackups/deletions/2026-09-08-refunded-units*.json`.

## Six settlements loaded, 31 Aug – 5 Sep (8 Sep 2026)

Six documents from Kevin, entered whole: 47 lines, 1,243 units, $29,689.79 of
gross, each with a confirmed model link, a deal per line and its PDF filed
against it. Reports 35–40.

**The printed average is not the money; the revenue column is.** These documents
state a rounded average and an exact revenue, and the two do not agree —
394 PSUDO at the printed $17.36 is $6,839.84 against a stated $6,841.00. Entering
from the average would have put every settlement a dollar or two out and made the
book impossible to reconcile against the paper. `avg_price` is derived as
`revenue / qty` at full precision instead, so the app's own `qty_sold *
avg_price` gives the document's figure back exactly. The loader refuses to write
if any settlement is more than half a cent from its stated gross; on the first
run it refused two, which is how this was found.

**No model was guessed.** Every mapping is either an exact match to a product
name already confirmed on an earlier settlement — "De Longhi Dedica Arte 15-Bar
2-Cup Metal Espresso Machine" was one, "Machine Only Nespresso" had been linked
to ENV120C twenty-two times — or the catalogue's own name for the model. Pods
link in **capsules** at ×10, matching every pod line already on file.

Deals are set per line, so PSUDO shoes sit on the PSUDO deal and the machines on
Coffee Appliances even where both appear on one document.

**Two readings left open**, both flagged rather than settled: "Brewsense" and
"BRAUN BREWSENSE" appear as separate lines on the same document and both went to
KF7000BK; "DLG specialista" and "Delonghi La Specialista Arte Evo with Cold Brew"
likewise both went to EC9255M, there being no cold-brew SKU on the list.

## Each deal pulls its own lines out of a shared settlement (8 Sep 2026)

> "If we have three deals for different suppliers, and VIP sends us a settlement
> of all three products, I want each deal to pull its own product — so that we
> can send separate breakdowns and wires to the individual suppliers."

Already knowable and simply never shown. Every settlement line carries the deal
it came off, so one document splits cleanly along its own lines: `dealSales()`
groups a deal's lines by settlement and date, and the deal page prints them
beside the manifest and the shipping invoice.

Checked on the 31 August settlement — $8,719 in total, **$6,960 PSUDO and $1,759
Coffee Appliances**, which add back to the document to the cent. Across the book:
Coffee Appliances 3,819 units over 40 settlements, PSUDO 1,520 over 6.

**Read, never stored.** A second copy of a sale is a second answer to what a
supplier is owed.

## "Cost back" was appearing on a deal that cannot have it (8 Sep 2026)

> "I don't know what that bullshit is on the PSUDO shoes. I don't know what cost
> back means."

**Cost back is cost recovery**: on *waterfall* terms we take back what the goods
cost us before any profit is split. On *straight* terms it does not happen at
all — a straight deal is a share of the sale, not of the profit — and
`splitLine` returns `baseCostRecovered: 0` accordingly.

The PSUDO invoice is straight terms, so it should never have shown the row. But
`dealBook`'s stated-supplier branch skips `splitLine` entirely and was recovering
cost with no terms check, so the same shoes were treated two ways inside one
deal: the 465 VIP priced recovered $697.50, and the 1,055 it did not price
recovered nothing. The branch now checks the supplying invoice's terms, like
everywhere else does.

## A statement you can send a supplier (8 Sep 2026)

> "So that we can send separate breakdowns and wires to the individual
> suppliers."

Knowing somebody is owed money is not the same as being able to show them why.
`/admin/consignment/deals/[id]/breakdown/[party]` is one party's sheet for one
deal: the sales by date, what came off the top, what was left to divide, and
their share — with the deal's own figures beside theirs so a partner can check
the arithmetic instead of trusting it. Reached from a **Statement →** link on
each party row of the deal page, and printable to PDF, which is how this business
actually sends things.

**Per party, not per deal.** Avi holds 25% of PSUDO; his sheet is PSUDO's sales
with 25% applied.

**Every figure comes from `dealBook` and `dealSales`** — nothing is recomputed.
If this page and the deal page disagreed, one of them would be lying to a
business partner.

**The seller is a party in the sum, not a deduction from it**, and the first
draft got that wrong. `dealBook` divides the pool among every slice by stake and
the seller holds one, so listing "VIP kept" as a deduction *and then* applying a
stake percentage subtracts it twice — on VIP ORDER #003 that turned a true $2,880
into $1,440. Rendering the page is what caught it. The chain is now gross, less
what comes off the top, equals the pool; the pool is divided by stake, seller
included, and the sheet foots: $4,020 − $336 − $804 = $2,880.

## The deals and people redesign, reverted (8 Sep 2026)

> "Revert that shit. That was an absolute shit job. You just made it a little
> harder to read without the graph."

Both table rewrites are reverted and the pages are byte-identical to what they
were. The donuts are back.

The reasoning that took them out was wrong in the way that matters: I treated
"comparable" as the goal, when the pages are read one deal or one person at a
time and the graph was carrying the shape of a split at a glance. A table made
every figure equally quiet, which is not neutrality — it is losing the one thing
that was working.

## The sales sheet becomes a document (8 Sep 2026)

> "I still want the feature that pulls all the line items for a certain deal, but
> I don't like the way it's laid out... it should be an image sort of format, the
> same way the manifest is viewed. It shouldn't be line items like that, it's
> kinda goofy. It should be in the same part of the page as the manifest."

Right on both counts: the figures were wanted, the shape was not. A list stapled
to the side of the page competed with the paperwork instead of joining it.

`/consignment/sheet/[id]` renders the same data as a sheet — by date, by item,
subtotal per settlement, what came off the top, who divides the rest — and it is
now the first tab of the viewer that already holds the manifest and the shipping
invoice. "Open in a new tab" prints it.

**It lives outside `/admin` on purpose.** Everything under that path wears the
navigation chrome, and a nav bar inside the document frame would be the frame
showing the app rather than the paper. `/kiosk` escapes the same way. The login
is unchanged: `requireFinanceView()`, the same gate the deal page uses.

## The per-party statement is removed (8 Sep 2026)

> "Remove the per party statement."

`deals/[id]/breakdown/[party]` and its link are gone. It was built to answer
*"so that we can send separate breakdowns and wires to the individual
suppliers"*, and it did — but it was a second reading surface for figures the
deal page already carries, in the same list shape that was rejected everywhere
else on the page.

The part of it that was right survives in the sales sheet: the settlements
belonging to one deal, as a document, in the viewer with the manifest. If a
per-party version is wanted later it should be that sheet with a percentage
applied, not a separate page with its own layout.

Kept from it: the correction that **the seller is a party in the split, not a
deduction from it**. That reasoning is recorded here and in
`consignment-owners.ts`, and the sheet's own footer follows it.

## The sales sheet, grouped the way it was asked for (8 Sep 2026)

The first sheet flattened the settlements into one five-column table with a quiet
subtotal at the foot of each group, and the shape of the thing was lost. The
owner sent back the layout he wanted and it is the obvious one: **a settlement is
a date with a total, and its lines belong under it.**

So each settlement is a heading — the date, and what it came to — with its lines
beneath, and one total at the bottom. Same figures, same document, in the frame
with the manifest.

## 9 Sep 2026 — the partner had the permission and no door

*"I don't believe the partner can change prices of inventory. We added that
feature previously but he says he can't."*

He was right, and the permission was never the problem. Isaac is `partner`,
active, and every layer under him worked:

- `requireView` lets a partner onto `/admin/catalog`
- `canSetPrice` returns true, so the page draws the price editor
- `requirePriceWrite` accepts his post and `setModelPriceAction` writes

Proved end to end in the sandbox as a partner account before changing anything:
logged in, opened the catalog, set EC9555M to $275, and the page came back
"EC9555M set to $275" with the missing-price count falling from 22 machines to
14. The feature has worked since 21 August.

**Nothing linked to the page.** Settings is admin-only, the main nav has no
Catalog item, and the account menu offered `/admin/catalog` to managers alone.
The only way a partner could reach the one screen he has a write on was to type
the URL.

**And his own menu told him he could not.** The badge read "Partner · view
only", which stopped being true the day he was given prices. So the app both hid
the feature and denied it existed, which is exactly the report that came back.

Fixed in three places, all copy and one condition:

- the account menu now shows **Models** to a partner as well as a manager
- the badge reads "Partner · sets prices", in the menu and on the employee page
- the role picker says "Partner (prices only)" instead of "Partner (view only)",
  so the next person creating one is not told the wrong thing either

`GUARDRAILS.md` carries the rule this bought: **a permission with no way in is
not a feature.** When a role gains a write, give that role the door and check
the words it reads on the way in.

## 10 Sep 2026 — the reader's silence was filling the database

*"Make sure that you don't delete any punch clock data and optimize it in the
future so it doesn't happen again. Is this an issue? When we hit that space
limit then we have issues like this?"*

Yes, it is an issue, and it had already caused one. **The off-site backup had
not worked since 9 September** and nothing said so.

`device_pushes` was 36,271 rows and 142MB, the largest table in the database,
larger than orders, scans and units together. **66 of those rows carried
content.** The rest were the terminal asking "anything for me?" every few
seconds, each stored with its full HTTP headers. That came from the step-one
recorder built on 4 Sep, which was deliberately a tape recorder and was never
given a point at which to stop.

The knock-on is the part worth remembering. The nightly dump grew 9MB to 115MB,
GitHub refuses any file over 100MB, and `push-backups.sh` failed on the same two
files every night while the local copy carried on looking healthy. Four commits
sat on one laptop, including the C920n fulfilment reversal and the September
settlements.

**Nothing that is or could become a punch was touched.** The delete named three
conditions and kept a row failing any of them: a body, a named table, or a
parsed punch. `time_punches` stayed at 41 rows and `device_users` at 7, asserted
before and after. `device_pushes` is 67 rows, 32 of them ATTLOG.

**The fix is a table that cannot grow.** `device_seen` holds one row per
terminal and overwrites it, so the empty poll updates a timestamp instead of
adding a row. Ten requests in the sandbox produced one stored row and one
heartbeat. `last_body_at` is kept apart from `last_seen_at` because a reader can
be alive and sending nothing, which is nobody punching rather than a box that is
off, and the Team page has to tell those apart.

`VACUUM FULL` after the delete: Postgres does not return the pages on a DELETE
alone, and the table read 142MB with 67 rows in it until it ran. 142MB to 352kB.

**And the backup script no longer fails quietly.** It gzips anything over 90MB
before committing (about 14x on these dumps, so a 115MB file becomes 8.6MB),
refuses to run at all if something is still over 99MB, and prints a loud line
when the push fails instead of exiting on `set -e` with no explanation.

## 10 Sep 2026 — an invoice line that is not a machine

*"I want to be able to add a line item that's not related to any products. I get
a shipment and I want to send it right back out, inventory doesn't have it."*

Goods that arrive and leave the same day never become stock. There are no
serials to drain, no model to pick off a shelf that does not hold them, and
nothing for the scanner to do. But the client still owes for it, and it still
belongs on the invoice.

**Built as an ordinary `bulk_moves` row, not a second table.** An invoice here is
already "several `bulk_moves` sharing a moment", and money read off it feeds
Finance, the client page, the sales chart and the printed document. A separate
table would have meant teaching every one of those about a second source, and
the first query anybody missed would quietly understate what a client owes. One
nullable column keeps them all correct for free.

**`description` set is the only thing that makes a line free text**, and such a
row never reaches `bulkMoveToBuyer`. That is the safety property worth stating
plainly: **nothing anybody types into that box can move the stock count.**
Verified in the sandbox by making a sale that was nothing but a free-text line:
54 units before, 54 after, no scan row written, no unit named CUSTOM.

`model_number` is the reserved word CUSTOM rather than an invented code, so the
catalog join misses it by design and a real model number can never be shadowed
by something typed. Only two queries join `bulk_moves` to the catalog and both
are display, which is why the sentinel is safe here and would not have been if
anything grouped sales by model.

On screen: an "Anything not in inventory" block under the stock table, with a
line of description, quantity and price. The document prints the description and
no model beside it, because there is no model. The client page badges it "not
from stock" so nobody reads it as a machine that left the building.

Also: the schema comment broke the build on the first attempt, for the fourth
time, because it contained backticks and it lives inside a SQL template literal.
The comment now says so in capitals.

## 10 Sep 2026 — the free-text line, made usable

Three things wrong with it, reported within the hour.

**The Ship button was dead.** It disables on `totalUnits === 0`, and free-text
quantities were not in that sum, so an invoice made only of typed lines could
never be sent however much was in it. My own test had bypassed the button by
submitting the form directly, which is exactly how a broken button survives a
test. Pressing it in a browser is the only check that counts.

**A quantity is a quantity.** Owner: *"The quantity number is not a note, it is
an actual number. The line items might not match, but the quantities are
included."* Right, and the totals now say so: the running header reads
**Ship 42 units · 2 lines** for 12 + 30 typed with no stock at all, and the
confirmation after saving reads "Shipped 42 unit(s)". The stored figures were
already correct, because the document and the client page both sum `bulk_moves`
and always saw these rows. It was the two counts a person actually looks at,
before and after pressing the button, that left them out.

**Enter now adds the next line.** It used to do nothing visible: Enter inside a
text input submits the form it sits in, so it was either sending the whole
invoice or, with the button disabled, appearing to swallow the keystroke. It is
prevented, a fresh row is appended and the cursor moves into it.

That last one hid a second bug worth remembering. `addExtra` called
`setFocusExtra` from **inside** the `setExtras` updater, which makes the updater
impure, and React dropped the append on every call after the first. Clicking the
button worked and Enter did not, from one line of code. An updater returns the
next state and does nothing else.

## 10 Sep 2026 — the pallet manifest becomes a document

*"Can you turn this into a manifest and then match it to order number 12."*

Twelve pallets typed into a phone note. `buildManifestPdf` in `src/lib/pdf.ts`
turns that shape into the same letterhead and the same table the invoice uses,
because it travels with the invoice to the same counterparty and paperwork that
looks like it came from somewhere else is paperwork somebody queries.

**No money on it anywhere.** A manifest is checked by whoever is unloading, and
a price is both none of their business and a number nobody wants read aloud on a
dock. It carries pallet, contents and counts.

A mixed pallet lists each thing on its own line inside one row, so the pallet
stays one thing to find and its contents stay countable. Pallet 9 reads 18
Specialista, 2 Deluxe, 2 Linea Classic and 50 pod packs, totalling 72.

**It reconciled with the order on the first try, which is the real check.**
8,116 units on the note, 8,116 on VIP ORDER #12, and the script refuses to
upload if those two ever disagree. It also answered a question left open
earlier: the 349 chromes he was counting on the floor were the pallet total, and
the order carries them as 339 from stock plus 10 as a free-text line, which is
the feature built an hour before being used for exactly the case it was built
for.

Filed as `invoice_files` with `doc_type = 'manifest'` against the order's anchor
line, beside the invoice already there. The existing file was backed up first
and is untouched.

One drawing bug, caught by looking at the render rather than the byte count: the
word DATE printed through the middle of the date, because the y position was
read again after writing and writing had already moved it. Positions are taken
once now.

**Reissued the same day without the piece count.** It carried a footnote reading
"50 packs of 12 pieces, 600 pieces in total". Owner: *"Take out the 600 pieces,
we count them by sampler pack."* A pallet is checked against one number per
line, and a second number in different units is a second thing to disagree about
while a truck waits. The packs stay 50, the contents still say what a pack holds,
and the total no longer offers a way to arrive at a different answer. The first
version is archived rather than deleted, the same as a reissued invoice.

## 10 Sep 2026 — every pod ever placed, in one deal

*"Make a new deal for pods, 50/50 us and VIP, and reassign every single pod
we've ever placed to it so we can keep everything separate."*

**VIP PODS**, straight terms, 50/50, no platform fee, dated to the day the first
pods went out. It holds all eleven pod lines: **6,378 Vertuo capsules and 120
OriginalLine**, pulled off seven different orders.

Lines were chosen by `consignment_skus.category = 'PODS'`, never by name. "Box
of loose pods" and "Nespresso Vertuo Capsules — Sampler Pack (12)" share nothing
in their wording and everything in what they are, and a name match would have
taken the Braun 12-cup drip with them.

**The move records where each line came from rather than erasing it.**
`moved_from_placement_id` holds the original order, so putting a line back is
setting one column.

The link screen briefly printed a line saying what had moved and where. Owner:
*"I don't want bullshit copy."* Removed. The column stays, because it is what
makes the move reversible; the sentence about it was for a question nobody
asked.

**It restates the June pods, and that was worth saying out loud before doing
it.** Eight of the eleven sat on `waterfall` deals: a 20% platform fee off the
top and $712 of base cost recovered before anything was split. A straight 50/50
deal has neither. There is no single set of terms that leaves all eleven
untouched, because they genuinely arrived under two different agreements, and one
deal has to pick one.

Every figure asserted either side of the transaction: 107 placement lines before
and after, 87 placed links before and after, zero fields changed other than the
placement and its origin, zero links left pointing at a line that moved.

Checked afterwards that nothing was left behind, by name as well as by category:
no line anywhere outside VIP PODS matches pod, capsule, sleeve, sampler or
OriginalLine in its name, sku or model number, and no line linked to a PODS
model sits on another deal. All eleven, Vertuo and OriginalLine, are on it.

## 10 Sep 2026 — a line can carry its own terms

*"I don't want 2 deals. Make a line item option for waterfall, as simple as
possible."*

Right. Terms, fee and split lived on the placement, because they describe an
agreement and an agreement covers a document. That stopped being enough the
moment one deal had to hold pods from two agreements, and my answer to that was
a second deal, which is not what separating the pods was for.

Two nullable columns on the line, `terms` and `platform_fee_pct`, and the split
reads `line ?? placement`. NULL is every line but eight, so nothing that exists
changes meaning.

The eight June pod lines were then given the terms of the order they actually
arrived on, read from `moved_from_placement_id` rather than typed: waterfall at
20%. Asserted afterwards across every moved line that its **effective** terms —
its own, or its deal's where it has none — equal the terms of the order it came
in on. Zero differ.

So there is one pods deal holding all eleven, and the money is what it was
before any of them moved.

## 10 Sep 2026 — no platform fee, anywhere

*"I never told you or authorized you to include that. That was Kevin's mistake.
There is no platform fee. Revert that everywhere."*

Five deals carried 20%: VIP Order #001 to #005. It came off his June settlement
sheets, which state a waterfall in words and bill a "Fee 20%" column in dollars,
and the placements were created from those sheets on 27 August. Zeroed on all
five, and any line-level fee cleared with them. Nothing else on any row changed.

They remain `waterfall`, which now means only that base cost is recovered before
the split — $41,587 across the five, in our favour and a separate term from the
fee. Left alone because he objected to the fee, not to getting his cost back.

Also today, the pods: the whole job was two columns. `deal_id` on the eleven
placed lines and `deal_id` on the thirty-four sold lines, both to the VIP PODS
deal that already existed. `dealBook` does the rest — supply per model, oldest
deal first, sales allocated against it. Everything built in between was mine and
is reverted.

## 10 Sep 2026 — an order stops turning into a deal

*"Why is order #12 a deal? It shouldn't be, and it shouldn't happen in the
future."*

He was looking at the deals page. Coffee Appliances, PSUDO, FANATICS, VIP PODS
and then "VIP ORDER #12", which is not a partnership with anybody. It was there
because `insertPlacement` created a deal for every invoice that did not name
one: named after the order number, noted "made with the invoice", and given a
single owner row at 100%.

The rule came from v76, where a deal without owners was money divided across an
empty pie, which is money that vanishes. The fix at the time was to make sure
every deal had an owner. What it should never have done is make sure every
invoice had a deal.

An order is a shipment. A deal is who shares in it. Only a person knows which
deal a shipment belongs to, and a machine guessing "its own" is a guess that
prints on a screen as a fact. An invoice with no deal chosen is now left with
none, which is a question somebody can answer rather than an answer nobody gave.

The data: the "VIP ORDER #12" deal is deleted, its placement and its one line
(50 Vertuo Plus silver) moved to Coffee Appliances, whole rows exported to
`2026-09-10-order-12-autodeal-before.json` first. Four deals remain and all four
are agreements with people.

Removing the block turned up something else. The lines were inserted at the
bottom of the function, below the deal work, and the branch that joins an
existing deal returns early — so from 3 Sep, when joining was added, an invoice
created against a deal that already existed was written with no lines at all.
Nobody hit it: production has 13 placements and every one has lines, because
every real invoice so far was made before that branch existed or without using
it. The lines now go in first. Nothing about a shipment depends on who shares in
it, so nothing about writing the shipment down should either.

The smoke test asserted the old rule in four places and had to be taught the new
one: deals are made by hand in the fixture, the pod invoice and the broker
invoice each join one, and there are two new assertions — an invoice with no
deal chosen stays unassigned, and its lines are written down all the same.

## 10 Sep 2026 — a deal can hold its own paperwork

*"There's no way to update the deal right now with an invoice. Can you upload
this to the FANATICS deal and parse the data correctly? Include that we paid
about $4,800 for shipping. I will attach those invoices as well later. There
should be a way to add these documents to the deal after, but hide the menu or
something. It shouldn't be easy to delete or add. Only the admin can edit them."*

He was right that there was no way. `consignment_files` had three parents — a
placement, a settlement, a wire — and a CHECK insisting on exactly one of them.
A deal was not a thing a document could hang off, so a purchase invoice for the
goods had nowhere to go.

The document he sent is not consignment paperwork. ReallyTech Corporation
invoice 04538, 1 September, 254,831 pieces of assorted Fanatics clothing at
fifty cents, $127,415.50, terms wire transfer. That is what we **paid for** the
goods, where every consignment document so far has been about goods we **sent
out**. The FANATICS deal shows 7,645 shirts placed with VIP; the invoice covers
the whole lot those came off. Both figures are true and they are answers to
different questions, which is the reason this is a document filed beside the
deal rather than a line item on it.

**None of it touches the money.** He said so before I asked: *"No base cost, the
percentages are already set."* So there is no cost recovery, no `deals.size`, no
change to Isaac 38 / Yehuda 12 / VIPLiquidations 50. The verification asserts
exactly that — the deal row, the owner rows and the placed lines came back
byte-identical against the backup, and the files table went from 66 rows to 67.

The freight went in as its own row with no file, because he stated $4,800 and
said the invoices are coming. `file_id` is nullable for precisely this: a figure
whose paper has not arrived is an ordinary state, and refusing to record it
until the PDF shows up would lose the fact.

**No delete button.** I built one first, behind a type-the-invoice-number
confirmation, on the theory that "shouldn't be easy to delete" meant hard rather
than absent. He corrected it: *"There should not be a delete option, to be
honest. You can delete it from the back end if necessary."* The action is gone,
not hidden — a server action that exists is reachable whether or not a button
points at it, and the whole value of these rows is that they are proof.

One trap found on the way, worth writing down because it will catch the next
schema change: `INDEXES` runs before `migrate()` on both drivers, so a new index
on a new column fails on every database that already exists. It has to be
created inside the migration block, after its column.

## 10 Sep 2026 — a pods deal that said nothing was sent

*"0 sent · 6,498 pods. Why does it still say this? Every other deal works
perfectly logic-wise. This one is broken? I'm not asking you to manually find
the number and add it here. I'm asking you to make the logic work so if I ever
change or alter the invoices, it will automatically affect these."*

The figures were right and they were already derived. `dealBook` groups every
confirmed model link by `COALESCE(line.deal_id, invoice.deal_id)` and sums it,
so the 6,498 and the 14,424 come off the invoices and the settlements and move
the moment either changes. Nothing about that was broken and nothing was typed
in by hand.

What was broken was the sentence. Machines and capsules are counted separately
and must never be added, so every screen printed the machine count first and
hung the pods off it as an aside. On a deal that holds only pods that reads
"0 sent", which announces that nothing went out while 6,498 capsules sit beside
it in the same line.

`goodsCount(units, pods, verb)` now decides which half leads. Only pods reads
"6,498 pods sent"; only machines reads "4,111 sent"; both reads "4,111 sent ·
450 pods"; neither still reads "0 sent", because by then it is true. Used on the
deal page and the deals list, which had the same shape in two places.

Checked against the live book, all four deals:

    Coffee Appliances   4,111 sent        2,943 sold
    PSUDO               9,000 sent        1,520 sold
    FANATICS            7,645 sent        0 sold
    VIP PODS            6,498 pods sent   14,424 pods sold

The $712 base price on the pods deal is a separate and real gap: only eight of
its eleven lines carry a cost, because 52 of the book's 107 placement lines have
never had one entered. That is missing data rather than broken arithmetic, and
it is on the roadmap.

---

## 10 Sep 2026 — the deal page's right side, bulldozed and rebuilt (v92)

Four complaints in one message, and the first one is the only bug.

### "It does not pull. On the coffee deal I only see through invoice 10."

`dealSales()` filtered `consignment_report_lines.deal_id`. That column is only
ever written by a person: line by line on the linking screen, or in one go for a
whole settlement. The deal page's own **Sold** figure has never read it directly
— it reads `attribute()`, which takes a stated deal as final and works the rest
out by walking each model's supply oldest invoice first.

So the page counted every settlement and the sheet counted only the annotated
ones, and the sheet stopped exactly where somebody's annotating had stopped.
Two answers to "what sold on this deal" is one too many.

`dealSales` moved to `consignment-owners.ts`, where attribution lives, and reads
it. Added back on top: the lines a person put on this deal that attribution
cannot see, because it only walks lines with a confirmed model link — those come
in at the settlement's own quantity, which is the only figure anybody has for
them. And it now returns one row per settlement line: a line matched to two
models came back from that `LEFT JOIN` twice, with the whole line's money
against each.

Measured on the sandbox book before touching the page:

    VIP ORDER #003    page $8,039.85    old sheet $0.00 (0 settlements)
                                        new sheet $8,039.85 (1 settlement, 465 units)

### "I see the average cost number but it doesn't say the average cost."

Because the sheet printed a quantity, a price and a total with no headings, and
the middle one is the figure he opens the sheet for. Every settlement group
carries **Item / Qty / Avg price / Total**, the sheet's header states the average
price beside the gross, and prices print to the cent — an average price rounded
to the dollar is not an average.

### "All the manifests should be in a menu. The sales tab is the one that should be open."

`DocumentViewer` printed one button per file. A deal with eleven invoices and two
papers each is twenty-three buttons wrapping over four lines above the document
you came to read. It is a `<select>` now, with the files grouped — *Manifests and
invoices*, *What the deal cost* — and the first file, the sales sheet, selected.
The other four pages that use the viewer pass no groups and get a plain list.

On a phone the picker takes its own line: sharing one with two buttons squeezed
it down to its arrow.

### "The documents and cost at the bottom makes no sense."

Nor did the invoice box under it — a freight input, a shared checkbox, a Save and
a Remove on every row, full width, below the fold. *"It's a disgusting format and
it needs to be fully bulldozed."*

The right column is one card. Its header row is the picker, **Files and costs**
and **Invoices**; both open a panel **above the frame**, because a panel under a
letter-shaped iframe is a panel nobody knows is open. Filing a cost asks what it
is, **who pays for it**, and takes as many papers as the cost came with. An
invoice is one line: freight, who pays it, Save, Take out.

### Who pays for it

v92 adds `paid_by` and `paid_shared` to `consignment_deal_docs`. Two columns
because there are two different answers and one of them is not a party: a named
party bore it, or the parties share it by stake. NULL and 0 together mean nobody
has said, which is what every row filed before today honestly is. The id is
verified against `consignment_deal_owners` for that deal — somebody who is not in
the deal cannot be the one carrying its costs.

**Neither column reaches the split.** Nothing that divides money reads this
table, and that has not changed.

### What was kept

The per-cost **+ paper** control. It nearly went in the tidying, and it is the
ordinary course of events here: the freight is stated the day it is billed and
the bill of lading turns up a week later.

---

## 10 Sep 2026, later — what the review found

Three reviews ran against the commit above. Four things they turned up were
real, and this is what came of them.

**The sheet had started overshooting the page.** The rewrite added the
stated-but-unlinked lines into the sheet's total, and `dealBook` has no such
set: its Sold and Gross come from `attribute()` alone. So the sheet now stood
*above* the deal page rather than level with it, which is the same disease as
before with the sign flipped, and worse — the sheet is what goes to a supplier,
and it would have stated a gross the ledger does not back. Those lines are still
printed, under **Not counted above**, and stay out of the total. It is the
answer `attribute()` already gives for anything it cannot trace: report it,
never force it.

**The cost form had lost its quantity box, and the same commit added a headline
that reads it.** "N in the deal" on the deal page sums `qty` off the deal's
purchase invoices. Dropping the input in the tidying made that figure
permanently blank for anything filed afterwards. Quantity, price each and note
are back, and the row shows the description and quantity it collects.

**Every refusal was silent.** `addDealDocAction` and `attachDealDocFileAction`
returned bare on every guard, so a post naming another building's deal closed
the form and refreshed as though it had worked. Both say why now, and the panel
prints it.

**SQLite was refusing every one of the new document types**, which made the
feature unusable on a sandbox while production accepted it. v91 gated its table
rebuild on the `kind` CHECK, but the constraint doing the refusing is
`doc_type`, and a table can carry two CHECKs over one column — an inline one
with `bol` and a stale named one without. Both have to pass. The guard now reads
every list the stored definition states and rebuilds if any of them is narrower
than the current definition. Proved on a copy of `data/app.db`: two doc_type
lists became one, both seeded rows survived, and `bol`, `freight_invoice` and
`purchase_invoice` all insert where all three failed before.

The rebuild is also a transaction now. The comment said it was one; `migrate()`
runs bare and every statement was committing itself, so a failure in the gap
between `DROP TABLE consignment_files` and the `RENAME` would have left the
database with no file table and an outer `catch` that said nothing. The scratch
table is dropped before it is created, too, in case an earlier run died in the
middle and left one behind for the `INSERT` to double up on.

**One claim was wrong and has been corrected rather than defended.**
`consignment_line_sku_one` is UNIQUE on `(side, line_id)`, so a sold line has at
most one model link and the join cannot fan it out. The de-dupe comment said it
was fixing a doubling the index forbids. The Map stays as addressing; the
comment now says what it actually is.

**Left alone deliberately:** `attribute()` still runs twice per sheet render,
once inside `dealBook` and once inside `dealSales`. Threading the rows through
means changing what `dealBook` returns, which is the function every payout is
computed from. Measured at 33ms on the sandbox book, so it waits for a reason
better than tidiness.

**Raised, not actioned:** `npm audit` reports a CRITICAL against `next@16.2.10`,
including an unauthenticated RCE in the image optimizer and an App Router
middleware bypass. Upgrading a live app is the owner's call, not a reviewer's
tidy-up.

---

## 10 Sep 2026, evening — two buttons, and shipping stops being a deduction (v93)

### The names were doing nothing

*"The files and costs, the name is stupid. The name is just confusing and
stupid. It doesn't fucking do anything for me."* And: *"The invoices button, I
don't know what the fuck that does. It gives you this text box. I don't know
what it's for."*

Both true, for different reasons. **Files and costs** named a drawer rather than
a thing. **Invoices** was deal editing — a freight box, a who-pays dropdown, a
Save and a Take-out on every row — living inside a panel whose whole job is
looking at documents.

The right side is two buttons now and **each one is a figure**: `$132,216 Deal`
and `$13,040 Sales`. A button that says its own number needs no noun explaining
it. Editing moved to **Edit deal** beside the heading, which asks what a deal is:
its name, its two costs, and which invoices it covers.

### One picker for every paper

He worked this out mid-sentence and it is the best line in the brief:

> "The manifest and the invoices and the product documents are the same thing.
> So that should be in one file. One button is the invoices for everything. The
> deal size is a hundred k. We have to have all the proof for where the hundred
> k is going."

So one **Add a file** control, one dropdown, five kinds — product invoice,
shipping invoice, bill of lading, manifest, other — and a new upload attaches to
the deal rather than to one of its twelve invoices. The amount field only appears
for the two kinds that are money; a manifest has no total and asking for one
invites a number that means nothing.

### Consolidated sales

*"Either a consolidated view which combines all the items, or a date view, which
is what it is currently. It's a long scroll down file."*

Consolidated is one row per model across every settlement, and it opens by
default, because "what has this deal sold" is the question somebody has when they
are about to pay a supplier and it was a scroll and a calculator away. Proved on
a seeded second settlement: three dated rows of 465, 100 and 50 become one row of
615 at a weighted $21.20, and both views total $13,040.

### Shipping is a metric, not a deduction

The first draft of this change moved freight from the invoice to the deal and
kept taking it off the pool. That was wrong, and he said so:

> "It doesn't really matter who paid for the shipping, because it's factored into
> the deal size. It's not about who paid for shipping. It's about who owns what
> percent of the deal size. The shipping is just a metric that we have to track
> to understand the deal better."

A deal is product cost plus shipping cost, and a party on 40% of it owns 40% of
that whole. Taking shipping off the sales as well charged them for it twice.

And the switch that had been doing the deducting was never a decision anybody
made: *"no one said we absorb it. I didn't say we absorb it. I have yet to set
who paid for it."* A default nobody chose was standing in for a fact nobody had
stated. It is gone, along with v92's who-pays field on a filed cost, which was
superseded by the same reasoning a day after it shipped.

**Measured before removing it.** Exactly one invoice in the live book carries
freight — PSUDO's 7,000 — and its switch was off, so freight into every deal's
pool was already 0.00. Removing the deduction moves no payout by a cent. The
three smoke assertions that asserted the old rule are inverted rather than
deleted, because that rule must not come back by accident.

### The blank viewer, and it was not the files

*"When I choose the manifests, nothing actually, I can't see anything. The
viewer's a little fucked in that sense."*

Every manifest fetched as a valid PDF: 200, `application/pdf`, `%PDF-1.3`, no
framing headers, correct byte length. The route was fine and the files were fine.

What was wrong was the **shape** of the answer. `/api/consignment-files/[id]`
returned a 307 to `supabase.co`, which makes the document cross-origin to the
page framing it, and **Chrome will not run its PDF viewer inside an iframe that
lands on another origin.** The request succeeded, the redirect was followed, the
frame stayed white, and nothing anywhere logged an error — which is why it read
as "the viewer is a little fucked" rather than as a bug with a cause.

It streams the bytes now. Three more things fall out of it: the signed URL stops
appearing in the address bar, history and referrers, where anyone it was pasted
to could read the document for five minutes without an account; there is no
expiry to trip over on a tab left open; and `Content-Disposition: inline` is
stated rather than inferred.

**One trap on the way.** The first version 500'd with `Cannot convert argument to
a ByteString because the character at index 29 has a value of 8212`. A manifest
here is called `2026-08-27 — Consignment Order #10.pdf`, that dash is U+2014, and
a header value is a ByteString. RFC 5987 is why `filename*` exists: an ASCII
fallback in `filename`, the real name percent-encoded in `filename*=UTF-8''`.

---

## 10 Sep 2026, night — three figures on one card, no two agreeing

*"PSUDO says $20,269 when it should be more."*

It should have said $24,753, and the card was already arguing with itself: the
party rows underneath added to $24,753.31 under a headline of $20,269.16. A
third figure, the money column, made it $11,911.66. One deal, three numbers, no
two of which agreed.

### The headline was short by the seller's stated cut

`dealBook` builds a seller's `earned` from three parts — their share of the
pool, their share of what the settlements stated, and `statedSellerCut`, the
portion of a stated line the counterparty had already taken before the money
reached us. The reported `pool` added `statedPool` and stopped.

So **every deal with a supplier figure printed on any settlement** paid out more
than it claimed to. Measured against a faithful copy of the live book:

    Coffee Appliances   headline 136,724.12   rows 142,215.01   short 5,490.89
    PSUDO               headline  20,269.16   rows  24,753.31   short 4,484.15
    VIP PODS            headline  12,874.72   rows  13,361.72   short   487.00
    FANATICS                 0.00                   0.00        agrees

PSUDO's $4,484.15 is exactly $8,038.31 less $3,554.16 — the one line VIP printed
a supplier figure against.

The fix is `pool: money(pool + statedPool + statedSellerCut)` and it touches the
reported field only. `shares` is still distributed from the pool alone, so not a
cent of anybody's payout moves; what changes is that the deal now says what it
is already doing.

### The money column was subtracting a party's dividend

The deal page had a `VIPLiquidations kept` step, and then listed VIPLiquidations
in the pie below getting the same money. `dealBook`'s own comment has said all
along that *"the shop's take is its party's share, not a separate step"* — the
page was contradicting the model it renders.

`Cost back` was wrong in the mirror image: it is money already inside the sale,
handed to whoever paid for the goods before the rest is divided, not something
arriving on top. Adding it overshot Coffee Appliances by $34,214.76.

The column is now: what sold, less what came back, less what the platform took.
That is the figure the parties divide, and on all four live deals it equals the
headline and the rows to the cent.

### Found the way it should have been found

A dump of the production consignment tables into a local SQLite at v93, then the
real `dealBook` run against it. Guessing at this from the SQL would have found
the headline and missed the column, because the column is assembled on the page
rather than in the library.

### And it is guarded over the whole book, not a fixture

`check:consignment` now asserts, for **every deal in the book**, that the party
rows add to what the deal handed out and that the money column adds to the same
figure. A fixture would have caught PSUDO and let Coffee Appliances through:
the shape of this bug is that it hides on the deals nobody happens to open.

### Separately, and not fixed

Production reports `schema_version = 86` while its columns are at 93 — the v92
and v93 columns are both present and backfilled, so the migrations ran and the
marker did not advance. The gate is therefore re-running the whole migration
pass on every cold start. Everything in it is idempotent so nothing is wrong
today, but a guard that never records success is a guard that cannot tell a
completed pass from a failed one. Pinning down why needs the deployment's own
logs rather than a guess at the control flow, so it is written down rather than
patched. The SQLite driver never writes the marker at all, which is the same
gap in the other direction: a sandbox re-runs every migration on every boot.

---

## 10 Sep 2026, later still — the guard was decorative, and proving it mattered

Asked whether the fix covered every scenario, the honest way to answer was to
put each bug back and see whether the check went red. It did not.

**The first guard passed with the bug reinstated.** It asserted the invariant
over every deal in the book, which sounds thorough and was worthless: by the
time it ran, the fixture had already set `supplier_amount` back to NULL. With no
stated line anywhere, `statedSellerCut` is zero on every deal and the invariant
cannot fail however wrong `dealBook` is. A check that cannot go red is a comment
with a runtime cost.

So the condition is now **built on purpose** before the assertion — a deal is
given the seller a stake, one of its lines is given the supplier figure the
counterparty printed, and both are restored afterwards. Reverting the fix now
turns four checks red.

**Then two of three scenarios still slipped through.** Re-adding a "Seller kept"
deduction and a "Cost back" addition left both totals equal, because the
fixture's target deal has no refunds, no fee and no recovered cost, so both
spurious rows come out as zero. **Arithmetic alone passes a broken column
whenever the numbers happen to be degenerate.** The column is now checked for
its shape as well: only `Sold`, `Refunds` and `Platform fee` may appear in it,
because only those three are true of it. Everything else people have put there
is either a party's dividend or a reallocation inside the sale, and both have
been tried.

All three scenarios now fail the check:

    headline drops the stated seller cut  ->  4 checks red
    seller's cut re-added as a deduction  ->  shape check red
    cost back re-added as an addition     ->  shape check red

**And the arithmetic now lives in one place.** Three screens were each
assembling this equation and each drifting from it: the deal page subtracted the
seller and added cost back, the deals list did the same in a grey line, the
sheet still named a freight deduction v93 had removed. `dealSteps()` is the one
function that says what comes off a sale, all three render it, and the smoke
check asserts **its** output rather than a formula retyped in the test — which
is how the column came to disagree with the headline in the first place.

Verified on a copy of the live book. Every card states an equation that
resolves:

    Coffee Appliances   $145,749 sold, less $3,534 refunds  =  $142,215
    PSUDO               $24,753 sold                        =  $24,753
    VIP PODS            $13,626 sold, less $264 refunds     =  $13,362
    FANATICS            nothing sold                        =  $0

---

## 10 Sep 2026 — a pass over the last three days for things that stopped mattering

Asked whether any of it was overcomplicated. Some of it was, and one piece was
worse than clutter.

**Three server actions had become unreachable and were left in place.**
`addDealDocAction`, `attachDealDocFileAction` and `setFreightAction` lost their
last caller when the viewer became two buttons and shipping stopped being a
per-invoice question. This file already says why that matters, about a delete
action it removed for the same reason: *"a server action that exists is
reachable whether or not a button points at it."* Three write paths nobody could
see, still callable, one of them able to change a figure that reaches the split.
Deleted.

**v92's "who pays for it" is gone from the read path.** The columns stay, because
data is added and never replaced, but nothing renders them, so `dealDocs()` no
longer selects them or joins `consignment_providers` for a name on every deal
page load. A field collected and never shown is a question somebody answers for
no reason.

**`DealRow.freight` was being kept at zero "so nothing reading it breaks", and
nothing reads it.** A field that cannot be set and is never displayed is a
question for whoever finds it next. Removed, along with the smoke check
asserting it equals the literal it was hardcoded to.

**And one of the new checks was saying the same thing twice.** "No step is named
after a party" cannot fail unless "the column names only what actually leaves the
deal" has already failed, since a party's name is not in the allowed set. The
narrower one went.

The three regression scenarios were re-run afterwards to make sure the trimming
had not quietly weakened the guard. All three still turn it red.

**Deliberately kept:** `dealSteps()`, even though it is a small function for a
short sum. Three screens each did that sum independently and all three had
drifted from it; the point is not the arithmetic, it is that there is one place
to change it. And the shape check on the column, which reads like a rule about
labels but is the only thing that caught two of the three regressions — the
arithmetic passed both, because the fixture's numbers made the bad rows zero.

---

## 10 Sep 2026 — the add-a-file form asks each paper what it carries

*"Why is there Number and Amount, what's the differentiation?"*

Because one was named badly. **Number** was the reference printed on the paper
and **Amount** was the money, and they sat either side of **Quantity** — three
fields that all sound numeric, and the one meaning "which document is this"
had the vaguest name of the three.

Then: *"On a shipping invoice there shouldn't be a quantity for the product,
that's already on the manifest. The shipping invoice is just for the money. And
the bill of lading, I guess similar."*

Right, and it goes further than quantity. The form was asking every kind of
paper the same six questions, and most of them are wrong for most papers. A
manifest has no total. Nobody bills you for a bill of lading — the carrier
issues it. A quantity on a shipping invoice invites a second count of goods the
manifest has already counted, and two counts of one shipment is one too many.

So each kind now declares what it carries, and the form asks only that:

| | total | quantity | reference reads | party reads |
|---|---|---|---|---|
| Product invoice | yes | **yes** | Invoice number | Who billed us |
| Shipping invoice | yes | no | Invoice number | Who billed us |
| Bill of lading | no | no | Bill of lading number | Who issued it |
| Manifest | no | no | Manifest number | Who issued it |
| Other | yes | no | Reference | Who billed us |

Quantity survives on the product invoice alone, and only because the deal's
unit total is summed from it. Checked by opening the form and stepping through
all five.

---

## 10 Sep 2026 — the way out sits beside the title, not on top of it

*"That consignment button is above the word Deals. It makes it look stupid and
it makes it look jammed together."* And one level deeper: *"when I click on a
deal the back button is above the name of the deal. It just looks really
unprofessional and goofy."*

Both are the same markup, and it was on **fifteen pages**: a 42px bordered
button with nothing under it, and a bold heading pressed against its bottom
edge. Two heavy things stacked with no space between them read as one jammed
thing rather than as a control and a title.

The way out now sits **beside** the title. That is where a back control belongs,
and it stops it competing with the heading for the top-left of the page. The
button keeps its size, because that was a deliberate decision — it is a target
for somebody on a phone with a machine in the other hand, which is why it
stopped being a small blue word in the first place.

**And nothing on the row agreed with anything else.** The back button was 42px,
the buttons beside it 38px, the inputs 38px. *"The make a deal button is
disproportionate."* It was, and so was the Edit deal summary on the deal page,
which was eleven-pixel text next to a full-size button. `headControl` is one
height and all of them use it. The deals page's input was also `w-full` inside a
`shrink-0` flex, which is a width fighting itself.

**One component, not fifteen copies.** `AGENTS.md`: *"Never build for one row.
Build the parameter."* Fixing the two pages he named would have left thirteen
still jammed and the app looking half-finished. `PageHead` takes the way out,
the title, the quiet line under it and whatever you can do from here, and every
page that had this shape now renders it.

Its `meta` is a `div` rather than a `p`, because several of these hand over
paragraphs of their own and a `p` inside a `p` is not valid markup. The title
truncates and the meta does not: some carry a whole sentence explaining a
figure, and half of that is worse than a second line.

All fifteen opened and returned 200 afterwards, and the three he named were
looked at rather than assumed.

### Follow-up: the action row was sizing itself to its own contents

`PageHead`'s action box was `flex shrink-0`, so it sized itself to what was
inside it. A form in there asking for `w-full` was asking for 100% of a width
its own content had just decided, which is a control that stays narrow on the
one screen where it needs the room. It is `w-full sm:w-auto` now, so on a phone
it takes the line the header's `flex-wrap` gives it and from `sm:` up it sits
inline as before.

**Said plainly: the 375px check was not done with a browser.** The extension
stopped responding partway through and did not recover across several attempts,
so this rests on the markup rather than a measurement — nothing in the new
header carries a fixed width or a `min-w`, the title truncates, the row wraps,
and `globals.css` still clips the document under 767px so a mistake here would
show as a hidden control rather than a sideways scroll. Worth a look on a real
phone before trusting it.

---

## 10 Sep 2026 — the consignment page is the deals, and a deal is two bars per model

> "When you click the consignment page, you only see the deals."

`/admin/consignment` is the deals now. The four columns moved whole to
`/admin/consignment/records`, which is where every upload still goes and where
the proof of everything still lives. Nothing about them changed except that they
stopped being the first thing anybody has to read to find out how a partnership
is doing. `/admin/consignment/deals` redirects rather than 404s, because it is
in the manual and in people's bookmarks.

### The bar chart, and the thing it replaces

> "I'm tired of the goofy progress bar that shows some items were sold
> inaccurate, because we can have one SKU that sold zero and one SKU that sold
> out and we wouldn't know — it would still say we're off by 100 for the total
> deal."

He is describing an average of things that have nothing to do with each other,
and the live book proves the point better than the argument does. Coffee
Appliances is 2,943 of 4,111 sold, which reads as a deal most of the way home.
Per model:

    ENV120C   Vertuo Next (Chrome)     provided 2,859   sold 2,177   682 out
    ENV120B   Vertuo Next (Black)      provided   133   sold     3   130 out
    ENV120GY  Vertuo Next (Grey)       provided   102   sold    40    62 out
    GINIF     Gin Infuser Set          provided    50   sold     0    50 out
    ENV155S   Vertuo Plus (Silver)     provided    50   sold     0    50 out

Three models have sold three units between them out of 233, and one number
across the deal cannot say so.

**It is a lens, not a new figure.** Provided is the confirmed placed links under
this deal, the same rule `dealBook` uses. Sold is `attribute()`, so a model's
sold bar and the deal's Sold figure are the same arithmetic on the same rows.
Checked against all four live deals: the model totals reconcile with `dealBook`
on provided, sold and gross exactly, on every one.

### Four things the design note left open, and what they became

**Sorting is a control.** *"There should obviously be a filter as to which bar
chart, sort by gap, quantity, sold, etc."* Still out, Provided, Sold, A–Z, and
it opens on Still out. Arriving to find a problem and arriving to look up one
model are different errands.

**Units, with the money underneath.** The bar length is what is still sitting
with them; the dollars are a small line under the pair.

**Pods are their own section.** VIP PODS provided 6,378 capsules and sold
13,510, and both are right: what goes out is counted in packs and what sells is
counted in capsules. On one scale beside machines that reads as a deal that sold
twice what it had, so they sit apart and say why.

**Goods no model names yet are stated, not drawn.** Coffee Appliances has 170
such units. A bar for "we do not know what this is" would sort beside the real
ones; a line under the chart with a link to link them does not.

And one the note did not raise, found by looking at the rendered page: five
models on Coffee Appliances have sold units and no invoice behind them, which
`Attribution.placementId` allows on purpose because a settlement can arrive
before the paperwork. They were reading "0 still out", which is true and says
the opposite of what is happening. They now say **sold, no invoice for it**.

### Follow-up: what belongs in a provided-against-sold chart

*"It should exclude sold, no invoice for it ones."*

Right. A model with nothing provided has no gap to show, and five of them were
padding Coffee Appliances' list with a bar that was always empty on top.

**Excluded from the bars, counted in a line underneath.** That money is
attributed to the deal and sits inside the Sold figure above the chart, so
dropping it silently would make the chart disagree with the number it hangs
under — which is the fault this whole day has been spent removing. It reads:
*23 units sold on this deal have no invoice behind them, worth $893, across 5
models. They are in the Sold figure above and in none of the bars.*

**And two things the rendered page showed that the code did not.**

The footnote came out as *"behind them , worth $893 , across 5 models ."* JSX
turns the newline between a text node and the next expression into a space, so a
sentence split across four lines gains three of them. It is one string now.

**Five models were claiming to be cleared while having sold more than was ever
sent.** KF7000BK has sold 41 against 3 provided; FH50141FDI 18 against 8.
`out` floors at zero, so both an exactly-cleared model and a wildly over-sold
one came out as nothing outstanding, and the second is a real question: either
the invoice linking is short or the sold linking is wrong. They read
**"38 more sold than sent"** in amber now, which is the kind of thing this chart
was built to surface rather than average away.

---

## 10 Sep 2026 — a machine is a machine, whatever colour they sold

> "VIP might have sold silver as grey or grey as silver. If they oversold a
> hundred greys and they ended up sending a hundred chromes instead, now we have
> a mismatch on the greys and the chromes. We just need to combine all of them."

He is right, and the chart was making it worse rather than showing it. Vertuo
Pop, by exact code:

    ENV92BE   Beige             provided    0   sold   9     <- excluded as an orphan
    ENV92B    Liquorice Black   provided  108   sold  94
    ENV92Y    Mango Yellow      provided    0   sold   0
    ENV92A    Pacific Blue      provided    2   sold   0
    ENV92W    White             provided    0   sold   1     <- excluded as an orphan

Two of those rows were being dropped by the sold-with-no-invoice rule added an
hour earlier, and the row that stayed claimed fourteen machines were still out.
As one family: **110 sent, 104 sold, 6 still out.** That is the whole picture and
it fits on one line.

### Display only, and that was the requirement

> "I don't want to break any logic. I just want them to display like that on the
> page."

The grouping happens inside `dealBySku`, which feeds the deal page's chart and
nothing else. `attribute()` still matches sold units to provided supply by exact
SKU, so not a cent moves. Checked rather than asserted: `dealBook` and `ledger`
were run against a copy of the live book with the families set and every figure
is identical — Coffee $145,748.83 gross and $142,215.01 to the parties, PSUDO
$24,753.31, VIP PODS $13,626.00, and all five owners' earnings to the cent.

The chart's own totals still reconcile with `dealBook`: 4,111 provided and 2,943
sold on Coffee Appliances, grouped or not.

### Why a person sets it and no rule does

Both obvious rules were tried against the live model list first:

- **By product name** merges ECAM29034SB, 29043SB, 29063SB and 29084SB, which
  all read "Delonghi Magnifica evo" and are four different machines.
- **By SKU prefix** splits the Vertuo Pops, whose codes are ENV92B, ENV92BE,
  ENV92Y, ENV92A and ENV92W with no common stem that does not also swallow
  something else.

There is no rule that gets both right, so `family` is one nullable column
somebody fills in, seeded with the three Vertuo families and NULL everywhere
else. Seeded by SKU code rather than name, so renaming a product keeps its
family, and only where the column is empty, so an edit is never overwritten by a
later boot.

### One detail worth keeping

`out` is computed on the family total, not summed from the colours. Summed, a
colour that over-sold floors at zero on its own and hides the colour that
under-sold beside it, which is the exact failure this change exists to remove.

**Left for later:** using the family as the matching key in `attribute()`, so a
Beige sale actually draws from Black stock. That is more correct and it moves
which invoice supplies a sale, and invoices carry their own splits, so it can
move payouts. It needs its own before-and-after measurement and its own decision.

---

## 10 Sep 2026 — the chart stands up and the page stops growing

> "I have to scroll all the way down to see everything, which is complete
> bullshit. I want this long horizontal bar chart the other orientation,
> landscape, bars going upward, sort of like a scroll wheel within a box so you
> could scroll the model."

Forty-four models drawn as rows made the deal page four screens tall, and it got
taller every time a model was linked. As **columns in a box that scrolls
sideways** the chart is one fixed height whatever the deal holds, and the page
stops growing with the book. It also moved out of the left column and across the
full width, which is what "landscape" buys: the pairs get room instead of being
squeezed into half a page.

The money stays top left and the paperwork stays top right, both untouched.

### Sexy, as asked, and none of it decorative

> "And make it sexy. Colour accents, animations."

- **Bars grow up out of the baseline**, `scaleY` from `transform-origin: bottom`
  rather than an animated height, because a transform is composited and
  forty-four pairs can move at once without the browser re-laying-out the row on
  every frame.
- **Staggered by 45ms, capped at twelve.** Past about a dozen the delay stops
  reading as a sweep and starts making the last columns look broken.
- **Keyed on the sort order**, so re-sorting replays the growth and the eye
  follows the columns to their new places instead of finding them already moved.
- **The colour is the state, not decoration.** Slate for provided; sky for sold
  and still going; emerald when it cleared; amber when more sold than was ever
  sent. A legend says so once instead of every column repeating it.
- **Numbers on hover.** The pair's figures fade in over the columns rather than
  crowding thirty-six pairs of numbers onto the screen at rest.
- `prefers-reduced-motion` turns the animation off entirely.

### Two details that are correctness, not polish

**A column with a real value never renders as nothing.** One unit against a
scale of three thousand rounds to zero pixels, and an invisible bar reads as a
model that is not there. Floored at three pixels.

**`overscroll-x-contain` on the box**, or a sideways flick on a trackpad walks
the whole window back a page instead of scrolling the chart.

### Follow-up: one scale could not answer both questions

Looking at the finished chart showed a flaw the markup could not. Coffee
Appliances' Vertuo Next stands at 3,094 provided, and on a linear scale it
flattens every other model into a four-pixel stub. GINIF is 50 provided and none
sold — the worst model on the deal — and it rendered as a grey smudge
indistinguishable from a model that had cleared.

So there are two scales and a toggle between them.

**Units** is the honest absolute picture and answers *where is the volume*.
**Share** gives every model the full height and fills it by how much has gone,
which answers *which of these has not moved* whatever the quantities involved.

In share, twelve columns into Coffee Appliances, six models read as solid grey
with no blue at all: GINIF, Vertuo Plus, KF5650WH, KF6050WH, KF7150 and KF7170
have sold nothing. In units all six were stubs. That is the whole reason the
deal-wide percentage was worth removing, and one scale was reproducing the same
fault at a smaller size.

The sold bar is capped at the plot height in share, so an over-sold model fills
its lane and says so in amber underneath rather than growing out of the box, and
the hover figure switches to a percentage.

---

## 10 Sep 2026 — "why is VIP 52% on PSUDO?"

Because they took $465 more than the deal allows, and the page never said so.

PSUDO is VIP 50, Avi 25, Isaac 25. VIP came out at 51.88%. The cause is one
settlement line, the 24 August shoes, which VIP priced themselves:

    gross                         $8,038.31
    VIP states comes back to us   $3,554.16
    so VIP kept                   $4,484.15   (55.8% of that line)
    a 50/50 would have kept       $4,019.16   (50.0%)
    VIP kept extra                  $465.00

Across the deal that is $12,841.65 of $24,753.31 — 51.88%, which rounds to the
52 on the card. Avi and Isaac are $232 short each, and the three add back to
zero.

**The figure was right and the rule behind it is deliberate.** Where a
settlement states what comes back, that is the answer and the app does not
recompute it — a rule bought when recomputing produced $3,706.55 against a
document that said $3,554.16. What was wrong is that a card said 50% in one
place and 52% in another and left the owner to work out which was lying.

So a party whose share of the payout differs from the stake they hold now says
so on the deal page, with the money and the reason:

> VIPLiquidations · 50% · $12,842
> took 51.9% of what was handed out, $465 over their share, on the settlements
> they priced themselves

Only when there is something to explain — half a point of rounding says nothing
— and the clause about pricing appears only on the seller's row, because Avi and
Isaac priced nothing and are simply the other side of what VIP kept.

**The same JSX whitespace trap as before**, caught by reading the rendered page
rather than the source: a sentence split across lines came out as "51.9 % of
what was handed out , $465". Built as one string.

### Correction: it is a fee, not a shortfall

The entry above said VIP "took $465 more than the deal allows". That reading was
wrong, and checking the other deals before repeating it is what caught it.

Every line any settlement has priced itself — eight, across three deals, all
dated 24 August — differs from a straight half by **exactly one dollar per
unit**. $1 on one Braun, $198 on 198 Vertuo Nexts, $465 on 465 shoes, $67 on 67
pods: $755 on 755 units, at $1.0000 a unit across the lot. That is a charge per
item taken before the split, not somebody underpaying.

**The model cannot express it.** `platform_fee_pct` is a percentage of gross and
this is a rate per unit, so it has nowhere to live and surfaces as the seller
appearing to hold more than their stake.

The wording on the deal page was changed to match: it reports the gap and points
at the cause — *"the settlements that state their own figure take a fee off
first"* — without calling it a shortfall. Written up in `ROADMAP.md` with what it
would take to model properly, and flagged as worth confirming with VIP, because
all of it is inferred from eight lines on a single date.

---

## 10 Sep 2026 — the deal page stops being lopsided

> "Fit the bar chart box next to the invoice viewer under the pie chart. Fix the
> dimensions of the whole page. It's dogshit lopsided and the bar chart viewer
> is at the bottom and too wide."

Four things were making it so.

**The chart was below both columns.** Full width read as landscape and made the
page taller than either side, leaving the money column ending half way up the
paperwork. It sits in the money column now, under the pie, and fills the space
the viewer's height was already taking. Columns 56px instead of 74 and a 150px
plot instead of 176, because it lives in half a page rather than all of it.

**The document frame set the page's height.** Half a page wide, US Letter is
about 850px tall — taller than the whole money column and taller than the
screen. Capped at 620px, and the document scrolls inside its own frame, which it
did anyway past page one.

**Shares was a card holding one control.** A heading, a border and forty
vertical pixels to say what the ring above it already says. Folded into the pie.

**Product and Shipping were a bordered three-row panel** above a letter-shaped
frame, pushing the document down. One line under the buttons that own them.

### And the render caught two faults the code did not

**"Change shares" twice.** `OwnersEditor` already ships its own disclosure, and
folding it into the pie card wrapped a second one around it.

**The drift note was inventing a story.** It blamed the seller's priced
settlements on any deal whose payout differed from its stakes. On Coffee
Appliances that is wrong twice: the cause is $34,215 of base cost coming back to
whoever paid for the goods before anything divides, and the seller is the party
**$16,884 short**. Telling the reader they charged a fee, on the row of the
person who received less, is the page making something up.

It now names the cause that applies — cost back where there is cost back, the
per-item fee only where the seller is genuinely over — and says nothing where it
cannot tell.

**Seen afterwards**, once the extension recovered, and the look was worth having:
the two columns now end within a few pixels of each other and the manifest
renders beside the chart. It also showed a repetition the markup did not. The
reason a payout drifts from the stakes was printed on **every party's row**, so a
two-party deal said "$34,215 of base cost came back before the split" twice and a
three-party deal would say it three times. The cause belongs to the deal, not to
the party: each row keeps its own figures and the reason is stated once beneath
the list.

## 11 Sep 2026 — the week's hours, as a file

*"For the admin and partner, a button that exports the week's hours. It's only
available on Friday after everyone checks out. It should always show the
button, but it should be available for this week's hours, which starts on
Sunday and ends on Friday. A simple PDF with the names, the hours, and a longer
breakdown by day."*

Nothing new is computed. `timesheet()` already answers "everyone's hours for a
window" and has since the reader was wired in; this is that window, fixed to
Sunday through Friday, drawn onto paper. `payrollWeek()` finds the week today
belongs to and `weekExportGate()` says whether it can be exported yet and, if
not, why, in one sentence the button prints under itself.

Two decisions in the gate worth writing down. **Saturday belongs to the week
that just ended**, because the export is for a finished week and Saturday is the
first day it is finished; a Friday evening nobody got to is still the same
timesheet on Saturday morning. And **a forgotten clock-out earlier in the week
does not block it.** That person is not in the building; the record is. It
prints as an open day, where a person will see it, rather than holding payroll
hostage to an edit nobody can make from here. What does block it is somebody
actually still on the clock, by name.

The route checks the gate again before drawing a byte, because a page hiding a
link is not a guard and a bookmarked URL reaches it with no page involved.

Principals are on the reader and are not on this paper, for the same reason
they are not in the "here now" count.

One mistake on the way, caught before it did anything: I started the dev server
with `.env.local` in place and spent three login attempts against the
production employees table, wondering why the sandbox password did not work.
Nothing was written. The rule is already in AGENTS.md; the habit is to check
which database a server is on before typing a single thing into it.

## 11 Sep 2026 — and what each person did, beside their hours

*"Show how many machines Domingo successfully repaired, not the ones he threw
out. Next to everyone's name, what they did: how many each person cleaned and
shipped, technicians how many they fixed. Make sure it pulls from the code."*

It pulls from the one rule that already exists. `stationOfScan` decides what a
scan counts as for the dashboard leaderboard, and it has been corrected twice
already: QR coding is not the tester's bench, and a cleaner marking sealed
boxes as new is not repair. Writing that a third time for the PDF would be a
third copy to drift. So `workByEmployee` takes the leaderboard the dashboard
already builds and reads it the other way round: stations within a person
instead of people within a station.

"Not the ones he threw out" needed no special case. A scrapped machine goes to
TRASH, and TRASH is not in STATION_OF_MOVE, so it was never anybody's credit.
This week: Domingo 37 fixed, 78 machines scrapped across the building, none of
them in anyone's number.

Said in words beside the name rather than as a column per station, because a
person does different things on different days and Magaly's "143 cleaned · 146
shipped" is one line where two columns would leave four blank. Somebody with
hours and no scans shows nothing there, which is true, where a zero would be a
claim.

## 11 Sep 2026 — the week that ended on Thursday

*"Why is Friday not being displayed? I tell you to give me the hours of the
week and you give me up until Thursday. Also, what does open mean?"*

Both mine. `timesheet()` takes an exclusive end: it compares `punched_at < end`,
and a Friday punch reads `2026-09-11T07:25`, which sorts after the bare
`2026-09-11`. The Team page has always passed midnight after its last day,
because `resolveRange` hands it that. I passed Friday itself, twice, and got
Sunday to Thursday. Friday's punches were all there; the question was asked
wrong. Fixed at both call sites and written on the function, since the next
caller will make the same mistake.

"Open" was jargon for a day with a clock-in and no clock-out. The column now
says NO CLOCK-OUT and the rows say "no clock-out" where the time would be. The
header sentence says what an hour is: from a clock-in to a clock-out.

## 14 Sep 2026 — the confirm button Iris could not see

*"Iris has never scanned trash. She has an Android. When she slides to throw
one in the trash, the white button that confirms, she can only see one pixel
of it."*

Not Android's fault; Android's screen was just short enough to show it. The
reason panel was a centred flex column pinned inside the 4:3 camera box, with
the buttons in their own scroll box capped at 48%. A scroll box is the one
flex child whose minimum height is zero, so when the icon, title, subtitle and
serial did not leave 48% free, it was the buttons that gave way. On her phone
the box is 246px tall and they gave way to a pixel.

Two changes. The panel is the scroll container now and its content sits in one
block with auto margins, so nothing inside it can be squashed and a long list
scrolls the whole panel. And while there is something to tap, the panel is in
flow and sizes the box instead of being pinned inside it, because three answers
and a question do not fit in 246px however they are arranged. A plain tick or
cross leaves the box exactly 4:3 as before.

Checked at 360x740 with a real scrap question in the sandbox: three buttons,
52px each, all fully visible, nothing to scroll; box back to 4:3 on cancel.
Rule written to LESSONS.md.

## 15 Sep 2026 — the return that was found and then refused

*"Jason says when he puts in a return number it says that machine is not out
with a customer, then he puts in the serial and gets the same thing."*

The lookup and the button disagreed about buildings. `ourSticker` finds any
shipped machine, wherever it shipped from, and says so on screen. The receive
action underneath it added `warehouse_id = this bench's building` to the same
question, so a machine New York had shipped and a customer sent back to the
Florida bench was found, graded, and refused on the press with a message about
a machine that was plainly sitting on the bench. 219 shipped machines are New
York's.

A return is a machine arriving. It arrives wherever the customer posted it, and
which building shipped it is history, not a reason to refuse it at the door. So
the receive now finds a shipped machine from either building and books it into
this one, because stock is counted where it stands. The scan row it writes says
"shipped from the other building" when that is what happened, so the fact is
kept on the machine's own record rather than lost.

Verified in the sandbox with a FULFILLED machine in warehouse 2 and a returns
bench in warehouse 1: found on lookup, booked in on the press, warehouse 2 to 1,
history line written.

## 15 Sep 2026 — 168 Airwraps to Florida

*"We just sent a pallet of Dysons down to Florida. Move 168 units of the New
York Dyson Airwraps to Florida, just change the attribute tag."*

New York held 173 Airwraps (HS01P) in NEW and 6 already shipped. There is no
transfer feature, so this was a scripted change: 168 rows' `warehouse_id` from
2 to 1, whole rows exported first, one transaction with a count check, every
other column asserted byte-identical afterwards, 179 machines before and after.

Picked whole pallets oldest first so the paperwork stays whole: all 100 from
batch #1525, all 55 from #1675, and 13 of 18 from #1676. Five stay in New York.

Each machine got a bookkeeping row in its history saying it moved and when, so
the change is on the record rather than a silent edit. `bookkeeping = 1` keeps
it off every work count and out of the audit.

Worth saying: the 168 serials moved in the database are the 168 lowest by batch,
not necessarily the 168 on the pallet. If a Florida scan meets an Airwrap still
marked New York, that is why, and it is one serial's building to correct. A
transfer that scans the pallet in on arrival would make this exact; that is a
feature, not a script, and it has not been asked for.

## 15 Sep 2026 — the swap learns about buildings

*"Don't we have the swapping system? If someone in Florida scans an Airwrap and
it is in Florida, obviously it is not in New York. Apply the swapping logic to
New York and Florida also."*

He was right and I had argued the wrong side of it. The sold-swap's whole
principle is that the machine in the worker's hand is the fact and the record
moves to match; a building mismatch is the same fact with a different column.
I had said a building swap would paper over a sticker disagreeing with a
record. It does not: the sticker is on the machine, the machine is on this
bench, and the record was wrong because a script re-tagged 168 serials without
knowing which 168 were on the truck. The refusal was making the worker pay for
the script's guess.

So the cross-building refusal now trades before it refuses. Same shape as the
sold-swap: find an identical free machine on the same shelf in the scanner's
building, swap the two records' warehouse_id inside the transaction, assert
both shelf counts unchanged or roll the whole scan back, write a bookkeeping
note on each machine, and let the scan carry on. No stand-in, refuse as before,
because a one-way swap is a machine moved between warehouses by bookkeeping
alone, which is the thing the refusal exists to stop. Stock shelves only.

Not a Dyson special case, although he offered that. It is the parameter, per
the rule he set on the 10th, and it self-limits: it can only fire where the
other building holds an identical machine on the same shelf, which today is
the Airwraps and nothing else.

Verified in the sandbox both ways: a New York-booked machine scanned in
Florida traded places with a Florida one and was repaired in the same scan,
shelf counts unchanged, three history rows; the same scan with no stand-in
refused and moved nothing.

## 18 Sep 2026 — the QR tile answers "what", not only "when"

*"When clicking the QR pane, I want it to show which models were QR coded
with all the necessary info. Now it only shows what time."*

The labelling page broke QR coding down by hour, by person, by source and by
day, and never by machine. It answered when and who; the question somebody
clicking the tile is asking is what.

So a "What was labelled" card, first on the page: one row per model with the
count, what state the machines were labelled into, where they came from, the
batch (linked), who did it, and first-to-last sticker. Computed inside the
same labellingDetail() every other figure on the page comes from, so its total
ties out to the tile that led there.

Checked against the live week: 607 labelled, 32 models, Aeroccinos leading at
390.

## 19 Sep 2026 — a slot that sold went dark for a day

*"Why is the second Dyson listing not up? We have to have two sales minimum per
day. The eBay relist says it's up, so it's not up."*

It had sold: 7 bids, $240.27, ended 9:10pm. Nothing replaced it. The runner
only lists inside 25 minutes after a slot's hour, so it never puts an auction up
at 2am; and it holds a slot's hour by ending a zero-bid auction early, so the
20-minute drift each relist adds never accumulates. Both rules are right and
together they produced the dark night: the runner correctly refused to end an
auction carrying seven bids, the auction ran to its late finish at 9:10, the
poll had not yet marked it ended when the 9:10 pass looked, and by 9:20 the
window was shut. The Magnifica Evo (with box) slot was dark the same way.

The two cases are different and now get different rules. Inside the window,
nothing changes. Past it, up to three hours after the slot's hour, a slot with
NO live auction goes on; a slot holding one is left alone, as before. A slot
that is simply dark is not tidying a schedule, and an auction ending an hour
late tomorrow is not worse than no auction tonight. The drift a late start adds
is the drift the ending-soon rule already takes out the next evening.

Dry-run against production at 9:45pm: the 7:15 Airwrap (live) refused, the
8:50 Airwrap and the Magnifica Evo both "would list".

## 23 Sep 2026 — a cash payment could not get a receipt

*"This payment does not say which account it was deposited into... issue with
wire receipt, it was cash, can you fix."*

Payment #15, $6,500 from VIP on 22 Sep, was cash. The receipt refuses without a
deposit account, which is right, and every account on the list was a bank
account, so there was nothing true to pick. The rule stays: a receipt names who
received the money and never defaults it. What changed is that an account with
an entity and no bank and no last four now means cash that company holds. The
picker labels it "· cash", the receipt prints RECEIVED BY and "received in cash
on <date> by <entity>" rather than "deposited to the account of", and a cash
payment with nobody chosen gets a refusal that asks who holds the cash. No
schema change: bank and last four were already optional. Checked in the
sandbox: refusal wording on a cash payment with no account, PDF issues once a
cash account is chosen, payment page at 375px.

## 28 Sep 2026 — a listing can keep going past its cleaned machines

*"Give me the option to switch them on even if there's no ready stock, only if
there's unclean stock... keep them going until the unclean stock runs out."*
Then: *"I want to be able to post all the items, even if they are not cleaned
or tested, as long as they're in the inventory."*

Five listings had machines and could not go up: Evo 29084 (21 tested), Dedica
Duo metallic (37), Eletta Explore (7), Dedica Deluxe (6), Magnifica Start silver
(2), none cleaned. The runner has sold cleaned machines only since 18 Aug, when
listing untested stock put auctions on machines the floor was about to pick up.
That rule stays the default. A per-listing setting (`sell_uncleaned`, v97) lets
a used listing take a tested machine, then an untested one, and switch itself
off only when the model is gone from Groveland. He chose untested as well as
tested when asked.

Nothing in the scanner changed. It already moves a reservation off any machine
somebody works, cleaned first, and refuses only when there is no other machine,
which is the last-machine case written into the owner's manual. Checked in the
sandbox with the Evo 29084 made unfinished: the switch refused, the setting
unlocked it, the card read "5 free (2 tested, 3 untested)" and the runner's
preview chose a tested machine ahead of the untested ones.

Also found the same night: of the last 88 eBay listings, 44 were copies made
outside the app, doubling the relister's auctions and selling six machines with
nothing reserved behind them. Ten of those were turned into relister slots
(ids 22 to 31) so each holds a machine, and four more panes (32 to 35) wait on
this setting.

## 30 Sep 2026 — the site stayed down after the database came back

The Supabase project was paused by mistake around 4pm on 29 Sep. Nothing was
lost: every one of 47 tables had at least as many rows at 07:13 on 30 Sep as the
2:37pm backup the day before. The last writes before the pause were a scan at
3:53pm and a reader push at 4:03pm.

Unpaused at 07:10, answering at 07:13, and every page behind the login still
failed, because `db()` cached the rejected promise from each warm server's first
attempt and replayed it. Fixed by clearing the cached promise when it rejects
and closing the dead pool; a local test against a closed port shows the second
call now makes a new attempt where the old code returned the same failure.
LESSONS.md has the rule.

## 6 Oct 2026 — a truck's Returns view showed the whole warehouse

Owner: *"when you click truck one, you still see the returns from the whole
warehouse... if I click returns, I should only see items that got returned that
were from truck one."* With a truck picked in the shipment filter, the Returns
tile's count and every returns figure under it (summary, money, scrapped list,
ledger) ignored the filter, though the stage tiles above them honoured it. One
helper, `onTruck()` in `return-refs.ts`, now narrows each of those queries to
units whose batch is tagged to the truck, and it adds nothing when no truck is
picked, so the unfiltered view is unchanged (317 returns before and after).
Truck 1 now reads 7 returns, 4 on the bench. Only a return scanned back on its
own sticker keeps its truck; a returns batch is new stock and belongs to none.

## 6 Oct 2026 — a machine sold to a client counted as still on the truck

The truck page counted only `FULFILLED` as sold, so a machine moved to a client
(`BUYER`) fell through to "still here" and was projected at its Amazon price.
Truck 1 had 418 of them on VIP orders, the travel mugs among them. Owner: *"Those
mugs came from truck one... make that clear."* `BUYER` now counts as sold and is
never projected, and its earned figure is the price on that client's sale
(averaged over the client's sales of the model from the building; a consignment
line at $0 earns $0 until the settlement). Truck 1 moved from 203 sold / 674
still here / $15,446 earned / $27,045 projected to 621 / 256 / $22,346 / $25,357.

Same day, data: the 73 travel mugs (72 tagged to Truck 1 plus one relabelled on
4 Sep, now tagged to it too) were moved to VIPLiquidations on VIP ORDER #15,
where they had gone out inside a typed 476-mug line. The order now carries a
137069 stock line of 73 and the typed line 403, still 476. Backups in
`deletions/2026-10-06-travel-mugs-to-vip-order-15.json` and
`2026-10-06-travel-mug-73-to-truck-1.json`.

## 6 Oct 2026 — a truck's costs come back as lines, and a Shipped tab prices what left

Owner: *"the whole what it cost on the side of the truck doesn't make any sense...
there was an option before to add shipping."* On 3 Aug the cost sheet was cut to
one price boxed into the headline's corner, on the reasoning that a truck is
bought for one number. It is bought for one number plus freight and duty, and
the box could not be edited once saved. **What it cost** is its own section again:
named lines, each an ordinary expense tagged to the truck with its paperwork
uploaded straight to storage as before, removable while the truck is open.

**Shipped tab (v98).** *"There should be an option to click shipped... see all
items that we shipped... set the prices right there... a final number of
profit."* Every model that left the truck with a price box; empty uses what the
app knows. Prices live in `shipment_prices` and supersede rather than overwrite.
`truckMoney()` is the single reader, so the truck list, the Overview standing and
the Shipped total cannot disagree. Its three reads run one after another, never
in parallel, and the counts and prices no longer sit inside the Amazon query, so
a typed price counts even where Amazon's data is missing (the sandbox).

**Kiosk.** *"Make it that it saves the mode that you last used."* The station's
comment said it remembered its mode and truck across a print; nothing did. It
now saves both to localStorage and restores them on arrival, ignoring a mode or
truck the station no longer holds. Checked in the sandbox: Truck stock, reload,
still Truck stock on the same truck.

Data, same session: batch 5966 (two ECAM35020W) re-booked untested, as Jason
meant; batch 5844 (two EC9555M from 5 Oct) tagged to Shipment 2. Backups in
`deletions/2026-10-06-dinamicas-untested-and-operas-to-truck-2.json`.

## 6 Oct 2026, later — the Shipped tab is a calculator

Owner: *"instead of clicking save prices, it should just plus all the items and
say how many items, how much we paid, how much we got. It's just a calculator and
it should save the number on the truck."* `ShippedCalculator` recomputes every row,
the totals and the headline (got less paid) on each keystroke, and each box saves
itself through `setShipmentPriceAction` 700ms after typing stops or when it loses
focus. The bulk form action is gone. The saved prices still reach the truck list
and the Overview standing through `truckMoney()`.

Data, same session: VIP ORDER #15's typed line of 403 travel mugs came off Truck 1
(owner, several times). Booked as the batch they would have been, `Shipment 1 —
Nespresso Travel Mug x403`, dated to the truck's arrival on 5 Aug, sold on the
order's stock line, which goes 73 to 476; the typed line is retired (exported to
`deletions/2026-10-06-travel-mugs-403-onto-truck-1.json`). The arrival rows are
bookkeeping, because nobody QR-coded them, so no one is credited.

## 6 Oct 2026 — inventory export, a tab per condition; Fanatics brown boxes removed

Owner: *"a button next to the All brands dropdown that exports my entire
inventory... separated by condition."* `/api/inventory-export` builds an .xlsx from
`inventoryCounts`, the same rows the Stock page draws, so the file cannot disagree
with the screen: a summary tab, then Unprocessed, Tested, Cleaned and New in box.
It follows the page's brand and truck filters. The building comes from the
signed-in user's view, never the query string, as the consignment export does.
Checked in the sandbox: 22 units and $2,200 on the page, the same in the file.

Data: all 1,100 FAN (Fanatics Brown Box) units in Groveland, booked 21 Sep and
never scanned since, voided. *"They are not in that warehouse anymore."* Whole
rows in `deletions/2026-10-06-fanatics-brown-box-1100-voided.json`.

<!-- BEGIN:nextjs-agent-rules -->
# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` before writing any code. Heed deprecation notices.
<!-- END:nextjs-agent-rules -->

# Two warehouses: same features, separate data

Groveland and New York run **the same software**. Neither has a feature the other
lacks, and neither ever sees the other's machines, staff, clients, trucks or
money.

That is the whole rule. Before adding anything, read **`BUILDING_FEATURES.md`** —
it is the checklist — and run the audit before shipping:

```
npm run scope:check
```

It lists every query that reads a building's data and whether it says which
building. Anything unaccounted for is a screen that will show one warehouse the
other one's stock.

**Never build a New York copy of a screen, a table or a state machine.** The
answer is always a column and a filter. Two of anything that holds a count is two
counts that will disagree.

# Never call a page done without opening it

Verifying the numbers proves the numbers. It says nothing about whether the page
renders. On 17 Aug a dashboard shipped with every figure checked against the
database and then would not load at all — eleven queries wanting a connection
pool of five, each holding what the others needed.

**Load the page. Every time.** A wrong number is a bug; a page that never opens
is an outage, and they have different causes.

Related, and the reason that one happened: **do not nest `Promise.all` across the
connection pool.** Concurrency inside a function is invisible to a caller who
wraps it in more concurrency.

# Read KNOWN_ISSUES.md before wondering why

Everything currently wrong, unfinished, or waiting to bite — with what would set
it off. **Including the things deliberately not fixed**, and why, so nobody
"fixes" something that was left alone on purpose.

Two of those are load-bearing: the scanner's "Already done" refusals are NOT lost
work (investigated, the theory was wrong, the data did not support it), and
`every_days` doing nothing is harmless on every current listing.

When something is fixed, delete its row. A list of things that are no longer true
is worse than no list.

# Read LESSONS.md first

`LESSONS.md` records every mistake that has shipped or nearly shipped on this
project, and the rule each one bought. Read it before writing anything that
touches money, dates, or the scanner. It is short, and every entry is there
because the same mistake was made once already.

# Data is added, never replaced

When something new is learned about a record that already exists — which order a
serial was sold against, what it really sold for, that an earlier inference was
wrong — that knowledge is **added alongside** the existing data. It never
overwrites it.

An overwrite destroys the only copy of what was true before. A row beside it
keeps both, and lets a correction be compared against the original instead of
silently replacing it.

- Prefer a **new table** that links to the existing row over new columns on it.
  The serial-to-order pairing lives in `unit_order_link`, not on `units` — which
  also keeps the scanner's own table untouched.
- Carry a **confidence marker** when the data is inferred (`inferred` vs
  `confirmed`) so code can choose to trust only what is certain.
- A correction **supersedes**; it does not overwrite. A return that proves a
  pairing wrong upgrades the link, and the guess stays visible.
- Retiring anything means **exporting it to a named file first**, never dropping
  it.

# One serial is one machine — read SERIALS_AND_STOCK.md

Six hundred serials means six hundred machines. Always. **No commitment — a
client sale, an eBay reservation — ever changes that count; it only changes which
serial it points at.**

When a machine is scanned and the records say it was sold or reserved, the
commitment moves to another identical machine and the worker carries on. The
count is asserted before and after, and the scan rolls back if it moved.

`SERIALS_AND_STOCK.md` is the whole rule, in plain English, including what must
respect a reservation and why reserved never means "condition changed".

# What a serial number is for

**Serials matter inside the building. They stop mattering the moment a machine
ships.**

Stated by the owner, 13 Aug 2026, and it settles a class of question that kept
coming up:

> "Serial numbers don't really matter outside our warehouse. When they come in
> and go out doesn't really matter. What matters is that when we have the
> machine, we can track exactly where it started, where it ended, and whether
> it's tested or not."

So a serial answers **provenance and process**: which shipment it arrived on,
who tested it, who cleaned it, what it was scrapped for, where it is now. Those
are the questions only we can answer and only about machines we are holding.

A serial is **not** an identity other systems are expected to share. It does not
need to survive a sale, match an eBay order, or come back attached to a return.

What this rules out, in practice:

- inferring which machine a packer picked, so an order can be linked to a serial
- reconstructing which serial a return was, from the order it came back on
- any feature whose correctness depends on a guess about a machine that has left

What it asks for instead: count what is here, and record what happened to it
while it was here. A return is a machine *arriving*, so it is booked in as a
machine of the right model and gets a fresh sticker — the same as any intake.

**This is expected to change.** The owner has said as much: *"we're going to
change some things."* When it does, this section is the thing to revisit first,
because several deliberate omissions hang off it.

# Never build for one row. Build the parameter.

Owner, 10 Sep 2026, and it is the standing rule for everything after it:

> "Whatever you add — if you ever add a feature, like I want to give you the
> bill of lading and invoices for two shipments — I don't want you to add that
> specific line into that deal. I want that to be a parameter for every single
> deal in the future. I'm building software over here. I'm not building a
> one-time-use bullshit."

A request always arrives as one case. *This* deal needs freight documents;
*this* invoice has a line that never became stock; *this* pallet needs a
manifest. The case is the occasion for the feature, never its scope.

So the test, before writing anything:

- **Could the next deal, invoice, client or shipment use this without a code
  change?** If the answer needs a new column, a new branch or a new row in a
  lookup, the feature was built for one row.
- **Does any identifier of the requesting case appear in the code?** A deal id,
  an order number, a supplier name, a count of two shipments. If so it belongs
  in the data, not the source.
- **Is the shape of the thing being taught to the software, or the instance?**
  "A cost can carry several documents" is a shape. "The FANATICS freight has an
  invoice and a BOL" is an instance of it.

What this rules out in practice: a column that only one deal will ever fill, a
special case keyed on a name, a screen that reads correctly for the deal in
front of you and wrongly for the next one, and any figure typed into the source
because it was easier than deriving it.

What it asks for instead: the general form, and the specific case entered as
data through the same door everybody else will use.

The one-off is also usually the slower path. Two shipments hardcoded is two
shipments; a cost that carries documents is every shipment anybody files from
now on, and it took the same afternoon.

# A new feature is almost always a lens on an old one

Before building anything that looks new, work out which existing thing it is a
view of — and **say so, and get it confirmed, before writing code**.

Nearly every feature here turned out to be one:

- A **returns batch** is not a returns system. It is an intake batch whose units
  carry `returned_at`, walking the ordinary flow.
- The **returns page** is not a page. It is a lens on Inventory.
- A **shipment** is not a second warehouse. It is the machines already in
  inventory that carry its tag, read a different way.
- A **shipment's invoice** is not a shipment invoice. It is an ordinary expense
  with a `shipment_id`, and it counts on the Finance page like any other. The
  truck page is a *viewer* for it.

The test: **if the same fact can be reached from two screens, it must be one
row.** Not two rows kept in step — one row, read twice. Two rows always drift,
and the day they disagree nobody can say which is right.

What this rules out, in practice:

- a second table for money that Finance already holds
- a "returns" copy of a unit
- a per-shipment stock count that could differ from the inventory count
- any figure that is stored when it could be derived

What it asks for instead: a nullable foreign key, or a `WHERE` clause. If the
new thing needs a whole table of its own, that is the moment to stop and ask
whether it is really new — say what you think it is a lens on, and wait.

# A scan row is either work or a note. Never let a note count as work.

Every screen that credits a person, counts a stage, times a step or pays anyone
reads two fields: `accepted` and `to_state`. The swap paths — a client sale
moving to another machine, an eBay reservation moving — write rows with both,
because a note about bookkeeping and a job somebody did were the same shape.

On 18 Aug that put a cleaner on the technicians leaderboard having repaired
nothing, and credited $2,601 of value to people for work they never did. **It was
then fixed on one page and left broken on another**, because the fix was applied
query by query from memory.

So it is not a matter of remembering:

- `scans.bookkeeping = 1` marks a note. `logScan(..., bookkeeping = true)` sets it.
- **Every query counting work must say `bookkeeping = 0`.**
- **`npm run check:work` fails the build if one does not.** It runs in `prebuild`,
  so a query that counts a note cannot reach production.
- Reading one machine's own history is the honest exception — there the notes are
  the point. Mark it `work-ok: <reason>`, the same way cross-building queries are
  marked `scope-ok:`.

`npm run audit` also asserts, against production, that every accepted scan
actually moved a machine and that nobody is credited at a station they do not
hold. A worker's stations are `employees.stations` — the plural. `station` is only
their default, and reading it instead called 466 legitimate scans a violation.

# No em-dash asides in anything a user reads

The habit: write a complete sentence, add a dash, then tack on a reassurance, a
correction, or a "not this, but that".

> The AI service is busy right now — that is on their side, not yours.
> Stock is what is free — in the building and not already on an auction.
> It reads only — never changes anything.

The owner asked for this to stop and was right to. The clause after the dash is
almost always either something he already knows, or a defence of the sentence
before it. It reads as nervous, and on a warehouse screen it is noise between
somebody and the number they came for.

**In UI copy, error messages, button labels and empty states: one plain
sentence.** If the extra clause matters, make it its own sentence. If it does
not, delete it.

> The AI service is busy. Try again in a few seconds.

This is about what users read. Code comments explain reasoning to whoever edits
the line next, and a dash there is fine.

# Florida and New York stay separate, on every screen

Groveland refurbishes and sells. New York holds finished stock and ships. They
share one database and one codebase, and the only thing keeping them apart is
that **every query names its building**.

The rule is not "filter by warehouse where it matters". It is:

- **A page reads `currentWarehouse(me)` and passes that id down.** A page that
  never asks which building it is showing will show Groveland's, because
  Groveland is warehouse 1 and every default lands there.
- **Never rely on a default parameter.** `sellableByModel(state)` and
  `reservedUnits()` default to Groveland. A default that happens to be right is
  indistinguishable from a bug until the day it is wrong. Pass the id.
- **A capability that belongs to one building is written down once**, in
  `warehouse.ts`, and both the screen and the runner import it. eBay is
  `EBAY_WAREHOUSE_ID` / `sellsOnEbay()`. Pinning it inside the runner alone is
  what let `/admin/ebay` draw Groveland's reserved machines under a New York
  header on 19 Aug 2026.
- **Hiding a page is not a guard.** If the page refuses, its server actions
  refuse too. A stale tab, a form post or a back button reaches the action with
  no page involved.
- **The combined view is read-only, and it is warehouse `0`.** A read page does
  `const scope = whView.all ? 0 : here.id` and passes `scope` to every query.
  Scoped queries filter with `warehouse_id = COALESCE(NULLIF(?,0), warehouse_id)`,
  so `0` compares the column to itself and matches every row. One token per
  query, the same parameter count, and no function needs to know which case it
  is in.
- **`here` is still the real building, and writes use it.** Anything that
  creates or moves stock uses `currentWarehouse`, never `scope`: "which building
  did this batch arrive at" has no answer across two of them. Intake, kiosks,
  the eBay relister and every server action stay single-building.
- **A new read query must be all-aware.** If it filters `warehouse_id = ?` it
  will return nothing on the combined view. Use the COALESCE form.
- **`scripts/scope-audit.js` must stay at zero unreviewed.** Anything it cannot
  prove is scoped needs a `scope-ok:` note saying why.

The failure is always the same shape and it is never loud: nothing is stored
wrong, a screen simply answers a question about the wrong building.

# The phone must never scroll sideways

The floor uses this on a phone. A page that is wider than the screen slides
right, and because the header is stuck to the top rather than to the left, the
navigation goes off the edge with it. The tabs are then unreachable — not
because of anything on that screen, but because of a wide table further down.

So the rule is about the document, not about any one page:

- **Nothing may be wider than the viewport.** `html, body { overflow-x: hidden }`
  under `767px` enforces it. If a component needs more width, it scrolls
  *itself*.
- **Tables scroll themselves on mobile.** `main table` becomes its own scrolling
  box under `767px`. Do not wrap tables by hand for this — the global rule
  already covers every table, including ones not written yet.
- **The header's only job on a phone is navigation.** The tab row wraps onto its
  own full-width line below `sm:`; the warehouse switch, role badge and account
  menu share the line above it. Anything new added to the header goes in the top
  row, never alongside the tabs.
- **Labels shorten, controls do not disappear.** The warehouse switch reads
  "FL"/"NY" on a phone and "Florida"/"New York" from `sm:` up. Hiding a control
  on mobile means the floor cannot do the thing at all.

Check a change at 375px before calling it done.

# Read GUARDRAILS.md before removing anything

Every rule that refuses something — roles, station gating, protected models,
single-use return labels, the indexes that stop double counting — is listed in
`GUARDRAILS.md` with what it refuses and why. A guardrail does not fail loudly
when it is removed; it fails the first time somebody makes the mistake it was
there to catch.

If you add one, add a row. If you remove one, say so there and say why.

# Never change scanner or data logic without explicit permission

This app runs a live warehouse. The scanner is its operational heart: if it
breaks, the business stops until it is fixed. Data corruption is usually
invisible until much later, and often unrecoverable.

**Change freely, no permission needed** — anything presentational: layout,
styling, copy, labels, chart appearance, page structure, and read-only queries
that only affect what is displayed.

**Ask first and wait for an explicit yes** before touching:

- `src/lib/scan.ts` — the scan state machine, station gating, disposition
  routing, `bulkMoveToBuyer`, `createUnits`
- `src/lib/db.ts` — schema, `SCHEMA_VERSION`, migrations, table definitions
- any `INSERT` / `UPDATE` / `DELETE`, any server action that mutates
- any edit to production data
- anything that changes what a scan *does* rather than how it *looks*

If a task mixes the two, do the visual part and ask about the logic part.

# Back up before every write, every time

**Every iteration that touches data backs it up first — to a named file, before
the first `UPDATE`.** Not at the end of the session, not only when it feels
risky. A backup taken afterwards is not a backup; it is a copy of the damage.

The sequence is always the same:

1. **Export the affected rows** to
   `~/UnlimitedAppBackups/deletions/<date>-<what>.json` *before* the transaction
   opens. Save whole rows, never just the columns being changed — the column
   nobody thought to save is the one that turns out to matter.
2. **Write inside a transaction**, with a count check that rolls the whole thing
   back if the number of affected rows is not exactly what was expected.
3. **Verify against the backup, not against expectation.** Re-read the table,
   diff it against the file, and assert that the fields you did *not* mean to
   touch are byte-identical. "Names changed: 0" is a check. "It looked right" is
   not.
4. **Push the backups repo before the session ends** —
   `~/UnlimitedAppBackups/push-backups.sh`, private repo
   `yudatheboss/unlimitedapp-backups`. A backup that exists on one laptop is one
   spilled drink from being no backup.

This applies to catalog edits and model renames exactly as much as to deleting
serials. The catalog is now the source of truth for every selling channel, so a
bad write there reaches further than a bad scan.

When permission is given: back up the affected rows first, make the change
inside a transaction, and verify afterwards. Never seed or test against the
production database — hide `.env.local` so the local SQLite sandbox is used, and
restore it when finished. Scope deletions to exactly the serials named, never
the whole batch. Never annotate corrected records; a fixed row must read exactly
like a normal one.

# Keep the documentation current with every change

Update the docs in the same commit as the change, not in a later sweep. Docs
that lag are worse than no docs — they describe a system that no longer exists
and quietly mislead whoever reads them next.

When a change lands, ask which of these it makes untrue and fix those:

- `SYSTEM_REFERENCE.md` — schema, migrations, invariants, the state-machine
  truth table, routes. Any schema or scan-logic change belongs here.
- `OWNERS_MANUAL.md` — how the business runs day to day: who may do what, what
  the buttons mean, what a rule implies on the floor.
- `HANDOFF.md` — the one-page current state.
- `README.md` — the short summary and account types.
- `BUILD_LOG.md` — the decision and *why*, appended as it happens.
- `ROADMAP.md` — what is planned, what just shipped.

A schema change must bump `SCHEMA_VERSION` and be recorded in the migrations
section. A change to who may scan what must update the truth table. New
terminology must be changed everywhere it appears, not only where it was first
noticed.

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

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

## Every machine has a starting point

A unit is created with a first `scans` row naming where it came from — SHIPMENT,
DELIVERY, EXISTING or RETURNS — so the log is a complete history rather than
starting at the first time somebody moved something. 2,034 existing machines were
backfilled on 4 Aug 2026; none is without one.

A station can be the author of a movement (`scans.kiosk_id`), because a labelling
kiosk is used by whoever walks up to it and naming a person there would be a
guess dressed as a record.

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

## 0. What changed on 3 Aug 2026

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

Top nav: **Dashboard · Inventory · Clients · Team · Finance** (**managers don't
see Finance**). Account menu: **Scans · Settings** (admin) **· Scanner**
(admin/manager) — plus a role badge by the name.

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

Snapshot, 2 Aug 2026 (grows daily — check the DB for live figures):

    catalog        265 products  every one a manufacturer's own code, or a
                                 house code prefixed UA- where the product has
                                 none (snacks, blankets, a tumbler)
    platform_map   254 listings  Amazon ASIN -> our model. Every order line
                                 and 99.1% of returns resolve. eBay joins as
                                 platform='ebay', no schema change needed.
    shipments      a truck        an Inventory tab, admin only. Its cost is
                                 ordinary `expenses` rows carrying shipment_id,
                                 so it counts on Finance and the truck page is a
                                 viewer for the same invoice.
    units          1642          all track='main'. Returns are ordinary stock
                                 carrying returned_at, NOT a separate track.
    scans          995
    unit_order_link 82 live      which Amazon order a machine sold against,
                                 12 superseded and kept
    returns         no table    a return is ordinary stock carrying
                                units.returned_at. Intake batch, kind=returns.
    employees      8             6 carry a wage
    expenses       0             mechanism live, nothing recorded yet
    invoice_files  0             private Supabase bucket, signed URLs only

    amazon schema (Airbyte, read-only, syncs every 6h)
      Orders            14,461      from Aug 2024
      OrderItems        14,490
      ListFinancialEvents  244      ~12.5k shipment events inside
      ListFinancialEventGroups 158  the payouts
      returns report     1,567
      merchant listings    466
      settlement report      0      <- still empty, unresolved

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

Admin at `unlimitedapp.net` → username **`admin`**. Forgot password → link on
login (needs **Resend** connected to actually send). Locked out with email down:
a developer mints a one-time link into `password_resets` — see the manual.
Workers only ever see the scanner. **Change the admin password if you haven't.**

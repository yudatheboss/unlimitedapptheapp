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
- **Finance** (`/admin/finance`) — one page, one ledger:
  Revenue (shipped + clients − returns) − platform fees (Amazon/eBay %, set
  inline) − shipping (per-model averages) − payroll − expenses = profit, each
  deduction backed by a plain table below it (payroll per person with hours ×
  wage visible; expenses with add-form and category bars). All figures share
  one definition — shipped revenue, fees and shipping come from the same query.
  Day-by-day prices are still set on the Processed page (`catalog_prices`).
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
  - *Catalog* — the model master list. Upload via spreadsheet (SheetJS). A blank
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

Snapshot (grows daily — check the DB for live figures):

    catalog       117 products (channel prices Amazon/eBay/Single; per-day timeline)
                                87 machines we refurbish + 30 added 2026-08-02:
                                21 machines we sell but never had (ECP3630 is our
                                highest-volume machine, 661 orders) and 9
                                accessories/goods held for the warehouse merge.
                                18 carry a scrap route: 12 Magnifica -> Sell broken,
                                6 Specialista/Maestro -> Warranty
    platform_map   60 listings  Amazon ASIN -> our model. 84% of orders and 84%
                                of returns. Many ASINs per model is by design:
                                Amazon mints a SKU per condition (ULN=Mint,
                                UVG=Very Good) and keeps duplicate listings.
                                eBay joins as platform='ebay', no schema change.
    unit_order_link 82 live   which Amazon order each machine was sold against.
                     12 superseded (kept -- corrections never destroy the guess).
                     'inferred' = matched on model+grade within 21 days;
                     'confirmed' = a return named the real order.
                     units is NEVER written to by this.
    amazon schema  Airbyte      14,421 orders (from Aug 2024), 14,450 order lines,
                                1,562 returns. Read-only; nothing writes to it.
                                Syncs every 6 hours. The financial ledger LAGS
                                orders (posts at settlement) -- a sale from today
                                legitimately shows no net yet.
                                Settlement report syncs 0 rows -- unresolved.
    employees       8           admin "Yehuda67" · manager "Jason" · workers
                                cleaners: brenda, Iris, Magaly(+fulfiller)
                                testers:  Domingo, jancinto
    buyers          1
    trash reasons   5  (2 active for the technician: Broken beyond repair,
                           For parts; "Extremely dirty" is cleaner-only)
    units         ~900
    scans         ~500
    print runs     ~39
    sources        ~35 batches  (now stamped with creator + optional shipment)

No demo/test data in production; everything built with was deleted after. Wages
are still $0 — set them in Team when ready (they apply retroactively).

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

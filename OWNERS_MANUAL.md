# Owner's Manual — Unlimited Appliances Inventory System

Everything needed to run, access, back up, restore, deploy, and understand this
system with zero prior context. **If anything here disagrees with the code, the
code wins.** Written so that a stranger — or you in a year — can pick it up cold.

Live site: **https://unlimitedapp.net**

---

## 1. What this is, in one paragraph

A web app that tracks every appliance from the truck to the customer. Admin logs
a shipment and enters how many of each model arrived; the system generates a
unique QR sticker per machine. From then on each machine's life is scans:
**Unprocessed → Repaired → Cleaned → Fulfilled** (or → Trash, reason required).
Workers scan on their phones; the scan is the only thing that moves a machine.
The scans table drives everything else — inventory counts, the leaderboard, hours
worked, employee profit, sales, and losses. Nothing is double-entered.

---

## 2. Your data — where it lives and why it's safe

**All dates and times are East Coast.** The server runs in UTC; the app is pinned
to `America/New_York`, so "today" on the dashboard is the warehouse's today, and
a sale at 6pm files under that day rather than the next one.

- **Database:** Supabase (hosted Postgres). Project **unlimited-appliances**,
  org **yudatheboss's Org**, region **us-east-1**.
  Dashboard: https://supabase.com/dashboard/project/aptndtjesdiaezxzeync
  (log in at supabase.com as judalapidus@gmail.com)
- **Every scan is permanent.** Each scan — accepted *and* rejected — writes one
  row with unit serial, model, employee id, millisecond UTC timestamp,
  from-state → to-state, and trash reason. **No code path updates or deletes
  scan rows.** The only deletion path is the demo-data purge, which is hard
  disabled on production (§9).
- **Browse the raw data by hand:** Supabase Dashboard → Table Editor
  (spreadsheet view) or SQL Editor.
- **Capacity:** the free plan includes 500 MB. A scan row is ~150 bytes — room
  for millions of scans. Supabase Pro ($25/mo) adds point-in-time database
  recovery on top of our own backups; worth it once real money depends on it.

### Tables

Current schema version: **70** (stored in `settings.schema_version`; bumped
whenever `migrate()` gains a step — see §6).

| Table | What it holds |
|---|---|
| `employees` | name, email, phone, username, password hash, **role** (admin/partner/manager/worker), station, **stations** (comma list), language, hourly_wage, **per_machine**, active |
| `catalog` | model_number (PK), item_name, **avg_price** and **price_new** — the **client** price for a bulk buyer, the only prices we still set — **upc**, **scrap_route**. The channel prices and `ship_avg` were retired 2026-08-02 and are read by nothing |
| `catalog_prices` | **retired 2026-08-02.** Was the price timeline. Setting a day's price applied it forward *and reached backwards over earlier $0 sales*, restamping what past machines had sold for. 42 rows kept as a record of what was decided; nothing reads them |
| `sources` | batches — name, track, **kind** (shipment/existing/returns), created_at, **created_by** (employee id), **shipment_id** (optional group) |
| `shipments` | optional grouping over batches: id, name, created_by, created_at. Several batches can roll up under one shipment |
| `units` | one row per physical machine: serial (PK), model_number, source_id, track, **state**, **condition** (REFURBISHED/NEW), buyer_id, **sold_price** (what it actually sold for, stamped at fulfilment), untested_at |
| `scans` | **the heart of the system** — one row per scan, accepted *and* rejected, never mutated |
| `print_runs` | every sticker run: batch, model, format, count, first/last serial, who, when (for reprints) |
| `trash_reasons` | the editable reason list |
| `buyers` | **this is the Clients table** — the internal name stayed `buyers` |
| `bulk_moves` | client sales: buyer_id, model, quantity, sale_price, performed_at, performed_by |
| `returns` | returned machines: serial, refund, who tested/cleaned/packed it, returned_at |
| `expenses` | description, category, amount, date, entered_by |
| `password_resets` | one-time reset tokens (hashed), expiry |
| `sessions` | login sessions |
| `settings` | key/value (schema_version, demo seed flag, returns_import_at). The `fee_pct_*` rows survive but are read by nothing |
| `consignment_providers` | who owned the goods (`is_us` marks Unlimited Appliances Corp) |
| `consignment_placements` + `consignment_placement_lines` | deals — what went out to a seller |
| `consignment_reports` + `consignment_report_lines` | settlements — what the seller reported sold |
| `consignment_wires` + `consignment_wire_allocations` | payments — incoming wires, FIFO onto settlements |
| `consignment_files` | PDFs attached to a placement, report, or wire |
| `consignment_skus` | the master model list — the spine both sides link to |
| `consignment_line_sku` | one line of one document, said by a person to be one model, in a stated number of units |

---

## 3. Credentials — where they are

All secrets live in **`.env.local`** in the project folder. It is git-ignored
(`.gitignore` contains `.env*` — verify before ever changing that).

| Variable | What it is |
|---|---|
| `DATABASE_URL` | Postgres connection string (contains the DB password) |
| `SUPABASE_URL` | Project API base URL |
| `SUPABASE_SECRET_KEY` | Server-side key used to write backups to Storage |
| `CRON_SECRET` | Shared secret so only Vercel Cron can trigger the nightly backup |
| `VERCEL_TOKEN` | Deploy token (**expires 2026-08-18** — see §6) |

**Lost `.env.local`?** Everything is recoverable:
- DB password: Supabase → Project Settings → Database → *Reset database
  password*, then rebuild the URL as
  `postgresql://postgres.aptndtjesdiaezxzeync:<PASSWORD>@aws-0-us-east-1.pooler.supabase.com:6543/postgres`
  — always the **Transaction pooler, port 6543** (required for serverless).
- Secret key: Supabase → Project Settings → API Keys → Secret keys.
- `CRON_SECRET`: any random string; update it in `.env.local` *and* Vercel.
- `VERCEL_TOKEN`: vercel.com → Account Settings → Tokens → create new.

**App admin login:** created automatically as `admin` / `admin123` on first boot.
The live account is **Yehuda67**. If you are ever locked out, have a developer
bcrypt-hash a new password and run
`UPDATE employees SET password_hash='...' WHERE username='Yehuda67'` in the
Supabase SQL Editor.

---

## 4. Roles — who sees what

There are **four** account types. Pick one when you add or edit a person on Team.

| Role | Sees | Can change | Scanner |
|---|---|---|---|
| **Admin** | Everything, including all money and finances | Everything | **Verify-only** (reads position, never moves) |
| **Partner** | Everything an admin sees — dashboard, money, inventory, clients, employee performance | **Nothing.** View only | No scanner |
| **Manager** | The whole floor — dashboard, inventory (counts), batches, scanning, QR labels, team roster, **the model list**. **No money or financials of any kind** | Inventory operations: create batches, add units, print QR labels, **add and edit models**. **No financial changes** | **Verify-only** (reads position, never moves) |
| **Worker** | **Only the scanner.** No money, no dashboard, no other employees | Only their own scans | **Moves machines** — this is the production role |

Each signed-in person's role shows as a small **badge next to their name**
(top-right): Admin (amber), Partner (blue), Manager (green).

**The Manager role — the important distinction: no money, ever.** A manager runs
operations but never sees a single dollar figure. Every page that shows money is
gated on `canSeeFinance()` (true only for admin and partner): the Finance and
Consignment tabs are hidden and those routes redirect them out (`requireFinanceView()`); wages, pay,
"value produced," sale prices, inventory value, client revenue, losses in $, and
catalog prices are all removed from their view. They still see the operational
side of each page — unit counts, who did what, what shipped — just no money.
Managers *can* do inventory work (create batches, add units, print labels) via
`requireInventoryWrite()` (admin + manager); financial writes stay admin-only.

**Scanning — only workers move machines.** Admin and manager scanners are
**verify-only and locked**: scanning reads a unit's position and status and moves
nothing. There is no toggle to switch them into a moving mode. This is enforced
in two places: the UI has no move mode for them, and the server rejects any move
from an admin or manager at `/api/scan` (they read via `/api/verify` instead).
If an admin genuinely needs to move a unit, correct it from the data/back end —
the scanner is for looking, not production. Workers are unaffected and move
machines exactly as before.

**How worker lockout is enforced (verified):** logging in as a worker redirects
to `/scan`. Typing `/admin` manually redirects back to `/scan` — every admin page
calls `requireView()`, which admits admins, partners **and managers** (managers
then have money hidden per above). A worker's screen shows: their name, their
station, the camera, a type-in box, trash mode (testers and returns only), recent
scans, and Log out. Nothing else exists for them.

**How partner read-only is enforced:** every server action that writes data calls
`requireAdmin()` (financial/config writes) or `requireInventoryWrite()` (batch
intake, admin + manager). A partner cannot mutate anything even by crafting a
request by hand — hidden buttons are cosmetic; the server guard is the real
protection. Partners also can't reach the scanner.

**Stations** (tester / cleaner / fulfiller / returns) apply **only to workers**.
The station picker disappears for Admin, Partner and Manager.

**Safety net:** the system refuses to demote or deactivate the **last active
admin**, so nobody can lock everyone out.

---

## 5. Backups — three copies, and how to restore

**Turn on the local backups once, then forget them:**

```bash
cp scripts/com.unlimitedapp.backup.plist ~/Library/LaunchAgents/
launchctl load ~/Library/LaunchAgents/com.unlimitedapp.backup.plist
```

Every 4 hours and at login, the whole database is pulled to
`~/UnlimitedAppBackups` on this Mac. Check it with
`launchctl list | grep unlimitedapp`; the log is in that same folder.

Run one by hand: `node scripts/backup-local.js`
To an external drive: `node scripts/backup-local.js /Volumes/YourDrive`

**Why this exists.** The nightly backup below is stored *inside the same Supabase
project as the database*. That protects you from a bad edit; it does not protect
you from losing the project. The local copy does.

**The code has no second home either.** `~/UnlimitedAppBackups/unlimitedapp-code.bundle`
holds the entire history in one file — refresh it after significant work with
`git bundle create ~/UnlimitedAppBackups/unlimitedapp-code.bundle --all`. A
private GitHub repo is the proper fix and would also end the need for the Vercel
deploy token.

**Vercel is on the Hobby plan, which permits one cron per day.** The 4-hourly
local job is where real frequency comes from without paying for Pro.

### The nightly server-side backup

- **Automatic:** `/api/backup` runs **daily at 6pm East Coast** — end of the
  working day, so it captures everything that happened
  (Vercel Cron, see `vercel.json`), dumping every table to a JSON file in the
  **private `backups` bucket** in Supabase Storage. The schedule is written in
  UTC as `0 22 * * *`, which is 6pm while daylight saving is in effect and 5pm
  in winter — Vercel cron has no timezone setting, so it shifts by an hour twice
  a year. It stays after the working day either way. View: Supabase → Storage → backups.
- **Manual backup:** log in as admin and open `https://unlimitedapp.net/api/backup`.
- **List / download:**
  ```bash
  node scripts/download-backup.js                 # list
  node scripts/download-backup.js <filename>      # download
  ```
- **Restore** (tested end to end):
  ```bash
  node scripts/restore-backup.js <backup-file.json>
  ```
  Shows what's in the backup, asks you to type `restore`, then replaces the
  database contents **inside one transaction** — if anything fails, nothing
  changes. Everyone must log in again afterward.

---

## 5b. Where your data actually is

Four copies, three of them off this Mac. Checked 17 Aug 2026.

| Copy | Where | Automatic? |
|---|---|---|
| **The live database** | Supabase, in the cloud | it *is* the data |
| **Nightly full dump** | Supabase Storage, private `backups` bucket, 22:00 every night | **yes** — 30 nights on file |
| **Snapshots with history** | GitHub, private repo `unlimitedapp-backups` | **yes**, every 4 hours from this Mac |
| **The code** | GitHub, private repo `unlimitedapptheapp` | on every change |

**If this Mac died tonight, nothing would be lost.** The database is not on it,
and both GitHub repos are off it.

### The gap that was here until 17 Aug

The Mac took a snapshot every four hours and **never sent it anywhere**. The
copies only reached GitHub when somebody remembered to run the script by hand, so
the off-machine copy was always as old as the last time a person thought of it.
A backup that depends on being remembered is not a backup. The schedule now takes
the snapshot *and* pushes it, and that was verified running end to end.

### The one thing still worth knowing

The nightly dump lives in the **same Supabase account** as the database itself.
It protects you from a bad write, a bad migration, or a table being emptied —
which is what it is for. It does not protect you from losing the Supabase account.
The GitHub backups repo is the copy that survives that, which is why it now runs
on a schedule rather than on somebody's memory.

**Supabase's own point-in-time backups** are a paid-plan feature and have not been
verified from here — that needs the Supabase dashboard. Worth a look, but it is a
fourth net under three that are already working.

---

## 6. Hosting and deployment

- **Vercel account:** judalapidus (team `judalapidus-gmailcoms-projects`),
  project **unlimited-appliances**.
  https://vercel.com/judalapidus-gmailcoms-projects/unlimited-appliances
- **Domain:** unlimitedapp.net, registered at **Dynadot**, nameservers pointed to
  `ns1.vercel-dns.com` / `ns2.vercel-dns.com`. HTTPS is automatic (required for
  phone cameras).
- The four env vars are set in the Vercel project (Production).
- The auto-generated `*.vercel.app` URLs sit behind Vercel's login — the public
  entrance is the custom domain only.

**Redeploy after code changes:**
```bash
npx vercel deploy --prod --token <VERCEL_TOKEN from .env.local>
```
The token expires **2026-08-18**. Better long-term: push the repo to private
GitHub and connect it in Vercel project settings — then every push deploys
itself and no token is ever needed.

**Database migrations run automatically** on first boot after a deploy
(`migrate()` in `src/lib/db.ts`). They are all idempotent and wrapped in
try/catch, so re-running is safe.

---

## 7. Running it locally

```bash
npm install
npm run dev        # http://localhost:3000
```

With `DATABASE_URL` set in `.env.local`, **localhost talks to the live production
database** — be careful. To work safely, comment out `DATABASE_URL`; the app
falls back to a throwaway local SQLite file at `data/app.db` where the Test Lab
is available for practice.

---

## 8. The flow, in detail

### States a machine can be in

| State | Meaning |
|---|---|
| **UNPROCESSED** | In the building, no work done yet |
| **REPAIRED** | Tested, ready to clean |
| **CLEANED** | Ready to sell |
| **FULFILLED** | Packed and shipped to a customer |
| **NEW** | New in box — never tested or cleaned, ready to ship |
| **BUYER** (shown as **CLIENT**) | Sold in bulk to a client |
| **TRASH** | **Pulled from stock**, with a mandatory reason — see below |

**TRASH does not mean "thrown out".** It means the machine came off the resale
line. Where it actually went is one of three piles — **Sell
broken**, **Warranty**, or **Thrown out** — and only the last is a real loss.
See *Pulling a machine from stock*.

The one-way rule: scans only move a machine forward. Scanning out of order is
**rejected with an explicit message** ("This item is already CLEANED. Move it to
the clean section.") and the rejected attempt is **still logged** with who tried
it and when.

### Who moves what

| Station | Takes a machine from → to |
|---|---|
| Tester | Unprocessed → Repaired (or → Trash, reason required) |
| Cleaner | Repaired → Cleaned |
| Fulfiller | Cleaned → Fulfilled |
| Returns | Runs the identical chart on the returns track only |

### Starting stage (for stock already worked)

On the intake screen, **"Where do these machines start?"**:
- **Unprocessed — nothing done yet** ← default, every new truck
- **Already tested** → enters at Repaired, skips testing
- **Already cleaned** → enters at Cleaned, ready to sell

Picking a non-default turns the card amber with a warning. **This is the only
way to skip a step** — there is deliberately no per-model "skips testing"
setting, because that changed scanner behavior invisibly. Anything sitting in
Unprocessed genuinely needs a tester.

Use "Already cleaned" for capsules and new-in-box Aeroccinos. Note that machines
entered this way generate no scans for the skipped steps, so **no worker gets
leaderboard credit for them** — which is correct, but worth knowing before
backfilling hundreds of units.

---

## 9. The money model — important

**Rewritten 2026-08-02.** Everything below used to describe prices we typed in.
Amazon now tells us what it actually paid, per order line, and the typed prices
are gone.

### Where money comes from now

**Amazon sales — from Amazon.** `ListFinancialEvents` carries, for every order
line: the principal the customer paid, the exact commission Amazon kept, and the
exact refund if it came back. Nothing is estimated and nothing is typed. Since 1
May the effective commission is **14.57%**, of which referral commission is
99.7%.

**Client sales — from us.** `bulk_moves.sale_price`, set per move on the Clients
page. Clients are bulk buyers — EDP, wholesale, consignment. They have nothing to
do with Amazon, and no API will ever price them. `catalog.avg_price` and
`price_new` are the defaults that form starts from.

Those are the only two sources. There is no third.

### The two ways of counting, and the slider

Finance has a toggle:

- **What we sold** (accrual) — dated when the customer bought. This is what a
  P&L uses and what GAAP requires. Recent days are complete for sales, but their
  *costs* are still arriving, and the page says what share has settled.
- **What Amazon paid** (cash) — dated when Amazon settled, a median of **12 days**
  after the sale. Final the moment it appears; it never fills in later.

Neither is the true one. A business can be profitable and still miss payroll,
which is exactly why real companies keep both.

### What is still missing from profit

- **What the machines cost to buy.**
- **What they cost to ship.** FedEx labels are bought directly, so Amazon has no
  record. Amazon's own `PostageBilling` covers only the ~45% labelled through
  them. Shipping is **absent rather than wrong**, and the Profit card says so.

### What was removed, and why it mattered

- **Channel prices and the channel switch** — an editable estimate beside a
  measured figure.
- **The platform fee percentage** — Amazon's real commission replaces it exactly.
- **The average shipping cost** — an estimate feeding an estimate.
- **The day-price editor.** The dangerous one. Setting a price for a day applied
  it forward *and reached backwards over any earlier sale left at $0*, restamping
  what past machines had sold for. Typing a number rewrote history.
- **The fulfilment price stamp.** Scanning a machine as shipped used to copy the
  catalogue price onto it. Once `avg_price` became the *client* price, every
  Amazon shipment was being stamped with a bulk-buyer figure it never sold for —
  168 machines, sometimes $100 out. The scan now records that a machine shipped
  and nothing else.

Nothing was deleted from the database. See
`~/UnlimitedAppBackups/retired-code/README.md`.

**Profit = Amazon net + client sales − payroll − expenses**, where Amazon net is
principal less commission less refunds plus the commission Amazon credits back on
those refunds. Every part of it is Amazon's own figure except payroll and
expenses, which are ours.

When you move units to a client you set: **client, model, quantity, price per
unit, and the date**. The price pre-fills from the catalog average and is
editable. The date defaults to today and can be **backdated** to log deals that
already happened — backdated revenue lands in the correct period on the charts.

**Expenses** are categorized (Rent, Utilities, Supplies, Payroll, Shipping,
Equipment, Other). Finance shows revenue vs expenses over time, a category
breakdown, and clicking a category filters the expense list.
**Net = revenue − expenses.**

**Hours worked** = first scan of the day → last scan of the day. There is no
separate time clock; the scans *are* the timesheet. ⚠️ **Anyone who never scans
(e.g. a manager, whose scanner is verify-only) will show zero hours** — see §12.

**Employee value is refurbishing work only.** This is a cleaning/refurbishing
business, so a person's *value produced* is the retail worth of the machines they
**fixed (Repaired) or cleaned (Cleaned)** — nothing else. Shipping a unit
(Fulfilled) or marking one new-in-box (New) moves it forward but adds no
refurbishing value, so neither counts toward what they produced. The same unit
can credit a tester and a cleaner both (value added at each station).

**Employee profit** = (value of what they fixed or cleaned) − (hourly wage ×
hours + per-machine bonus). Their own page and the Team roster's "produced − pay"
column both use this same definition, so the numbers always agree. (Note: the
per-machine *bonus* still counts every forward move a piece-rate worker makes;
only the *value* metric is fix+clean.)

---

## 10. Day-to-day operations

- **Hire:** Team → + Add employee. Pick Worker (then a station), Manager (floor
  ops, no finances), Partner (sees everything, sets prices), or Admin. **Fire:** open them, untick
  Active — their login dies immediately.
- **What got QR coded:** Dashboard → the **QR codes per hour** tile. The
  page opens on "What was labelled": one row per model with how many, what
  state they were labelled into, where they came from, which batch, who did
  it and when. The batch name is a link to that shipment. The by-the-hour,
  by-person and by-source tables are underneath.
- **Payroll week:** Team → **Export this week's hours**, in the dark block at
  the top. It is always there and it is greyed out until the week is over:
  Friday from 4pm, and only once nobody paid by the hour is still on the clock.
  The reason it is greyed prints under it. The week runs Sunday to Friday, and
  Saturday still counts as that week, so a Friday you forgot is fine on
  Saturday morning. Admin and partner only. You get a PDF: every person and
  their hours on the first page, then each person's days and shifts, in and
  out, so any number on page one can be checked against the punches. Hours are
  closed shifts only; a forgotten clock-out from earlier in the week does not
  block the export, it prints as an open day so somebody sees it.
  **Beside each name, what they did that week**: "37 fixed", "143 cleaned ·
  146 shipped". Counted from the scans under the same rule as the dashboard's
  leaderboard, so a machine somebody scrapped is never in their "fixed" and QR
  coding is not credited to anyone. Someone with hours and no scans shows a
  blank there, which is the truth rather than a zero.
- **A return from the other building:** a machine New York shipped can come
  back to the Florida bench, and the other way round. The returns station books
  it in wherever it arrives and it becomes that building's stock. Its history
  says which building it left from.
- **Truck arrives:** Inventory → Intake → name the shipment, enter how many of
  each model, pick the starting stage → **Create shipment & print stickers**.
  One screen, then the sticker sheet.
- **Add to an existing shipment:** open it, enter more quantities; the print page
  shows **only the new batch** (`?since=`), not everything again.
- **New model?** Settings → Catalog — the add form is the first thing on the
  page, already open. Upload a sheet (`model number · item name · avg sale
  price`) or add one by hand. **A price is optional and usually pointless**:
  nearly every machine only ever sells on Amazon, which carries its own price,
  and a client price is set when one actually goes out on a bulk move.
- **Sell in bulk:** Clients → pick client, model, quantity, price per unit, date.
- **Return arrives:** Inventory → Returns → scan or type the serial.
- **Watch the business:** Dashboard. Click any number to drill in; click any
  employee for their scan-by-scan day.

### Sticker prints are logged — recovering a ruined roll

Every sticker run is recorded: when, who, which batch and model, how many, and
the first and last serial it covered. Open a batch (**Inventory → Intake →** the
batch name) and the **Sticker prints** card lists them newest first.

If a roll jams, smears, or the printer eats half of it, hit **Open again** (paper)
or **⬇ .zpl again** (Zebra) on that run. It regenerates the *identical* set —
same machines, same codes. A serial is created once when the machine is entered
and never changes, so a reprint is a true replacement, never a duplicate. Two
stickers with the same code are the same machine; scanning either does the same
thing.

The serial range is also how you check a roll by eye: if the run says
`S3-ECAM46860S-0001 → 0250` and the last sticker in your hand reads 0187, you
know exactly where it stopped.

### Returns take the money back off, and say who passed the machine

Scan a returned machine's serial on **Inventory → Returns**. Three things happen:

1. It goes back into the returns flow to be re-done.
2. **What it sold for comes off your sales** — the customer price it shipped at,
   or its share of the client move. Finance shows *"$1,200 sold − $400 returned"*.
3. The people who **tested, cleaned and packed** that exact machine are recorded.

Finance then shows a **Returns** panel: who handled the machines that came back,
how many they handled in total, and what share came back. Rate, not count — the
busiest cleaner will always have the most returns, and the rate is what tells you
whether someone is actually passing bad machines:

    Carla   cleaner    2 of 4 handled = 50% came back    $400 off
    Tess    technician 2 of 6 handled = 33% came back    $400 off

Only machines that actually left can be returned. Scanning something still in
the building is refused — that used to be accepted and could book the same loss
twice.

### Batches — trucks, existing stock, and returns

Everything enters through **Inventory → Intake** as a *batch*. The **Type** picker
says where it came from and **defaults to "Existing stock"** — the day-to-day case
(warehouse stock being entered); truck shipments arrive every couple of weeks, so
they're the deliberate choice, not the default:

- **Existing stock — already in the building** *(default)*. Machines you already
  have and are only now entering. Set the starting stage to match the work already
  done: tested-and-cleaned stock should start at *Already cleaned*, not
  Unprocessed, or workers get credited for work they never did.
- **Shipment — came in on a truck.** A delivery that just arrived.
- **Returns batch.** Customer returns — a separate flow only returns staff scan.

Shipments and existing stock behave identically once entered — the distinction is
recorded so your paperwork doesn't call a shelf of old stock a delivery.

**Every batch records who created it.** The Batches list shows a **Created by**
column with the person's name and role (e.g. *Yehuda67 · admin*, *Jason · manager*).
Batches logged before this feature are attributed to the admin.

**Shipment grouping.** The New-batch form has an optional **Shipment** picker:
leave it *None*, pick an existing shipment, or type a new one. Several batches can
roll up under a single shipment (e.g. "Shipment 12") so a whole shipment can be
tracked together, while each batch keeps its own unique name. Existing batches
stay ungrouped unless you assign them.

**Opening a batch is view-only.** Click a batch to see a read-only summary — its
shipment, who created it and when, the sticker-print history (with serial
ranges), and the machines in it broken down by state. There is no editing on this
page: to add machines you create/extend a batch from the intake form, and no
"re-select the models" box appears here. Managers can create and extend batches;
partners cannot.

### People who work more than one station

On **Team**, a worker's stations are checkboxes, not a single choice. Tick
*Cleaner* and *Fulfiller / packer* for someone who cleans in the morning and
packs in the afternoon.

When that person opens the scanner they get one question first — **"What are you
doing right now?"** — and **the camera does not open until they answer.** Only
their own stations are offered; there is nothing else on the screen to tap. Once
chosen, a coloured band across the top reads **YOU ARE SCANNING AS Cleaner** for
the whole session, with a **Change** button beside it. Switching stops the
camera and asks again, so it cannot drift without them noticing.

Each station has its own symbol so the mode is readable at a glance across the
room: 🔧 technician · 🧼 cleaner · 📦 packer · ↩️ returns.

**The technician is the one who actually works on machines** — rigorous testing,
stress tests, repairing or replacing parts. The cleaner also plugs every machine
in, which is a test of a kind, which is why cleaners can throw machines out too
(see below).

### Pulling a machine from stock

A machine that can't be sold gets **pulled from stock**. That is not the same as
throwing it out — most expensive machines are worth saving, and the system files
each one automatically.

**Where a pulled machine goes, and who decides.** The worker never picks the
destination. He says the machine is broken; the *model* decides:

| Model | Where it goes | Why |
|---|---|---|
| Any **Magnifica** | **Sell broken** | sold whole to a client who buys broken machines |
| Any **La Specialista / Maestro** | **Sell broken** | same as a Magnifica since 28 Aug 2026. See *Warranty is switched off* below |
| Everything else (Vertuo, cheap stock) | **Thrown out** | genuinely binned |

**Each person's list can be different.** On **Settings ▸ Trash reasons ▸ Who
gets it**, tick the people a reason belongs to. Tick nobody and it falls back to
a whole station, as before. This exists because two technicians are not
interchangeable: one strips machines for the parts pile, while another's scrap
should only ever be thrown out — so they should not see the same options.

**Only the technician can save a machine.** He is the one who tests, so he is the
one who judges. His reason list is deliberately two items:

- **Broken beyond repair** → files itself by model, per the table above

**Cleaners cannot touch the expensive machines at all.** They don't test, so:

- a cleaner scanning an **untested** Magnifica or Specialista to clean it is
  refused — *"must be tested first, leave it for the technician"*
- a cleaner trying to pull one from stock is refused — *"only the technician can
  scrap this"*

Once the technician has tested it, the cleaner cleans it normally. Cheap
machines are unaffected: a cleaner throws out a Vertuo exactly as before, and it
goes straight to **Thrown out**.

Packers never pull machines — by that point it has already passed two people.

**Only genuinely thrown-out machines count as a loss.** Parts, Sell broken and
Warranty are goods you still hold, so they no longer inflate your Losses number.
You can see all four piles on **Inventory ▸ Pulled from stock**, each broken
down by model, so you know exactly what you have to sell.

You change which pile a model routes to on **Catalog ▸ When scrapped**.

---

#### The mechanics of the trash gesture

You **slide the 🗑 handle across** to arm it — the same gesture as unlocking a
phone. Let go early and it springs straight back, so a half-finished swipe is
obviously half-finished and nothing happens. A tap does nothing at all. Turning
it back off is a single tap on Cancel; the friction belongs only on the
dangerous direction.

Once armed you pick a reason and scan the machine, and then **it switches itself
off again — whatever the outcome**. One arming, one scan: if the machine refuses
to be trashed, or the phone loses signal, the mode still turns off rather than
staying live for the next machine. A trash mode left on by accident would
quietly eat the next machine scanned, and that cannot happen.

**Scans that land in the wrong mode explain themselves.** The machine's state
decides what needs to happen next, and the message says it plainly:

- Untested machine scanned by a cleaner → *"Not tested yet. This one needs
  testing first."* with **🔧 Give it to Tester / repair.**
- Cleaned machine scanned while still in Cleaner mode → *"Already CLEANED. This
  one needs shipping."* and, because she also covers packing, a button:
  **📦 Switch to Fulfiller / packer and scan again** — one tap switches her mode
  and ships it.
- A machine that already shipped → *"Already FULFILLED. Nothing more to do with
  this one."* No button, because there is nothing to do.

If the person does *not* cover the station that's needed, there is no button —
just who to hand it to. **Every result names the machine.** The serial appears under the item name on
success as well as on refusals, so on a pallet of identical models you can see
at a glance which one you just moved. If it isn't the machine in your hands, the
camera read a sticker next to it.

Results stay on screen long enough to actually read — about 4 seconds for a
successful scan, 7 for a rejection, and indefinitely for anything the worker
must act on. This costs no speed: the next scan replaces the overlay the instant
it lands, so nobody ever waits for it.

Someone with a single station never sees any of this — their camera opens
straight away, exactly as before.

The choice is checked on the server, not trusted from the phone: asking to scan
as a station you aren't assigned is ignored.

**The leaderboard follows the work, not the job title.** Clean 12 and pack 30 and
you appear under Cleaners with 12 and under Packers with 30.

### A return is counted once, in the month it happened

A sale stays in the month it shipped. When the machine comes back, the refund is
taken off on the day it came back. The two cancel out over time and each month
reads correctly.

This used to be counted twice: returning a $650 machine erased the sale from the
month it shipped *and* subtracted the refund again, so one return cost $1,300 on
the books. If you compare a past month against what you remember, that is why
the older numbers may have looked low.

### Editing a price never changes a past sale of a new-in-box machine

Setting a model's price re-prices past **refurbished** sales of that model, which
is deliberate — it is how you correct a price you set late. It no longer touches
**new-in-box** sales, which were sold at the new price. Ten sealed machines sold
at $95 used to be silently rewritten to the $45 refurbished price.

### Selling to a client — including broken machines

**Clients ▸ Sell to a client** builds one shipment, which may carry many models
at once. You pick the shelf first, because it decides everything below it:

| Shelf | What it holds |
|---|---|
| **Working stock** | finished refurbs and sealed new-in-box machines, split onto separate lines |
| **Sell broken** | machines pulled from stock as *Sell broken* — sold whole, as-is |

Every model with something on that shelf gets a row showing **its model number**
(three Magnifica Evos read identically by name, so the number is how you tell
them apart), how many you have, how many to sell, and the price each. Fill in as
many rows as the pallet holds; a running unit and dollar total sits at the
bottom. Selling deducts from that shelf.

**Refurbished and new-in-box are always separate lines** — they are different
products and sell for different money, so the price fills in from the matching
catalog price. **Broken machines are priced by hand**, because retail means
nothing for a machine that doesn't work; the system deliberately refuses to
pre-fill a number that would be wildly wrong.

**Retired 4 Aug 2026: the "For parts" pile.** There used to be a fourth pile and
a trash reason to send machines to it. It described nothing real — a technician
strips the parts he wants and throws the shell out either way — so the pile was
a distinction nobody acted on. **Where a scrapped machine goes is now decided by
its model alone:** a Magnifica sells for parts, a Specialista or Maestro goes to
the Sell broken pile, everything else is thrown out. The reason a worker gives says
why the machine is dead, and nothing more.

The paragraph below is kept because it explains the old pile, which six machines
still carry in their history:

**The technician's "For parts" pile is not for sale.** Those machines are his to
strip so he can build complete ones, so the shelf isn't offered at all.

Overselling is impossible: ask for ten when four are on the shelf and exactly
four move, and the record says four.

### Selling in bulk does not need you to scan anything — and it fixes itself

**The sale is a number, not a list of machines.** When you sell fifty of a model,
the system takes fifty off that shelf and books the deal. It picks which fifty
serials to tag — the oldest — because nobody scanned the pallet. That pick is a
**guess** about which machines physically went.

**So the guess corrects itself, and nobody on the floor ever sees it happen.**
If one of those machines is still in the building, the next person to scan it
gets their ordinary result — *"CLEANED → FULFILLED"*, or whatever their station
does. Behind that, the machine quietly comes back into stock and another one of
the same model takes its place in the sale.

The worker is told nothing on purpose. Which serial hangs off a client's invoice
is bookkeeping; the person holding the machine is cleaning or packing it and has
nothing to do about it. Making them read a notice — or scan twice — would be
charging the floor for an office problem.

**The correction is in the scan log**, which is where the office reads it: one
row saying the machine is still in stock and which serial took its place, and one
on that serial saying it was sold in this one's place. Over time every mistaken
pick gets corrected this way, and once that model sells out the record is exactly
right.

**Your stock count never moves while this happens.** One machine out of the sale,
one in, at the same instant. Sell fifty of a hundred and fifty remain — always,
whichever serials are tagged. The money, the deal and the count are untouched;
only the question of *which* machine went is being answered.

**The one case where the scanner does speak up:** if there is no other machine of
that model left to take its place, it refuses and says *"put it aside and tell
the office — nothing has been changed."* That is the one situation the floor
genuinely has to act on: the sale was booked for more machines than actually
left, which is a real counting error and cannot be fixed by scanning.

**Returns still price correctly.** A machine that takes another's place inherits
the original sale's date, so if the client sends it back it refunds at the price
of the deal it was standing in for, not today's.

### The admin & manager scanner is Verify only — and locked

When an **admin or manager** opens the scanner, it is **🔍 Verify only** — it
reads a sticker and tells you where that machine is and its status, and **moves
nothing**. Scan a whole pallet to check it; nothing changes. Reach it from the
account menu (top-right) → **Scanner**.

This is now **locked** — there is no toggle to switch into a moving mode, and the
server refuses any move from an admin or manager (they read via `/api/verify`;
`/api/scan` rejects them). Only **workers** move machines. The reasoning: an admin
or manager scanning is looking, not doing production work, and it must be
impossible to nudge a real machine forward by accident. If an admin truly needs to
move a unit, correct it from the data/back end rather than the scanner.

(Earlier there was an admin toggle to switch the scanner into "move" mode; it was
removed so admin/manager can never move a unit from the scanner.)

### Put the scanner on each worker's home screen (do this once per phone)

Open **https://unlimitedapp.net** in the phone's browser, log in, then:

- **iPhone:** Share button → *Add to Home Screen*.
- **Android:** the ⋮ menu → *Install app* / *Add to Home screen*.

This matters for more than convenience. **iPhones only remember camera
permission for an installed app.** Used as a normal Safari tab, iOS asks for the
camera again every visit — there is no setting in the app that can change that.
Installed, it asks once, ever. The camera then opens by itself when the scanner
loads; nobody taps anything.

If someone taps *Don't Allow* by accident: iPhone → Settings → Apps → Safari →
Camera → Allow, then reinstall from the home screen. Android → Chrome → ⋮ →
Settings → Site settings → Camera.

### Pay — hourly, per machine, or both

When you add or edit a worker on **Team** you set two numbers:

- **Hourly wage** — dollars per hour. Hours come from their scans: first scan to
  last scan of each day.
- **Bonus per machine** — dollars for each machine they move forward (test,
  clean or ship counts as one). Leave it 0 for hourly-only people. Set the wage
  to 0 and only the bonus for someone paid purely by the piece.

**Pay reads backwards.** The wage is a single current number, not a history, so
the moment you set someone's pay it values everything they have already done.
Set a wage today and yesterday's shift is costed in immediately — you do not
have to have set it before they worked.

### Team — who is on the clock, and who is not

The Team page is in two parts, because two kinds of people are on it.

**Owners and admins** sit at the top, in their own section. They are not paid by
the hour, so they have no clock and no payroll line. Owner, 4 Sep 2026: *"Isaac
and Yehuda do not have their hours tracked because they are partner and
administrators. We're not part of the team, we're separate."* They are still on
the page, still clickable, still people — they are simply not in the pay run.

**Hours and pay** is everybody else: one row per worker and manager, with their
wage, the hours the fingerprint reader recorded for the chosen dates, and what
those hours come to. The total at the top is the payroll for that window, which
is the number the accountant is after on a Friday.

Anyone on `worker` or `manager` is paid by the hour. Anyone on `admin` or
`partner` is not. Changing somebody's role moves them between the two sections,
and nothing else has to be set.

**Hours also appear on a person's own page.** Open a worker and their hours, pay
and days worked sit in the stats with the rest, above a day-by-day table of when
they clocked in and out. Open an owner or an admin and none of that is there,
because there is nothing to show.

### The reader assigns the PIN, not you

Each person is enrolled on the fingerprint reader itself, where they get a name
and a user id. The app reads both. When the name matches exactly one person on
the roster it links them automatically, and the row then just reads **"✓ on the
reader"** — the number has done its job and does not need to be on screen after
that. Owner, 4 Sep 2026: *"once it's saved we don't need to display it at all
times."*

Only somebody the reader has not matched shows a box to type a PIN into. If a
name is ambiguous — two people who could both be "Beza" — it stays unmatched on
purpose, because paying one person another's hours is the exact mistake this is
built to avoid. **"On the fingerprint reader"** lower down lists everyone the
device holds, with the unmatched in amber, and **"Ask the reader again"** pulls a
fresh list when somebody has just been enrolled.

### What the reader counts, and when to distrust it

The reader records a press. It does not record whether that press was an arrival
or a departure, and it does not need to: the presses in a day are put in order
and taken in twos, so the first is the start and the second is the end. **One
press in the morning and one in the afternoon gives the hours between them**,
lunch included. Somebody who also clocks out for lunch and back in gets four
presses and two spans, with the lunch left out. Both are handled the same way.

A repeat press inside four minutes is ignored, at the reader and again here, so
holding a finger on twice is not a shift.

**A day with an odd number of presses counts as nothing and says so.** Somebody
forgot to clock out, and since the presses carry no labels there is no way to
know which one is missing. The page flags it in amber rather than guessing at a
time, so it can be fixed before payroll rather than found afterwards.

**Team is admins and partners only.** It is wages, hours and payroll owed from
the top down, so it follows the same rule as Finance: a manager runs the floor,
not the books. The tab is not shown to them and the page refuses them if they
reach it another way.

**Who is here, at a glance.** **Here now** at the top of Team is how many of the
team are clocked in this minute. In the table below, anybody currently in has a
**green dot** beside their name, and the **In** column gives the time they
started. The Hours column already carries how long that is, so it is not said
twice.

Admins and partners get the same green dot — they are on the reader like
everybody — but they are not in the "Here now" count, which is about the team.
Their names are links to their own pages, same as anybody else's, so the account
is edited the ordinary way.

**A running shift counts.** Hours and payroll include the time somebody has
already stood today, whether or not they have clocked out yet — an hour worked
is owed. Nothing is guessed about when they will leave; it accrues up to now and
settles when they clock out.

**"Never clocked out" is about past days only**, and those are the ones worth
nothing: a day that has ended with nobody having clocked out of it cannot be
counted, because nobody knows when they left. Today is never in that warning.

**The reader's PIN list is not a section any more.** Each person's PIN is on
their own page. What is left on Team is the part that is an alarm rather than a
list: a punch on a PIN nobody carries means somebody's hours are counting for no
one, and it says so.

**If the top of the page says the reader has been quiet, believe it.** A silent
reader and a week nobody worked produce the same empty timesheet, so the page
says which it is in red. There are two different messages and they send you to
two different places:

- **"has not reached this app in N hours"** — the reader is off. It normally
  calls us every ten seconds, so hours of nothing means the box has lost power
  or lost the network. **Presses taken while it is off are kept on the device
  and upload themselves once it is back**, so nothing is lost by waiting. Go and
  look at the reader itself.
- **"has not sent a punch in N hours. It is still connected"** — the reader is
  talking to us and simply has no attendance to hand over. Check that attendance
  upload is still switched on at the device.

Until 8 Sep 2026 the page printed the second message in both cases, which sent
somebody to check an upload setting on a reader that had been unplugged since
the Sunday evening.

### Checking the hours yourself — the Punch log

**Team → "See every press"**, or `/admin/devices`. Two halves.

The top is worked out: each person, each day, the presses that make it and the
hours they come to. A **struck-through time is a press that was ignored** as a
repeat within four minutes, so you can see why a number is what it is instead of
taking it on trust. Somebody the reader knows but the roster does not shows up
too, tagged, rather than being quietly dropped.

The bottom is the raw traffic, exactly as the reader sent it. The device asks us
every few seconds whether there is anything for it, and those empty requests are
hidden by default — they are almost every row and they bury everything else.
"Include the empty polls" brings them back when the question is whether the
device is talking to us at all.

### Editing what an invoice covers

**Click the invoice in the Invoices column** — the list of what it covers is at
the top of the page that opens, with the controls right there. The same list is
also on the deal page behind **Invoices** in the viewer's header, and on the
invoice's own page.

- **Add a line** — pick the item from your model list, give the quantity, and
  optionally a cost each and a deal. Because you picked the model, the line is
  linked and confirmed straight away: the counter reads 1/1 rather than 0/1, and
  sales match against it immediately.
- **Refunds are not here.** An invoice is what you sent. Money coming back is a
  refund line on the settlement — see the Refunds card there.
- **Deal** — every line has its own deal box. Leave it on *same as invoice* for
  an ordinary line. Set it when one truck carried goods for two agreements: the
  line's own deal wins over the invoice's.
- **Remove** — disappears once something has been matched to that line, because
  the line is then holding a sale in place.

### Adding a line to an invoice by hand

An invoice normally gets its list of goods from the document you upload. When it
has none — or the document missed something — open the invoice and use **Add a
line** under Placed. Give the item, how many, and the SKU and cost each if you
know them.

The line behaves exactly like one that came off a PDF: it shows under Placed, it
appears on the linking screen so you can say which model it is, and what sells
gets matched against it.

**Remove disappears once something has been matched to a line.** At that point
the line is holding a sale in place, and taking it away would change what a deal
is owed without telling anybody.

### Refunding something on a settlement

Open the settlement and use the **Refunds** card at the bottom. Give the product,
the amount that came off, and **which deal it belongs to**. It is subtracted from
that deal's pot before anybody's share is worked out, so every partner carries
their part of it in the same proportion they share the sale.

Getting the deal right is the whole point. A refund entered against no deal is
shown in amber and comes off nobody — it is displayed rather than ignored so it
can be fixed.

Once a settlement has refund lines on it, the single refunds figure for the whole
document is no longer spread across its lines. The lines you typed are the
answer; spreading as well would take the money off twice.

### Taking refunded units off what we provided

That card above is about **money**. This one is about **count**, and they are
separate on purpose.

Open the settlement and use the **Refunded units** card. Pick the model and type
how many came back. Add a line per model, on any settlement, as many times as
there are refunds to record — the dropdown counts down as you go, so the same
units can never be taken twice.

**No money moves.** The refund money was never wired to us; the seller took it
out before paying, and the settlement already states the net. What it fixes is
the count. If we sent 600 and the settlement says 300 sold, the screen says 300
are still sitting out there — but if 50 of those came back defective, they are
not sitting anywhere. They come off the provided side, and the gap stops looking
like half the stock vanished.

Behind it: a negative line on the invoice that supplied that model, oldest first,
spread across several invoices if no single one has enough. It refuses rather
than doing half. **Undo** removes exactly the one line, and puts the units back.

### The employee scan timeline is colour-coded by job

On a person's page, the scan timeline plots one dot per machine, **coloured by the
job**: tested (blue), cleaned (green), new-in-box (violet), shipped (amber),
trashed (red). The legend doubles as a tally ("Cleaned 12 · Shipped 5") so you
read at a glance what someone actually did that day.

### Inventory value on hand

The Inventory (Stock) page shows the **dollar value of everything still in the
building** — a headline "Inventory value on hand," a value under each stage tile
(Unprocessed / Repaired / Cleaned / New), and a Value column per model
(in-stock × price). **Managers see the unit counts but not these dollar values.**

### Where you see it — Finance is one ledger + one graph

Finance is a **single page that reads top to bottom**: money in at the top, every
cost subtracted in order, profit at the bottom. Every deduction line is backed by
a plain table lower down, so any number can be traced to how it was made, and all
figures come from one set of definitions — nothing is computed two ways.

- **Sold · Amazon's cut · Refunded · Fees credited back · Amazon net** — five
  figures from Amazon's ledger, each one clickable. Opening it gives the plain
  meaning, a day-by-day graph, the models that matter to that line, and the
  actual ledger entries underneath.
- **Accrual / cash slider**, top right. See §9.
- **Profit** — Amazon net + client sales − payroll − expenses.
- **Paid into the bank** — what Amazon actually transferred, and what it is still
  holding.
- **Payroll** — every worker's hours, machines and pay, derived from scans.
- **Expenses** — entered here, with the invoice attached to the same record.

One **graph** sits on the page with **view toggles** so you can switch what it
plots over time (e.g. profit bars with a running-total line) instead of separate
tab-charts. Platform fee percentages are set inline on this page.

**Managers and workers never see this page** — it's admin/partner only, and the
Finance tab is hidden for managers (§4).

### Forgotten passwords

- **A worker forgets theirs:** any admin sets a new one from **Team** → the
  employee → *Set new password*. Fastest route, and most workers have no email
  on file anyway.
- **You forget yours:** *Forgot your password?* on the login screen. Enter your
  username or email and a link arrives at the address on your account. It works
  **once** and expires in **one hour**, and using it signs you out everywhere
  else. Requires `RESEND_API_KEY` to be set (§3).

### Refurbished vs new — two separate tracks

Everything through this building is **refurbished** — that is the default and it
is already selected. You never have to think about it.

**Refurbished.** Cleaning is the step every machine must pass; repair is a
detour for the ones that need it. A coffee mug goes straight to a cleaner, who
plugs it in, looks it over and cleans it — the technician never touches it. A
machine with a broken pump goes to the technician first, then the cleaner. Both
leave through the packer.

    a mug             Unprocessed → Cleaned → Fulfilled
    a broken machine  Unprocessed → Repaired → Cleaned → Fulfilled

The technician is not a gate. Nothing waits on them unless it needs work.

**New in box** runs its own two steps: **Unprocessed → New → Fulfilled.** New
stock is never repaired and never cleaned, so:

- Picking *New in box* at intake **greys out the starting-stage choice** —
  "already tested" and "already cleaned" mean nothing for a sealed box, so the
  system doesn't offer them. New stock always starts Unprocessed.
- The tester scans it once to check it in; it becomes **New**. The packer ships
  it from there. A cleaner who scans it is told *"it's new in box — it doesn't
  get cleaned. Send it to shipping."*
- Inventory counts **New in box** as its own number, never mixed into
  Unprocessed, Repaired or Cleaned.
- Checking new stock in still counts as work — it shows on the dashboard as
  *New checked in* and feeds the tester's pace and leaderboard.

When a batch genuinely arrives new in the box, pick **New in box** on the intake
screen, right under the starting-stage choice. It applies to that batch. Those
machines then:

- print **NEW** on their stickers, so nobody mixes them into refurbished stock;
- show as a separate line in Inventory (e.g. *Aeroccino 3 — NEW*), so you can
  see at a glance how much new stock you hold;
- say **NEW IN BOX** when scanned in verify mode;
- sell at the **New price** if the catalog has one for that product.

**Prices.** Each product has a *Refurbished price* (the normal one) and an
optional *New price*. Leave the New price blank and new units are simply worth
the normal price — which is right for most things. Fill it in only where being
new genuinely changes what you get, like the Aeroccinos. Set both on the Catalog
tab.

There is no separate "used" option. Everything you take in and work on is
refurbished; only stock sold in its original box is new.

### The three averages on the dashboard

**Average time to repair · to clean · to ship** are *pace* — the average gap
between one unit and the next at that station. If someone ships fifteen machines
in a shift, "time to ship" is the average time between those fifteen shipments.
Lower is faster.

Two rules keep the number honest:

- Gaps are measured **within one person's own day**. Two people working at once
  don't make each other look quick, and last night's last scan is not counted as
  this morning's gap.
- A gap longer than **an hour** is a break, not work, and is left out — otherwise
  one lunch would swamp the whole average.

Each card shows how many gaps went into it, so you can see whether the number is
based on real volume or two scans.

### What things sold for — you no longer set it

**Removed 2026-08-02.** There used to be a screen here where you typed a price
against a day, and it applied from that day forward. It also reached *backwards*
over any earlier sale still sitting at $0, restamping what those machines had
sold for. It made sense when nothing else knew the price.

Amazon now knows. Every order line carries the exact principal the customer paid,
the exact commission Amazon kept, and the exact refund if it came back — on
**Finance**, with each figure openable down to the ledger entries beneath it. You
never price an Amazon sale, because Amazon already did.

The only price you still set is for a **client** — a bulk buyer, on the Clients
page, per shipment. Those are deals you negotiate and no API will ever know them.

### Updating the catalogue — re-uploading the master list

**Only the model number column is required.** Item name is optional — upload the
entire list with nothing else, take machines in, and print stickers the same day.
A price column is no longer read at all: Amazon prices its own sales, and client
prices are set per model on the Catalog tab. The rest can be filled in whenever,
by re-uploading or by editing a model on the Catalog tab.

### Settings is a page now, not a redirect

Clicking **Settings** used to drop you straight into the Catalog with no way to
see what else was in there, and Stations could only be reached through a link
buried on the Team page.

Settings now opens on a list of what it holds, and the menu across the top
carries the same list on every page inside it:

| | |
|---|---|
| **Catalog** | Every model — model numbers, item names, barcodes, scrap routing |
| **Trash reasons** | What a worker may give as a reason for scrapping, and who is offered which |
| **Stations** | The labelling kiosks: what each may do, and its sign-in |
| **Test Lab** | Practice data. Never appears on production |

**Stations is admin-only** and is not shown at all to a manager, because that
page refuses anyone else — a menu entry that bounces you is worse than none.
Clicking it takes you to the same Stations page that lives under **Team**,
heading and all: a station is a team member that is not a person, so it belongs
in both places and is deliberately one page rather than two.

### What the Catalog tab looks like

Three things, in the order you use them:

1. **Add / edit a model** — at the top. Start with the dropdown.
2. **Upload catalog sheet** — for the whole master list at once.
3. **All N models** — folded shut. Open it to browse, or to set what happens to
   a model when it is scrapped.

### Editing a model: use the dropdown

**The dropdown lists every model.** Pick one and its model number, item name and
UPC fill in from what is stored — the button changes to *Save changes*. Leave it
on **+ New model** to add one from scratch.

This is the whole point of it: to change an existing model you used to have to
scroll the table until you found it and then retype its model number by hand,
letter for letter. A typo didn't fail — it quietly created a *second* model.

The dropdown types-to-search. Click it and start typing "vertuo" and it jumps
there; you never scroll three hundred rows.

**One thing to know:** the model number is the model's identity. If you load a
model and then change its model number, you get a *new* model — the old one is
untouched. The form says so on screen when a model is loaded. To genuinely
rename something, change the item name and leave the model number alone.

**There is no longer a banner counting models with no client price.** It was
wrong to ask for: nearly every machine sells on Amazon, which carries its own
price, so a blank client price is the normal state of a catalogue row, not a
fault. It listed every unpriced model by name, which on 257 of them was a wall
of text across the top of the page.

**UPC is optional and purely for you.** Add a `UPC` column (or `barcode`, `EAN`,
`GTIN`) whenever you like — nothing in the system reads it, it is there so you
can look a model up online from what is on the shelf. It shows on the Catalog
tab, in the Inventory stock list and on the day-pricing screen. Blank never wipes
one you already have, so you can add UPCs in one upload and prices in another,
in either order. Stored as text, so leading zeros survive.

**Refurbished vs new is not part of this sheet.** Condition is picked per batch
on the intake screen, right before you print that batch's stickers.

Older sheets sometimes carry one product per condition — *Aeroccino 3 — NEW* as
`AERO3NEW` next to *— USED* as `AERO3USED`. The upload folds those back into a
single product and tells you it did. Split that way, one machine becomes two
products with two prices and two QR codes, which is exactly what the intake
picker exists to avoid.

The master sheet is meant to be uploaded over and over as prices get filled in.
Two rules make that safe:

- **A blank or $0 price means "I don't know it yet."** It never overwrites a
  price already in the system. Fill in what you know, upload, fill in more
  later, upload again. Item names *are* updated, so fixing a spelling in the
  sheet fixes it in the system.
- **Nothing is written until you approve it.** Pick the file and you get a
  summary first — how many models are new, which prices change and from what to
  what, and how many are untouched. Then you press Apply, or Cancel.

**Changing a price never changes a sale that already happened.** Each machine
records what it sold for at the moment it is marked Fulfilled. Correct a price
in the catalog and last month's numbers stay exactly as they were; only future
sales use the new price. Client bulk moves have always worked this way.

### Typing a serial by hand

The serial box does not care how you write it. Scanned or typed, upper or lower
case, with the dashes or without, spaces or underscores in between — all of
these find the same machine:

    S99-LOOSE-0001-AB7X      s99-loose-0001-ab7x
    S99LOOSE0001AB7X         s99 loose 0001 ab7x

A serial that is genuinely wrong still fails, so this is forgiveness about
*formatting*, not about accuracy — but if it is only a character out, the
station names the one you probably meant. Read off a sticker,
`S53-EN127S-0004-3Z6B` easily becomes `0043-Z6B`, because the ear puts the group
boundary in the wrong place. Rather than "not one of our serials", it says
**"Did you mean S53-EN127S-0004-3Z6B?"**. It never picks for you — guessing
between two machines is how the wrong one gets booked in.

**A return with no order against it is not a problem.** If the machine was never
paired to an Amazon order, the return label supplies one: Amazon's returns report
carries the order id against the RMA or tracking number, and the customer sent
that machine back against that order. That is better evidence than the nightly
matcher's date-and-model guess, so the link is recorded as confirmed. The screen
says what it is about to do rather than warning you about what is missing.

### "Sold new" on the returns screen

When a return resolves, a tag in the corner says whether that machine went out
**sold new** or **sold used**. It is read at the moment of lookup, before
anything is graded.

It comes from our own record when the machine still wears our sticker, and from
Amazon's order line when it does not. 1,595 of the 1,610 returns on file resolve.

Nothing about the printed label changes.

### The two boxes on the returns screen

**Return label** — tracking number, order ID or RMA, off the carrier's label.
**Machine serial** — optional, and only if the machine still wears the QR code
we shipped it with.

Fill in either, or both, and press Enter in whichever box you are standing in.

Filling in **both** is worth doing when you can, because the station then checks
them against each other and says so plainly:

- **✓ They match** — the label and the sticker point at the same order.
- **✗ These do not match** — the label is for one order and the machine went out
  on another. Stop and check you have the right box for the machine in your
  hand. Everything downstream inherits this, so it is worth thirty seconds now.

If only the label is given, it works exactly as it always has. If only the serial
is given, the machine is booked back in on the sticker it already has.

### The returns list at the bottom of the screen

It shows **machines that came back**, newest first — both kinds together: the
ones given a fresh label and the ones booked in on the sticker they left with.
Each row names what it was matched to (the order, or the tracking number if
there is no order yet) and where it went (unprocessed, cleaned, trash).

Only rows that had a sheet printed carry a **reprint** link. A machine that came
back on its own sticker has nothing to print, so it has no link — that is not a
fault.

### A return that still has our sticker on it

Sometimes a machine comes back wearing the QR code we shipped it with. **Scan
that sticker instead of printing a new one.** The station recognises it as ours,
says so, and shows the order it was sold against — then the same four condition
buttons put it back into stock. Nothing prints, because it is already labelled.

This matters beyond saving a label. Printing a new one would create a *second*
record for a single physical machine: stock that does not exist, while the
original stayed sold, so the sale never showed as returned. One machine, one
record.

The order does not have to be found — it was linked the day the machine sold.
Holding the machine only proves it, so the link stops being a guess and is
marked confirmed, with the original guess kept beneath it.

If the sticker belongs to a machine that never shipped, the station refuses it:
that is a label scanned off the shelf, not a return.

### Scrapping a return at the kiosk

Choosing **Trash** on a return asks one more question before it does anything:
*why*. Broken beyond repair, extremely dirty — the same options a cleaner has. Nothing is created until one is chosen, so a machine can
never be thrown out with no verdict on it.

The reason matters afterwards, in two places. It appears on the **Returns** page
beside what the *customer* said, and those are deliberately two columns: a box
can arrive marked "defective" and work perfectly, or arrive marked "didn't want
it" and be dead. What they claimed and what the bench found are separate facts.
It also drives the **Losses** page, which can only say what a truck cost you in
scrap if every scrapped machine carries a reason.

Where the machine then goes is decided by its **model**, never by the reason: a
Magnifica sells for parts, a Specialista does the same since 28 Aug 2026,
everything else is thrown out.

The station's name is on all of it. A kiosk is treated as an employee wherever
work is attributed — it shows up in the scan log as **Who**, filterable like any
person, tagged *station*.

### Shipping a machine that was pulled from stock

A machine set aside for the broken-machine buyer, stripped for parts, or held
for a warranty claim **ships like any other**. The packer scans it and gets the
ordinary tick — no warning, no extra step. Pulled off the resale line was never
the same as gone, and those machines sell.

The only one refused is a machine genuinely thrown out. If that sticker scans,
something came out of the bin that should not have.

The record still shows what kind of sale it was — the machine keeps its pile
after shipping — and it stops counting as a loss the moment it leaves.

### The four grades on Existing stock

When you label machines already in the building, say what state they are in:

| | What it means |
|---|---|
| **Unprocessed** | needs testing and cleaning — the normal case |
| **Cleaned** | already worked and ready to ship. It skips testing and cleaning entirely |
| **New in box** | sealed. Skips cleaning; the packer confirms before it ships |
| **Broken** | written off as you label it, never enters stock |

**Cleaned** is there for a shelf of finished machines being labelled after the
fact. Without it they would have to be logged as unprocessed and then scanned
through testing and cleaning to reach the state they were already in — which
credits work nobody did that day and puts finished goods back in the queue.

**Truck stock and Deliveries do not offer Cleaned**, on purpose. A pallet does
not arrive already cleaned, and having the button there would only invite a
mis-tap that puts untested stock straight into the ready-to-ship pile. The same
holds for a delivery: it arrived from outside this morning, so nobody here has
cleaned it.

It is per line: three cleaned and two unprocessed of the same model is two
lines on one sheet. Tap a line's grade chip to change just that line.

### The station remembers where it was

The kiosk opens in the mode it was last used in, and on the same truck. Printing a
sheet and pressing **Back to the station** no longer drops it back to Existing
stock, so a Truck stock run stays a Truck stock run. Pick another mode and that
one is remembered instead.

### Deliveries

**Stock you bought in to resell, that arrived by courier rather than on a truck.**
Machines ordered from a supplier or a retailer and dropped off in boxes.

At the station it works exactly like Existing stock — type the model, say how
many, pick the condition, print the sheet. The only difference is where it is
filed: the batch is named `Delivery — …` and appears under **Deliveries** in the
Batches list instead of under Existing stock, so your paperwork can tell bought-in
stock from a shelf that was always here.

This was always a kind of batch — Intake and the Batches drawers have had it for
months. Until 10 Aug 2026 the kiosk was the only place that could not log one, so
a delivery had to be entered on the admin side by somebody who was not the person
holding the box.

A station only shows it if an admin has ticked **Deliveries** on the kiosk at
Settings → Kiosks. Existing stations are unaffected until you tick it.

### Writing a machine off as you label it

**Existing stock**, **Deliveries** and **Truck stock** all have a third button
beside **Unprocessed** and **New in box**: **Broken**.

Add the models and quantities as usual, tap Broken, and they are labelled and
written off in one motion — they get their QR codes and never enter stock. The
batch is named with **— BROKEN** on the end so nobody mistakes it for sellable
inventory.

**On the truck they still count against the load**, which is the point: a truck
is judged on what turned up, not on what survived, and a pallet with ten dead
machines cost you the same as one with none. That is the number to take back to
the supplier.

**On existing stock** it saves labelling a dead machine into inventory and then
scrapping it at the bench — a shelf clear-out is one batch instead of two jobs
per machine.

Where each one goes is decided by its model, exactly as at the tester's bench —
a broken Magnifica is still worth selling for parts, a Specialista still worth a
the Sell broken pile, everything else is thrown out. The reason recorded is *Broken
beyond repair*.

It is per line, not per batch: mark one line broken on a mixed pallet and only
that line is written off. Tap a line's grade chip to change just that line.

### Verify only is a station

An account has a **role** — admin, partner, manager, worker — and **stations**,
which are the jobs it does at the scanner. **Verify only is one of the
stations**, alongside Technician, Cleaner, Packer and Returns. Tick it on
somebody's account and their scanner reads machines and never moves them.

It used to be what you got by having *no* station, which meant the account could
not say what it was. Now it is a deliberate choice you can see on the record.

An admin who holds Verify only **and** a real station gets a switch between
looking and live scanning. An admin holding only Verify only has nothing to
switch to, which is the point.

An account with no station at all is still verify-only — that has not changed,
so nothing unassigned can move a machine by accident.

### Stations are team members

A station — the labelling PC — is listed under **Team → Stations**, beside your
people, because that is what it is: a team member that is not a person. It has a
name, its own login, and a role.

Its **role** is what it may do: returns, existing stock, truck stock. Tick them
on the station's own page and it takes effect immediately, not when the PC is
next restarted.

The list shows **QR coded today** for each station, which is its equivalent of a
person's output. Click the name to open it: what it may do, how much it has
labelled today, this week and all time, every batch it has made with a link back
to the labels, and the controls to change its password or switch it off.

**+ Add station** sits at the foot of the list, exactly where **+ Add employee**
sits on the People tab.

A station never sees money, never appears in payroll, and has no scanner — it
labels machines, it does not move them.

### The print dialog opens by itself

Choose a condition and the sticker sheet opens **and puts the print dialog up
for you**. You only have to confirm it. Tapping a Print button in between
answered no question, and at six thousand machines it is six thousand taps for
nothing.

It waits for the stickers to finish drawing first — printing a moment early
gives a sheet of blank squares — so there is a brief "Preparing…" before the
dialog appears.

**Reprints do not do this.** Opening a sheet from the batch history, or from a
station's page in Team, waits to be asked: those are people looking, not people
printing. The Print button is there when you want it.

### The sticker sheet opens in the same window

It used to open a new tab per batch, so a day of labelling ended with dozens of
them. It now opens in place, and **← Back to the station** brings you back.

**It no longer comes back to where you were.** The station used to write down its
mode, truck and condition before leaving and restore them on return; that was
removed by accident on 5 August, in a commit that meant only to drop the
catalog re-check. Coming back from the sticker sheet now lands on the default
mode and the first truck, so a labelling run re-chooses both on every sheet.
Worth restoring — on a long run it is a tap per batch.

### The station opens on Existing stock

Every page load starts on **Existing stock**, and a station not granted it starts
on the first mode it does hold.

It opened on Returns briefly. The argument was that a return is an interruption
and interruptions deserve the default; in practice labelling is what somebody
sits at this screen all day doing, and making that re-choose on every page load
cost more than it saved. Returns is getting a station of its own, which settles
the question — a single-purpose kiosk has nothing to choose.

### Client paperwork — invoices and consignment agreements

Every client sale produces a document, generated the moment you ship and **stored
from then on**.

**Choose the kind on the sale form before shipping:**

- **Sale** — priced per unit. Prints as an **Invoice**, with Unit and Amount
  columns and a money total.
- **Consignment** — they sell it on and the proceeds are split. Prints as a
  **Sale & Profit-Share Agreement**: quantities only, **no prices** (the price is
  not known yet, which is what consignment means), and the split stated in words.

You also fill in the **order number**, the **document date**, the **split %** on a
consignment, and a **note** that prints on the document.

**An invoice is set in stone when it is generated.** Correcting a client's
address tomorrow does not change an invoice sent yesterday — that copy is a
stored file. **Regenerate** on any sale line replaces the current document; the
one it replaces is archived, never deleted.

**Where the addresses come from:**
- The client's — **Clients → click the client's name**. Address, city, state,
  ZIP, email, phone.
- Yours — **Settings → Company details**. Printed as SUPPLIER on every document.

**Notes:** written *with* the sale, not afterwards. There is no way to add a note
to a sale that has already shipped, because a note added later cannot be dated to
what was agreed and never reaches the paperwork the client holds.

### Attaching a manifest to an order

An order carries two documents now:

- The **invoice** says what was sold and for how much. Generated by the app.
- The **manifest** says which pallet each machine went on. Uploaded by you.

On **Clients**, each order row shows *Invoice →* and then either *Manifest →* if
one is filed or **+ Manifest** if none is. Click **+ Manifest**, pick the PDF,
and it attaches. Owner, 31 Aug 2026: *"the items are already stated on the
invoice, but the manifest will show which pallets have what. I wanted to have
them connected for ease of accounting purposes."*

The file goes straight to storage rather than through the page, so a large scan
does not hit the size ceiling that used to make big uploads fail with no
message.

**Only people who see money see either document.** A manager sees neither, the
same rule the invoice already followed.

**Nothing is destroyed.** Removing a manifest hides the row and leaves the file
in the bucket, so a mistake is always recoverable.

### A manager may edit the model list

Since 31 Aug 2026 a manager adds and edits models. Owner: *"I just need him to be
able to add models because I'm starting to remove myself from the business in a
managerial sense."*

**Where:** the account menu (top right) has **Models**. It opens the catalog with
one tab and nothing else.

**What a manager can do:** add a model, edit a model's number, name or UPC, and
set its **Kind**.

**What a manager cannot do, and why:**

| Refused | Why |
|---|---|
| Set a price | A manager sees no money anywhere in this app. A price field would be a door around that |
| Upload the catalog sheet | It rewrites hundreds of rows at once, prices included |
| Change **When scrapped** | That is not a description of the model. It decides where the scanner sends a machine, so it moves stock on the floor |

**Nobody can delete a model.** Not a manager, not an admin. Nothing in the
application deletes a catalog row and the sheet upload only ever adds or
updates, so there is no delete button to guard. A model that should not be used
any more is edited, not removed, which is what keeps every unit already carrying
that model number readable.

**Rollback.** The whole database is backed up nightly at 22:00 UTC by Vercel
cron, catalog included, to the private `backups` bucket. Prices carry their own
history in `catalog_prices` as well, so a price is never destroyed by being
changed. To roll back: `scripts/download-backup.js` then
`scripts/restore-backup.js`.

### The admin's scanner switches stations

Only the admin. Owner, 1 Sep 2026: *"me as the admin and only the admin should
have the ability in my own scanner to switch between modes. It should by default
be in verify only. It should be able to be switched to any role that I please."*

Open **Scanner** and the panel at the top has two controls, both always on
screen:

- **A verify / live switch**, which starts on **verify**. Verify reads the
  sticker and tells you where the machine is and what state it is in. It moves
  nothing and records nothing, so a whole pallet can be checked safely.
- **Station chips** — tester, cleaner, fulfiller, returns. Tap one to work as
  that station. Flip the switch to live and scans start moving machines.

The admin holds every station on the scanner by virtue of being the admin. It is
**not** written onto his Team record, deliberately: that record is what the Team
page, the leaderboards and the audit read, and it should keep saying what he
actually is rather than being edited to unlock a phone. A station added in
future is available to him the day it exists, with nothing to update.

**No worker's scanner changed.** A worker covering two stations is still asked
which one before the camera opens, and cannot switch to a station they were not
given. The server checks the station again on every scan, so a phone claiming
one it was not given is refused there too.

### A truck: what it cost, and what it made

Inventory → **Shipments** → click the truck. The page has two tabs.

**Overview** is where the truck stands, and under it **What it cost**: one line
per cost, each with what it was for (the load, shipping, duty), the amount and
its invoice or bill of lading as a PDF or photo. Add as many lines as the truck
has; **Remove** takes a line off the truck without deleting the expense, which
stays on Finance. A closed truck shows its costs but cannot change them; reopen
it at the bottom of the page first.

**Shipped** lists every model that has left the truck, to Amazon customers or to
a client, with a **price box** beside each. It is a calculator: type what one
machine sold for and every figure moves as you type, the row total, the number of
items shipped, what we got, what we paid and, in large at the top, what the truck
has made (got less paid). There is no Save button: each box saves itself a moment
after you stop typing, and says **Saved** under it. An empty box uses what the app
already knows (the Amazon order price, or the client's sale price), shown in grey
in the box. Machines still in the building are not counted until they leave.
Prices can be typed on a closed truck. Changing a price keeps the old one on record.

A machine sold to a client counts as sold on its truck. Until 6 Oct 2026 it
counted as still here, so Truck 1's VIP pallets read as unsold stock.

### A truck's returns

Pick a truck in the shipment filter and the **Returns** tile counts only that
truck's returns: machines that came off it, were sold, and came back on their
own sticker. Every tile and list in the Returns view narrows with it, ledger
included. A return booked in through a returns batch gets a fresh sticker and
belongs to no truck, so it only shows under All shipments.

### Exporting the inventory

**Export**, beside the brand dropdown on Stock, downloads the inventory as a
spreadsheet. The first tab has every model with its counts side by side
(Unprocessed, Tested, Cleaned, New in box, total, price, value); then there is one
tab per condition, biggest pile first, each with a total. It follows whatever the
page is showing: the building or both, and the brand or truck if one is picked.
With none picked it is everything in the building.

### Filtering by brand

Inventory has a **brand** dropdown, top right, beside the shipment filter. Pick
one and the whole page narrows to it: the stage tiles, the bar chart, the value,
the model table. Only brands with something on the shelf are offered, each with
its unit count beside it, so the menu never contains a dead end.

This is what answers "what DJI have we got" — 128 units across 21 models as at
1 Sep 2026 — without a DJI tab. A brand tab would be the Inventory page with a
different filter and a second place to keep correct; next month it would be a
Nespresso tab as well.

**Brand is read from the product name, not stored.** Nothing to fill in, and a
model added tomorrow is filed the moment it is named. Two things follow:

- **A Nespresso machine reads as Nespresso**, even though the name also says
  De'Longhi or Breville, who build them under licence. That is how the floor
  talks about them. It does mean "show me only the Breville ones" cannot be
  asked, and both are in stock.
- **About 30 models match no brand.** Mostly one-offs with no stock. The ones
  holding stock are All-Clad, MSI, PetSafe and Sonos. Say the word and any of
  them can be added. One model is called plainly "Slow Cooker" and can never be
  matched, because there is no brand in the name to find; that is a catalog
  naming problem.

### Returns: the same page, one filter

**Returns are not a separate inventory.** They are ordinary machines carrying a
came-back date, and the Returns tab on Inventory is the filter that shows them.
Owner, 1 Sep 2026: *"the returns tab is not a separate product tab. It's with
every other product, but it's just a separate filter."*

Since 1 Sep 2026 the Returns tab shows the same two things the "In the building"
tab does:

- **The stage tiles** — how many returns are untested, repaired, cleaned, new in
  box. Click one to narrow the page to that stage, exactly as on the building.
- **The colour bar per model** — which returned models you are holding, biggest
  first, coloured by where each sits in the pipeline.

Below them sit the panels that were already there: what was processed today, the
money, and the ledger of who handled which return and when. One page answers
both "what have we got" and "who did what".

**Returns are inside "In the building", not beside it.** The building headline
says so out loud and links to them. A returned machine is stock: it is in the
building, it is worth money, and it will be sold. Counting it separately would
be the second inventory this whole design exists to avoid.

**Track is not part of the question.** `track` separates the returns bench from
the main line in the *scanner*, where it decides which station may touch a
machine. It says nothing about where stock is, so no count on the Inventory page
filters by it. It used to, and that made the Returns tab read 8 while the tiles
beside it read 0.

### Warranty is switched off

Until 28 Aug 2026 a broken La Specialista or Maestro went to a **Warranty** pile
to attempt a claim. It does not any more. The six EC9xxx models now carry the
same scrap route as the Magnificas, so a Specialista behaves exactly like one.

Owner, 28 Aug 2026: *"I wanna throw those out because we're gonna deal with those
later. When the next truck comes, we're gonna deal with it."*

**What a tester sees on a broken Specialista now**, which is the Magnifica flow
unchanged:

- **Broken beyond repair** puts it on the **Sell broken** pile, to be sold whole
  to a client who repairs them.
- **I'm taking parts off it** puts it on the strip pile. Scan it again and
  **I took parts off it, now I'm throwing it out** appears, which bins it.

Nothing was on the warranty pile when this changed, so no machine moved.

**To turn it back on** when the next truck comes: set `scrap_route` back to
`warranty` for EC9255M, EC9455M, EC950M, EC9555M, EC9665M and EC9885M. The whole
rows as they were are in
`~/UnlimitedAppBackups/deletions/2026-08-28-catalog-specialista-warranty-route.json`.
Nothing else was touched and the `warranty` disposition still exists everywhere
in the code, so it starts working again the moment a model points at it.

### Consignment outstanding

**Consignment** in the top nav is the books for goods already with a seller.
It is not a second stock count and it is not on the Finance page. Managers
cannot see the tab.

**Live consignee:** VIPLiquidations (`buyers` id **2**, Orlando). The shared
Google Drive folder **"VIP Liquidations x Unlimited Appliances"** is **read
only**. Never create, edit, rename, upload, or regenerate PDFs there. Filename
pattern: `YYYY-MM-DD — Type.pdf` is the show or transaction date.

**UX rebuild is open.** Yehuda handed the Consignment screen to Claude in Cursor
(26 Aug 2026 night). See **HANDOFF.md → OPEN — Consignment UX rebuild** and
**Where the Consignment tab lives** for file paths and what not to touch. The
notes below describe the **current** tab.

**Terminology lag.** Drive folders say Deals / Settlements / Payments. The app
still says **Placement**, **Upload report**, and **Record wire**. A placement
is a deal; a report is a settlement; a wire is a payment.

**What the tab reconciles.** Three facts, matching three Drive folders:

| Drive | App (today) | Question |
|---|---|---|
| Deals | placement | What went out? |
| Settlements | sales report | What sold? |
| Payments | wire | What was paid? |

**Two levels of opening.** The tab shows lifetime totals. Open a section to list
its documents; open a document to list the items inside it. A deal's items show
what was placed and how much of each has sold; a settlement's items show what
sold and which deal it came from. That last column is the matching, and today it
reads **"not linked"** on all 199 settlement lines, because nothing has ever
been matched. That is the true state, not a bug in the screen.

A payment usually opens to nothing. Wires are not allocated onto settlements
here, on purpose, because one wire can cover two shows and half of a third.

### Linking a document to the model list

Open any deal or settlement and press **Link these lines to models**. The
document is on the left, its lines on the right, one row each.

**Nothing counts until you confirm it.** A row may arrive with a model already
chosen. That is a *suggestion*, marked Suggested, and it contributes nothing to
any figure until somebody presses Confirm. A suggestion comes from exactly two
places and nowhere else:

- **the line prints a model code** and that code is on the model list, or
- **you have confirmed that exact product name before**.

There is no fuzzy matching and nothing is read from any outside system. If
neither applies, the dropdown opens empty.

**The quantity is always this document's own.** A remembered link carries the
model and never the number. Invoice quantities change every time; the model does
not. Where a saved link already exists for a line, that is a decision somebody
made about that line and it wins.

**Units placed and units sold count confirmed links only.** An unlinked line
contributes nothing, which is why the tab can read "0 units placed · 463 more
not linked yet". The second half is there so a zero is never read as nothing
having been sent.

### How consignment works — the model list is the spine

Designed by the owner, 1 Sep 2026, after both attempts at matching were thrown
out. Built 2 Sep 2026.

**One model list is the spine. Both sides link to it. Neither side links to the
other.** That last sentence is the whole design, and it is why this is not the
matching that failed twice: a settlement line is never pointed at a deal line.
Each is pointed at a model, independently, and the model adds them up.

```
   OUR INVOICE                MODEL LIST           THEIR SALES BREAKDOWN
   what we provided     <--   EC9255M      -->     what they sold
   "La Specialista            (the spine)          "De Longhi EC9255M La
    Arte Evo"                                       Specialista Arte Pump..."
```

**Where it is.** Consignment → **Model list** is the list itself; Consignment →
**By model** is what it adds up to. On the Consignment tab, **the order number
itself is the way in**: pressing "VIP ORDER #011" opens its link screen. Beside
it a badge states "3 of 24 linked", which is the progress and not a second door.

There is no separate deal page in that walk any more. It held four things to
press for one document, three of which went somewhere already reachable, and
everything it showed the link screen shows against the file it came from.

**The link screen.** The document PDF sits on the left and its lines sit on the
right, one row each: the line as the file wrote it, a model dropdown, a units
box, and a status. **The lines are in the file's own order**, so reading down the
screen and reading down the PDF are the same walk. **One document, one PDF**: if
a file was filed against a deal, that file is the deal's agreement, so the copy
the software can generate is only offered where nothing was filed. On a phone the document sits above the lines. Nothing about
that screen depends on when the document arrived, so **a settlement from June
opens today and is linked line by line**, the same as one that came in this
morning.

**Nothing is ever linked without you.** Where this exact product name has been
confirmed to a model before, the row opens with that model already chosen and
marked **Suggested**. Suggested counts nowhere. It becomes a number when you
press Confirm, and the row then says who confirmed it and when. "Confirm every
line with a model chosen" does the whole page at once, on rows you are looking
at.

**Our own deals nearly fill themselves in.** Two things pre-select a model, and
both are exact.

- **The code on the line.** Our manifests print the model number on every line
  and the model list is keyed on that same number, so a deal line reading
  `EC685M` opens with the Dedica Deluxe already chosen and says so: *"This line
  prints the code EC685M, which is that model."*
- **A name somebody confirmed before.** Once "DeLonghi La Specialista Arte Evo"
  has been confirmed to `EC9255M`, every later document carrying that exact
  wording opens with it pre-selected and says which date it was carried over
  from. A confirmed name wins over a code, because if somebody once decided a
  wording means something other than the code beside it, they had a reason.

**Their settlements mostly do not fill themselves in.** VIP prints no code of
ours, and their titles change constantly, so an unfamiliar title opens with an
empty dropdown. That is the honest answer. Link it once by hand and every later
settlement using that wording arrives pre-selected.

**Nothing is ever guessed by how similar two names look.** A similarity score is
exactly what produced 199 rows waiting on a person who was never asked.

**Units are separate from what the document says, on purpose.** A settlement
line reading "45 x 10 CT Vertuo Pods" is 450 capsules of `VERTPOD`. The line
says 45 because that is what the document says; you type 450, because that is
what it is. When a remembered quantity came from a line whose own number was
different, the row says so beside the box.

**Deposit accounts and providers live under Settings**, linked from the top of
the Consignment tab beside By model and Model list. They are lists you set up
once, so they are not on the page you open every day.

**Each provider has its own page**, reached by clicking its name on Settings:
what is still out with them, what sold, what has been paid, what is owed, and
every placement, report and wire that names them.

**There is no provider filter on the main tab any more**, and this is worth
knowing rather than wondering about. A settlement never says whose goods sold
and a wire never says whose goods it paid for, so narrowing the tab moved the
deals figure and left the money and the sold figure exactly where they were.
A control that changes a third of the screen and calls it a filter is worse than
no control. The provider's own page works out what it honestly can.

**Every document page shows the document.** Open a deal, a settlement or a
payment and the PDF is on the page, the same way it has always been on the
linking screen. Where there is more than one, small tabs above it choose which:
a deal leads with its signed agreement and then the manifest, and a payment
shows **Their proof** beside **Our receipt** so the two can be read against each
other without opening anything. "Open in a new tab" is still there when you want
the whole screen or a print dialog.

**Download all** sits on the right of the "N documents" line in each of the three
Consignment panes. It gives you every filed document on that side as one zip:
all the deals, all the settlements, or all the payments. Nothing to configure and
nothing to tick.

The files are named so the folder reads without opening anything —
`2026-08-25 ielrl2yxl - Wire Payment $10,462.62.pdf` — and sort into date order.
The payments zip also carries **our** receipts, in a `Receipts/` folder so they
are never mistaken for the proofs VIP sent. A payment whose receipt will not
issue is simply absent from that folder.

If file storage is having a moment the download says so rather than handing you a
short archive.

**A payment carries two documents, and they are not the same document.**

When VIP sends money they send a bank confirmation: that is *their* proof the
money left. Upload it against the payment the way you always have, and the
payment's own label on the tab opens it.

What they have also asked for is proof it arrived, which only we can issue. That
is a **payment receipt** — the trade name for an acknowledgement of funds
received — and there is a **Receipt** link on every payment row. Click it and the
receipt opens as a PDF: our letterhead, who paid, the amount as a figure and
written out in words, the day it landed, their confirmation number, their memo,
and a line saying the money was received with thanks. It also carries **what the
payment was applied to** — the settlements it covers, from the allocation made
when it was entered — and the day it was **issued**, which is not the day the money
landed. **No person is named on it.** It is issued by the company and signs off
that way. Save it from the browser and send it on.

The receipt number is `R-` and the payment's own number, so the same payment
always produces the same receipt.

**Two boxes have to be filled before a receipt will issue.** Open a payment from
the Payments list and it asks how the money arrived and which account it landed
in. Both come off the bank statement.

- **How it arrived** decides whether the receipt names a method. Record a wire
  and it says "by wire transfer". Leave it empty and it says "received on 25 Aug
  2026" and claims nothing. It never guesses. It used to say "received by wire"
  on every payment, which was wrong on most of them.
- **Deposited into** decides who the receipt says the money went to, and
  **without it there is no receipt at all**. That is on purpose. The old receipt
  named our own company every time, and two payments had gone into Torch12
  Corp's Bank of America account, so those two documents said something the bank
  contradicts. A receipt is the one piece of paper whose whole job is to match a
  statement. Better none than a wrong one.

**Cash.** Money handed over in cash never touches a bank account, so add the
company that holds it as an account with the bank left blank (Consignment →
Settings → Deposit accounts, entity only). It shows as "Unlimited Appliances
Corp · cash". Pick it under **Where it went** on the payment, set **How it
arrived** to Cash, and the receipt says "received in cash by" that company. If
the cash is later banked, change the payment to the bank account and the
receipt follows.

Add the accounts once, on the Consignment tab under **Deposit accounts**: the
entity that owns it, the bank, and the last four digits. Only the last four are
kept, and there is nowhere in the system a full account number could be stored.

**The thirteen payments already in the book were filled in on 2 Sep 2026**, read
off the bank confirmations filed against each one. Eight were wires and three
were ACH transfers, all into Unlimited Appliances Corp at Wells Fargo ending
5064; the 25 and 31 August transfers went to Torch12 Corp at Bank of America
ending 5719. Their receipts issue and say so.

A warning that cost an afternoon: **the file names lie.** Eight of those proofs
are named "Wire Payment" and three of them are ACH. The Bank of America
letterhead on most of them is KEMAZ's *sending* bank, not the bank the money
arrived at. Read the body of the document, never the name of the file.

Correct a payment and its receipt follows, which is the behaviour you want: the
one you sent before was wrong. If a receipt ever needs to be frozen at the
moment it was sent, that is a different thing and worth asking for on purpose.

**Pods are their own number, and they are never added to the units.**

On the **Consignment** tab the headline is units: what they are still holding.
Pods are stated under it, placed and sold, and in the grey line under each
pane's figure. They are not subtracted up there, because a pod subtraction is a
question about pods and this screen is about machines. A deal or settlement in
the list carries both, so a document holding 24 machines and 450 capsules reads
as exactly that.

**By model** is where pods are looked at on purpose, so that is where the
subtraction is: two tiles at the top, machines and pods, each showing provided,
sold and what is outstanding.

This is why: 45 boxes of ten link as 450 capsules, and one box of loose pods is
500 on its own. Added to a book of coffee machines counted in ones and twos, the
capsules do not tilt the unit total, they become it. The machines the tab was
built to track disappear inside a number that is really a capsule count.

**A model counts as pods when it sits under the PODS heading** on the model
list, which is where `VERTPOD` and `OLPOD` already are. There is no second
setting. Put a new pod under that heading and it counts as pods; move a row out
of it and its quantity joins the unit total on every screen. The heading on the
model list says which rows this catches, so the consequence is visible where the
heading is typed.

**What each pod container holds.** Stated by the owner, 2 Sep 2026. A document
line counts containers; the model list counts capsules, so every pod line is
multiplied on the way in:

| The line says | Capsules each |
|---|---|
| 10 CT | 10 |
| 30 CT | 30 |
| Sleeve | 10 |
| Sample pack, Vertuo | 12 |
| Sampler, OriginalLine | 14 |
| Box of loose pods | **500, for now** |

"For now" is his word and it is the one number here that is an estimate rather
than a count. Nine boxes have come in against it, so it is worth 4,500 capsules
of the total on its own. If a box turns out to hold something else, that figure
moves a long way.

**Every pod is Vertuo unless the line says OriginalLine.** There are only two
pod models and the documents name the rarer one explicitly.

**A line that is not consignment goods gets an X.** Replacement parts, a
warranty swap, a box sent to make somebody whole: they arrive on the same
invoice as the goods and they are not goods. Press the X beside the line, say
what it is, and it stops counting. It leaves units placed, it leaves the model
totals, and it leaves the "3 of 24 linked" denominator.

It is not deleted, and that is on purpose. The invoice still lists it and the
PDF is still open beside it, so a line that vanished would leave the screen
disagreeing with the paper in your hand. It moves to "1 line is on the document
and not counted" underneath, struck through, with your reason and the date, and
**Put back** returns it.

The reason is required. A figure that dropped by twenty with nothing attached is
one nobody can defend when it is questioned a year later.

One thing it does not change: **the deal's money still reads every line**. That
figure is the document's own total, and a tab that disagreed with the invoice
would be the worse bug.

**Everything stays editable.** A confirmed row can be changed and re-confirmed,
or unlinked, forever. Unlinking hands back whatever history suggested, so the
row returns to where it started.

**Retire, never delete.** A model you have stopped carrying is retired: it
disappears from every dropdown and stays in every figure it was already part of.
A settlement from June linked to it still resolves. Delete only exists for a row
added by mistake that nothing points at yet.

**The list is already there.** Your "model standardization" sheet is seeded into
the app: 44 models, in your order, under your nine headings (VERTUO, MANUAL
machines, SMALL, PODS, Super automatic, Drip, other appliances, braun drip,
RANDOM). The screen groups them the same way the sheet does. Three rows on the
sheet had no code, so the app assigned one (`BACKBONE1`, `YETIXWOW`, `GLOVES`)
and each says so in its notes. Rename any of them; links point at the row, never
at its text.

The sheet's "Units provided" column is deliberately not copied in. That figure is
what **By model** works out from confirmed links, and a stored copy would be a
second number for one fact that nothing keeps in step.

**Building the list further.** Add rows one at a time, or import a CSV or Excel
sheet with a code column and a product column. An import adds what is new and
corrects the product name and category of what is already there. **An import
never retires and never deletes**: a row missing from a later spreadsheet is a
row somebody left out, not an instruction.

**Each row says whether its code is a model we carry.** The codes on your sheet
are our own model numbers, and our manifests print that number on every line, so
a code that matches is a deal that links itself. A code that does not match is
either a consumable with no model of its own, which pods and the RANDOM rows
legitimately are, or a shorthand whose real model number is something else. Nine
codes on the sheet have no model behind them today: `EN520`, `VERTPOD`, `OLPOD`,
`EO24OVEN`, `AURGLO`, `GINIF`, `HS01P`, `THELITE`, `G4PRO`. Most of those are
correct as they stand. `EO24OVEN` is worth a look, because the Livenza oven we
carry is `EO241250M`.

**What it produces.** Consignment → **By model**: provided, sold and outstanding
per model, counting confirmed links only. Beside every figure is the number of
lines nobody has linked yet, and the lines that belong to no model get their own
row at the bottom, so a partial total always reads as partial.

**Why the two previous attempts failed, so this one is not built the same way:**

- **Line-to-line matching** pointed a settlement line at a deal line. It needs a
  shared identifier and there is none: VIP sends no SKUs. 0 of 199 lines ever
  matched.
- **Buckets** grouped names into families automatically. It worked but nobody
  had chosen the groups, so nobody trusted them.

The difference here is that a person assigns the model, once per line, and both
sides converge on it. Nothing is inferred and nothing counts until somebody says
so.

**One deliberate change from the 1 Sep sketch.** That sketch had our own
invoices auto-link and show **Linked**. They do not. They show **Suggested** and
still want a press, because a link that applies itself is the thing that made
the last two versions untrusted. Pressing Confirm on an already-correct row
costs a second; a figure nobody agreed to costs the whole tab.

### The shape of the whole thing

*Set out 3 Sep 2026 night. This is the model everything else follows from.*

**People.** Everybody who can hold a share of a deal: us, Avi, Isaac, and
**VIPLiquidations**. VIP is a person like any other. They are not a special
stage in the arithmetic — they simply hold a share of each deal, usually 50%.
That is why nothing breaks the day we sell through somebody other than VIP.

**Deals.** An agreement, owned in percentages by people. Not an invoice and not
a settlement.

**Invoices** are what we sent. **Settlements** are what they sold. **Payments in**
is their money arriving. **Payments out** is us paying the people on the deals.
Every one of those hangs off a deal, and the deal says whose money it is.

So the whole flow reads: goods go out on an invoice → the invoice belongs to a
deal → the settlement says what sold → that sale belongs to the same deal → the
deal's takings are divided among its people → we pay them out.

**Nothing is taken off the top except real costs**: refunds, the platform's fee,
and any base cost recovered. Everything after that is divided by percentage, and
VIP's 50% is one of those percentages.

### Each deal pulls its own sales out of a shared settlement

On the deal page, the document viewer opens on **Sales**. It is a sheet of that
deal's own sales — by date, by item, with a subtotal per settlement and what came
off the top — read straight from the settlements. Every group names its columns:
item, quantity, **average price**, total. "Open in a new tab" gives you the full
page, and it prints like any other document.

**It pulls every settlement, not only the ones somebody annotated.** Until
10 Sep 2026 this sheet showed only the lines a person had explicitly put on the
deal, so a deal with eleven invoices could show sales up to invoice ten and then
stop, while the deal page's own Sold figure counted the lot. It reads the same
book as the page now, and the two cannot disagree.

A settlement is one document from the seller; a deal is **one supplier's share of
it**.

A settlement is one document from the seller; a deal is **one supplier's share of
it**. If three suppliers' goods sell on the same day, VIP sends one settlement
covering all of them, and the Sales sheet shows only the lines belonging to that
deal.

That is what you send a supplier: their breakdown, their total, their wire. The
31 August settlement is $8,719 in total, of which **$6,960 is PSUDO's and $1,759
is the coffee deal's**, and the two add back to the document exactly.

Nothing is copied to make this. It reads the settlements each time, because a
second copy of a sale would be a second answer to what somebody is owed.

### The consignment page

It opens on **the deals**. That is the whole front page: one card per deal with
what it handed out, who owns what percentage, and what has gone out and sold.

Everything else is under them:

- **Records and uploads** — the four columns. Invoices, settlements, payments
  in, paid out. This is where new paperwork goes in and where you go to prove
  something. Nothing about it changed; it just is not the first thing you read.
- **People**, **By model**, **Model list**, **Settings** as before.

### Provided against sold, on every deal

Open a deal and under the money you get **two bars for every model**: what you
sent, and what has sold. The gap on the right of the pair is what is still
sitting with them.

Sort it by **Still out** (the default, problems first), **Provided**, **Sold**,
or **A–Z** when you are looking up one model.

This replaced a single percentage for the whole deal, which could not tell you
anything useful: a deal can read "most of the way sold" while three of its
models have not moved at all. Per model there is no average left to hide behind.

**Pods are in their own section** because you send packs and they sell capsules,
so those two bars are counted in different units and are not meant to be
compared. **Goods not yet linked to a model** are counted in a line under the
chart rather than given a bar. **A model sold with no invoice behind it** says
so, which happens when a settlement arrives before the paperwork.

### The right side of the deal page

**Two buttons, and each one is a number.**

- **The deal** — what it cost, in its two halves: product and shipping. Under
  them, every paper the deal has, in one dropdown: product invoices, shipping
  invoices, bills of lading, manifests, anything else. **Add a file** puts a new
  one on the deal — pick what it is, give the amount if it carries one, choose
  the file.
- **Sales** — what came back. **Consolidated** is one line per model with the
  quantity, the average price and the total, and it is what opens.
  **By date** is settlement by settlement, the long version.

**The two costs are typed, not worked out.** You know what the deal is worth the
day you agree it; the invoices arrive later. Type them in **Edit deal**. What
the filed papers add up to prints beside each figure in grey, so you can see at
a glance whether the paperwork has caught up.

**Shipping is tracked, not deducted.** It is part of what the deal cost, and a
party on 40% of the deal is on 40% of that, shipping included. It never comes off
what the sales divide, and nothing asks who paid for it any more.

### Editing a deal

**Edit deal**, beside the deal's name. One form:

- the name
- the product cost and the shipping cost
- which invoices the deal covers, and adding or taking one out

Making a deal and editing one ask the same things, so filing a paper a month
later is the same act as filing it on day one.

**Nothing here deletes a document.** Taking an invoice out of a deal says it
belongs somewhere else. A filed paper stays filed.

### How a deal works

*Set out 3 Sep 2026 night, after the deal became its own record.*

**A deal is an agreement with somebody, not a shipment.** One deal can carry
twenty invoices to VIP. You set the split once, on the deal, and it applies to
everything in it.

**Consignment → Deals** lists them. To set one up:

1. **Make it** — type a name on the Deals page. Call it what it is: "VIP 50/50
   with Avi".
2. **Open it** and set three things:
   - **Name and total worth.** Leave the worth empty and it adds up the invoices
     in the deal. Type one when the invoices carry no costs, which most
     consignment invoices do not.
   - **Who owns it.** Either type what each partner paid in — the percentages
     follow, and whatever nobody funded shows as ours — or set percentages by
     hand.
   - **Which invoices are in it.** Add them from the dropdown at the bottom;
     "Take out" removes one.
3. That is the whole setup. An invoice's own page now only asks which deal it is
   part of.

**Worked example.** Put invoices #003 and #007 into one deal and it is worth
$43,880 between them. Record that Avi paid in $20,000 and he owns 45.58%, with
54.42% ours. Decide the deal is really worth $50,000 and type that as the worth
— now Avi is 40% and we are 60%, with nothing else to change.

**When a settlement arrives**, each line has an **Off which deal** box. Choose
the deal and that is the answer. Leave it on "Work it out" and the app traces it
by model, oldest first. Which invoice inside the deal supplied it is always
worked out, because a deal has many.

**VIP's split stays on the invoice**, not the deal, because it is agreed per
shipment. A deal running six months can have different splits on different
trucks and each is honoured.

### Who owns a deal, and who owes whom

*Rewritten 3 Sep 2026 evening, after the owner set out the whole flow rather
than a screen.*

**The consignment tab is four columns**, in the order the money moves: what we
sent, what they sold, what they paid us, what we paid our partners. The fourth
is new and it is the one that closes the loop — the first three only ever said
what the counterparty owed us.

**Above them, "Where the money stands."** Read it top to bottom and it is one
sentence: they sold this much, we can trace this much of it to a deal, the
seller kept this, our side is this, and this much cash has arrived. **The
traced-to-nothing row is a job, not a discrepancy.** Settlement lines nobody has
linked to a model belong to no deal, so they are not in the earned figure even
though the money for them has been banked. Link them and the gap closes.

**A stake and a contribution are two different things.** The stake is what
somebody owns — type it, and the stakes on a deal must make 100. What they put
in is recorded beside it, and it never becomes a percentage on its own. Somebody
can hold 20% for finding the goods and have paid nothing; somebody can pay half
and hold a third. Both are ordinary.

**The base price comes back to you before anything is split.** On waterfall
terms, the platform's fee comes off, then what you paid for the goods comes back
to whoever bought them, and only what is left is divided by stake. Five of the
first invoices carry a base price; that is why our share of them is more than
half.

**A deal's cost is the base price on its invoices**, or a figure you type if the
invoices do not carry one. A deal whose product was ours with no recorded cost
has none, and nothing is invented to fill the gap.

**A deal costs what you say it costs, or nothing.** Most deals of our own
product have no cost. The app never adds one up from the invoices — it did once,
and produced $44,033 for a deal with no cost at all.

**The seller is never owed.** VIP holds a stake like anybody else, but their
share comes off before the money is sent, so it is theirs already. Their Owed
column reads "kept". Ours reads "—", because we cannot owe ourselves.

**A deal is described by money, not percentages.** On the deal page, put in what
each partner paid. The percentages follow, and **whatever nobody funded is
ours** — you never type our own row and it can never be forgotten. $15,000 of a
$115,000 truck is a fact you can check against a bank transfer; "13.04%" is a
number that goes quietly wrong the day the truck's cost is corrected. A deal
where no cash changed hands can still be split by hand.

**Each row shows two percentages and they are different numbers.** A partner's
40% is 40% of the pool but 20% of the sale, because VIP takes half first.

**A mixed truck is ordinary.** On the linking screen for a deal, each line has a
**Whose goods** box: leave it on Ours, or name the partner who supplied that
line. You do not have to describe a mixed truck as a percentage any more.

**Say which deal a sale came off.** On the linking screen for a settlement, each
line has an **Off which deal** box. Leave it on "Work it out" and the app traces
it by model, oldest deal first. Choose a deal and **that is the answer** — the
guess does not run on that line. Historical settlements can be left alone.

**Every deal has its own page**: sent, sold, gross, what the seller kept, what
is left to divide, and each owner's share of it.

**Every partner has a page**: how many deals, what they put in, what it earned,
what we have paid, what we still owe, and a bar showing which deals their money
came from. Paying them is a form on that page, prefilled with what they are
owed. Overpaying is allowed and shows as a negative — a figure you can see and
correct beats a refusal about a wire that already left the bank.



Set out by the owner, 3 Sep 2026. A deal stopped being ours alone: other
people's product goes to VIP through us as a broker, and some trucks are bought
in shares.

**The order the money comes apart.** VIP takes their cut of the sale first — 50%
by default and changeable on every deal. What is left is **the pool**. Freight
comes off the pool if that deal shares freight (some suppliers ship free; it is
a switch per deal). What remains, the pie divides.

**The pie is on the deal page.** Rows of owner and percentage, and it will not
save unless they add up to 100. A deal at 90% would leave a tenth of the money
with no claimant.

**Every row shows two percentages, and they are not the same number.** A
partner's 40% is 40% of the pool but **20% of the sale**, because VIP took half
first. The of-gross figure sits beside the percentage and updates as it is
typed, so nobody promises a share they did not mean.

**Whose goods sold is worked out, not recorded.** VIP's settlements do not say
which deal a sale came off. So the app traces it: a settlement line confirmed as
a model is matched to the deals that placed that model, **oldest deal first**.
That is an inference, and the screen says how much of the money it could not
trace at all — a line whose model was never placed belongs to nobody until
somebody links it.

**What it cannot do yet:** correct one of those traces by hand. Oldest-first
decides, and if that is wrong on a particular sale there is no way to overrule
it. Worth asking for if it ever matters.

**The Owners table** on the tab is earned, paid and owed for everybody in the
book. Ours reads **—** in the owed column: we are not owed by ourselves.

**Paying a partner** is a form on their page, prefilled with what they are owed.
It is recorded against a running balance, not matched to particular sales.
Overpaying is allowed and shows as a negative, because a figure you can see and
correct beats a refusal about a wire that already left the bank.

**Choosing a provider narrows the whole tab**, weighted by what they own. A
partner on 40% of a 60-unit truck reads as 24 units placed. Three figures do not
narrow, and the screen tells you which: **refunds** and **unlinked lines**
belong to the book rather than to a person, and **money in from VIP** names no
deal — so narrowed, that pane shows what we have paid *them* instead, and says
so.

### What the consignment count means

**Placed minus sold.** What we gave them, less what they report selling. That is
the whole rule. Owner, 1 Sep 2026: *"it's very simple. We're gonna have a count
of the items that we provide and the items that they sell."*

**A settlement line is still never pointed at a deal line.** That was tried and
removed on 1 Sep 2026 after never once running on real data. Since 2 Sep both
sides point at the model list instead, and the per-model figures come from that.
The lifetime placed-minus-sold headline on the Consignment tab is unchanged and
needs no linking at all.

**The count is approximate and always will be.** Two known reasons, neither
fixable by software alone:

- **Pods are not units.** We send boxes and sampler packs; they sell 10-packs
  and 30-packs. Their side always states the count in the line text ("10 CT",
  "30 CT") and it can be read automatically. **Our side never does** — "Box of
  loose pods" has no number because nobody counted it. That is fixed by writing
  the count on what we send, not by cleverness at this end.
- **Replacements and write-offs.** Defective units replaced without paperwork
  raise what they were really given; units they scrapped lower what they still
  hold. Neither has anywhere to be recorded yet.

### How pods are counted

Set by the owner, 31 Aug 2026. Pods are counted **in pods**, not in items, and
every item we send has a known pod count:

| What we send | Pods in it |
|---|---|
| Box of loose pods | **500** (an assumption, agreed as good enough) |
| Sampler pack | **12** |
| Ten pack | **10** |

They only ever sell in **10-packs and 30-packs**, so what sold converts the same
way: a 10 CT line is ten pods, a 30 CT line is thirty.

Pods sent minus pods sold is what they are still holding. *"Obviously it's not
gonna be exactly accurate, but that's the best we can do right now."*

**Vertuo and OriginalLine never mix.** They are different products and are
counted separately, always. Telling them apart is by name and the rule is
one-sided: **if it says OriginalLine it is OriginalLine, and if it does not say
OriginalLine it is Vertuo.** So "Box of loose pods", "Pod sleeves" and "Pod
samplers" are all Vertuo.

**Send known quantities from now on.** Boxes, sampler packs and ten packs are
all in the software with their counts, so as long as what leaves is one of those
three, the pods sent are known exactly and only the box figure is an estimate.

**It will never tie exactly, and that is expected.** Owner, 28 Aug 2026:
*"a few washers and pops were defective and we sent him more without recording
them... those got thrown out so it won't be exact."* Two known gaps with nowhere
to record them yet: units the seller **scrapped**, and **replacements** we sent
without paperwork.

**Returns are not tracked, on purpose.** A sale is a sale. If the end buyer
returns it they keep it, and it is not worth taking back.

Open **Consignment**. Providers are the first cut (us, plus anyone we broker
for). Click a provider to see placements, reports and wires.

- **New placement** — two ways in. The UI does not explain this well today; both
  exist for good reasons.

  **From Clients** — our own warehouse lots that already left via Clients with
  `deal_kind = consignment`. Pick the lot; models, quantities, date, split, and
  the Sale & Profit-Share Agreement come across. You do not retype qty. No machine
  moves again. Provider is forced to us (Unlimited Appliances Corp). Unique on
  `(bulk_move_buyer_id, bulk_move_at)` — one import per Clients lot.

  **Manifest** — historical lots and third-party goods. Type lines or upload a
  spreadsheet. Pick whose goods they are. **Never** goes through `bulkMoveToBuyer`.
  Does not touch `units`.

  **Waiting to import:** VIPLiquidations · 2026-08-13 · 535 units · VIP ORDER
  #009. Head Developer imported it as placement 1, deleted it after PR #5; the
  Clients lot remains and can be imported again.

  If you download our consignment sheet and upload it under Manifest, the app
  recognizes the filename and offers **From Clients** instead of parsing it.

  **Seller dropdown bug (known):** Seller is the `buyers` table. It defaults to
  the first name alphabetically (**Dan Heisler**), who is a **client**, not the
  consignee. Pick **VIPLiquidations** manually until the redesign fixes this.

  **Terms are per deal**, not hardcoded:
  - VIP orders **1–5**: waterfall — *Cost back first, then split* (20% fee on
    gross is historical VIP paperwork; ignore unless opening an old waterfall
    deal). Base cost back, then split remainder. Loose Nespresso pods: no base cost.
  - VIP orders **6 onward** (including #9): straight 50/50 of gross — *Straight
    split of net*, platform fee 0.
  - New deals default straight, fee 0.

- **Upload report** — Whatnot live-event sales PDFs from Drive Settlements.
  Upload xlsx/csv/pdf. Every parsed line is shown with suggested matches before
  save. Exact SKU can auto-match; fuzzy names (e.g. Vertuo Chrome vs Vertuo Next
  Machine Only) need human confirm. Unmatched qty stays visible. **Over-match**
  (sold more than still out) is refused. Enter **refunds** from the settlement;
  they come off gross before the split. Use the **filename date** as the show
  date, not "Generated" inside the PDF. Consignment money is **not** Finance
  revenue; report prices are not written to `bulk_moves.sale_price`.

- **Record wire** — incoming from the seller. Enter what **arrived**; their
  ~$30 send fee stays on their side. Allocates **FIFO onto settlements** (oldest
  owed first). One wire often covers a date range, not one deal. Example: Jul 20
  wire $3,045.00 = Jul 13–17 settlement net after refunds. **Not** an expense.

Still out = placed minus sold. Owed to us = our share of sold minus wire
allocations.

**Shipping invoices** attach to a placement as proof/cost. They are not a fourth
recon leg and change no count or share.

**Delete a mistaken deal (admin only, PR #5).** On the placement detail page,
two-step confirm. Only when every line has `sold_qty = 0` and no wire or report
references it. Frees the Clients import key; does not touch `bulk_moves`,
`units`, or `sale_price`.

**Historical Drive ingest (not done).** Deals 1–8 → Manifest. Order #9 → From
Clients. Then settlements, then wires. Yehuda enters these; do not drain shelf.

### Cancelling a label printed by mistake

About one label in twenty-five gets printed by accident. On the batch page —
**Inventory › Intake**, open the batch — admins get a **Cancel a label** card.

It **voids** the label rather than deleting it, the way a carrier voids a
shipping label:

- the serial is **never reused**, and its history stays
- it **stops counting as stock** everywhere — Inventory, reports, GoFlow
- the scanner **refuses it by name**: *"This label was cancelled by Yehuda67 —
  Dedica Duo. Do not use it."* So if the sticker ended up on a real machine, the
  floor finds out instead of quietly working on a ghost.
- **it can be restored.** A wrong cancel is one click back, not a database
  restore.

**One at a time, on purpose.** There is no select-all and no bulk cancel — the
way this goes badly wrong is somebody ticking a header checkbox and killing a
hundred serials. Cancel needs a confirmation naming the serial.

**Only a label nobody has used.** Once a machine has been tested or cleaned it
is a real machine and the button is not there. If a worked-on machine really
needs to disappear, that is a conversation, not a button.

### If a model is missing at the kiosk

**Refresh the page.** A kiosk is opened in the morning and left open all day, so
its list of models is as old as the page — anything added since will not be
there until it reloads.

The search itself ranks and admits when it is holding results back: typing a
common word like "espresso" matches 99 products, because *Nespresso* contains
it, and only eight fit on screen. It puts specific matches first and says
"showing 8 of 99", so a product sitting at #55 is not mistaken for a missing one.

If it is still missing after a refresh, it genuinely is not in the catalog: add
it under **Catalog**.

### Marking a machine new in box

**You can now do this to a machine you have already cleaned.** Open the box,
find it untouched inside, mark it new — it no longer matters that it was
scanned clean first. Before this, the scanner refused and the machine shipped as
refurbished, at a refurbished price.

Machines that have shipped, been scrapped or gone to a client cannot be marked
new. Those have left; saying they are new would rewrite where they went.


The **technician** now has this as well as the cleaner — he opens the pallets, so
he is usually the first to see a sealed box.

Slide **new in box**, scan the machine, and it asks once: **"This item is new"**
or Cancel. One tap and it is done; the mode turns itself off either way.

It asks because marking a machine new skips cleaning entirely and prices it as
sealed. A scan that cannot be taken back is worth one deliberate tap.

Packers and returns workers do not have it. By the time a machine reaches them
the box has been handled, and "new in box" would be a claim about a box somebody
else opened.

### Removing a machine: slide, scan, tap

1. **Slide** remove.
2. **Scan** the machine. Nothing is committed yet.
3. **Tap** why. The list fits the machine you just scanned.

Then it goes straight back to ordinary scanning. Remove mode is never left on —
it ends on the tap, or on **Cancel**, and never in between.

**On a machine worth money whole** — a Magnifica, a Specialista — the technician
gets one more button: **"I'm taking parts off it"**. That takes the machine off
the buyer's pallet, because once a lid is gone it cannot be sold whole. Nobody
else ever sees that button, and it never appears on cheap stock: stripping
something already bound for the bin changes nothing.

**Changed your mind?** Scan it again in remove mode and pick a different answer.
A machine on the buyer's pallet can be moved to the parts shelf, and the app
follows it. You can only revise what your own station could have decided in the
first place — a cleaner cannot re-classify a Magnifica, because a cleaner could
never have scrapped one.

### (superseded) Removing a machine is two taps

Slide **remove**, and the reasons are already on screen — tap one and it is
armed. Then scan the machine. It turns itself off after one.

It used to be three: slide, open a dropdown, choose. That left a moment where
the mode was armed with no reason picked, and scanning then was refused — the
machine was never harmed, but the scan was wasted. Now there is no such moment:
choosing the reason is what arms it, and **Cancel** turns the mode off rather
than leaving it hanging.

### Fixing a scan you just made

A tester marks a machine tested and then finds it is scrap. That happens — the
fault shows up while he is working on it. **He can scrap it, and it replaces the
tested mark instead of sitting after it**, so the machine's history reads
"came in → thrown out" rather than "passed as good, then condemned".

Two limits, both deliberate:

- **Only his own mark.** If somebody else tested it, scrapping it leaves both
  records, because that is two people's work — and the first person keeps the
  per-machine credit they earned.
- **Only until it moves on.** Once the next station touches the machine, the
  mark is no longer his to change. A cleaner has the same fifteen-minute window
  to undo a clean that should have been a scrap.

**This should be rare.** It is there for a mis-scan, not as part of the job. It
is deliberately being watched: if it starts happening often, the cause is
something else — a confusing scanner, machines being scanned before they are
tested, or somebody logging work they did not do. Ask before assuming
clumsiness.

### Printing labels at volume (the 6,000-unit run)

- **Sort by condition first.** The starting stage is set per *batch*, so create
  separate shipments — `Warehouse — Unprocessed`, `Warehouse — Tested`,
  `Warehouse — Cleaned` — and count each model within each.
- **Print one model at a time.** The print page has a per-model picker. A roll
  containing a single model makes it *impossible* to sticker the wrong machine.
- **Pages are capped at 250 stickers.** Rendering thousands of QR images in one
  request times out; use the page buttons and print each separately.
- **For 2"×1" labels on the Zebra, use the 🏷 2×1 labels view** on the print
  page — each sticker becomes its own exactly-2×1 page, so you just hit Print
  in the browser on the Windows PC, pick the Zebra, scale 100%, margins none.
  Set the driver's stock size once to 2.00 × 1.00 in. No ZPL knowledge needed.
- The ✂️ cut-out sheet view stays for printing many stickers on big stock
  (4×6 or letter) and cutting them out.
- **Alternatively, the `.zpl` download** skips the browser entirely. The printer
  renders the QR natively (`^BQ`) — sharper and far faster. Defaults to 2"x1" at
  203 dpi; add `&dpi=300` for a 300 dpi printer. Send it with
  `lpr -o raw file.zpl`, Zebra Setup Utilities, or by dragging it to the queue.
- **Labels:** 2"x1" beats 1"x1" (room for a readable item name), and **thermal
  transfer beats direct thermal** — direct thermal fades in heat, and Florida
  stock can sit for months.
- **Verify without moving anything:** the admin/manager scanner is **Verify only**
  (locked — §10). It reports the machine's current stage and writes nothing, so
  it's the safe way to check a fresh sticker. Only workers' scans advance a unit,
  so checking labels can never inflate anyone's numbers.

---

## 10b. Selling on eBay — the relister

**Inventory → eBay relisting.** Full detail in `EBAY_RELISTER.md`; this is what it
means on the floor.

### What it does for you

Auctions are what move the machines, and they only work if they go up *again*,
every evening. The app now does that itself: at each listing's hour it puts the
auction back up, takes one machine out of sellable stock, and — if nobody buys
it — puts that machine back and tries again tomorrow.

Nobody has to open Seller Hub. Nobody has to remember.

### What it means for stock

**A machine on auction has not left the building.** It is still on the shelf and
still counts when somebody counts the shelf. What it stops being is *sellable*.

The Inventory page now shows both, side by side:

| In stock | On auction | Free to sell |
|---|---|---|
| 39 | 1 | 38 |

- **In stock** — what is physically here. This is the number that must match the
  shelf.
- **Free to sell** — what you can still promise anybody else.

Quote the *free to sell* number when a client asks how many you have. That is the
one that already accounts for the machines an auction has spoken for.

### The one rule that protects you

Each listing holds back a **minimum stock**. It is how many machines of that model
must stay free for Amazon and for clients, and the relister will not touch them.
Set it per model, thinking: *how many do I need to keep available while an auction
runs?*

This is what stops the same machine being sold twice on two platforms. It is
sized generously today — the fastest-selling model shifts a fifth of a machine a
day against a one-day auction — but it is the number to raise if a model starts
moving quickly.

### Who can use it

| | Sees the page | Can change it |
|---|---|---|
| You (admin) | yes | yes |
| Manager | yes | **yes** — they run it day to day |
| Partner | yes | **no** — read only |
| Worker | no | no |

A partner sees every listing, its price and whether it is switched on, and the
controls simply are not there for them. A manager can do everything you can on
this page.

### The buttons

| Control | What it does |
|---|---|
| The green switch | auto-relisting on or off. Off keeps every setting — turn it back on and nothing needs retyping |
| The listing name | opens that listing on eBay |
| `2/3` | how many are running against how many you want, and whether any have bids |
| `38 free · min 5` | what is free to sell, and the cushion being held back |
| **Uncleaned too** | the listing keeps going when the cleaned machines run out: tested ones next, then untested, until none of that model is left. Tick *Keep going when cleaned ones run out* in the listing's Settings. Used listings only |
| **Relist today** | only appears when a listing is under its minimum — puts it up tonight anyway, at its normal hour |
| **Buyer cancelled — release** | a buyer backed out: puts that machine straight back into stock |

**A listing marked Uncleaned too can sell a machine nobody has finished.** The
buyer is buying a used machine either way, but the one on the shelf may still
need testing and cleaning before it ships, so whoever packs a won auction checks
it first. If the very last machine of a model sells while it is still untested,
the scanner will not let anyone work it, because there is no other machine to
move the sale onto. It says so on the screen; tell the office.

**"Relist today" does not list straight away, on purpose.** An eBay auction ends
at the same clock time it started, so a listing created at 2am would finish at
2am with nobody watching. The button queues it for that listing's proper hour. If
you press it and change your mind, press it again to cancel; if you forget, it
expires by itself at midnight.

### What you should expect to see

- **Most auctions end with no buyer.** That is normal and it is the strategy —
  the machine is released and goes up again.
- A machine that sells **stays reserved** until the packer scans it out. It has
  not left your count until it physically leaves the building.
- If a buyer cancels before it ships, the machine comes back on its own.

### Selling a pallet while auctions are running

A client bulk sale **will not take a machine that is on an eBay auction.** It
skips it and moves the next one instead.

If that leaves the sale short, the screen says so plainly — *"Only 48 were
available on that shelf (50 requested). 2 are on an eBay auction right now and
cannot be sold twice."* End those auctions and move the rest, or ship what moved.
It will never quietly hand over a machine somebody is bidding on.

### If you need to stop it

Switch off an individual listing on its card — it loses nothing. To stop
everything at once, the master switch is an environment setting
(`EBAY_RELIST_ENABLED`) in the hosting dashboard; removing it turns every run
back into a rehearsal that changes nothing, on eBay or here.

---

## 11. Code map

```
src/lib/db.ts        one data layer, two backends (Supabase Postgres or local SQLite)
                     + migrate(): all schema migrations, idempotent (SCHEMA_VERSION)
src/lib/scan.ts      THE state machine — every scan validated + logged in a transaction
                     also createUnits(), bulkMoveToBuyer(), intakeReturn(), markNew
src/lib/pricing.ts   the price timeline: setPriceFrom(), recomputeStamps() (reads backwards)
src/lib/metrics.ts   every dashboard number, computed from the scans table —
                     inventoryCounts (+ value), valueProducedByPerson (fix+clean),
                     employeeProfit, platformCostsInRange (fees+shipping), financeDailySeries
src/lib/auth.ts      sessions, password hashing. Guards: requireAdmin, requireView,
                     requireInventoryWrite (admin+manager), requireFinanceView.
                     Helpers: canWrite, canManageInventory, canSeeFinance
src/lib/types.ts     shared types (Role incl. 'manager'), START_STAGES, SOURCE_KINDS, EXPENSE_CATEGORIES
src/lib/seed.ts      demo data (local practice DB only — disabled on production)
src/lib/format.ts    money/date/duration helpers, periodRange(), ET day helpers

src/app/scan/        the phone scanner (workers move; admin+manager verify-only, locked)
src/app/admin/       dashboard, inventory, intake, clients, employees, finance,
                     consignment, catalog, trash-reasons, scans, losses, processed, test, settings
src/app/api/scan     workers' move endpoint (rejects admin+manager)
src/app/api/verify   read-only lookup — position/status, no write (admin+manager)
src/app/api/backup   the nightly backup job
src/components/      shared UI — AdminNav, AccountMenu (role badge + Scanner link),
                     ShipmentPicker, TeamValueChart, InventoryChart, cards, icons
scripts/             backup-local.js, restore-backup.js, download-backup.js,
                     com.unlimitedapp.backup.plist (the 4-hourly local backup)
```

**Navigation:** Dashboard · Inventory (Stock/Intake/Returns) · Clients ·
Team · Consignment · Finance. **Managers don't see Consignment or Finance.** Scan log, Settings
(admin), Scanner (admin+manager) and Log out live in the account menu (top
right); the signed-in role shows as a badge there. Losses and the stage
drill-downs are reached from the dashboard.

---

## 12. Open items / decisions not yet made

1. **Hours for non-scanning staff.** A Manager (verify-only scanner) or anyone
   who never does a moving scan shows 0 hours, since hours come from scans.
   Options: a clock in/out button for non-scanning roles, or track their pay
   outside the system. **Not built — awaiting your decision.**
2. **Prices missing for 26 catalog models**, including both Aeroccinos and both
   capsule packs. They import at $0 and their sales won't count until filled in.
   Working file: `~/Downloads/unlimited-catalog-upload.xlsx` (60 models).
3. **Change the admin password** if `admin123` is still in use anywhere.
4. **Push to a private GitHub repo** and connect it to Vercel, so deploys stop
   depending on a token that expires 2026-08-18.
5. Spec items deliberately deferred: photo capture at scan time, automatic profit
   deduction on returns, period-vs-period dashboard comparisons.

---

## 13. If things go wrong

| Symptom | Do this |
|---|---|
| App can't reach the database | Supabase → is the project paused? (Free projects pause after ~1 week of zero traffic; click Restore. The nightly backup counts as traffic, so this shouldn't happen.) |
| Worker's camera won't open | Cameras need HTTPS — use unlimitedapp.net, not an IP. The type-in box always works, as do USB/Bluetooth scanners. |
| Wrong scan recorded | It stays in the log — that's the audit trail. Correct the unit's *state* with the next legal scan or a return intake. |
| Sales look too low | Amazon revenue comes from Amazon's own ledger, not the catalog — check the sync, not the prices. `avg_price` is the **client** price and is meant to be blank on anything you do not sell to a bulk buyer. |
| A client bulk move prices at $0 | That model has no client price yet. Set it on the move itself, or in Settings → Catalog. Amazon sales are unaffected — they carry their own price from the ledger. |
| Need yesterday's data | Download the nightly backup and restore it (§5). |
| Deploy fails | Run `npm run build` locally to see the real error. |

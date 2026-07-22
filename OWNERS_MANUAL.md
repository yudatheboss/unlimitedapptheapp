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

| Table | What it holds |
|---|---|
| `employees` | name, email, phone, username, password hash, role, station, language, hourly_wage, active |
| `catalog` | model_number (PK), item_name, avg_price |
| `sources` | shipments and returns batches — name, track, created_at |
| `units` | one row per physical machine: serial (PK), model_number, source_id, track, state, buyer_id, untested_at |
| `scans` | **the heart of the system** — one row per scan, never mutated |
| `trash_reasons` | the editable reason list |
| `buyers` | **this is the Clients table** — the internal name stayed `buyers` |
| `bulk_moves` | client sales: buyer_id, model, quantity, sale_price, performed_at |
| `expenses` | description, category, amount, date, entered_by |
| `sessions` | login sessions |
| `settings` | key/value (demo seed flag) |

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
The live account has been renamed **Yehuda67**. If you are ever locked out, have
a developer bcrypt-hash a new password and run
`UPDATE employees SET password_hash='...' WHERE username='admin'` in the
Supabase SQL Editor.

---

## 4. Roles — who sees what

| Role | Sees | Can change |
|---|---|---|
| **Admin** | Everything | Everything |
| **Partner** | Everything an admin sees — dashboard, money, inventory, clients, employee performance | **Nothing.** View only |
| **Worker** | **Only the scanner.** No money, no dashboard, no other employees | Only their own scans |

**How worker lockout is enforced (verified):** logging in as a worker redirects
to `/scan`. Typing `/admin` manually redirects back to `/scan` — every admin page
calls `requireView()`, which only admits admins and partners. Their screen shows:
their name, their station, the camera, a type-in box, trash mode (testers and
returns only), recent scans, and Log out. Nothing else exists for them.

**How partner read-only is enforced:** every one of the ~17 server actions that
writes data calls `requireAdmin()`. A partner cannot mutate anything even by
crafting a request by hand — the buttons being hidden is cosmetic; the server
guard is the real protection. Partners also can't reach the scanner.

**Stations** (tester / cleaner / fulfiller / returns) apply **only to workers**.
The station picker disappears when you choose Admin or Partner.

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
| **BUYER** (shown as **CLIENT**) | Sold in bulk to a client |
| **TRASH** | Written off, with a mandatory reason |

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

There are **two different prices**, and this trips people up:

1. **Customer price** — `catalog.avg_price`. Used when a machine is scanned
   **Fulfilled** (shipped to an end customer).
2. **Client price** — `bulk_moves.sale_price`. Set **per move** on the Clients
   page. Wholesale/consignment clients pay different amounts, so this overrides
   the catalog price for those units.

**Revenue = customer fulfilments (catalog price) + client moves (client price).**
This is what the Dashboard hero, the sales chart, and the Finance tab all show.
The Finance tab additionally splits it into "Shipped to customers" vs "Sold to
clients" so you can see the two streams separately.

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
(e.g. an office/account manager) will show zero hours** — an open item, see §12.

**Employee profit** = (units scanned × that model's price) − (hourly wage × hours).

---

## 10. Day-to-day operations

- **Hire:** Team → + Add employee. Pick Worker (then a station), Partner (view
  only), or Admin. **Fire:** open them, untick Active — their login dies immediately.
- **Truck arrives:** Inventory → Intake → name the shipment, enter how many of
  each model, pick the starting stage → **Create shipment & print stickers**.
  One screen, then the sticker sheet.
- **Add to an existing shipment:** open it, enter more quantities; the print page
  shows **only the new batch** (`?since=`), not everything again.
- **New model?** Settings → Catalog. Upload a sheet
  (`model number · item name · avg sale price`) or add one by hand. Models
  without a price are flagged amber — **their sales won't count until priced**.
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
says where it came from:

- **Shipment — came in on a truck.** A delivery that just arrived.
- **Existing stock — already in the building.** Machines you already have and are
  only now entering into the system. Set the starting stage to match the work
  already done on them: stock that is tested and cleaned should start at
  *Already cleaned*, not Unprocessed, or your workers get credited for work they
  never did.
- **Returns batch.** Customer returns. These run a separate flow that only
  returns staff can scan.

Shipments and existing stock behave identically once entered — the distinction is
recorded so your paperwork doesn't call a shelf of old stock a delivery.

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

### Throwing a machine out

Technicians, cleaners and returns staff can trash a machine; packers cannot — by
that point it has already passed two people.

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

### The admin scanner opens in Verify only

When you (an admin) open the scanner, it starts in **🔍 Verify only** — it reads
a sticker and tells you where that machine is, and **moves nothing**. Scan a
whole pallet to check it; nothing changes. This is deliberate: an admin scanning
is almost always looking, not doing production work, and it should be impossible
to nudge a real machine forward by accident.

To actually move machines as an admin, tap the band to switch off Verify only
and pick a station — it then warns *"this DOES move machines."* Workers on their
own accounts are always in move mode; only the admin scanner defaults to verify.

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

### Where you see it — Finance has three tabs

- **Sales** — revenue: shipped to customers, sold to clients, minus returns, with
  the chart and the returns-per-person table.
- **Payroll** — every worker's hours, machines, hourly pay, per-machine pay and
  total, for the period.
- **Profit & loss** — the real bottom line: revenue − payroll − expenses. This is
  where you enter and manage expenses too.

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

### Setting what things sold for — Inventory ▸ Items processed ▸ Fulfilled

You never have to price anything before it ships. Sell five Pixies on Tuesday,
then open the **Fulfilled** tab: every day's sales are listed, grouped by day and
model. Type $100 against Tuesday's Pixies and that is the price **from Tuesday
onward** — Wednesday's, Thursday's and every future sale are $100 too, with
nothing more to enter.

Come back only when the price actually changes. Put $120 on a later day and that
day forward becomes $120, while the days before it stay $100. A price is saved
forever until a newer one supersedes it, so the story of what each period was
worth never changes on its own.

**The first price you set also reaches backwards.** Anything sold before it that
was never priced — still sitting at $0 — gets filled in at that price too, so no
sale is left counting as nothing. Sales that already recorded a real price are
never touched; to change one of those, set the price on its own day.

- A day with a price change carries a small **SET** tag. Prices before your first
  entry are filled in by it, as above.
- Entering an older price after a newer one is safe: it fills only the stretch up
  to the next change and leaves later prices alone.
- *Remove this price change* on a day deletes just that change; the stretch it
  covered falls back to whatever came before it.

### Updating prices — re-uploading the master list

**Only the model number column is required.** Item name and price are optional —
upload the entire list with no prices at all, take machines in, and print
stickers the same day. Prices can be filled in whenever, by re-uploading or by
editing a model on the Catalog tab. A model with no price simply counts as $0
when it sells, which is why the Catalog tab reminds you which ones are still
blank.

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
  what, how many are untouched, and which ones still have no price. Then you
  press Apply, or Cancel.

**Changing a price never changes a sale that already happened.** Each machine
records what it sold for at the moment it is marked Fulfilled. Correct a price
in the catalog and last month's numbers stay exactly as they were; only future
sales use the new price. Client bulk moves have always worked this way.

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
- **Verify without moving anything:** on the scanner, admins can switch to
  **Verify only**. It reports the machine's current stage and does not write a
  thing. Never test a fresh sticker with a normal scan — that would advance the
  unit and inflate a worker's numbers.

---

## 11. Code map

```
src/lib/db.ts        one data layer, two backends (Supabase Postgres or local SQLite)
                     + migrate(): all schema migrations, idempotent
src/lib/scan.ts      THE state machine — every scan validated + logged in a transaction
                     also createUnits(), bulkMoveToBuyer(), intakeReturn()
src/lib/metrics.ts   every dashboard number, computed from the scans table
src/lib/auth.ts      sessions, password hashing, requireAdmin/requireView/canWrite
src/lib/types.ts     shared types, START_STAGES, EXPENSE_CATEGORIES
src/lib/seed.ts      demo data (local practice DB only — disabled on production)
src/lib/format.ts    money/date/duration helpers, periodRange()

src/app/scan/        the worker's phone scanner (camera + type-it-in fallback)
src/app/admin/       dashboard, inventory, intake, clients, employees, finance,
                     catalog, trash-reasons, scans, losses, processed, test
src/app/api/scan     the endpoint phones call
src/app/api/backup   the nightly backup job
src/components/      shared UI (nav, account menu, cards, pickers, icons)
scripts/             download-backup.js, restore-backup.js
```

**Navigation (5 tabs):** Dashboard · Inventory (Stock/Intake/Returns) · Clients ·
Team · Finance. Scan log, Settings, Scanner and Log out live in the account menu
(top right). Losses and the stage drill-downs are reached from the dashboard.

---

## 12. Open items / decisions not yet made

1. **Hours for non-scanning staff.** An Account Manager who never scans shows
   0 hours. Options discussed: add a clock in/out button for non-scanning roles
   (recommended), or track their pay outside the system. **Not built — awaiting
   your decision.**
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
| Sales look too low | Check Settings → Catalog for models with no price (flagged amber). |
| Need yesterday's data | Download the nightly backup and restore it (§5). |
| Deploy fails | Run `npm run build` locally to see the real error. |

# Unlimited Appliances — Inventory Scanning System

Live at **https://unlimitedapp.net**

### Read this first

**[HANDOFF.md](HANDOFF.md)** — what it is, current state, what to do first,
backups, and the risks worth knowing.

### Then, as needed

- **[GUARDRAILS.md](GUARDRAILS.md)** — every rule that refuses something, and
  why. **Read before removing anything**; a guardrail deleted by accident fails
  silently, months later
- **[OWNERS_MANUAL.md](OWNERS_MANUAL.md)** — running it day to day
- **[SYSTEM_REFERENCE.md](SYSTEM_REFERENCE.md)** — schema, migrations, invariants
- **[LESSONS.md](LESSONS.md)** — every mistake that shipped, and the rule it bought
- **[BUILD_LOG.md](BUILD_LOG.md)** — every decision and why
- **[ROADMAP.md](ROADMAP.md)** — what is planned, and what is knowingly deferred

---

## Run it locally

```bash
npm install
npm run dev
```

Open http://localhost:3000. For a first-ever blank database only, the bootstrap login is
**admin / admin123**. Change it immediately; production should never retain that password.

## The system in one paragraph

First upload the reusable **catalog**: model number and item name. Catalog uploads
accept `.xlsx`, `.xls`, and `.csv` files up to 5 MB / 2,000 rows; model number
are required. Then create a shipment, enter quantities for the catalog models, generate a unique QR
serial for every unit, and print the labels. Units follow a one-way flow:
**Unprocessed → Tested → Cleaned → Fulfilled**, with a mandatory reason for pulling one from stock.
A machine pulled from stock is filed automatically by model into one of four piles — **For parts**,
**Sell broken**, **Warranty**, or **Thrown out** — and only the last counts as a loss. Client sales
are recorded separately at the price agreed for that client, and can draw from working stock
(refurbished or new-in-box, priced separately) or from the Sell-broken pile. Every accepted or
rejected scanner action is saved with the employee and timestamp.

## Selling channels

Machines leave by three routes, and only the first is automated end to end:

- **eBay auctions** — the app relists them itself, every evening. A machine goes
  out of sellable stock the moment its auction opens and comes back if nobody
  buys it. See **`EBAY_RELISTER.md`**.
- **Amazon** — orders and returns sync in; Goflow does labels and money.
- **Client pallets** — bulk moves to a buyer, handled in the app.
- **Consignment** — goods already with a seller. Deals (placements), settlements
  (sales reports), and payments (incoming wires) live under the Consignment tab,
  grouped by who owned the goods. That money is not on the Finance page yet.
  A master model list is the spine both sides link to: each document line is said
  by a person to be one model in a stated number of units, with the PDF on screen
  beside the lines, and nothing counts until somebody confirms it.
  **UX rebuild open** — see `HANDOFF.md` (OPEN section + file map).

## Accounts

Four account types (role shows as a badge next to the name, top-right):

- **Workers** log in on their phone to the scanner only — the one role that
  **moves** machines. EN/ES is set per account.
- **Managers** run the floor: inventory, batches, QR labels, team roster, and a
  **verify-only** scanner (reads a unit's position, never moves it). They see
  **no money or financials of any kind** — the Finance and Consignment tabs and every dollar
  figure are hidden.
- **Partners** can view the whole admin area, money included. The one thing they
  can change is a model's price, because the partner does the buying.
- **Admins** manage everything — intake, inventory, clients, consignment, returns, catalog,
  team, finance, labels, backups. Their scanner is also **verify-only** (only
  workers move machines).

## Phone camera note

Browsers only allow camera access on HTTPS or localhost. On the desktop this just works; to test the
camera from a phone on your LAN, run `next dev --experimental-https` or use a tunnel (e.g.
`npx untun tunnel http://localhost:3000`). In production (Vercel) it's HTTPS automatically. The
type-in box works everywhere regardless, for labels the camera cannot read.

## Going to production (Supabase + Vercel)

Supabase support is built in. The app picks its database automatically:

- **`DATABASE_URL` not set** → local SQLite file (`data/app.db`) — zero-setup dev mode.
- **`DATABASE_URL` set** → Postgres (Supabase). The app creates its own tables and the default
  admin account on first run — nothing to paste into the Supabase SQL editor.

Deploy steps:

1. Create a project at [supabase.com](https://supabase.com) (free tier is fine to start).
2. Project Settings → Database → Connection string → copy the **Transaction pooler** URI
   (port 6543 — required for serverless/Vercel). See `.env.example`.
3. On Vercel: import the repo, add the `DATABASE_URL` environment variable, deploy.
4. Point **unlimitedapp.net** at the Vercel project. HTTPS (needed for phone cameras) is automatic.
5. Configure `SUPABASE_URL`, `SUPABASE_SECRET_KEY`, and `CRON_SECRET` on Vercel so nightly backups
   are stored in the private Supabase Storage bucket.
6. Log in and immediately change the bootstrap password if this is a new database.

To develop locally against Supabase instead of SQLite, put the same `DATABASE_URL` in `.env.local`.

## Stack

Next.js 16 (App Router) · Supabase Postgres · Tailwind 4 · QR labels / ZPL export ·
`@zxing/browser` camera scanning · maintained SheetJS-compatible catalog parser · Recharts · bcryptjs

## Before you change anything

Read **`LESSONS.md`** — every mistake this project has already made, and the
rule each one bought. Especially before touching money, dates, or the scanner.

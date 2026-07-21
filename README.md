# Unlimited Appliances — Inventory System

Production inventory, QR labels, warehouse scanning, clients, finance, and backups.
**Live:** https://unlimitedapp.net

### Read these three documents first

| Document | What it answers |
|---|---|
| **[OWNERS_MANUAL.md](./OWNERS_MANUAL.md)** | How do I run it? Credentials, roles, backups, restore, deploy, daily operations |
| **[SYSTEM_REFERENCE.md](./SYSTEM_REFERENCE.md)** | What exactly exists? Full schema, every file and route, business rules, verified production state |
| **[BUILD_LOG.md](./BUILD_LOG.md)** | Why is it like this? Every decision in order, with reasoning and what would justify revisiting it |

The operating reference is [OWNERS_MANUAL.md](./OWNERS_MANUAL.md). The technical reference is [SYSTEM_REFERENCE.md](./SYSTEM_REFERENCE.md).

## Run it locally

```bash
npm install
npm run dev
```

Open http://localhost:3000. For a first-ever blank database only, the bootstrap login is
**admin / admin123**. Change it immediately; production should never retain that password.

## The system in one paragraph

First upload the reusable **catalog**: model number, item name, and average sale price. Catalog uploads
accept `.xlsx`, `.xls`, and `.csv` files up to 5 MB / 2,000 rows; model number and average sale price
are required. Then create a shipment, enter quantities for the catalog models, generate a unique QR
serial for every unit, and print the labels. Units follow a one-way flow:
**Unprocessed → Tested → Cleaned → Fulfilled**, with a mandatory reason for trash. Client moves are
recorded separately at the price agreed for that client. Every accepted or rejected scanner action is
saved with the employee and timestamp.

## Accounts

- **Workers** log in on their phone to the scanner only. EN/ES is set per account.
- **Partners** can view the admin area but cannot change data.
- **Admins** manage intake, inventory, clients, returns, catalog, team, finance, labels, and backups.

## Phone camera note

Browsers only allow camera access on HTTPS or localhost. On the desktop this just works; to test the
camera from a phone on your LAN, run `next dev --experimental-https` or use a tunnel (e.g.
`npx untun tunnel http://localhost:3000`). In production (Vercel) it's HTTPS automatically. The
type-in box and USB/Bluetooth hardware scanners work everywhere regardless.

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

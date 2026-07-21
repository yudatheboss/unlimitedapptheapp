# Unlimited Appliances — Inventory Scanning System (v1)

Every unit accounted for from truck to customer, every scan tied to a name, money visible daily.
**Live at https://unlimitedapp.net**

### Read these three documents first

| Document | What it answers |
|---|---|
| **[OWNERS_MANUAL.md](./OWNERS_MANUAL.md)** | How do I run it? Credentials, roles, backups, restore, deploy, daily operations |
| **[SYSTEM_REFERENCE.md](./SYSTEM_REFERENCE.md)** | What exactly exists? Full schema, every file and route, business rules, verified production state |
| **[BUILD_LOG.md](./BUILD_LOG.md)** | Why is it like this? Every decision in order, with reasoning and what would justify revisiting it |

Original spec: `Inventory_Scanning_System_v1.pdf`

## Run it locally

```bash
npm install
npm run dev
```

Open http://localhost:3000 and log in with **admin / admin123** (change it in Employees after first login).

- No accounts or API keys needed — data lives in a local SQLite file at `data/app.db` (git-ignored).
- Go to **Admin → Test Lab → Seed demo data** to fill every page with 3 weeks of realistic history
  (4 workers, ~375 units, scans, a buyer, expenses, returns). Purge it any time from the same page.
- The Test Lab also simulates scans as any worker — same state machine as the real scanner, no camera needed.

## The system in one paragraph

Admin uploads an Excel file (model number · item name · quantity) under a **source** (Shipment N /
Warehouse Inventory), the system generates a unique QR serial per unit and prints sticker packs per
model, and one button adds everything to **Untested**. From then on every machine's life is scans:
tester → REPAIRED, cleaner → CLEANED, fulfiller → FULFILLED (or → TRASH with a mandatory reason).
Scans are one-way — out-of-order scans are rejected with an exact message and logged. The scans table
drives everything: inventory counts, the leaderboard, hours worked (first scan → last scan), profit
per employee, money made, loss per truck, buyer totals, and the financial tab.

## Accounts

- **Workers** log in on their phone → one screen: the QR scanner (camera, or type/hardware-scan).
  EN/ES per account. No access to money, wages, or admin pages (enforced server-side).
- **Admins** get everything: intake, inventory, bulk moves to buyers, returns track, catalog,
  employees + wages, dashboard, scan log, finance, Test Lab.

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
4. Point unlimitedappliances.com at the Vercel project. HTTPS (needed for phone cameras) is automatic.
5. Log in as admin/admin123 and immediately change the password under Employees.

To develop locally against Supabase instead of SQLite, put the same `DATABASE_URL` in `.env.local`.

## Stack

Next.js 16 (App Router) · SQLite (dev) / Supabase Postgres (prod) behind one data layer
(`src/lib/db.ts`) · Tailwind 4 · `qrcode` (QR generation) · `@zxing/browser` (camera scanning) ·
SheetJS (Excel intake) · Recharts (dashboard) · bcryptjs (auth)

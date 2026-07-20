# Owner's Manual — Unlimited Appliances Inventory System

Everything you (or the next developer) need to run, access, back up, restore, and deploy this
system with zero prior context. If something here disagrees with the code, the code wins.

---

## 1. What this is

A web app that tracks every appliance from truck to customer. Admin uploads an Excel file per
shipment, the system generates a unique QR sticker per unit, and from then on each machine's life
is scans: **Untested → Repaired → Cleaned → Fulfilled** (or → Trash, reason required; returns run
the same track separately). The scans table drives everything: inventory counts, the leaderboard,
hours worked, employee profit, sales, and losses.

## 2. Your data — where it lives and why it's safe

- **Database:** Supabase (hosted Postgres) — project **unlimited-appliances**, org
  **yudatheboss's Org**, region us-east-1.
  Dashboard: https://supabase.com/dashboard/project/aptndtjesdiaezxzeync
  (log in at supabase.com with the account that created it — judalapidus@gmail.com)
- **Every scan is permanent.** Each scan — accepted *and* rejected — inserts one row with the
  unit serial, model, employee id, millisecond UTC timestamp, from-state → to-state, and trash
  reason. **No code path ever updates or deletes scan rows.** The single exception is the
  "Purge all demo data" button in Settings → Test Lab, which only removes rows flagged as demo.
- **Browsing the data by hand:** Supabase Dashboard → Table Editor (spreadsheet view of every
  table) or SQL Editor (type queries). The tables: `employees`, `catalog`, `sources`, `units`,
  `scans`, `trash_reasons`, `buyers` (this is the Clients table — the internal name stayed
  `buyers`), `bulk_moves`, `expenses`, `settings`.
- **Capacity:** free plan includes 500 MB. A scan row is ~150 bytes — that's room for literally
  millions of scans. When revenue justifies it, Supabase Pro ($25/mo) adds point-in-time database
  recovery on top of our own backups.

## 3. Credentials — where they are

All secrets live in **`.env.local`** in the project folder (never committed to git — verify
`.gitignore` has `.env*` before ever changing that). It contains:

| Variable | What it is |
|---|---|
| `DATABASE_URL` | Full Postgres connection string (includes the database password) |
| `SUPABASE_URL` | The project's API base URL |
| `SUPABASE_SECRET_KEY` | Server-side key used to write backups to Storage |
| `CRON_SECRET` | Shared secret so only Vercel Cron can trigger the nightly backup |

**Lost `.env.local`?** Everything is recoverable from the Supabase dashboard:
- Database password: Project Settings → Database → *Reset database password* (then rebuild
  `DATABASE_URL` in the shape
  `postgresql://postgres.aptndtjesdiaezxzeync:<PASSWORD>@aws-0-us-east-1.pooler.supabase.com:6543/postgres`
  — always the **Transaction pooler**, port 6543).
- Secret key: Project Settings → API Keys → Secret keys.
- `CRON_SECRET` is just a random string — generate a new one and update it in both `.env.local`
  and Vercel.

**App admin login:** created automatically as `admin` / `admin123` on first boot —
**change this under Employees before real use.** If you ever lock yourself out, reset it from
the Supabase SQL Editor (ask any developer to hash a new password with bcrypt and
`UPDATE employees SET password_hash='...' WHERE username='admin'`).

## 4. Backups — automatic, plus how to restore

- **Automatic:** once deployed on Vercel, `/api/backup` runs **every night at 07:00 UTC**
  (Vercel Cron, configured in `vercel.json`). It dumps every table to a JSON file in the
  **private `backups` bucket** in Supabase Storage. View them: Dashboard → Storage → backups.
- **Manual backup any time:** log in as admin and open `https://<your-domain>/api/backup`.
- **List / download backups from a terminal:**
  ```bash
  node scripts/download-backup.js                 # list
  node scripts/download-backup.js <filename>      # download
  ```
- **Restore (tested and working):**
  ```bash
  node scripts/restore-backup.js <backup-file.json>
  ```
  It shows what's in the backup, asks you to type `restore`, then replaces the database contents
  inside a single transaction (if anything fails, nothing changes). Everyone logs in again after.

## 5. Hosting (Vercel) — already deployed

- **Vercel account:** judalapidus (team "judalapidus-gmailcom's projects"), project
  **unlimited-appliances**: https://vercel.com/judalapidus-gmailcoms-projects/unlimited-appliances
- **Domain:** unlimitedapp.net (registered at Dynadot) is attached to the project. DNS at Dynadot
  must point to Vercel — either set the domain's nameservers to `ns1.vercel-dns.com` and
  `ns2.vercel-dns.com`, or add an A record `@ → 76.76.21.21` and CNAME `www → cname.vercel-dns.com`.
- The four env vars from `.env.local` are set in the project (Production). The nightly backup cron
  is active. The auto-generated `*.vercel.app` URLs are locked behind the Vercel login
  (deployment protection) — the public site is the custom domain only.
- **To redeploy after code changes:** `npx vercel deploy --prod --token <VERCEL_TOKEN from .env.local>`
  (token expires 2026-08-18 — make a new one at vercel.com/account/settings/tokens), or connect the
  GitHub repo in the Vercel project settings so every push deploys automatically.

## 6. Running it locally

```bash
npm install
npm run dev        # http://localhost:3000
```
With `DATABASE_URL` set in `.env.local` this talks to the **production** Supabase database.
To experiment safely, comment out `DATABASE_URL` — the app falls back to a throwaway local
SQLite file at `data/app.db`. Settings → Test Lab can seed/purge fake data for practice.

## 7. Day-to-day operations

- **Hire:** Employees → + Add employee (role Worker, pick their station, wage, language).
  **Fire:** open the employee, untick Active — their login stops working immediately.
- **Catalog first (one time):** Settings → Catalog → upload the standardized sheet (columns:
  model number, item name, avg sale price). Re-upload any time to update prices / add models.
- **Truck arrives:** Intake → Create source → type how many of each model came in → *Generate
  stickers → print* → workers sticker the machines → *Add to Untested*.
- **A model with no sale price** shows a warning in Catalog — its sales won't count dollars
  until the price is set.
- **Bulk sale / consignment:** Clients → pick client, model, quantity — moves cleaned units in one action.
- **Return arrives:** Inventory → Returns → scan/type the serial.
- **Watch the business:** Dashboard. Click any number to drill in. Click any employee's name
  for their scan-by-scan day.

## 8. How the code is organized

```
src/lib/db.ts        one data layer, two backends: Supabase Postgres (DATABASE_URL set) or SQLite
src/lib/scan.ts      THE state machine — every scan validated + logged here, in a transaction
src/lib/metrics.ts   every dashboard number, computed from the scans table
src/lib/auth.ts      sessions, password hashing, admin/worker guards
src/lib/seed.ts      demo data seed/purge (Test Lab)
src/app/scan/        the worker's phone scanner (camera + hardware-scanner input)
src/app/admin/       every admin page (dashboard, intake, inventory, employees, finance…)
src/app/api/scan     the scan endpoint the phones call
src/app/api/backup   the nightly backup job
scripts/             download-backup.js, restore-backup.js
```

## 9. If things go wrong

| Symptom | Do this |
|---|---|
| App can't reach the database | Supabase Dashboard → is the project paused? (Free projects pause after ~1 week of zero traffic — click Restore. The nightly backup counts as traffic once deployed, so this shouldn't happen.) |
| Worker's camera won't open | Camera needs HTTPS — use the deployed site, not an IP address. The type-in box always works. |
| Wrong scan got recorded | It stays in the log (that's the audit trail). The unit's *state* can be corrected by an admin via a return-intake or the next legal scan. |
| Need yesterday's data | Download the nightly backup from Storage and restore it (section 4), or restore just what you need by reading the JSON. |
| Vercel deploy fails | `npm run build` locally to see the real error. |

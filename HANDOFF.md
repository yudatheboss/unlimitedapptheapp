# Handoff — Unlimited Appliances Inventory System

**Live: https://unlimitedapp.net**

Start here. This page tells you what the system is, what state it is in, what to
do first, and where everything else is written down.

| | |
|---|---|
| Live site | https://unlimitedapp.net |
| Hosting | Vercel — team `judalapidus-gmailcoms-projects`, project `unlimited-appliances`, **Hobby plan** |
| Database | Supabase Postgres — project ref `aptndtjesdiaezxzeync`, region us-east-1 |
| Domain | unlimitedapp.net, registered at Dynadot, nameservers → Vercel |
| Timezone | **America/New_York** — every date, hour and day boundary in the app |
| Source code | **only on this Mac**, at `~/Desktop/unlimitedapptheapp` — see *Risks*, below |

---

## 1. What it does, in one paragraph

Every appliance gets a QR sticker with its own serial. From then on the machine's
life is scans: workers scan it on their phones as they test, clean and ship it.
The scan is the only thing that moves a machine, and every scan is kept forever.
Everything else — inventory counts, who did what, hours worked, sales, losses,
returns — is worked out from that one table. Nothing is entered twice.

---

## 2. The flow

**Refurbished** — cleaning is the only step every machine must pass. Repair is a
detour for the ones that need it:

    a mug                UNPROCESSED → CLEANED → FULFILLED
                                       cleaner    packer

    a broken machine     UNPROCESSED → REPAIRED → CLEANED → FULFILLED
                                       technician  cleaner   packer

**New in box** — sealed, sold as-is, never repaired or cleaned:

    UNPROCESSED → NEW → FULFILLED
                  technician or cleaner, then packer

Every other combination is refused. Verified by running all of them:

| unit is | technician 🔧 | cleaner 🧼 | packer 📦 |
|---|---|---|---|
| Unprocessed | **→ Repaired** | **→ Cleaned** | blocked |
| Repaired | blocked | **→ Cleaned** | blocked |
| Cleaned | blocked | blocked | **→ Fulfilled** |
| New (in box) | blocked | blocked | **→ Fulfilled** |
| Fulfilled / Trash / Sold | blocked | blocked | blocked |

Either track can go to **Trash** (reason required, technician/cleaner/returns
only) or be sold in bulk to a **Client**. A machine that comes back becomes a
**Return**, re-runs the flow on its own track, and takes its sale price back off
the books.

---

## 3. Current state

    catalog        60 models      (uploaded, 26 still without prices)
    employees       2             Yehuda67 (admin) · brenda (worker/cleaner)
    clients         1             VIPLiquidations
    trash reasons   3
    units           0             nothing taken in yet
    scans           0

There is **no test or demo data** in production. Everything created while
building and testing was deleted afterwards.

---

## 4. Do this first

1. **Get the code off this Mac.** It exists nowhere else. See *Risks*.
2. **Turn on the local backups** — one command, in *Backups*.
3. **Change the admin password** if you have not already.
4. **Connect Resend** so password-reset emails actually send (§3 of the manual).
5. **Add each worker's phone to the home screen** — on iPhone that is the only
   way the camera permission sticks. See the manual.
6. Take in your first batch: Inventory → Intake.

---

## 5. Backups

Three independent copies. The first two exist and run; the third needs one
command from you.

| What | Where | How often | Covers |
|---|---|---|---|
| Nightly database dump | Supabase Storage, `backups` bucket | daily, 3am ET | a bad edit, a deleted row |
| **Local database dump** | `~/UnlimitedAppBackups` | every 4h *once enabled* | Supabase itself going away |
| Code bundle | `~/UnlimitedAppBackups/unlimitedapp-code.bundle` | manual | this Mac's disk |

**Turn on the local backups (do this):**

```bash
cp scripts/com.unlimitedapp.backup.plist ~/Library/LaunchAgents/
launchctl load ~/Library/LaunchAgents/com.unlimitedapp.backup.plist
```

Then it runs itself every 4 hours and at login. Check with
`launchctl list | grep unlimitedapp`; the log is `~/UnlimitedAppBackups/backup.log`.

Run one by hand any time: `node scripts/backup-local.js`
Or to a external drive: `node scripts/backup-local.js /Volumes/YourDrive`

**Why the local one matters.** The nightly backup is stored *inside the same
Supabase project as the database*. If that project is deleted, suspended for
billing, or its key is compromised, the database and every backup go together.
The local copy is the only one that survives that.

**Restore:** `node scripts/restore-backup.js <file.json>` — shows what is in the
file, makes you type `restore`, then replaces the database inside one
transaction. If anything fails, nothing changes.

**Refresh the code bundle** after significant work:
`git bundle create ~/UnlimitedAppBackups/unlimitedapp-code.bundle --all`

**Vercel is on the Hobby plan, which allows one cron per day.** More frequent
server-side backups need Vercel Pro ($20/mo). The 4-hourly local job covers this
for free, as long as the Mac is on.

---

## 6. Risks worth knowing

**The code is on one disk.** 40 commits, no remote. If this Mac dies, the
application is gone — the site keeps running, but nothing can be changed or
rebuilt. The bundle in `~/UnlimitedAppBackups` is a stopgap; a private GitHub
repo is the real fix, and it also makes deploys automatic instead of needing the
Vercel token that **expires 2026-08-18**.

**There is no undo.** Nothing can reverse a scan, delete a unit, remove a batch,
or fix a condition set wrong at intake. A mistake is permanent without direct
database access. This is the largest known gap.

**Intake has no quantity cap.** Typing `99999` creates 99,999 permanent units.

**Partners can write in three places** (scan log, print log) despite being
documented as view-only.

**Known-wrong numbers.** "Value produced" per employee counts the full sale price
at every stage, so one $200 machine reads as $600. "Machines handled" counts
scans, not machines. Hours are first-scan-to-last-scan, so one scan in a day
reads as zero hours. These are on the fix list, not fixed.

---

## 7. Where everything else is

| Document | What is in it |
|---|---|
| **OWNERS_MANUAL.md** | How to run it day to day — every screen, every workflow, credentials, roles, printing 6,000 stickers, pricing, returns |
| **SYSTEM_REFERENCE.md** | Exact database schema, every migration, the rules the system must never break, file map |
| **BUILD_LOG.md** | Every decision made and why, in order |
| **README.md** | One-page index |

---

## 8. Getting in

Admin: `unlimitedapp.net` → username `admin`. Forgot it? **Forgot your password?**
on the login screen (needs Resend connected). Locked out entirely and email not
working? A developer can mint a one-time link straight into the
`password_resets` table — see the manual.

Workers only ever see the scanner. They cannot reach the admin area at all.

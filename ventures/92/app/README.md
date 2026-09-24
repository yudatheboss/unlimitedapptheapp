# 92: investor portal

The day-one product from `docs/PLAN.md` §7 Phase 1. A separate app from the
warehouse: its own `package.json`, its own database, nothing imported from the
parent repo. It can move to its own repository as is.

Next.js 16 (read `node_modules/next/dist/docs/` before changing anything, the
APIs differ from older versions), React 19, Tailwind 4, SQLite locally and
Postgres in production.

## Run it

```
npm install
SETUP_TOKEN=pick-a-long-random-string npm run dev     # http://localhost:3092
```

Open `/setup`, enter the token and create the first admin. The page closes
for good once an admin exists.

```
npm test          # the deal arithmetic, including the FANATICS figures from the plan
npm run typecheck
npm run lint
npm run build
```

## Deploy to Vercel

1. Import this repository at vercel.com/new. Framework: Next.js. No build
   settings to change.
2. Environment variables:
   - `DATABASE_URL`: a Postgres connection string. On Supabase use the
     transaction pooler (port 6543). Required: without it the app falls back
     to a SQLite file, and Vercel's filesystem is read-only.
   - `SETUP_TOKEN`: a long random string.
3. Deploy, open `/setup`, create the admin, then delete `SETUP_TOKEN` and
   redeploy.

Tables are created on first boot. The full flow has been run against both
SQLite and Postgres 16.

## How it works

**Invite only.** An admin creates an invite link on `/admin/investors`. The
investor creates an account, attests to accredited status, and sees nothing
until an admin approves them. There is no public sign-up, because a public offer
is general solicitation under Reg D 506(b).

**A deal's life:**

| Status | What happens | Who moves it |
|---|---|---|
| `draft` | Admin sets terms. Investors cannot see it. | Admin opens it (needs wire instructions) |
| `open` | Investors commit. Terms are frozen. Each commitment is pending until the wire lands. | Admin marks each wire received, then closes the raise |
| `funded` | The cap table is written once from funded commitments. The unfunded rest belongs to 92. | First settlement moves it to selling |
| `selling` | Admin records units sent to the seller and each settlement received. | Admin closes it |
| `closed` | Read only. | |

**The split is a fixed percentage from the first sale.** An investor who funds
X% of the raise holds X% of the investors' share of the owners' pool. Every
settlement is divided by those stakes the day it arrives, with the cents
allocated so the parts always add back to the total. Nobody is repaid first.

**Settlements are recorded as stated.** `received` is what arrived in the
deal's account after the seller's split and fees. It is never recomputed from
gross sales.

**Payouts.** "Record paid" on a deal writes one distribution per investor for
exactly what they are owed (earned less already paid), computed inside the
transaction, so a double click pays nobody twice. The app records payments; it
does not move money.

## Rules this code keeps

- **Money is integer cents** everywhere. Dollars exist only in form fields and labels.
- **Every server action checks permission itself.** A hidden page is not a guard.
- **History is added, not overwritten.** Accreditations and review decisions
  are a new row each time, the cap table is written once, and every action goes
  to `events`, shown as Activity on `/admin`.
- **Queries run one after another**, never nested inside `Promise.all`.
- **No sideways scroll on a phone.** Checked at 375px on every page.

## Not built yet

Per the plan, deliberately left for later: document storage (subscription
agreements, statements, K-1s), e-signature, third-party KYC and accreditation
verification, email notifications, ACH payouts, oversubscription allocation,
the consignment-seller portal, and a public marketing site.

## Files

| Path | What |
|---|---|
| `src/lib/deal-math.ts` | All deal arithmetic. Pure, tested. |
| `src/lib/money.ts` | Cents formatting, parsing, exact allocation. |
| `src/lib/db.ts` | Schema and the SQLite/Postgres drivers. |
| `src/lib/auth.ts` | Sessions, standing, `require*` guards. |
| `src/lib/queries.ts` | Every read. |
| `src/app/actions.ts` | Sign in, invite acceptance, first admin. |
| `src/app/deals/actions.ts` | Commit, withdraw. |
| `src/app/admin/actions.ts` | Everything an admin changes. |

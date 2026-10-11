# Unlimited Appliances — complete ingest for Head Developer

**READ ONLY.** This file is notes. It does not change the app, schema, scanner, or any production code.

**Repo:** `yudatheboss/unlimitedapptheapp` · **Live:** https://unlimitedapp.net  
**Ingest date:** 26 Aug 2026 · **`SCHEMA_VERSION` in code:** 66 (`src/lib/db.ts`)  
**Purpose:** a briefing so Head Developer can explain the entire app back to Yehuda without sounding like a tourist.

Claude's standing instruction files (`CLAUDE.md` → `AGENTS.md`, `GUARDRAILS.md`, `HANDOFF.md`, `ROADMAP.md`) and the core lib (`db.ts`, `scan.ts`, `types.ts`, `metrics.ts`, `sale-document.ts`, `amazon-money.ts`) were read in full. Supporting docs (`SYSTEM_REFERENCE.md`, `OWNERS_MANUAL.md`, `LESSONS.md`, `KNOWN_ISSUES.md`, `SERIALS_AND_STOCK.md`, `WAREHOUSES.md`, `BUILDING_FEATURES.md`, `GOFLOW.md`, `EBAY_RELISTER.md`, `README.md`) were read as well. Some of those supporting docs lag the code; contradictions are called out in §18.

---

## 0. How Claude expected the next bot to update the handoff and docs

Quoted from `AGENTS.md` / `CLAUDE.md` — this is the rule, not a suggestion:

> Update the docs in the same commit as the change, not in a later sweep. Docs that lag are worse than no docs — they describe a system that no longer exists and quietly mislead whoever reads them next.
>
> When a change lands, ask which of these it makes untrue and fix those:
>
> - `SYSTEM_REFERENCE.md` — schema, migrations, invariants, the state-machine truth table, routes. Any schema or scan-logic change belongs here.
> - `OWNERS_MANUAL.md` — how the business runs day to day: who may do what, what the buttons mean, what a rule implies on the floor.
> - `HANDOFF.md` — the one-page current state.
> - `README.md` — the short summary and account types.
> - `BUILD_LOG.md` — the decision and *why*, appended as it happens.
> - `ROADMAP.md` — what is planned, what just shipped.
>
> A schema change must bump `SCHEMA_VERSION` and be recorded in the migrations section. A change to who may scan what must update the truth table. New terminology must be changed everywhere it appears, not only where it was first noticed.

`HANDOFF.md` itself is introduced as:

> Read this first, then the docs in §8. It is the whole system in one page.

§8 of `HANDOFF.md` is **Backups & docs**, not a second update protocol. It lists three companion files (`OWNERS_MANUAL.md`, `SYSTEM_REFERENCE.md`, `BUILD_LOG.md`) and the backup copies. The *update* protocol lives in `AGENTS.md`. `ROADMAP.md` adds: a fresh session should read `HANDOFF.md` for the system as it exists, and `ROADMAP.md` for where it is going. Chat is short-term memory; files are permanent.

`GUARDRAILS.md` has its own pair of rules:

- Adding a guardrail means adding a row there.
- Removing one means saying so there, with the reason.

`KNOWN_ISSUES.md`: when something is fixed, **delete the row**. A list of things that are no longer true is worse than no list.

Practical consequence: `HANDOFF.md` is no longer "one page" (~2,090 lines of dated session notes stacked newest-first under `## 0-Z`, `## 0-B`, … then `## 1`–`## 9`, then later dated sections). Claude kept appending. The next agent is expected to **rewrite the current-state sections** when they become untrue, not only append. Several older HANDOFF sections are now historically true and operationally stale (see §18).

---

## 1. What this company is, in one paragraph Yehuda would recognise

Unlimited Appliances refurbishes and sells coffee machines (and some other appliances) out of **Groveland, Florida**, with a second building in **New York**. Every physical machine gets a QR serial. Workers scan it as they test, clean, pack, or scrap it. A scan is the only thing that moves a machine. Inventory counts, leaderboards, hours, piece-rate pay, and most operational numbers are derived from `scans`. Money on Amazon is *not* derived from scans — it comes from Amazon's own ledger. Client pallet sales are a quantity, not a list of serials. eBay auctions reserve a serial without changing the machine's state. Goflow is wired and **switched off**.

The owner's serial doctrine, 13 Aug 2026:

> Serial numbers don't really matter outside our warehouse. When they come in and go out doesn't really matter. What matters is that when we have the machine, we can track exactly where it started, where it ended, and whether it's tested or not.

That is why the system does **not** guess which serial a packer picked for an Amazon order as a fact, and does **not** reconstruct which serial a return used to be. A return is a machine *arriving*: book it in as the right model with a fresh sticker. ROADMAP §A ("the double scan") is the planned exception: bind order to serial at the packing bench *through Goflow*, which is a record, not a guess. `AGENTS.md` says that section is expected to change when that ships.

---

## 2. Stack, deploy, databases, migrations

### Stack

| | |
|---|---|
| App | Next.js **16.2.10**, React **19.2.4**, App Router, `src/` |
| UI | Tailwind 4, Recharts |
| Auth | bcryptjs sessions, cookie `inv_session`, 30 days |
| Scanner camera | `@zxing/browser` |
| Labels | `qrcode` package; browser print (4×6 sheet or 2×1 roll). No ZPL files. |
| Spreadsheets | `@e965/xlsx` |
| PDFs | `pdfkit` (`src/lib/pdf.ts`) |
| DB drivers | `postgres` (Supabase) **or** `better-sqlite3` (local) |
| Hosting | Vercel, project `unlimited-appliances`, team `judalapidus-gmailcoms-projects` |
| Domain | unlimitedapp.net (Dynadot → Vercel nameservers) |
| Timezone | **America/New_York** for every day/hour boundary. Timestamps stored as UTC **TEXT**. `src/lib/format.ts`, `BUSINESS_TZ` in `db.ts`. |

`CLAUDE.md` is one line: `@AGENTS.md`. There is **no** `.cursor` rules directory. `.claude/settings.local.json` is Claude Code allow-lists, not product rules. `AGENTS.md` opens with a Next.js-16 warning: APIs differ from training data; read `node_modules/next/dist/docs/` before writing Next code.

### Deploy

- Private GitHub `yudatheboss/unlimitedapptheapp` is connected to Vercel.
- **`git push` to `main` deploys.** That is the production path.
- Crons in `vercel.json`:
  - `/api/backup` — `0 22 * * *` (22:00 UTC ≈ 6pm ET in summer)
  - `/api/amazon/sync` — `0 11 * * *`
  - `/api/ebay/run` — every 10 minutes
  - `/api/ebay/poll` — every 15 minutes
  - `/api/goflow/push` — every 15 minutes (sends nothing unless a warehouse switch is on)
- `CRON_SECRET` authenticates scheduled jobs; without it they fall back to requiring an admin session.

### Two databases, one SQL dialect

`src/lib/db.ts`:

- **`DATABASE_URL` unset** → local SQLite file `data/app.db`. Zero-setup sandbox.
- **`DATABASE_URL` set** → Postgres (Supabase). Production uses the **transaction pooler, port 6543**.

SQL is written once with `?` placeholders, ISO-8601 text timestamps, integer bools. The Postgres driver rewrites `?` to `$n`. `accepted = 1`, never `accepted = true`. The `amazon` schema is **Airbyte's and exists only on production**. Finance and Losses 500 in the sandbox (`KNOWN_ISSUES.md`). Hide `.env.local` before any scanner/sandbox work so you cannot accidentally write production.

Production: Supabase project ref `aptndtjesdiaezxzeync`, us-east-1. Nightly dump goes to a private Supabase Storage `backups` bucket. Local dumps: `~/UnlimitedAppBackups` (also a private GitHub repo `yudatheboss/unlimitedapp-backups`). Row-level safety copies before any write: `~/UnlimitedAppBackups/deletions/<date>-<what>.json`.

### `SCHEMA_VERSION` and how migrations work

Constant in `src/lib/db.ts`: **`const SCHEMA_VERSION = 66`**. Stored in `settings.schema_version`.

On every `db()` open:

1. If stored version **equals** `SCHEMA_VERSION` → run `bootstrap()` only (default admin, seed trash reasons, etc.) and **skip the entire schema pass**.
2. If they differ (or first boot) → `CREATE TABLE IF NOT EXISTS` for every table, create indexes, run `migrate()` (idempotent `ALTER`s), then write the new version.

**This is the live-crash landmine (HANDOFF §0-F, LESSONS #34).** Client-paperwork columns were written under v51. Another change landed v55. Production migrated to 55. The gate then matched, so the v51 `ALTER`s **never ran**. `/admin/clients` crashed on `column m.deal_kind does not exist`. The code was present and correct. Production never executed it.

**Rule:** adding a migration always means bumping `SCHEMA_VERSION`, even when the number in the file looks current — especially with two people on one repo. Every `ALTER` is idempotent; a needless bump is one extra pass; a missed bump is a column that silently never exists.

The migration runs on the **first request that touches the database**. A redirect to login does not. After a deploy the schema can read one version behind until something real hits it.

### Tables that actually exist (from `TABLES` in `db.ts`, not from stale OWNERS_MANUAL)

App schema (not Airbyte): `warehouses`, `employees`, `sessions`, `catalog`, `platform_map`, `unit_order_link`, `auction_listings`, `auction_slots`, `sources`, `shipments`, `units`, `scans`, `print_runs`, `trash_reasons`, `buyers`, `bulk_moves`, `expenses`, `invoice_files`, `kiosks`, `password_resets`, `settings`, `unit_return_ref`, plus indexes such as `unit_return_ref_live`, `unit_order_link_live`, `unit_order_link_one_claim`, `auction_listings_live_serial`, `buyers_name_unique`.

Amazon (Airbyte, production only): `amazon."Orders"`, `amazon."OrderItems"`, `amazon."ListFinancialEvents"`, `amazon."ListFinancialEventGroups"`, `amazon."GET_FLAT_FILE_RETURNS_DATA_BY_RETURN_DATE"`, listings reports, etc.

`returns` as a table was **dropped at v35**. A leftover `INSERT INTO returns` in `scan.ts` broke booking a sold machine back in (LESSONS #27). Returns are ordinary `units` with `returned_at`.

---

## 3. Doctrine that governs almost every feature

These are not slogans. They decide what gets a table.

1. **A new feature is almost always a lens on an old one.** If the same fact can be reached from two screens, it must be one row. A returns batch is an intake batch whose units carry `returned_at`. A shipment is inventory tagged with `shipment_id`. A truck invoice is an ordinary expense with `expenses.shipment_id`. The truck page is a viewer.
2. **Data is added, never replaced.** Corrections supersede (`superseded_at`) or sit beside (`unit_order_link`, sold-swap scan rows). Never overwrite. Retire (`active = 0`), never delete. Export to a named file before retiring.
3. **One serial is one machine.** Six hundred serials means six hundred machines, always. A client sale or eBay reservation never changes the count; it changes which serial the commitment points at. `SERIALS_AND_STOCK.md`.
4. **A scan row is either work or a note.** `scans.bookkeeping = 1` is a note (`logScan(..., bookkeeping = true)`). Every query that credits a person, counts a stage, times a step or pays anyone must say `bookkeeping = 0`. `npm run check:work` fails the build otherwise. Reading one machine's history is the exception (`work-ok:`).
5. **QR coding is not bench work.** `createUnits` writes a first scan with `from_state` in `SHIPMENT | DELIVERY | EXISTING | RETURNS`. Those are not unit states. `isQrCoded()` / `notQrCoded()` in `src/lib/work.ts`. Counting them as tested overstated Florida 52% and New York 100% (19 Aug).
6. **Never change scanner or data logic without explicit permission.** Presentational work is free. `scan.ts`, `db.ts`, any `INSERT`/`UPDATE`/`DELETE`, any mutating server action, any production-data edit: ask first.
7. **Back up before every write**, to a named file, before the first `UPDATE`. Transaction + row-count assertion + verify against the backup. Never seed or test against production.
8. **No em-dash asides in anything a user reads.** One plain sentence.
9. **The phone must never scroll sideways.** `html, body { overflow-x: hidden }` under 767px. Tables scroll themselves. Header: warehouse/role/account on the top row; tabs wrap below `sm:`.
10. **Florida and New York stay separate on every screen.** A page reads `currentWarehouse(me)` and passes the id. Combined view is warehouse `0` (read-only): `warehouse_id = COALESCE(NULLIF(?,0), warehouse_id)`. Writes use `here`, never `scope`. `npm run scope:check` must stay at zero unreviewed.

---

## 4. Units, serials, stages, and `processScan`

### What a unit is

Table `units`. One row per physical machine. Primary key is `serial`.

Serial format (`createUnits` in `src/lib/scan.ts`):

```
S{batchId}-{MODEL}-{seq4}-{rand4}
```

Example: `S19-ECP3220-0001-DE6Q`. Uppercased. QR encodes that string and nothing else. Suffix alphabet skips lookalikes (`SERIAL_CHARS` drops I, L, O, 0, 1).

A machine inherits `warehouse_id` from its **batch** (`sources`), never asked for. `track` is `'main'` or `'returns'`. Condition is `REFURBISHED` or `NEW`. `disposition` is only meaningful when `state = 'TRASH'`.

`units.track` is effectively always `'main'` for stock screens. Setting `track='returns'` on a recovered machine makes it **invisible in Inventory**, which defaults to main. Returns are identified by `returned_at`, not by track. (HANDOFF §6b trap.)

### Every unit state

From `src/lib/types.ts` `UnitState`:

| State | Meaning | In the building? | Sellable? |
|---|---|---|---|
| `UNPROCESSED` | Arrived. No bench work. | Yes | No |
| `REPAIRED` | Technician tested it. Waiting for cleaner. | Yes | No |
| `CLEANED` | Cleaned, ready to sell as used (`UVG-`). | Yes | Yes (minus reservations) |
| `NEW` | New in box, ready to ship as-is. | Yes | Yes (minus reservations) |
| `TRASH` | Pulled off the resale line. **Not necessarily the bin.** `disposition` says which pile. | Physically often yes (pallet / strip / warranty) | Salvage pile can be sold to a client; parts never; trash is a loss |
| `FULFILLED` | Packer's scan. Machine left. This is when stock decrements. | No | — |
| `BUYER` | Tagged as sold to a client pallet. Guess about which serial left. | If the guess is wrong, it is still here | No (committed) |
| `VOID` | Label cancelled before it was ever a machine. Not a place a machine can be. A state so every `state IN (...)` stock query excludes it automatically. | No | — |

`IN_BUILDING` in `reserved.ts` is `('UNPROCESSED','REPAIRED','CLEANED','NEW')`. BUYER and TRASH and FULFILLED and VOID are not "on hand" for auction math.

Origin scans (not states): `SHIPMENT`, `DELIVERY`, `EXISTING`, `RETURNS` — written only as `scans.from_state` at create time.

Start stages at intake (`START_STAGES`): UNPROCESSED, REPAIRED ("already tested"), CLEANED ("already cleaned"), TRASH ("broken — to sell whole", with `disposition = salvage`). New-in-box as a *condition* creates the unit already in `NEW`.

### The two tracks of the same rails

```
REFURBISHED   UNPROCESSED ─tester→ REPAIRED ─cleaner→ CLEANED ─fulfiller→ FULFILLED
                   │                                      │
                   └──────────── cleaner ────────────────┘   (mug: skips technician)

NEW-IN-BOX    UNPROCESSED ─tester OR cleaner→ NEW ─fulfiller→ FULFILLED
              (never repaired, never cleaned)

RETURNS worker: UNPROCESSED → CLEANED (or NEW) in one scan, then → FULFILLED.
                Covers the whole journey so they never switch modes.
```

**Cleaning is mandatory; repair is a detour.** A cleaner may take an ordinary UNPROCESSED refurb straight to CLEANED. **Advanced models** (`catalog.scrap_route` is `salvage` or `warranty` — Magnifica family, Specialista/Maestro) **must be tested first**. Cleaner scanning an untested advanced machine → `NEEDS_TESTING`.

Packer also ships `TRASH` when `disposition` is `salvage | parts | warranty` (held goods leaving as a sale/claim). Plain `trash` is refused (`TRASH_NOT_ALLOWED` / "in the bin").

### `processScan` — the operational heart

`src/lib/scan.ts` `processScan(rawSerial, employee, opts)` — one transaction.

Order of operations (this is what actually runs, including things the SYSTEM_REFERENCE truth table has not fully caught up with):

1. Normalise serial (trim, upper).
2. Unknown serial → `UNKNOWN_CODE`, rejection logged.
3. **Warehouse mismatch** → refuse only when both employee and unit have a `warehouse_id` and they differ. Fail-safe: unknown passes. Code returned is `WRONG_TRACK` with a "is in {building}, not this one" message.
4. **VOID** → `VOIDED`, named ("This label was cancelled by {who} — {model}. Do not use it.").
5. No station → `NO_STATION`. `verify` station → `VERIFY_ONLY`, writes nothing useful (rejection is logged).
6. **Sold-swap** if `state === 'BUYER'` and station is not returns. Silent on success; scan continues as if the unit had the pre-sale state. `SOLD_NO_SWAP` if no stand-in.
7. **Reservation swap** if an `auction_listings` row is `live` or `sold` on this serial — unless a fulfiller is packing a **sold** auction (that is the sale completing). Silent hop; refuse with `SOLD_NO_SWAP` if nothing free.
8. Returns-track machine scanned by tester/cleaner/fulfiller → `WRONG_TRACK`. **The other direction is allowed:** a returns worker may scan main-track stock. Owner has not decided whether that is wanted (ROADMAP).
9. `FULFILLED` + returns station → `intakeReturn` path: 2-day minimum (`RETURN_MIN_MS`), then back to UNPROCESSED with `returned_at`.
10. Trash mode (see §4b).
11. Mark-new (`opts.markNew`): tester or cleaner, from UNPROCESSED / REPAIRED / **CLEANED**, confirmation tap (`CONFIRM_MARK_NEW`).
12. Ordinary station transition. Packer shipping NEW asks `CONFIRM_NEW` first.
13. `UPDATE units SET state = ? WHERE serial = ? AND state = ?`. If `changes !== 1`, refuse `ALREADY_PAST` (someone else got there). Never stamp `sold_price` on fulfilment (removed 2 Aug: that copied `catalog.avg_price`, the *client* price, onto Amazon shipments).

Constants: `SELF_CLEAN_UNDO_MS` = 15 minutes. `RETURN_MIN_MS` = 2 days. `STRIP_REASON_ID` = 4 (in `types.ts`, shared with the trash-reasons admin page).

`POST /api/scan` is the move. `POST /api/verify` is read-only, zero writes, and is the path for an admin/manager who is only looking.

**Code vs GUARDRAILS on who may move.** `GUARDRAILS.md` §2 still says `/api/scan` rejects admin and manager and “only workers move machines.” **That is no longer the route.** `src/app/api/scan/route.ts` now refuses **partners only**. The comment in the route is explicit: admin used to be turned away regardless of stations, which meant the owner could not process a return without borrowing a worker’s login. Nothing was loosened for its own sake — an account with no station still cannot move anything (`NO_STATION`). An admin or manager who is *given* a real station on the employee page scans on the same terms as a worker. `src/app/scan/page.tsx` sets `verifyOnly` when they hold `verify` or hold no work station. The old live/verify *toggle* was removed after it knocked new-in-box units back to be re-cleaned; the replacement is “give them the station, or don’t.”

### 4b. Removing a machine (trash mode)

Worker sees: **slide → scan → tap**. Never told which pile. Destination is computed:

```
disposition = station is tester
                ? reason.disposition ?? model.scrap_route ?? 'trash'
                : 'trash'
```

Same button, three destinations:

| Tap | Magnifica (`salvage`) | Specialista (`warranty`) | Aeroccino (none) |
|---|---|---|---|
| Broken beyond repair | sell-broken pallet | warranty pile | bin |
| Extremely dirty | same | same | bin |
| I'm taking parts off it | strip pile | strip pile | button not shown |

Only testers may scrap a model with a `scrap_route`. Cleaners/returns on those models → `TRASH_NOT_ALLOWED`. Packers cannot scrap at all.

Strip reason id **4** is `active = 0` on purpose and appended by id. Do not "fix" this.

**Live mine, documented and left:** trash reason id **6** carries `disposition = 'trash'` and is pinned to jancinto. A reason's disposition beats the model. If he ever scrapped a Magnifica with it, it would go in the bin, not onto the pallet. Never happened. Only the strip reason should carry a disposition.

Re-classification (TRASH → different pile) **adds** a row. Self-correction of your own last stop **rewrites** that scan. Those are different. Counts of removals must take the **latest** TRASH scan (`LATERAL` in `lossPerSource`).

The bin is terminal. A stripped machine can only go to the bin. A shelf is not a destination you can arrive at twice.

### 4c. `createUnits` and `bulkMoveToBuyer`

`createUnits(sourceId, model, qty, startStage, condition, author)` generates serials, inserts units in the batch's warehouse, writes the origin scan. A returns-kind batch stamps `returned_at`. Starting in TRASH must pass `disposition` explicitly (usually `salvage` for "bought broken to sell broken") so it does not land as a loss.

`bulkMoveToBuyer(...)` tags the oldest N free units `BUYER`. **`bulk_moves` holds no serial.** Columns: `buyer_id`, `model_number`, `quantity`, `sale_price`, `pool`, `deal_kind`, paperwork fields, `warehouse_id`, `performed_at`. Filters `notReserved`. Reports `heldByAuction` if it comes up short rather than quietly moving fewer. Warehouse is passed by the caller as `currentWarehouse(admin).id` — not read off the client (clients are shared; a pallet leaves one dock).

---

## 5. Buildings / warehouses

`src/lib/warehouse.ts`, table `warehouses`. Groveland is id **1** (`EBAY_WAREHOUSE_ID`). New York is id 2. Combined view is cookie value **0**.

Cookie: `inv_warehouse`. Only admin and partner may switch (`canSwitchWarehouse`). Everyone else is pinned to `employees.warehouse_id`.

**As of 25 Aug 2026 both buildings do the full range of work.** `warehouses.refurbishes` is 1 for both. Two functions (`stationsAllowedAt`, `statesAllowedAt`) claimed New York was fulfilment-only and **were never called**. New York held five `VOID` units the whole time those were supposedly forbidden. They were removed rather than wired up. **What a building can do is the stations its workers hold.** New York was "finished stock only" because its three workers held `fulfiller` alone.

Settled decisions that still hold:

- **eBay is Groveland only.** `sellsOnEbay()`. `/admin/ebay` and all seven actions refuse other buildings. Auction tables have no `warehouse_id` on purpose.
- **No transfers between buildings.** New York buys its own stock. A New York shipment that the customer returns arrives at Groveland as a new intake.
- **Clients (`buyers`) are shared.** A sale (`bulk_moves`) belongs to a building. Until 25 Aug clients were per-warehouse, which meant a Florida client did not exist in New York.
- **Catalog, trash reasons, settings, platform_map, auctions, scans** are shared (scans inherit the unit's building).
- **Units, sources, shipments, employees, kiosks, expenses, bulk_moves** belong to a building.

A scan cannot cross buildings (fail-safe as above). `npm run scope` / `scope:check` is the audit. Ten queries are marked `scope-ok:` as whole-business (finance totals, always-keep-one-admin, unique client names).

`KNOWN_ISSUES.md` still says "New York has no staff and no station" in one row; HANDOFF 19 Aug says New York held 25 Theragun G3PRO plus 3 Arte Evos, all NEW, and nobody could scan them because all eight employees and the only kiosk were Florida. Treat staff as a live fact to check, not a frozen sentence.

---

## 6. Inbound shipments vs outgoing client lots

### Inbound

Four `sources.kind` values (`SOURCE_KINDS`):

| kind | Meaning | Origin scan `from_state` |
|---|---|---|
| `shipment` | Came in on a truck | `SHIPMENT` |
| `existing` | Already in the building when the system started | `EXISTING` |
| `delivery` | Stock we ordered in to resell | `DELIVERY` |
| `returns` | Customer returns batch | `RETURNS` |

A **shipment** (`shipments` table) is a grouping over batches, plus cost. Cost is ordinary `expenses` with `shipment_id`. Standing (earned + still-on-floor − paid) is computed in `src/lib/shipments.ts`. A scrapped machine is **not** charged against its truck twice: it contributes nothing to earned and nothing to projected, and is not subtracted again. The load already paid for it in the cost.

Intake UI: `/admin/intake` (under Inventory). Kiosk at `/kiosk` for labelling. Admin intake is `IntakeComposer`. No quantity cap: typing 99999 creates 99999 permanent units.

`VOID` cancels a misprint: admin only, one serial, only while nobody has used it (not merely "UNPROCESSED" — New York books NEW). Restore was **removed 20 Aug** at the owner's request. Print a new sticker.

### Outgoing client lots

`/admin/clients`, table `buyers` (the word "Clients" is the UI; the table stayed `buyers`). VIPLiquidations was the first client and is still the named one in older snapshots.

Sale form (`ClientMoveForm.tsx`): pick shelf first.

| Pool | Shelf | Price |
|---|---|---|
| `stock` / refurbished | `state = 'CLEANED'` | `catalog.avg_price` |
| `stock` / new | `state = 'NEW'` | historically `price_new`; prices have been consolidating onto `avg_price` |
| `salvage` | `TRASH` + `disposition = salvage` | typed by hand |

The strip pile (`parts`) is **never offered**. Those machines exist so the technician can build complete units.

`deal_kind`: `sale` or `consignment`. Consignment has no per-unit price on the document; split % is typed. HANDOFF: VIPLiquidations bought 48 Vertuo Pop Liquorice Black as consignment, VIP ORDER #009.

Backdating `movedAt` is supported on `bulkMoveToBuyer` ("log past deals"). Combined with the sold-swap inheriting the **original** sale timestamp, this is load-bearing: restamping today would refund a cheap deal's machine at an expensive deal's price (`intakeReturn` comments this).

Unique client names: `LOWER(TRIM(name))` index (v45). Double-click on 7 Aug created "Dan Heisler" twice, 1.26 seconds apart. A repeat redirects as success.

---

## 7. Documents / PDFs / invoices

Three different objects, one storage bucket, one `invoice_files` table.

**CHECK constraint (v46):** a row has *either* `expense_id` *or* `bulk_move_id`, never both, never neither. Otherwise Finance and Clients would each show the file as theirs and count the money twice.

1. **Uploaded expense invoices** — scanned paper, attached to `expenses`. Direct browser upload to Supabase (signed URL) because Vercel caps serverless bodies at 4.5MB. `ExpenseFiler.tsx`, `CostBox.tsx` for trucks. `src/lib/invoices.ts`, `/api/invoices/[id]`, `/admin/finance/invoices`.
2. **Generated client documents** — `src/lib/sale-document.ts` + `src/lib/document.ts` + `src/lib/pdf.ts`. Built **once** at sale time, stored with `generated = 1`. `/api/sale-document/[id]` serves **that file**, never a fresh render. A later address change cannot rewrite paperwork somebody already holds. Regenerate archives the previous row. Admin only.
3. **Catalog spreadsheet** — still posts through a server action (`CatalogUpload.tsx`). ROADMAP: will 413 on a large enough file.

Sale vs consignment document:

| | Sale | Consignment |
|---|---|---|
| Title | Invoice | Sale & Profit-Share Agreement |
| Other party | BILL TO | SALES PARTNER |
| Per-unit price | shown | **none** |
| Split clause | none | typed `split_pct` |

Supplier address is the **building the pallet left** (`warehouses.address*`, v66), falling back to `settings.company_*`. Company editor: `/admin/settings/company`. Client address lives on `buyers`, edited at `/admin/clients/[id]`.

Freight the **client** pays is billed on the sale document (`bulk_moves.client_freight`, summed). Freight **we** paid is an expense tagged to the sale (`expenses.bulk_move_id`) and does not appear on their paperwork. Client-paid freight was missing until 25 Aug 2026 (`27b5327`).

`bulk_move_notes` (v49) still exists and is unread. After-the-fact notes were the wrong idea; `sale_note` is written with the deal.

---

## 8. Fulfillment — Amazon, eBay, packer

Stock leaves on the **packer's scan** (`CLEANED|NEW|held-TRASH → FULFILLED`), never on the marketplace sale. A sale is a promise; a scan is a machine going out the door.

### Amazon

Merchant-fulfilled (FBM). Orders and returns land in the `amazon` schema via Airbyte (~6 hour / daily). `platform_map` translates ASIN → our model. `unit_order_link` infers which fulfilled serial claimed which order (`src/lib/order-linking.ts`): most recent unclaimed Amazon order of the same model and grade in a 21-day window before ship. Confidence `inferred` vs `confirmed`. A return can upgrade a link; old row is superseded. Unique indexes: one live link per serial per platform; one claim per order line.

This pairing is **explicitly a guess**. Yehuda is right that guessing is stupid. ROADMAP biggest hole: 144 fulfilled machines earn nothing on Finance because they never match (eBay not connected in `platform_map`, plus ASINs pointing at models that have never been labelled — `EN124S` 130 sales / 0 machines, `BCO430` 89 / 0). The count grows.

`units.sold_price` is **not** written on Amazon fulfilment anymore. It is still written on client bulk moves.

Returns: kiosk scans tracking / order / RMA. Amazon first (local `amazon` tables), then eBay Post-Order API (`src/lib/ebay-returns.ts`). FedEx 12-digit tracking had been rejected as "not recognised". A return is booked as a new returns-track machine of the right model. eBay returns have no SKU; model is parsed from listing title.

### eBay auctions — Groveland only

Full account: `EBAY_RELISTER.md`. Code: `src/lib/relist.ts`, `ebay.ts`, `auction-poll.ts`, `auction-orders.ts`, `auction-attribution.ts`, `reserved.ts`.

- `auction_slots` = the playbook (model, start_time NY, duration, price, min_stock, target, promo, `every_days` **stored but never read** — harmless today because auction length equals repeat).
- `auction_listings` = one row per run. Unique live serial. Status: `live | sold | cancelled | shipped` (v65). `slot_id` (v64) so two listings of one model (Opera boxed vs unboxed) do not satisfy each other.

Relister uses Trading API `RelistItem` ("Sell similar"), not `createOffer`. Reserves by inserting a `PENDING-` row **before** calling eBay, then fills the id; deletes the row if eBay refuses. SKU is `skuFor()`: condition prefix then model (`NEW-` / `UVG-`). Hardcoding `UVG-` would have listed a sealed Maestro as refurbished.

Armed only by `EBAY_RELIST_ENABLED`. Dry run unless that is set. `?live=1` cannot override. Acts only within 25 minutes of the slot's New York hour (auctions end at the clock time they began). Cron every 10 minutes because Vercel UTC drifts across DST. "Relist today" was **deleted** (it overrode the stock-minimum safety rail). Empty listings switch themselves off.

Reservation is a **lens**, not a state. Machine stays CLEANED/NEW/whatever. `available = onHand − reserved`, computed, never stored. Packer's scan of a *different* serial hops the reservation. Packer's scan of the *sold* serial completes it. Poller writes by default (records what eBay already did). Shipped eBay order can release whatever serial actually left (`reconcileAuctionOrders`, fixed 24 Aug after format-change + first-page-only bugs held 15 sold auctions).

### Packer flow on the phone

Fulfiller station. CLEANED → FULFILLED. NEW → confirm "is this new in the box?" → FULFILLED. Held TRASH (salvage/parts/warranty) → FULFILLED. If the sticker is BUYER, sold-swap runs first and they just see a normal pack. If it is reserved, reservation hops first unless they are packing that sold auction.

No second scan of the shipping label yet. That is ROADMAP §A.

---

## 9. Amazon money / `ListFinancialEventGroups`

`src/lib/amazon-money.ts` — this is the source of truth for Amazon P&L lines.

**What it measures:** everything Amazon sold, not everything we scanned. An earlier version counted 176 scanned machines against 6,697 Amazon shipments and called that revenue.

**Date basis in the CODE:** sales are dated by `Orders.PurchaseDate` (when the customer ordered). Fees are joined back to that order date. Refunds matched on **order id**, not `OrderItemId` (refund lines carry `OrderAdjustmentItemId` and no `OrderItemId` — matching the latter silently returned $0 and overstated profit by $117,176). Everything clipped at `BUSINESS_START` = **2026-05-01**.

**Contradiction to quote to Yehuda honestly:** `GUARDRAILS.md` §8 and `HANDOFF.md` §6 still say "Finance dates are when Amazon *posted* the money". `LESSONS.md` #1 is the story of why settlement dating was wrong ($274k vs Amazon's $190k). `amazon-money.ts` header says order date is the only basis that reconciles with Amazon Business Reports (0.6% timezone gap: Amazon Pacific, we Eastern). Treat **the code and LESSONS #1 as current**; treat GUARDRAILS/HANDOFF posted-date sentences as stale.

`ListFinancialEventGroups` is used for **cash that actually moved**:

- `amazonBalance()` — groups with `FundTransferDate IS NULL`; sum of `OriginalTotal` **is** "still with Amazon". Do not derive this as net−payouts (LESSONS #15: that read $18,000 vs Amazon's $3,070.82). A balance takes no date range.
- `payouts(start, end)` — groups with a transfer date in range. The only genuinely cash number.

Also: `moneySummary`, `settledShare` (how much of the period's costs have arrived — below ~90% profit reads better than it will finish), `moneyByModel` (SKU map from listings **union** order history — listings report is present-tense and dropped 24% of sales into "unmapped"), `dailyMoney`, `feeBreakdown`, `ledgerFor`, `refundsByReason`, `returnLabelCosts`.

Amazon records sales tax twice (charge + negative `MarketplaceFacilitatorTax`). Counting one without the other inflates every machine by its tax.

Settlement report syncing 0 rows is unresolved and no longer blocking — `ListFinancialEvents` carries what is needed.

`/admin/finance/amazon` is the Amazon-specific drill. `/api/amazon/sync` daily. Credentials: LWA in env; `/api/amazon/test`.

---

## 10. Finance, expenses, metrics, what is and is not revenue

### Profit formula on `/admin/finance`

From `src/app/admin/finance/page.tsx`:

```
profit = amazon.net + clientRevenue − payroll − expenses
```

Where `amazon.net = gross + fees + refunds + feesReturned` (fees and refunds arrive negative). `clientRevenue` is `clientRevenueInRange` = `SUM(quantity * sale_price)` on `bulk_moves` in the window.

**What is revenue**

- Amazon item principal on non-cancelled orders since 1 May 2026.
- Client **sale** line `quantity * sale_price` (the negotiated pallet price).

**What is not revenue**

- Pre-1 May Amazon history (previous owner): 7,036 orders, $1.16M.
- **Consignment** — on the Clients page (`clientTotals`) explicitly zeroed: machines left, money has not been earned. **Caveat:** `clientRevenueInRange` used by the Finance profit line does **not** exclude `deal_kind = 'consignment'`. Safe today if consignment `sale_price` is 0; dangerous if someone types a list price. Clients page is the one that got the rule right.
- eBay proceeds — not in this ledger. ROADMAP hole.
- Temu — orders exist with $0.00 net in Goflow.
- Scrapped machines as negative revenue — they are losses (`disposition = 'trash'` only) on Losses, not a Finance revenue line.
- Reservations / BUYER tags — they do not move money.
- Catalog `avg_price` on Amazon fulfilments — retired. Typed platform fees and `ship_avg` — retired, unread.
- Amazon tax (netted by facilitator withholding).
- A catalog price edit — must not rewrite last month.

**Costs that are counted:** Amazon fees (ledger), refunds (principal), payroll (hourly from first-to-last scan of the day + piece rate; lunch is currently paid; `BREAK_MS` of 1 hour only affects pace, not wages), `expenses` by `date`. Truck costs and client-freight-we-paid are expenses. Return labels are a separate Amazon figure (`returnLabelCosts`).

**Value produced** (Team page): machines **REPAIRED or CLEANED** only — refurb business. Shipping and new-in-box do not count. QR coding and bookkeeping notes do not count. TRASH never appears on the leaderboard (owner, 17 Aug: throwing a machine out is not an accomplishment).

`metrics.ts` is large: scans-in-range, pace, leaderboard, losses, payroll, inventory counts, labelling rate, returns ledger, plus JS twins that `scripts/verify-dashboard.mjs` compares to `dashboard-sql.ts`. Do not nest `Promise.all` across the pool (was 5, now 12; the shape is the real fix). `payrollInRange` is a sequential loop on purpose.

Finance and Losses use Postgres-only SQL (`LATERAL`, `amazon` schema). Test them live, not in SQLite.

---

## 11. Clients page, splits, VIPLiquidations

Routes: `/admin/clients`, `/admin/clients/[id]`.

VIPLiquidations is the original `buyers` row and a recurring consignment customer (Vertuo Pop ENV92B, VIP ORDER #009, 48 units — the sold-swap cannot hop when CLEANED count is zero because cleaning on the floor outran scanning; `KNOWN_ISSUES.md`).

Splits: consignment `split_pct` printed on the agreement. There is no settlement of "our share arrived" modelled. ROADMAP: "Consignment has no price per piece, so neither system models it today."

Client page revenue **excludes** consignment from dollars, still counts the units, shows `consigned_units` separately, subtracts freight we paid to get `net`.

One client per name. Shared across buildings. Sales filtered by building.

---

## 12. Catalog, models, conditions

`/admin/settings` redirects into Catalog. `catalog` is the source of truth for every selling channel. Amazon is a source of data, a poor authority.

- `model_number` PK, uppercased, whitespace stripped. House codes for products with no manufacturer code: prefix `UA-`. Never invent a code that looks like a maker's.
- `item_name` — what Domingo reads.
- `listing_title` — marketplace keyword title. **Nothing in the app reads it.**
- `avg_price` — **client** pallet price. Partner may edit this one field (`canSetPrice` / `requirePriceWrite`). Manager cannot (that would be a door around "no money").
- `price_new` — still on the table; HANDOFF 20–21 Aug says prices consolidated onto `avg_price`. Check both before assuming.
- `price_amazon`, `price_ebay`, `price_single`, `price_channel`, `ship_avg` — retired 2 Aug, unread, not dropped.
- `upc` — reference only; nothing reads it. Two barcodes fail check digit: `HM5100`, `MQ5000`.
- `scrap_route` — `null/trash | salvage | warranty`. 12 Magnifica-family salvage, 6 Specialista/Maestro warranty (counts in GUARDRAILS; catalog is editable so count from the table).
- `category` (v63) — `coffee | appliance | accessory | electronics`. `canScrap(category)` is true only for coffee. Moving a model out of coffee clears `scrap_route`.

Conditions on units: `REFURBISHED` | `NEW`. Two sellable SKU prefixes for Goflow: `UVG-` (CLEANED) and `NEW-`. `ULN` (Used Like New) is being retired.

Eleven catalog names are shared by more than one model (four "DeLonghi Magnifica Evo", etc.). Inventory badges the model number in amber. The names themselves are still wrong. Renaming is a write to the source of truth — backup first, owner's words.

Before deleting any catalog row: check `platform_map`, `units`, `scans`, **and the orders on its ASIN**. `ENV120W` looked empty and held five real sales. `catalog_prices` FK once nearly dropped a $69 price on a merge.

Upload: xlsx/xls/csv, 5MB / 2,000 rows. Blank cells never overwrite. Model search at the kiosk ranks exact / starts-with / word / contains and states the cap.

---

## 13. Auth, admin vs floor roles

`src/lib/auth.ts`. Four roles. Session cookie `inv_session`.

| Role | Sees | Writes | Scanner |
|---|---|---|---|
| **admin** | everything | everything | **Stations decide.** No station (or only `verify`) → look via `/api/verify`. Given tester/cleaner/fulfiller/returns → `/api/scan` moves, same as a worker. GUARDRAILS §2’s “rejects admin and manager” sentence is stale; the route refuses partners only. |
| **partner** | everything including money | **only** `catalog.avg_price` | never; redirected off `/scan` |
| **manager** | floor, **no money even in HTML props** | inventory: batches, units, labels, eBay slot toggles (`requireInventoryWrite`) | same station rule as admin |
| **worker** | `/scan` only | their scans | **moves machines** — the production role |

Guards: `requireUser`, `requireView` (admin/partner/manager), `requireInventoryWrite` / `canManageInventory` (admin/manager), `requireFinanceView` / `canSeeFinance` (admin/partner), `requireShipmentView` / `canSeeShipments` (admin/partner), `requireAdmin`, `requirePriceWrite` / `canSetPrice` (admin/partner), `canSwitchWarehouse` (admin/partner).

**A hidden button is not a rule.** Every mutating action re-checks. Hiding `/admin/ebay` from New York is not enough; actions call `requireEbayWarehouse()`.

Stations (`employees.stations`, comma list; `station` is the first/default): `tester | cleaner | fulfiller | returns | verify`. `stationsOf()` is what the scanner checks. Reading `station` (singular) once called 466 legitimate scans a violation. `npm run audit` asserts accepted scans actually moved a machine and nobody is credited at a station they do not hold.

Language: one switch per employee, `en` | `es`. Phrasebook `src/lib/i18n.ts`. Database labels: server sends `label` vs `label_es`. Nothing a worker reads is inline English.

Kiosk: a team member that is not a person. Signs in at `/login`. Capabilities `returns,existing` by default; `delivery` and `shipment` must be ticked. `requireKiosk(capability)` on every action. Sees only its own batches. Different trash-reason rule (every active reason, de-duplicated, ignore `reasonVisibleTo`). Not paid. Lives under Team (`/admin/kiosks`).

Password reset: `/forgot`, hashed tokens, 60 minutes, max 5/hour, burns old sessions. Email via Resend (`src/lib/email.ts`). Last admin cannot be demoted.

Bootstrap login `admin` / `admin123` on first boot only. Live account was renamed **Yehuda67**.

---

## 14. Goflow and other integrations

`GOFLOW.md`, `src/lib/goflow.ts`, `goflow-sync.ts`, `/admin/goflow`, cron `/api/goflow/push`.

**One sentence:** we report a physical count; Goflow does the commerce. `scan.ts` is never touched.

SKU is computed, never stored: `NEW-{model}` or `UVG-{model}` from unit state. Available = cleaned/new in that building **minus our own eBay holds**. Goflow subtracts *its* reservations; it cannot see our auctions.

**Switched off.** Both warehouse switches off by owner instruction until listing mappings are reviewed by hand. Three known-bad: `"MACHINE ONLY!"` listings mapped to complete-machine `UVG-ECAM32070SB`.

Groveland Goflow warehouse id: `02050cb9-a0ae-4a15-a455-55e13d772f67`. New York has none, so its machines are invisible to Goflow even if the switch were on. A building with no `goflow_warehouse_id` cannot push. One listing is supplied by exactly one warehouse (if both fed one listing, Groveland stock would be held against a New York shipment forever).

Stores (as of 17 Aug in GOFLOW.md): coffee-export (eBay auctions, inventory updates off), premium.expresso (second eBay, imports nothing — **both point at the same eBay account so orders import twice**, likely the 192-deep review queue), unlimited appliances (Temu), coffee appliances (Amazon USA, disconnected), jcpens (JC Penney, disconnected).

No serial tracking in Goflow (roadmap since 2021). Push is absolute adjustment, not delta. Page must never call Goflow to render (429 took `/admin/goflow` down). Map is cached.

eBay OAuth + Trading API + Post-Order returns. Refresh token expires ~Feb 2028. Cert ID was exposed in a screenshot, not rotated.

Ask panel: Gemini (aliases `gemini-flash-latest`, never pinned versions), optional Groq/Anthropic via `AI_PROVIDER`. Admin/partner only (money). History is device-local.

---

## 15. Guardrails in plain language

These are the rules from `GUARDRAILS.md`, restated so they can be spoken.

**Who may do anything.** Signed-in people only. Workers never reach `/admin`. Managers never see money, including in the page source. Partners cannot change data except the client price. Shipments money is admin+partner read, admin write.

**Who may move a machine.** A station decides what a scan does. No station, nothing happens. Verify is a station that moves nothing. Returns-track machines are not worked by tester/cleaner/packer. You cannot knock a machine backwards. Advanced models must be tested before cleaned. Packers cannot scrap. Only testers scrap saveable models. No reason, no trash. Only cleaner/tester mark new-in-box, and only before the machine has left. A machine cannot ship and come home the same afternoon (2 days). Role is not a second gate on `/api/scan` anymore except for partners: give an admin Returns and they can book a return.

**Protected models.** 18 models have a scrap route. Magnificas sell whole to a broken-machine buyer. Specialistas/Maestros go to warranty. Everything else is the bin. A cleaner who finds one dead sends it back to the technician. This is the expensive guardrail. Technicians holding model families was considered and **not** built; the risk is carried because every saveable scrap so far was Domingo's.

**Undo.** You may replace your own last stop if nobody has touched the machine since. You may scrap a machine you cleaned in the last 15 minutes. Re-classifying a pile is a new event, not an undo. Nothing else can be undone in the UI. No reverse-scan, no unit delete, no batch delete. Largest deliberate gap (HANDOFF §7).

**Kiosks.** Capabilities re-read every call. Default has no truck logging. A kiosk is not a key to the warehouse.

**Double-counting.** One live return reference per machine; a reference is spendable as many times as Amazon's line count, not twice. One live order link per machine; one claim per order line. State re-asserted on every move. Latest removal only. Unique batch and shipment names. Sold-swap is one out, one in, or nothing. Relister is rehearsal until `EBAY_RELIST_ENABLED`. Nothing lists outside its hour. A machine is reserved before eBay is called. One live auction per serial.

**Sold-swap.** A client sale is a quantity. Scanning a BUYER unit proves that serial did not leave. Put it back, promote another of the same model and same pre-sale shelf, inherit the original sale date, assert the sold count, roll back on any difference. Silent except `SOLD_NO_SWAP`. Returns station excluded. Same shape for auction reservations. A stand-in must be free, same building, same shelf, not reserved.

**Data.** Corrections supersede. Retire, never delete. Backup first. Never test on production. Deletions scoped to what was named. Corrected rows look normal. Nightly backup at 22:00 UTC.

**Money.** Business starts 1 May 2026. Real trash only in losses. Sale price recorded at the deal, not rewritten from the catalog. `CRON_SECRET` on crons.

**Language.** One switch. Phrasebook plus server-side data language.

**One client per name.** Button disable + action check + unique index.

**A document belongs to exactly one parent.** Expense or sale, not both, not neither.

**A control must change what it appears to change.** The kiosk condition buttons used to set a default for the *next* line only; three KF7170 and three KF5650WH were labelled used. Now tapping a condition applies to every line already on the sheet. Fingerprint of the bug: UNPROCESSED + condition NEW. Form fields, not component state, for settings that govern a list.

**A shelf is not a place you arrive at twice.** Strip is irreversible on paper because it is irreversible in the building.

**VOID, not delete,** for cancelled labels. Any new `state NOT IN (...)` list must include VOID.

**Reserved is a row beside the unit.** Never a new unit state. Available is computed. Stock minimum is against free stock. Sold auctions cannot be relisted until packed. Releasing keeps the row (`cancelled`). A cancelled order only frees a machine still in the building. An eBay item id is not a sale by itself (fixed-price listings reuse ids). Client bulk sale cannot take a reserved machine, and it says so.

**Two buildings.** Scan cannot cross. Capability is staffing. Switch is admin/partner. Inheritance, never asking. Nothing created without a building (DEFAULT 1). Combined view is 0.

**QR coding is not testing.**

**A listing with nothing to sell switches off.**

**One colour per action** (`src/lib/colors.ts`). **Every INSERT lists as many values as columns** (`scripts/check-inserts.mjs`).

---

## 16. Landmines to brief Yehuda on without flinching

Spoken as facts, not as a tour of the code.

- **Sold-swap and empty CLEANED shelf.** Vertuo Pop: 48 sold to VIP, 97 still UNPROCESSED that are physically clean. Scanner correctly refuses. Fix is a scan, not a software patch.
- **Backdating / sale timestamps.** Replacement BUYER scan inherits the original sale date. Restamping today refunds the wrong deal.
- **`sale_price` vs Amazon.** Client price on the catalog is not what Amazon paid. Stamping it on fulfilment once polluted 168 machines. Left in place as history.
- **Migration gate.** Bump the number or production never sees the column.
- **Two agents, one `SCHEMA_VERSION`.** Commit by path.
- **Connection pool.** Do not nest `Promise.all`. Open the page.
- **Inner join on `employee_id`.** Kiosks vanish. LEFT JOIN. Stations are actors.
- **`track = 'returns'` hides stock.** Use `returned_at`.
- **"Already done" is not harmless.** Camera caught the previous label; the machine in hand was never scanned. 107 of these. Do not "fix" the refusal-as-lost-work theory without new evidence (investigated, data did not support it).
- **Reason id 6 + Magnifica.**
- **Consignment on Finance vs Clients.** Clients page zeros it; Finance profit uses a sum that does not.
- **eBay `every_days` does nothing.** Harmless today. Do not implement it "to be complete".
- **Seven (draining) auctions on unfinished machines** from before cleaned-only picker. Honour by finishing those machines if they sell.
- **Goflow on before mappings are clean** oversells complete machines against machine-only listings, and would miss eBay holds if it sent on-hand.
- **Timestamps are TEXT.** Cast `::timestamptz`. Never `scanned_at >= NOW()`.
- **Shipment id is not its number.** "Shipment 1" is id 5.
- **Combined view `warehouse_id = ?` with 0 matches nothing.** Use the COALESCE form. Partner found Returns = 0 with 110 machines on the bench.
- **Wages read backwards.** Set a wage today, it values all past work.
- **Intake has no quantity cap.**
- **Partners can still write some scan/print paths** (HANDOFF §7 residual risk).
- **One administrator.** If Yehuda67 is lost, nobody can add a warehouse or reset access.
- **29% of stock unpriced** (HANDOFF 21 Aug: 1,815 of 6,189 machines) so inventory value is understated.
- **No unit test suite.** Prebuild: `check:work`, `check-inserts`. `npm run audit`, `npm run scope`. Dashboard SQL vs JS twins.

---

## 17. What is unmodeled / on the ROADMAP

Ordered the way ROADMAP orders it (cost of not fixing, not interest).

**Biggest open hole:** 144 sold machines earn nothing on Finance. Split into (1) eBay not in `platform_map` (2) ASIN/model mismatch. Grows weekly.

**The double scan (decided 25 Aug, not started, major).** Packer scans machine then shipping label. Bind `unit_order_link` at the bench through Goflow as the order source. Blocked on Goflow listing mapping (empty `itemNumber` on every line) and on nothing shipping through Goflow (0 of 150 orders shipped in 90 days; labels still from Amazon). This is the change `AGENTS.md`'s serial section said was coming.

**Phase 1 Goflow — NOT STARTED as commerce:** Temu more items (and Temu money is $0), second eBay buy-it-now account, TikTok Shop, eligibility review of mappings.

**Phase 2 cutover — NOT STARTED:** empty Amazon store inventory and run it off our software; New York Goflow warehouse. (New York *in our app* is already built; this bullet is the Goflow half.)

**Phase 3:** JC Penney, Mercado Libre.

**Loose ends:** eBay returns processing beyond intake lookup; where expenses live long-term; consignment settlement; EDI; warehouse locations (deferred); scan-to-pallet at dispatch (partly answered: no, sold-swap); ADMS punch clock; cameras (cannot live-stream on Vercel); Goflow picking vs ours.

**Older P0/P1 still open:** accrual as a *section* not a slider; manager hours (verify-only generates no scans); restocking-fee amounts per reason (advice only; Amazon has no API to charge); UPS delivery dates for refund clock; FedEx export for per-machine shipping cost; warranty claim outcome tracking; specialist routing for DJI/Sonos/Theragun; photos + relist SKU carrying serial; technicians holding model families.

**Deliberately not built:** undo; locations; transfers; per-technician model lock; `every_days` enforcement; restore-voided-label; Relist today.

---

## 18. Docs that lag the code (so you do not brief yesterday)

| File | What is stale |
|---|---|
| `OWNERS_MANUAL.md` | Still says schema **v22**, still lists a `returns` table, still describes an admin live/verify toggle, still says Vercel Hobby / one cron. Code is v66, returns are `returned_at`, toggle is gone, crons are Pro-shaped. |
| `SYSTEM_REFERENCE.md` §6a | Still says BUYER and TRASH are `ALREADY_PAST` for every station, and that FULFILLED stamps `sold_price`. Code: BUYER swaps then continues; packer ships held TRASH; fulfilment does not stamp price. VOID missing from some tables. |
| `WAREHOUSES.md` §3 | Still says New York is CLEANED/NEW only with no tester. Overturned 25 Aug. HANDOFF later section is correct. |
| `HANDOFF.md` | Contains both "New York designed, not built" and "BUILT 17 Aug" and "full range 25 Aug". Read from the bottom dated sections backward. §4 still mentions an accrual/cash slider that LESSONS #6 retired as a mode. Posted-date finance sentence vs `amazon-money.ts`. eBay "Relist today" described as current in early sections, deleted later. |
| `ROADMAP.md` Phase 2 §6 | "New York as a second warehouse" still NOT STARTED; the app side shipped. |
| `GUARDRAILS.md` §2 | Still says `/api/scan` rejects admin and manager and only workers move machines. Route now refuses partners only; stations decide. §8 posted-date finance vs code. §8g still describes Restore; restore was removed 20 Aug (a later section of the same file is correct). |
| `BUILDING_FEATURES.md` §5 | New York returns bench as the exception for unfinished stock — still a design intent; staffing is the real gate. |

**Code wins.** The owner's manual says so at the top.

---

## 19. Every major screen and what it does

### Floor

| Route | Who | What |
|---|---|---|
| `/scan` | workers (move); admin/manager (verify) | Camera + type-in. Station picker if they hold several. Remove mode, mark-new. Spanish/English from account. |
| `/kiosk` | kiosk accounts | Label batches: returns, existing, delivery, shipment (if capability). Print, history. |
| `/kiosk/print/[id]` | kiosk | Print the batch just made. |
| `/login`, `/forgot`, `/reset/[token]` | everyone | Auth. |
| `/` | — | Redirects signed-in people to `/admin` or `/scan`. |
| `/privacy` | public | Privacy page (eBay notification compliance lives at `/api/ebay/notifications`). |

### Admin top nav (`AdminNav.tsx`)

**Dashboard · Inventory · Clients · Team · Finance** (Finance hidden from managers).

Account menu: Scan log, Settings (admin), Scanner (admin/manager), Log out. Warehouse switch (admin/partner): Florida / New York / All. Role badge. Ask panel (admin/partner, money-visible only).

### Dashboard — `/admin`

Throughput tiles, charts, leaderboard, pace, QR-coded (amber, separate), date range shared with Team. Tiles drill into the same window. "Pulled from stock" is all four scrap piles; write-offs live on Losses. SQL counts in `dashboard-sql.ts`; chart still pulls scans for per-machine timing.

### Inventory — `/admin/inventory` plus tabs

Tabs (`InventoryTabs.tsx`): **Stock · Intake · Shipments (admin) · eBay relisting · Goflow**.

- **Stock** — lenses: in the building (stage tiles, chart, per-model, UPC, inventory value if money-visible, on-auction vs free), pulled from stock (four piles → by model → serials), returns (machines with `returned_at`, ledger: what the customer said / what we found / what we did). Reserved list. Combined-view must use COALESCE form.
- **Intake** `/admin/intake`, `/admin/intake/[id]`, `/admin/intake/[id]/print` — create batch, generate serials, print 4×6 or 2×1, void unused labels (admin). View-only once created. Type defaults to existing stock.
- **Shipments** `/admin/shipments`, `/admin/shipments/[id]` — trucks: paid, machines, sold, still here, standing. CostBox invoices. AddMachines. Close when fully QR-coded. Admin write; partner may view.
- **eBay relisting** `/admin/ebay` — Groveland only. Slot cards, switches, reserved machines, release-on-cancel, end-on-eBay-first. Manager may act; partner read-only. Empty listings switch off.
- **Goflow** `/admin/goflow` — what we *would* send; warehouse switches off.

### Clients — `/admin/clients`, `/admin/clients/[id]`

List with units/revenue/consigned/freight/net. Sale form (pools, deal kind, order number, document date, split, note, freight). Generated PDF link (signed URL, five minutes, not forwardable). Regenerate. Address editor. Company details used to be missing a form; now `/admin/settings/company`.

### Team — `/admin/employees`, `/admin/employees/[id]`, `/admin/kiosks`, `/admin/kiosks/[id]`

People and stations as two tabs of one idea. Wage + per-machine. Value produced (fix+clean). Timeline colour-coded by job. Same date picker as dashboard (Sunday–Saturday weeks). Managers see no money. Cannot demote last admin.

### Finance — `/admin/finance`

Amazon sold / cut / refunded / fees credited / net. Then profit, payouts vs still-with-Amazon, payroll, expenses. Waterfall, trend, per-model. `/admin/finance/amazon`, `/admin/finance/invoices`. Managers redirected out.

### Drill-downs and supporting

| Route | What |
|---|---|
| `/admin/processed` | One stage you clicked: by model, by person. |
| `/admin/pace` | Average time to repair / clean / ship; gap between machines at a station, ignoring breaks > 1 hour. |
| `/admin/losses` | Genuine thrown-out only (`disposition` trash/NULL). |
| `/admin/labelling` | QR codes per hour, by who, by origin. Clock-hours-with-work, not first-to-last span. |
| `/admin/scans` | Immutable log. LEFT JOIN actor (person or kiosk). Includes unknown-code refusals (no building). |
| `/admin/returns` | Lens on returned machines (not a separate system). |
| `/admin/settings` | Redirects; heading is Catalog / Trash reasons / Company / Test Lab (sandbox only). |
| `/admin/catalog` | Models, prices, scrap route, category, upload. |
| `/admin/trash-reasons` | Wording EN/ES, who sees it, disposition, requires_disposition. Must read the same constants the scanner reads. |
| `/admin/settings/company` | SUPPLIER block. Changing it does not rewrite stored PDFs. |
| `/admin/test` | Test Lab, only when `DATABASE_URL` is unset. |

### APIs (not screens)

`/api/scan`, `/api/verify`, `/api/backup`, `/api/labels`, `/api/invoices/[id]`, `/api/sale-document/[id]`, `/api/amazon/sync`, `/api/amazon/test`, `/api/ebay/run`, `/api/ebay/poll`, `/api/ebay/notifications`, `/api/ebay/oauth/callback`, `/api/ebay/oauth/declined`, `/api/goflow/push`, `/api/ask`.

---

## 20. Core lib map (the files this ingest treated as unread-until-read)

| File | Job |
|---|---|
| `src/lib/db.ts` | Dual driver, `SCHEMA_VERSION` 66, `TABLES`, idempotent `migrate()`, gate, `nowIso`, `localDay`, `BUSINESS_TZ` |
| `src/lib/scan.ts` | `processScan`, sold-swap, reservation-swap, trash, mark-new, transitions, `createUnits`, `bulkMoveToBuyer`, `intakeReturn` |
| `src/lib/types.ts` | Roles, stations, states, dispositions, `STRIP_REASON_ID`, deal kinds, scan result codes, `reasonVisibleTo` |
| `src/lib/metrics.ts` | Operational numbers, payroll, losses, client totals vs clientRevenue, labelling, inventory |
| `src/lib/sale-document.ts` | Generate-once PDF for a sale; archive on regenerate |
| `src/lib/amazon-money.ts` | Amazon P&L from Airbyte ledger + `ListFinancialEventGroups` |
| `src/lib/auth.ts` | Sessions, guards, resets |
| `src/lib/warehouse.ts` | Buildings, cookie, combined view 0, eBay pin |
| `src/lib/reserved.ts` | Available = on hand − reserved; sellable vs in-building |
| `src/lib/work.ts` | `REAL_WORK`, `QR_ORIGINS` |
| `src/lib/business.ts` | `BUSINESS_START` 2026-05-01 |
| `src/lib/document.ts` / `pdf.ts` / `storage.ts` / `invoices.ts` | Paperwork |
| `src/lib/relist.ts` / `ebay.ts` / `auction-*.ts` | Relister |
| `src/lib/goflow.ts` / `goflow-sync.ts` | Count push (off) |
| `src/lib/order-linking.ts` | Inferred Amazon pairing |
| `src/lib/shipments.ts` | Truck standing |
| `src/lib/kiosk.ts` | Station-as-employee |
| `src/lib/dashboard-sql.ts` | Fast dashboard counts |
| `src/lib/finance-series.ts` | Piece-rate series (QR coding deliberately not excluded here) |
| `src/lib/return-refs.ts` / `return-reasons.ts` / `ebay-returns.ts` | Returns intake |
| `src/lib/i18n.ts` / `colors.ts` / `format.ts` / `category.ts` | Copy, colour, dates, coffee-vs-not |

---

## 21. How to open the briefing with Yehuda

Start here, in his words and his order:

1. **One serial is one machine, and the count never moves.** Client sales and auctions point at serials; they do not create or destroy them. When the floor scans the "wrong" one, the commitment hops. He does not want the floor charged for office bookkeeping.
2. **Serials matter inside the building.** Provenance and process. They stop at the dock. A return is a new arrival. He has already said this will change; the double scan is that change.
3. **A new page is a lens.** Trucks, returns, reservations, combined-warehouse view — one row, read twice.
4. **Stations move machines, not job titles.** Managers run the floor and see no money. Partners see money and almost cannot touch it, except the buying price. An admin with no station still only looks; give them Returns and they can book a return without borrowing a login.
5. **Amazon money is Amazon's ledger, starting 1 May 2026.** Scans are not revenue. eBay money is still missing. Consignment is not revenue until settled. 144 unmatched fulfilments are the hole that grows.
6. **Magnificas and Specialistas are the expensive scrap rule.** Domingo. Not jancinto. Not the cleaner. Model files the pile; "I'm taking parts off it" is the one override; strip is one-way.
7. **Two buildings, same software, a column and a filter.** eBay is Florida. No transfers. New York's capability is whoever you staff it with.
8. **Goflow is off until mappings are honest, and it must be sent available, not on hand.**
9. **There is no undo.** Wrong scan is forever without a database edit. That is still the largest gap, on purpose.
10. **Docs in the same commit.** HANDOFF is the current state; it has become a journal and needs to be treated as something you correct, not only append.

If he asks "what would you not touch": `src/lib/scan.ts` and `src/lib/db.ts` without an explicit yes, a backup file, a transaction, and a count check.

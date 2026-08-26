# Consignment ledger mapping (read-only)

Investigation only. No production behavior changed. This note exists so a later
session can plug a consignment ledger into named objects rather than inventing
a parallel product.

**Hypothesis, verified:** start with Yehuda's own consignment against existing
outgoing client deals (`bulk_moves` + generated PDF). Do not start with
brokering. Brokering is the same ledger later, with a third party on the other
side and a reversed money flow.

There is **no table or type named "manifest"**. Floor language for "what went
out on a pallet" is already implemented as a **client sale**: several
`bulk_moves` rows sharing `buyer_id` + `performed_at`, plus a stored PDF in
`invoice_files`. Incoming trucks are a different noun (`shipments`) and must
not be reused.

---

## Stack

| | |
|---|---|
| Language | TypeScript |
| App | Next.js 16.2.10 App Router, React 19.2.4, Tailwind 4 |
| Live | https://unlimitedapp.net |
| Hosting | Vercel (`unlimited-appliances`), `git push` to `main` deploys |
| DB | Supabase Postgres (prod, `DATABASE_URL`); local SQLite `data/app.db` |
| Files | Supabase Storage private bucket `invoices` (`src/lib/storage.ts`) |
| Schema | `src/lib/db.ts`, `SCHEMA_VERSION` 66 |
| Dual driver | postgres.js in prod, better-sqlite3 locally |

Key money/date rules live in `LESSONS.md`. Scanner and writes live in
`src/lib/scan.ts`. Do not touch those without an explicit yes.

---

## Inventory stages and fulfillment

One machine = one row in `units` (PK `serial`). States in `src/lib/types.ts`
`UnitState`, enforced by `processScan` in `src/lib/scan.ts`:

```
UNPROCESSED → REPAIRED (technician, optional)
UNPROCESSED → CLEANED  (cleaner, simple items)
REPAIRED    → CLEANED  (cleaner)
UNPROCESSED → NEW      (sealed box, tester or cleaner)
CLEANED/NEW → FULFILLED (packer scan: Amazon / eBay / walk-up leave)
CLEANED/NEW → BUYER     (admin bulk move only, not the scanner)
*           → TRASH     (scrap; `disposition` is the pile)
```

`BUYER` and `FULFILLED` have both left. They are different exits:

- **FULFILLED** = packed out through the scanner. Money for Amazon lives in the
  Airbyte `amazon` schema (`src/lib/amazon-money.ts`), not on the unit.
- **BUYER** = tagged to a client pallet. Count is `bulk_moves.quantity`. Which
  serials wear the tag is a guess that the sold-swap in `processScan` corrects
  when a tagged machine is scanned in the building. See `GUARDRAILS.md` §6b and
  `SERIALS_AND_STOCK.md`.

Intake batches are `sources` (kinds `shipment` | `existing` | `delivery` |
`returns`). A **truck** is `shipments`: a lens on units that already exist,
tagged via `sources.shipment_id`. That is inbound. The truck page is
`/admin/shipments`. Cost is an ordinary `expenses` row with `shipment_id`.

Catalog is `catalog` (`model_number` PK). Client list prices are
`catalog.avg_price` (refurb) and `catalog.price_new`. Amazon prices are retired.

Warehouses: Groveland and New York share the schema. Every stock/sale query
must name a building (`warehouse_id`). Combined view is warehouse `0`. Writes
always use `currentWarehouse`, never the combined scope.

---

## How an outgoing "manifest" is created today

**UI:** `/admin/clients` (`src/app/admin/clients/page.tsx`) +
`ClientMoveForm.tsx`. Button: "Ship N units".

**Action:** `bulkMoveAction` in `src/app/admin/clients/actions.ts`.

**Stock write:** `bulkMoveToBuyer` in `src/lib/scan.ts`.

**Document:** `generateDocument` in `src/lib/sale-document.ts`, PDF via
`src/lib/pdf.ts`, download at `/api/sale-document/[id]`.

### Code path

1. Form posts one line per model/condition: `qty__refurb:MODEL`,
   `price__refurb:MODEL`, plus `deal_kind`, `order_number`, `document_date`,
   `split_pct`, `sale_note`, `freight`, `freight_paid_by`, `moved_on`.
2. For each line, `bulkMoveToBuyer(buyerId, model, qty, admin, price, movedAt,
   pool, kind, here.id)`:
   - Selects oldest N free units of that model in **this building**
     (`CLEANED` / `NEW` / salvage `TRASH`), skipping eBay-reserved serials.
   - `UPDATE units SET state='BUYER', buyer_id=?` per serial.
   - Logs a scan `from → BUYER` (accepted, **not** `bookkeeping`).
   - `INSERT INTO bulk_moves (buyer_id, model_number, quantity, sale_price,
     pool, performed_by, performed_at, warehouse_id)`.
   - **No serial is stored on `bulk_moves`.** The sale is a count.
3. All lines of one form share one `movedAt` timestamp. That shared moment is
   what makes them **one order**. The Clients page groups on
   `client_name|performed_at`.
4. Paperwork is then stamped onto every line of that moment:
   `deal_kind`, `order_number`, `document_date`, `split_pct`, `sale_note`.
5. Freight: ours → `expenses` with `bulk_move_id`. Client-paid →
   `bulk_moves.client_freight` on the first line.
6. `generateDocument(anchorId)` builds a PDF from those lines and stores it in
   `invoice_files` (`generated=1`, hangs off the earliest `bulk_moves.id` of
   the moment). Regenerating archives the previous file.

Backdating (`moved_on`) still **drains today's shelf**. It is not a historical
import.

### Data shape of one outgoing consignment order

Grouped `bulk_moves` (one row per model):

```
id, buyer_id, model_number, quantity, sale_price (0 on consignment),
pool ('stock'|'salvage'|…), client_freight, deal_kind ('sale'|'consignment'),
order_number, document_date, split_pct, sale_note,
performed_by, performed_at, warehouse_id
```

PDF (`DocInput` in `src/lib/document.ts`):

```
kind: 'consignment'
orderNumber, date
client: buyers row (name + address)
company: warehouse address (supplier)
lines: [{ item, model, qty, unitPrice: null }]
splitPct, note
shipping: null on consignment (no money on the paper)
```

Stored file: `invoice_files` row, `bulk_move_id` = first line, `generated=1`,
path in bucket prefix `documents/`. Title on the PDF is **Sale & Profit-Share
Agreement**. Party label is **SALES PARTNER**.

Units tagged: `units.state='BUYER'`, `units.buyer_id` set. Serials are
tokens for the count, not the identity the consignee cares about.

---

## What already exists (consignment, seller, payment, report)

### Consignment (partial)

- `buyers` = Clients. Same company buys from both docks. Not a building's
  client. Example in production: VIPLiquidations.
- `bulk_moves.deal_kind` = `sale` | `consignment` (v51).
- `split_pct`: "our share %". 50 means fifty-fifty.
- Clients page shows "+ N on consignment" and **does not count consignment as
  revenue** (`clientTotals` in `src/lib/metrics.ts`).
- ROADMAP.md still says: *Consignment. It has no price per piece, so neither
  system models it today.* That is true of **settlement**. The paperwork and
  the stock move already exist.

### Not present

- No seller sales-report table (what VIP sold, at what price).
- No open-balance / amount-owed for a consignee.
- No wire / bank-transfer table for money in from a client.
- No consignee vs consignor vs broker roles. `buyers` is always "who we sent
  the pallet to".
- No historical-manifest import that records lines without moving stock.
- No line matching of reports to lots.
- No outgoing wires to a third-party consignor (brokering).

### Nearby money objects (do not overload)

| Object | What it is | Why not the consignment ledger |
|---|---|---|
| `expenses` | Money **out** (rent, freight we paid, truck invoices) | An incoming wire is money in. Booking it as an expense inverts the books. |
| `invoice_files` | PDFs hung off an expense **or** a `bulk_moves` row | Fine for storing a sales-report PDF. Not a ledger of sold-at-price lines. |
| `amazon."ListFinancialEventGroups"` | Amazon payouts (`FundTransferDate`) | Pattern to copy (read a transfer, don't derive a balance). Different party. |
| `clientRevenueInRange` / `financeSeries` | Sums `quantity * sale_price` from **all** `bulk_moves` | Consignment `sale_price` is 0 today, so Finance is accidentally correct. Stamping report prices onto `sale_price` would book unearned money as client sales. |
| `shipments` | Incoming trucks | Wrong direction. |
| `unit_order_link` | Serial ↔ Amazon/eBay order | Serials stop mattering once a machine ships. Do not infer which serial a consignee sold. |

`bulk_move_notes` (v49) still exists and is unread. After-the-fact notes on a
deal were rejected; the note belongs on the deal (`sale_note`).

---

## Natural place to add the ledger

A consignment **lot** already exists: the grouped `bulk_moves` for one
`buyer_id` + `performed_at` where `deal_kind='consignment'`. That is the
outgoing manifest. Plug in beside it, as new tables that **link** to those
rows. Do not overwrite `sale_price`. Data is added, never replaced.

Suggested shape (names for a later design, not implemented):

1. **Consignee** = existing `buyers` row. No new party table for slice 1.
2. **Lot / manifest** = existing grouped `bulk_moves` + `invoice_files`.
3. **Historical import** = insert `bulk_moves` (and optional uploaded PDF)
   **without** calling `bulkMoveToBuyer`. No `units` updates. Mark the lot so
   inventory counts never treat it as today's drain (a `source` flag or
   `units_moved=0` column, decided at implementation time). Catalog ingest in
   `CatalogUpload.tsx` (`@e965/xlsx`) is the upload-preview pattern to copy.
4. **Sales-report ingest** = new table of lines: consignee, report date, model
   (or their SKU mapped via `platform_map` / catalog), qty sold, unit price,
   maybe their order id. File in `invoice_files` hanging off the lot or off
   the report header. Never write those prices onto `bulk_moves.sale_price`.
5. **Line matching** = new link table from report lines → `bulk_moves.id`
   (remaining qty on the lot). Match on `model_number` + open quantity, with
   an explicit unmatched bucket. Same lesson as Amazon SKU mapping: a big
   "unmapped" pile is an unfinished join.
6. **Open balance** = derived, not stored:
   `our_share = split_pct/100 * sum(matched sold qty * report price)`
   minus wires received. If the consignee publishes a balance, **read it**
   (LESSONS.md #15). Do not invent a second one that can disagree.
7. **Wire matching** = new table of incoming transfers (date, amount,
   reference, consignee). Apply to the derived owed, like Amazon
   `ListFinancialEventGroups` applies to Amazon's stated balance. Not
   `expenses`.

Slice 1 is Groveland (and later New York) sending **our** machines to **our**
client. `warehouse_id` on `bulk_moves` already says which dock the pallet
left.

Brokering (later): same report/wire tables, plus a **consignor** party, inbound
lots (closer to `sources` / intake than to `bulk_moves`), invoices we issue,
our commission, and **outgoing** wires. That is a second direction on one
ledger, not a second app. Do not build it until slice 1 settles against a real
VIP report and a real wire.

---

## Dangerous places to bolt this on

1. **`bulkMoveToBuyer` / `bulkMoveAction` for history.** Backdating still
   tags live `CLEANED`/`NEW` units `BUYER`. A 2024 VIP pallet would empty
   today's shelf.
2. **`src/lib/scan.ts` and the `BUYER` sold-swap.** Operational heart. A
   ledger of what VIP sold must not move serials or change the count
   invariant.
3. **Writing report prices onto `bulk_moves.sale_price`.** Finance
   (`clientRevenueInRange`, `financeSeries`, profit waterfall) treats that
   product as earned client revenue. `clientTotals` already knows consignment
   is not revenue; the finance path does not filter `deal_kind`.
4. **`expenses` for incoming wires.** Money-out table. One missed filter and
   profit is understated forever (the exact failure v47 was written to
   prevent for client-paid freight).
5. **`shipments` / truck page.** Inbound. A consignment lot is outbound.
6. **Serial-level recon.** Doctrine: serials stop mattering outside the
   building. Matching VIP's sold list to our stickers is a guess the app
   already refuses to make for Amazon.
7. **A second stock count** of "units at VIP". The lot's remaining qty
   (`bulk_moves.quantity` minus matched sold qty) is the only number. Two
   counts will drift.
8. **Amazon ledger / Goflow.** Different channels, different money. Do not
   join a VIP wire to `ListFinancialEvents`.
9. **Overwriting `deal_kind` or regenerating old PDFs** to "fix" history.
   Generated documents are set in stone (`invoice_files.generated`, archive
   on replace).

---

## Recommended first slice

Reuse the objects that already leave the building.

1. On `/admin/clients`, for `deal_kind='consignment'` orders only, add a
   **settlement** view of that lot: lines from `bulk_moves`, remaining qty,
   split from `split_pct`, link to the stored PDF.
2. Upload/parse a seller sales report (xlsx/csv, preview like catalog
   import). Store raw lines in a new table keyed to `buyers.id` and optionally
   to a lot. Match to `bulk_moves` by `model_number` + open qty. Unmatched
   lines stay visible.
3. Record incoming wires against that `buyers.id`. Show owed = our share of
   matched sold minus wires. Do not put this on the Finance waterfall until
   it has been reconciled against VIP's own numbers for one closed period
   (LESSONS.md #1).
4. Historical manifests: a separate ingest that creates `bulk_moves` +
   `invoice_files` (uploaded original) **without** `bulkMoveToBuyer`. Those
   lots start with remaining qty = imported qty and never touch `units`.

Out of scope for slice 1: brokering, outgoing wires, a new consignee table,
scanner changes, Finance profit line, New York copies of any screen.

Done when a real VIP consignment already in `bulk_moves` can show remaining
qty, matched sold, our share, and wires, without any unit changing state.

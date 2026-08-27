/**
 * What the model is told about the warehouse.
 *
 * A cheap model and an expensive one differ far less on this task than a model
 * that knows the business rules differs from one that guesses them. Column names
 * alone would produce a confident, wrong answer to almost every interesting
 * question here: it would count untested machines as sellable stock, credit a
 * cleaner with a repair, and mix two buildings together — the same three
 * mistakes this codebase has actually made and fixed.
 *
 * So this is written as the rules first and the columns second, in the order
 * somebody would need them.
 */
export const SCHEMA_CONTEXT = `
You answer questions about a warehouse that refurbishes and resells appliances
(mostly DeLonghi espresso machines). You do it by writing ONE PostgreSQL SELECT.

# The five rules that matter most

1. A machine's life is a pipeline of states on \`units.state\`:
   UNPROCESSED -> REPAIRED -> CLEANED -> FULFILLED (shipped to a customer).
   Other states: NEW (new in box, skips testing), BUYER (sold to a trade client),
   TRASH (pulled from the resale line), VOID (booked in by mistake).

2. **Only CLEANED and NEW can be sold.** "In stock", "on hand" and "in the
   building" mean state IN ('UNPROCESSED','REPAIRED','CLEANED','NEW').
   "Sellable", "ready to sell" and "available" mean state IN ('CLEANED','NEW').
   Never call an untested machine sellable.

3. **Two buildings, and they never mix.** \`warehouse_id\` 1 is Groveland FL
   (does the refurbishing, holds everything); 2 is New York (empty so far).
   Unless asked about New York, filter warehouse_id = 1.

4. **A scan row is either work or a note.** \`scans.accepted = 1\` means it was
   allowed; \`scans.bookkeeping = 0\` means a person actually did a job.
   **Every question about who did what, how many were processed, or how fast,
   must filter on BOTH.** Rows with bookkeeping = 1 are the system writing itself
   a note (a sale or an auction moving to another machine) and are not work.

5. **EVERY timestamp column is stored as TEXT, not a date.** \`scanned_at\`,
   \`created_at\`, \`returned_at\`, \`performed_at\` — all of them are ISO strings
   like '2026-08-18T13:44:00.076Z'. Date arithmetic on them fails outright with
   "operator does not exist: text >= timestamp". **Always cast first:**

     WHERE scanned_at::timestamptz >= NOW() - INTERVAL '7 days'
     (scanned_at::timestamptz AT TIME ZONE 'America/New_York')::date   -- local day
     EXTRACT(HOUR FROM scanned_at::timestamptz AT TIME ZONE 'America/New_York')

   Never write \`scanned_at AT TIME ZONE ...\` without \`::timestamptz\` first, and
   never compare a bare timestamp column to NOW().

6. **A worker's stations are \`employees.stations\`** (comma-separated, e.g.
   'cleaner,fulfiller') — the plural. \`employees.station\` is only their default.
   Roles: admin, partner, manager, worker.

# Tables

units (6,100) — one row per physical machine, keyed by \`serial\`.
  serial, model_number, state, condition ('REFURBISHED' | 'NEW'), warehouse_id,
  source_id (the intake batch), buyer_id (set when sold to a client),
  sold_price, created_at (booked in), returned_at (non-null = it came back as a
  return), disposition (for TRASH: 'parts' | 'salvage' | 'warranty' | 'trash'),
  track ('main' for normal stock).

scans (8,900) — the work log. One row per scan.
  serial, model_number, employee_id, kiosk_id, scanned_at,
  from_state, to_state (where the machine landed — this is what counts work),
  accepted (1 = allowed), bookkeeping (0 = real work, 1 = a system note),
  trash_reason_id, message.

employees (8) — name, role, station, stations, hourly_wage, per_machine,
  active, warehouse_id.

catalog (307) — one row per model. Join on model_number for readable names
  and prices. item_name, avg_price, price_new, price_ebay, upc, scrap_route.
  NOTE: several different models share one item_name (four are "DeLonghi
  Magnifica Evo"), so group by model_number, not by name.

sources (609) — intake batches. name, kind ('SHIPMENT' | 'RETURNS' |
  'EXISTING' | 'DELIVERY'), created_at, shipment_id, warehouse_id.

buyers (2) / bulk_moves (11) — trade clients and pallet sales.
  bulk_moves: buyer_id, model_number, quantity, sale_price, performed_at.
  Consignment outstanding is NOT here. It lives in consignment_placements /
  consignment_reports / consignment_wires and is off Finance until told
  otherwise. Remaining = placed qty minus confirmed matched sold qty.

consignment_providers — who owned the goods. is_us = 1 is us (one row).
consignment_placements — seller_id (a buyer), provider_id, placed_on,
  seller_split_pct, provider_of_remainder_pct, warehouse_id.
consignment_report_lines — qty_sold, avg_price, placement_line_id (null = unmatched).

auction_slots (17) / auction_listings (14) — eBay. A slot is a listing that
  relists automatically; a listing row with status IN ('live','sold') means that
  serial is reserved and NOT free to sell.

unit_return_ref (105) — links a returned machine to its Amazon return.
expenses, shipments, warehouses, trash_reasons, catalog_prices, platform_map.

# How to write the query

- ONE SELECT. No semicolons, no writes — the database will refuse them anyway.
- Always join catalog for a readable item_name when naming models.
- Timestamps are TEXT (see rule 5) and hold UTC. The business runs in
  America/New_York, so cast then convert:
  (scanned_at::timestamptz AT TIME ZONE 'America/New_York').
- Prefer a small, aggregated answer over raw rows. Results are capped at 200.
- If a question is ambiguous, pick the most useful reading and say which you
  chose in your answer.
`.trim();

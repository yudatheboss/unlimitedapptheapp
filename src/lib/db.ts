import path from "path";
import fs from "fs";
import bcrypt from "bcryptjs";
import { CONSIGNMENT_SKU_SEED } from "./consignment-sku-seed";

/**
 * Dual-driver data layer.
 *  - DATABASE_URL set (Supabase / any Postgres)  -> postgres.js
 *  - no DATABASE_URL                             -> local SQLite file (zero-setup dev)
 *
 * Both drivers speak the same interface below. SQL is written once in the
 * shared dialect (`?` placeholders, ISO-8601 text timestamps, integer bools,
 * `ON CONFLICT` upserts) and the pg driver rewrites placeholders to $n.
 */

export interface Conn {
  all<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  get<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T | undefined>;
  run(sql: string, params?: unknown[]): Promise<{ changes: number }>;
}

export interface DB extends Conn {
  tx<T>(fn: (c: Conn) => Promise<T>): Promise<T>;
}

export function nowIso(): string {
  return new Date().toISOString();
}

/** The books run on East Coast time; timestamps are stored as UTC text. */
export const BUSINESS_TZ = "America/New_York";

/**
 * Bump this whenever migrate() gains a new statement. On Postgres the whole
 * schema pass (creates + alters) runs only when the stored version differs —
 * not on every serverless cold start. Before the gate, every cold start
 * replayed ~30 idempotent statements whose expected failures flooded the
 * Supabase error log (340/hour) and buried real errors.
 */
const SCHEMA_VERSION = 98;

/**
 * SQL that turns a stored UTC timestamp column into its YYYY-MM-DD *business*
 * day. This has to agree with dayKey() in format.ts — if SQL groups by the UTC
 * day while the dashboard groups by the local one, an evening sale is filed
 * under a different day than the screen shows it on.
 */
export function localDay(col: string): string {
  return process.env.DATABASE_URL
    ? `to_char((${col})::timestamptz AT TIME ZONE '${BUSINESS_TZ}', 'YYYY-MM-DD')`
    : `date(${col}, 'localtime')`; // sqlite sandbox only
}

// ---------------------------------------------------------------- schema ----

const TABLES: { name: string; sqlite: string; pg: string }[] = (() => {
  // (name, shared column body, per-dialect id column)
  const t = (name: string, body: string) => ({
    name,
    sqlite: `CREATE TABLE IF NOT EXISTS ${name} (${body.replace("__ID__", "id INTEGER PRIMARY KEY AUTOINCREMENT")})`,
    pg: `CREATE TABLE IF NOT EXISTS ${name} (${body.replace("__ID__", "id SERIAL PRIMARY KEY")})`,
  });
  return [
    /* v58 — the buildings. Groveland refurbishes and sells everywhere; New York
       receives new stock and ships it, nothing else.

       `refurbishes` is the whole difference between them. A site that does not
       refurbish has no tester, no cleaner and no scrapping, which is what keeps
       New York a fulfilment centre rather than a second workshop that drifted
       into existence. It is a property of the BUILDING, not of the people in it —
       a Groveland cleaner who walks into New York still cannot clean there. */
    t("warehouses", `
      __ID__,
      code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      refurbishes INTEGER NOT NULL DEFAULT 1,
      /* **The dock's own address, printed as the supplier on its invoices.**
         An invoice says where the goods came from, and they came from a
         building — so the address belongs to the building, not to the company.
         There is still exactly one of us: the company NAME stays a single
         settings row, and a blank here falls back to those same company_
         settings, so a site nobody has filled in yet prints what it printed
         before rather than an invoice with no address on it. */
      address1 TEXT,
      address2 TEXT,
      city TEXT,
      region TEXT,
      postal TEXT,
      /* Which Goflow warehouse this maps to, so stock can be published per site.
         Null until the matching warehouse exists over there. */
      goflow_warehouse_id TEXT,
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    `),
    t("employees", `
      __ID__,
      name TEXT NOT NULL,
      email TEXT,
      phone TEXT,
      username TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('admin','partner','manager','worker')),
      station TEXT CHECK (station IN ('tester','cleaner','fulfiller','returns','verify')),
      stations TEXT,
      language TEXT NOT NULL DEFAULT 'en' CHECK (language IN ('en','es')),
      hourly_wage DOUBLE PRECISION NOT NULL DEFAULT 0,
      /* piece rate — paid per machine this person moves forward, on top of (or
         instead of) the hourly wage. Most people have 0 here. */
      per_machine DOUBLE PRECISION NOT NULL DEFAULT 0,
      /* v75 — what to print after this person's name on a document they issue.
         The role column is an access level, not a job title: printing "Admin"
         under a signature line on a receipt sent to another company says
         nothing and reads badly. Optional; with none set a document prints the
         name alone rather than inventing a title. */
      title TEXT,
      active INTEGER NOT NULL DEFAULT 1,
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL`),
    t("sessions", `
      token TEXT PRIMARY KEY,
      employee_id INTEGER NOT NULL REFERENCES employees(id),
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL`),
    t("catalog", `
      model_number TEXT PRIMARY KEY,
      item_name TEXT NOT NULL,
      avg_price DOUBLE PRECISION NOT NULL DEFAULT 0,
      /* Reference only — nothing in the system reads it. It is here so a model
         can be looked up online from what is on the shelf. */
      upc TEXT,
      /* What a marketplace shows a shopper: the long, keyword-heavy title a
         listing needs to rank. item_name stays the short name the floor uses.
         Nothing in this app reads this column — it exists to be handed to the
         listing tool, and the two are different jobs: one is for Domingo, the
         other is for search. */
      listing_title TEXT,
      /* Where a scrapped one of these goes, decided by the model rather than the
         worker: NULL/'trash' = thrown out, 'salvage' = sell to the bulk buyer,
         'warranty' = attempt a warranty claim. */
      scrap_route TEXT,
      is_demo INTEGER NOT NULL DEFAULT 0`),
    /* What a selling platform calls a machine we already have a model number
       for. Amazon invents a new SKU for every listing and every condition, and
       keeps duplicate listings for the same machine, so several rows here point
       at one model — that is the point of the table, not a fault in it.
       Our model numbers stay the truth; a platform is a translation into them.
       eBay joins later as more rows with platform='ebay', changing nothing. */
    t("platform_map", `
      __ID__,
      platform TEXT NOT NULL DEFAULT 'amazon',
      /* Amazon's ASIN, eBay's item number — whatever identifies the LISTING.
         Deliberately not the SKU: SKUs multiply per condition, this does not. */
      external_id TEXT NOT NULL,
      model_number TEXT REFERENCES catalog(model_number),
      /* What the platform calls it, kept for reading back what was matched. */
      external_name TEXT,
      created_at TEXT NOT NULL`),
    /* Which order a machine was sold against.
       A SEPARATE table on purpose. The pairing is an inference — the packer has
       no idea which order a box is for, so a fulfilled serial claims the most
       recent unclaimed order of its own model and grade. Storing that guess as
       columns on `units` would make it indistinguishable from fact, and would
       write speculation into the table the scanner reads. Here it sits beside
       the unit instead, labelled for what it is.
       `confidence` is the whole point: 'inferred' is our guess, 'confirmed' is
       ground truth — a returned machine names its real order, so a return can
       upgrade a link. Code that needs certainty reads only 'confirmed'.
       Nothing here is ever overwritten: a correction supersedes by flipping
       `superseded_at` on the old row and inserting a new one. */
    t("unit_order_link", `
      __ID__,
      serial TEXT NOT NULL REFERENCES units(serial),
      platform TEXT NOT NULL DEFAULT 'amazon',
      order_id TEXT NOT NULL,
      /* Amazon's per-line id — an order can hold several different machines. */
      order_item_id TEXT,
      confidence TEXT NOT NULL DEFAULT 'inferred'
        CHECK (confidence IN ('inferred','confirmed')),
      /* How this link was arrived at, so a wrong rule can be found later. */
      method TEXT,
      linked_at TEXT NOT NULL,
      /* Set when a better link replaces this one. The old row stays. */
      superseded_at TEXT`),
    /* A machine standing on an eBay auction.
       An auction is one machine — eBay forces quantity 1 — so the moment a
       listing goes live that machine is spoken for, whether or not anybody has
       bid yet. Waiting for a bid would leave it sellable on Amazon, Temu or a
       client pallet for the whole run, and a bid can land in the final ten
       seconds; cancelling an eBay sale is a seller defect.
       A **table beside `units`, not a state on it**. An auction is not a place
       a machine *is* — it is still on the shelf, still scannable, still ours —
       so the scanner never has to learn a new word for it, and an auction that
       ends unsold simply closes a row rather than needing a state machine to
       unwind. Same reasoning as `unit_order_link`.
       `relisted_from` keeps the chain: eBay's RelistItem returns a NEW item id
       each time, so the only way to see that tonight's listing is the tenth run
       of the same one is to record what it came from. */
    t("auction_listings", `
      __ID__,
      serial TEXT NOT NULL REFERENCES units(serial),
      /* Denormalised on purpose: a slot asks "how many of this model are on
         auction right now", which should not need a join to answer. */
      model_number TEXT NOT NULL,
      ebay_item_id TEXT NOT NULL,
      /* The item id this was relisted from, so a slot's history is walkable. */
      relisted_from TEXT,
      started_at TEXT NOT NULL,
      ends_at TEXT,
      /* live -> sold -> shipped, or -> unsold | cancelled.
         'live' and 'sold' reserve the machine; 'shipped' is the sale completing
         and releases it. See RESERVED_STATUSES in reserved.ts, which is the one
         place that decides what "spoken for" means. */
      status TEXT NOT NULL DEFAULT 'live'
        CHECK (status IN ('live','sold','shipped','unsold','cancelled')),
      /* Shown on Inventory beside the machine, so the floor can see at a glance
         whether tonight's auction is going anywhere. */
      bid_count INTEGER NOT NULL DEFAULT 0,
      current_price DOUBLE PRECISION,
      sold_price DOUBLE PRECISION,
      ended_at TEXT,
      /* eBay's own word that the goods have gone, and the number it gave. Set
         together, from GetOrders, and never inferred from a scan. */
      shipped_at TEXT,
      tracking_number TEXT,
      created_at TEXT NOT NULL`),
    /* One line of the listing playbook, made editable.
       A **slot** is a standing instruction — "Opera, start $299, a 1-day
       auction, one running, finishing at 19:15, every day, never below 1 in
       stock". It points at an eBay **listing**, not at a machine: `RelistItem`
       reuses that listing's photos, title and specifics and returns a new item
       id each run, so the slot is permanent while the item id it holds moves on
       every night. `auction_listings.relisted_from` chains those together.
       Model is NOT unique here. The same model can hold two slots — a complete
       Magnifica Plus and the "MACHINE ONLY" variant are one model number and two
       quite different products. The listing is what is unique. */
    t("auction_slots", `
      __ID__,
      model_number TEXT NOT NULL,
      /* What the owner calls it, since one model can be two slots. */
      label TEXT NOT NULL,
      /* The listing this slot relists. Replaced after every run. */
      ebay_item_id TEXT NOT NULL,
      start_price DOUBLE PRECISION,
      duration_days INTEGER NOT NULL DEFAULT 1,
      /* How many of this slot should be live at once. */
      running INTEGER NOT NULL DEFAULT 1,
      /* When the runner STARTS the auction, New York time, 'HH:MM'. eBay ends an
         auction at the same clock time it began, so a 19:15 start is also a
         19:15 finish — the same number either way. It is named for the thing the
         software actually does, because "finish" made the page read as though it
         were scheduling an ending it does not control. */
      start_time TEXT NOT NULL DEFAULT '19:15',
      every_days INTEGER NOT NULL DEFAULT 1,
      /* Never list if fewer than this are in the building. Per slot, because a
         blanket five would starve the Maestro — it sells 6 and holds 4. */
      min_stock INTEGER NOT NULL DEFAULT 5,
      /* Promoted Listings. eBay does not carry an ad across a relist — the new
         listing has a new item id and is simply not in the campaign — so the
         runner has to add it every time. NULL means do not promote at all. */
      promo_campaign_id TEXT,
      promo_percent DOUBLE PRECISION,
      /* A one-evening override, as a business date ('YYYY-MM-DD'). Set by the
         "Relist today" button so a slot below its minimum still goes up tonight
         — at its scheduled hour, never at the moment of the click. Cleared once
         it has been used. */
      relist_today TEXT,
      /* v97 -- 1 lets a used listing keep going once its cleaned machines are
         gone: tested machines next, then untested, until none of the model is
         left in the building. 0 is the rule every listing started with, cleaned
         only. Owner, 28 Sep 2026, and his choice to include untested. */
      sell_uncleaned INTEGER NOT NULL DEFAULT 0,
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL`),
    /* A kiosk is a **station, not a person.**
       The labelling PC in the corner is signed in all day and used by whoever
       walks up to it. Making it borrow somebody's staff login was wrong twice
       over: every batch it created was attributed to a person who may have been
       at lunch, and cutting the station down to returns-only would have meant
       editing that person's account.
       So it signs in with its own short code and carries its own capabilities,
       which an admin toggles. Nothing here can move a machine — a kiosk creates
       and labels stock, and the scanner still decides what happens to it. */
    t("kiosks", `
      __ID__,
      name TEXT NOT NULL UNIQUE,
      /* Signs in like any other account: a username and a real password.
         An earlier version used a six-character code, on the reasoning that it
         is typed on a shared warehouse keyboard — which is worthless reasoning,
         because it is typed **once a year**. A password typed once a year is no
         harder than a code typed once a year, it is stronger, and it means one
         way to sign in to this system rather than two. */
      username TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      /* Comma-separated: returns, existing, shipment. An empty list is a kiosk
         that can sign in and do nothing, which is how one is retired without
         deleting the batches it made. */
      capabilities TEXT NOT NULL DEFAULT 'returns,existing',
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      last_seen_at TEXT`),
    /* The slip that came back in the box.
       Sometimes a returned machine arrives with paperwork naming the Amazon
       order or the RMA. Where it does, that one string is worth a great deal: it
       turns "a machine came back" into "this machine came back, for this reason,
       and we refunded this much".
       A separate table on purpose. It is optional — most boxes have no slip —
       and putting it on `units` would mean a mostly-empty column on the
       scanner's own table. It is also additive: a wrong reference is superseded
       by a better one, and both stay.
       `ref_norm` is the upper-cased value and the only thing ever matched on.
       Amazon's RMA is mixed case (`D5qxjSGMRRMA`) and whoever types it will not
       reproduce that, so matching is case-insensitive. Checked against all 1,561
       RMAs on file: no two differ only by case, so folding case loses nothing. */
    t("unit_return_ref", `
      __ID__,
      serial TEXT NOT NULL REFERENCES units(serial),
      /* 'order' = 111-7177914-7120243, 'rma' = D5qxjSGMRRMA. Told apart by
         shape, never asked for: every order id on file is 3-7-7 digits and every
         RMA is 12 alphanumerics ending "RMA", with no overlap between them. */
      ref_type TEXT NOT NULL CHECK (ref_type IN ('order','rma','tracking')),
      /* Exactly what was typed, kept so a mistake can be read back. */
      ref_value TEXT NOT NULL,
      /* Upper-cased. The only column matched against Amazon. */
      ref_norm TEXT NOT NULL,
      entered_at TEXT NOT NULL,
      entered_by INTEGER REFERENCES employees(id),
      /* Set when a corrected reference replaces this one. The old row stays. */
      superseded_at TEXT`),
    /* The paperwork behind an expense: the supplier's PDF, the receipt photo.
       The money itself stays in `expenses` — an invoice is a *document about*
       an expense, not a second kind of expense. Keeping one source of truth for
       money means the Finance page already subtracts these by date, with no new
       arithmetic to get wrong.
       Several files can hang off one expense (an invoice plus its receipt), and
       an expense can have none. The file lives in Supabase Storage; only its
       path is here. */
    /* Paperwork. It hangs off whichever thing it is paperwork *for*: an expense
       (money out) or a client sale (money in). Exactly one of the two is set —
       a file belonging to both, or to neither, is a filing mistake rather than a
       state worth supporting. Same bucket, same upload path, same archiving, so
       a sales invoice behaves identically to a purchase one. */
    t("invoice_files", `
      __ID__,
      expense_id INTEGER REFERENCES expenses(id),
      /* The client sale this is the invoice for. A sale is several bulk_moves
         sharing a moment; the file is attached to the earliest line of that
         sale and shown against the whole of it. */
      bulk_move_id INTEGER REFERENCES bulk_moves(id),
      /* Where it sits in the private invoices bucket. */
      storage_path TEXT NOT NULL,
      /* What it was called when it arrived, for showing and for downloading. */
      filename TEXT NOT NULL,
      content_type TEXT,
      size_bytes INTEGER,
      uploaded_by INTEGER NOT NULL REFERENCES employees(id),
      uploaded_at TEXT NOT NULL,
      /* 1 when this document was generated by the app rather than uploaded by a
         person. Only a generated one may be replaced by regenerating: a file
         somebody uploaded is theirs and the app does not get to overwrite it. */
      generated INTEGER NOT NULL DEFAULT 0,
      /* v72 — what the document IS. An order has an invoice saying what was
         sold and for how much, and a manifest saying which pallet each machine
         went on. Same sale, same bucket, two different questions, so they are
         two rows rather than two tables. Owner, 31 Aug 2026: "the items are
         already stated on the invoice, but the manifest will show which pallets
         have what... it should be just a separate input where we could attach a
         second PDF to the order."

         Everything already filed is an invoice, which is what the default says,
         and that covers the purchase-side rows on this table too. No backticks
         in this comment: it lives inside a template literal, and putting them
         here has broken the build five times. */
      doc_type TEXT NOT NULL DEFAULT 'invoice'
        CHECK (doc_type IN ('invoice','manifest','other')),
      /* Removing an invoice hides the row and leaves the document in place —
         nothing is destroyed, so a mistaken removal is always recoverable. */
      archived_at TEXT,
      archived_by INTEGER REFERENCES employees(id)`),
    t("sources", `
      __ID__,
      name TEXT NOT NULL UNIQUE,
      track TEXT NOT NULL DEFAULT 'main' CHECK (track IN ('main','returns')),
      kind TEXT NOT NULL DEFAULT 'shipment'
        CHECK (kind IN ('shipment','existing','delivery','returns')),
      excel_filename TEXT,
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      -- Who logged the batch (employee id) and which shipment it rolls up under.
      -- Both nullable: batches logged before this existed simply have neither.
      created_by INTEGER,
      shipment_id INTEGER`),
    t("shipments", `
      __ID__,
      name TEXT NOT NULL UNIQUE,
      created_by INTEGER,
      created_at TEXT NOT NULL`),
    /* What somebody noticed about a truck: the condition it arrived in, a count
       that came up short, a credit the seller promised.
       A table rather than a column on `shipments`, because these accumulate.
       One editable field would mean the second note destroys the first, and the
       value of a truck note is almost entirely in the disagreement it settles
       later — which needs the earlier note to still be there, with a name and a
       time against it. */
    t("shipment_notes", `
      __ID__,
      shipment_id INTEGER NOT NULL REFERENCES shipments(id),
      body TEXT NOT NULL,
      created_by INTEGER REFERENCES employees(id),
      created_at TEXT NOT NULL`),
    /* What one machine of a model off this truck sold for, typed by the owner on
       the truck's Shipped tab. Owner, 6 Oct 2026: *"there should be an option to
       click shipped... set the prices right there... a final number of profit."*
       Needed because most of what leaves a truck carries no price the app knows:
       a consignment line goes out at $0 and the money arrives later on a
       settlement. A price **supersedes**, it never overwrites: changing one
       stamps `superseded_at` on the old row and adds a new one, so what was
       believed before stays readable. One live row per truck and model. */
    t("shipment_prices", `
      __ID__,
      shipment_id INTEGER NOT NULL REFERENCES shipments(id),
      model_number TEXT NOT NULL,
      price DOUBLE PRECISION NOT NULL,
      set_by INTEGER REFERENCES employees(id),
      set_at TEXT NOT NULL,
      superseded_at TEXT`),
    /* The same shape as `shipment_notes`, and for the same reason. A sale
       accumulates remarks after the fact — what condition the machines were in,
       what was agreed on the phone, why a line went out at a price that looks
       wrong later. A single editable column would mean each note destroys the
       last, and a sale note earns its keep months on, when it settles why two
       Magnifica Plus left at $50: they had already been stripped for parts. */
    t("bulk_move_notes", `
      __ID__,
      bulk_move_id INTEGER NOT NULL REFERENCES bulk_moves(id),
      body TEXT NOT NULL,
      created_by INTEGER REFERENCES employees(id),
      created_at TEXT NOT NULL`),
    t("trash_reasons", `
      __ID__,
      label TEXT NOT NULL,
      /* Which station may pick this reason. NULL = everyone. Lets the
         technician have options nobody else needs (stripping for parts,
         holding a machine back) without cluttering a cleaner's list. */
      station TEXT,
      /* Spanish wording, for the half of the floor that reads Spanish. NULL
         falls back to the English label, so a reason without a translation
         behaves exactly as it always did. */
      label_es TEXT,
      /* If set, this reason forces the scrapped unit's disposition, overriding
         the model's route — "For parts" carries 'parts' so the technician keeps
         it to strip. NULL = let the model decide. */
      disposition TEXT,
      /* Comma-separated employee ids this reason is for. NULL/empty = fall back
         to the station column. Two technicians do not necessarily have the same
         options: one strips machines for the parts pile, another's scrap is only
         ever thrown out, and naming people is the only way to say that. */
      employee_ids TEXT,
      /* Only offer this reason when the machine is already on that shelf.
         NULL = offer it wherever the station rules allow, which is every
         ordinary reason.

         Set to 'parts' it becomes the **exit from the strip pile**: a machine
         the technician has already taken parts off, now going in the bin. Until
         this existed a stripped machine had nowhere left to go and sat in the
         building forever — it could not be sold, because a machine with its lid
         off is not sellable, and nothing could mark it as finally thrown out.

         Data rather than a constant in the code, so a new stage in a machine's
         life is something an admin adds rather than something an engineer
         deploys. */
      requires_disposition TEXT,
      active INTEGER NOT NULL DEFAULT 1`),
    t("buyers", `
      __ID__,
      name TEXT NOT NULL,
      notes TEXT,
      /* Where the paperwork goes. Held on the client rather than typed onto each
         invoice: an address typed per document is an address that disagrees with
         itself by the third one. Every field is optional — a client who only
         ever collects in person needs none of it. */
      address_line1 TEXT,
      address_line2 TEXT,
      city TEXT,
      region TEXT,
      postal_code TEXT,
      email TEXT,
      phone TEXT,
      /* v75 — the name on their bank statement, when it is not the name we
         call them. We say "VIPLiquidations"; the wire arrives from "KEMAZ
         GROUP INC". A receipt naming only the trade name breaks the reference
         chain for anybody tying it back to a statement, so a document prints
         both when both are known. Optional, and it is never guessed. */
      legal_name TEXT,
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL`),
    t("units", `
      serial TEXT PRIMARY KEY,
      model_number TEXT NOT NULL REFERENCES catalog(model_number),
      source_id INTEGER NOT NULL REFERENCES sources(id),
      track TEXT NOT NULL DEFAULT 'main' CHECK (track IN ('main','returns')),
      /* VOID is a label cancelled before it ever became a machine. It is a
         state rather than a flag on purpose: every query that counts stock
         already names the states it wants, so a new state is excluded from all
         of them automatically. A voided_at column would have needed a filter
         added to 41 queries, and the one that got missed would have quietly
         counted a cancelled label as stock. This fails closed. */
      state TEXT NOT NULL DEFAULT 'UNPROCESSED'
        CHECK (state IN ('UNPROCESSED','REPAIRED','CLEANED','NEW','TRASH','FULFILLED','BUYER','VOID')),
      buyer_id INTEGER REFERENCES buyers(id),
      /* Who cancelled the label. The when and the from-state are in the scan
         log like every other move, so nothing here is stored twice. */
      voided_by INTEGER REFERENCES employees(id),
      untested_at TEXT,
      sold_price DOUBLE PRECISION,
      condition TEXT NOT NULL DEFAULT 'REFURBISHED'
        CHECK (condition IN ('REFURBISHED','NEW')),
      /* When this machine came back from a customer. NULL = never returned.
         A returned unit lives in normal stock like any other; this is only a
         label so the returns view can report on it. */
      returned_at TEXT,
      /* Where a scrapped unit went (see catalog.scrap_route / trash_reasons).
         NULL = plain trash, which is also every unit scrapped before this. */
      disposition TEXT,
      created_at TEXT NOT NULL`),
    t("scans", `
      __ID__,
      serial TEXT NOT NULL,
      model_number TEXT,
      /* One of these, never both. A person scans, or a station does — and a
         station is used by whoever walks up to it, so naming a person there
         would be a guess dressed as a record. */
      employee_id INTEGER REFERENCES employees(id),
      kiosk_id INTEGER REFERENCES kiosks(id),
      scanned_at TEXT NOT NULL,
      from_state TEXT,
      to_state TEXT,
      trash_reason_id INTEGER REFERENCES trash_reasons(id),
      accepted INTEGER NOT NULL DEFAULT 1,
      message TEXT`),
    t("bulk_moves", `
      __ID__,
      buyer_id INTEGER NOT NULL REFERENCES buyers(id),
      model_number TEXT NOT NULL,
      quantity INTEGER NOT NULL,
      sale_price DOUBLE PRECISION NOT NULL DEFAULT 0,
      /* Which shelf the sale came off: NULL/'stock' = working stock,
         'salvage' = broken sold whole, 'parts' = out of the strip pile. */
      pool TEXT,
      /* Freight the CLIENT paid. Not our money and never an expense — booking it
         as one would understate the profit on the sale. Kept only so the record
         of the deal is complete. Our own freight is an ordinary expense carrying
         bulk_move_id, which is where every finance figure already reads from. */
      client_freight DOUBLE PRECISION,
      /* How the deal is written up. 'sale' is priced per unit and invoiced;
         'consignment' hands the machines over to be sold on and splits the
         proceeds, which is a different document with no per-unit price. Same
         machines, same move — the paperwork is what differs. */
      deal_kind TEXT NOT NULL DEFAULT 'sale' CHECK (deal_kind IN ('sale','consignment')),
      /* The number and date printed on the document. Typed, not derived: they
         belong to the client's own numbering, and the day the paperwork is
         dated is not always the day it was keyed in. */
      order_number TEXT,
      document_date TEXT,
      /* The split, when consignment. 50 means fifty-fifty. */
      split_pct DOUBLE PRECISION,
      /* What was agreed, in the seller's words. Written when the sale is made,
         never after — a note added later is a note nobody can date to the deal. */
      sale_note TEXT,
      /* **A line that is on the invoice and not in the building.**

         Owner, 10 Sep 2026: *"I want to be able to add a product that I did not
         add to my inventory yet, so if I get a shipment and I want to send it
         right back out, inventory doesn't have it. Essentially a line item."*

         A pallet that arrives and leaves the same day never becomes stock, so
         there are no serials to drain and no model to name, but it is still
         something sold and still money the client owes. So it is an ordinary
         bulk_moves row: one table, one set of totals, and Finance counts it
         without being taught anything.

         NO BACKTICKS IN THIS COMMENT. It sits inside a SQL template literal and
         one backtick ends the string, which has broken the build four times.

         **A description makes the line free text**, and it is the only thing
         that does. Such a row moves no unit and never reaches bulkMoveToBuyer,
         so the stock count cannot drift from it. Its model_number is the
         reserved word CUSTOM rather than an invented code, so nothing joins it
         to the catalog by accident and a real model number can never be
         shadowed by a typed one. */
      description TEXT,
      performed_by INTEGER NOT NULL REFERENCES employees(id),
      performed_at TEXT NOT NULL`),
    t("expenses", `
      __ID__,
      description TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'Other',
      amount DOUBLE PRECISION NOT NULL,
      date TEXT NOT NULL,
      entered_by INTEGER NOT NULL REFERENCES employees(id),
      is_demo INTEGER NOT NULL DEFAULT 0,
      /* Tagged to a client sale, exactly as shipment_id tags a truck's cost.
         Freight we paid to ship a pallet out is ordinary money out — it counts
         on Finance without a single query knowing this column exists. */
      bulk_move_id INTEGER REFERENCES bulk_moves(id),
      created_at TEXT NOT NULL`),
    t("settings", `
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL`),
    // What each model sells for, and from when. One row per price change:
    // a price holds from its effective_from until the next row supersedes it,
    // which is what makes "we sold these at $100 on Tuesday" stay true forever.
    t("catalog_prices", `
      model_number TEXT NOT NULL REFERENCES catalog(model_number),
      effective_from TEXT NOT NULL,
      price DOUBLE PRECISION NOT NULL,
      set_by INTEGER REFERENCES employees(id),
      set_at TEXT NOT NULL,
      PRIMARY KEY (model_number, effective_from)`),
    // Every sticker run that left the building, so a ruined roll can be
    // reproduced exactly. The query is stored rather than thousands of serials;
    // it regenerates the identical set, and first/last serial prove it did.
    t("print_runs", `
      __ID__,
      source_id INTEGER NOT NULL REFERENCES sources(id),
      model_number TEXT,
      format TEXT NOT NULL DEFAULT 'sheet' CHECK (format IN ('sheet','zpl')),
      since TEXT,
      all_units INTEGER NOT NULL DEFAULT 0,
      page INTEGER,
      unit_count INTEGER NOT NULL DEFAULT 0,
      first_serial TEXT,
      last_serial TEXT,
      printed_by INTEGER REFERENCES employees(id),
      printed_at TEXT NOT NULL`),
    // Password reset links. Only the SHA-256 of the token is stored, so a copy
    // of this table cannot be used to take over an account.
    t("password_resets", `
      token_hash TEXT PRIMARY KEY,
      employee_id INTEGER NOT NULL REFERENCES employees(id),
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      used_at TEXT`),
    /* v67 — consignment as its own books, not a second warehouse and not a
       second Finance.

       A placement is a manifest of goods already with a seller (VIP and the
       like). It is not a truck (`shipments` is inbound) and it does not move
       units: historical lots that already left through Clients are linked by
       the optional bulk_move pair, and new lots typed in here stay off
       `units` and off `bulkMoveToBuyer`. Sale prices from a seller's report
       stay on the report lines; they are never written onto
       `bulk_moves.sale_price`, and they stay off `clientRevenueInRange` until
       the owner says otherwise.

       The seller is a `buyers` row. The provider is who owned the goods —
       us, or someone we are brokering for. Live outstanding is grouped by
       provider. Splits live on the placement so a 50/50 with the seller, or
       a brokered 25/25 of our half, is a fact about that lot rather than a
       constant. */
    t("consignment_providers", `
      __ID__,
      name TEXT NOT NULL,
      /* 1 = the well-known row for us. There is exactly one, enforced by
         index. Other rows are other corporations or people. */
      is_us INTEGER NOT NULL DEFAULT 0,
      notes TEXT,
      created_at TEXT NOT NULL`),
    t("consignment_placements", `
      __ID__,
      seller_id INTEGER NOT NULL REFERENCES buyers(id),
      provider_id INTEGER NOT NULL REFERENCES consignment_providers(id),
      placed_on TEXT NOT NULL,
      freight DOUBLE PRECISION,
      /* v76 — whether the owners share the freight.
         Owner, 3 Sep 2026: *"the freight is part of the pie... in some cases
         someone will provide free shipping, in some cases they won't. This is
         just a metric that has to be able to be changed by us."* So it comes off
         the pool before the pie by default, and it is a switch per deal: off
         when somebody shipped free, or when we chose to absorb it. */
      freight_from_pool INTEGER NOT NULL DEFAULT 1,
      /* Optional link to a grouped Clients consignment that already left.
         buyer_id + performed_at is how Clients groups a sale; we store the
         same pair and never rewrite those rows. */
      bulk_move_buyer_id INTEGER REFERENCES buyers(id),
      bulk_move_at TEXT,
      /* v70 — which terms this deal was written under. The real agreements
         changed shape partway through and BOTH are live, so this is stored
         per placement and never assumed.

         'waterfall' (VIP #1-5): we recover the base cost of the goods first,
         a platform fee comes off the gross, the rest is split. A line with no
         base cost, which is how loose pods are written, recovers nothing and
         splits the rest.
         'straight' (VIP #6 on): the whole net is split. Quantities only. */
      terms TEXT NOT NULL DEFAULT 'straight' CHECK (terms IN ('straight','waterfall')),
      /* Waterfall only. Off the gross, before cost recovery. */
      platform_fee_pct DOUBLE PRECISION NOT NULL DEFAULT 0,
      /* The number the deal is known by, off the document title. */
      order_number TEXT,
      /* Seller's share of proceeds. 50 is fifty-fifty. */
      seller_split_pct DOUBLE PRECISION NOT NULL DEFAULT 50,
      /* Of OUR remainder after the seller, what the provider takes. 0 when
         the provider is us (we keep the whole remainder). 50 on a brokered
         lot means we take half of our half. */
      provider_of_remainder_pct DOUBLE PRECISION NOT NULL DEFAULT 0,
      note TEXT,
      warehouse_id INTEGER NOT NULL DEFAULT 1,
      created_by INTEGER NOT NULL REFERENCES employees(id),
      created_at TEXT NOT NULL`),
    t("consignment_placement_lines", `
      __ID__,
      placement_id INTEGER NOT NULL REFERENCES consignment_placements(id),
      sku TEXT,
      name TEXT NOT NULL,
      model_number TEXT,
      qty INTEGER NOT NULL,
      cost DOUBLE PRECISION,
      /* v77 — **whose goods this line is.** A truck can be mixed: *"we could
         send a mixed truck... this line item is for us, this one is for the
         other guy."* Ownership as a percentage of a whole deal could not say
         that, so it says it here, per line.

         NULL means the deal's own provider, which is what every existing line
         means and why there is no backfill. */
      provider_id INTEGER REFERENCES consignment_providers(id),
      sort_order INTEGER NOT NULL DEFAULT 0,
      /* **Which order this line arrived on, when it now sits on another.**

         Owner, 10 Sep 2026: make a pods deal and reassign every pod ever
         placed to it, so the pod business reads on its own. Good for
         bookkeeping, and it moves a line off the document it was printed on.

         That document still exists and still lists it, so the move records
         where the line came from rather than erasing it: the pods deal reads
         normally, the original order can still say what left it, and putting a
         line back is setting one column. NULL means the line is where it has
         always been, which is every line but eleven. */
      moved_from_placement_id INTEGER REFERENCES consignment_placements(id),
      /* **This line's own terms, when they differ from the deal's.**

         Terms, fee and split live on the placement, because they are an
         agreement and an agreement covers a document. That stopped being
         enough the moment one deal had to hold pods that arrived under two
         agreements: the June pods came in on waterfall at a 20% fee, the
         recent ones on a straight 50/50, and no single setting on the deal is
         right for both.

         NULL means the deal's, which is every line but eight. */
      terms TEXT CHECK (terms IN ('straight','waterfall')),
      platform_fee_pct DOUBLE PRECISION`),
    t("consignment_reports", `
      __ID__,
      seller_id INTEGER NOT NULL REFERENCES buyers(id),
      period_start TEXT,
      period_end TEXT,
      /* v70 — refunds come off the gross before anybody's split. The
         settlements state it plainly: 8,766 gross less 2,676 refunds is
         6,090, and the supplier's half is 3,045. Held on the document
         because that is where it is stated; apportioned across the lines
         in proportion to what each sold. */
      refunds DOUBLE PRECISION NOT NULL DEFAULT 0,
      /* Which show(s) this settles. A settlement can be one event, several
         merged, or a plain date range, so this is free text ('live-xxxxxxxx')
         rather than a second table pretending it is always one. */
      event_ids TEXT,
      /* Who sold it. VIP, KEMAZ and Whatnot all issue settlements. */
      channel TEXT,
      /* A settlement can cover "5 selected SKUs of 83". Recorded so the
         leftover is understood as out of scope rather than unexplained. */
      partial INTEGER NOT NULL DEFAULT 0,
      /* The date on the document title, which is the show date. It can differ
         from the "Generated:" line inside, and the show date is the one the
         business means. */
      reported_on TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'draft'
        CHECK (status IN ('draft','confirmed')),
      note TEXT,
      warehouse_id INTEGER NOT NULL DEFAULT 1,
      created_by INTEGER NOT NULL REFERENCES employees(id),
      created_at TEXT NOT NULL`),
    /* v84 — **a refund is a line on the settlement, not a rate applied to it.**
       Owner, 6 Sep 2026: *"I should be able to add a line item that says refund
       in the settlement, and link the amount of refunds and the product, to
       understand that that would deduct."*

       A settlement used to carry one `refunds` total for the whole document,
       spread across its lines in proportion to gross. That is a guess, and it
       had already moved money between deals: a shoe line belonging to one deal
       absorbed part of a refund raised against another. A refund somebody types
       against a product, on a deal, is a stated fact and needs no spreading.

       **It is its own table, deliberately.** A refund could have been a row in
       `consignment_report_lines` with a `kind` column, and fifty-three places
       read that table. Every one of them would have had to learn that some of
       its rows are not sales, and the first one anybody missed would count a
       refund as revenue — silently, the way the bookkeeping scans once counted
       as work. Nothing that reads sales can see these rows at all.

       `deal_id` is required in spirit though nullable in the column: a refund
       that names no deal deducts from nothing, which the settlement page says
       out loud rather than quietly swallowing. */
    t("consignment_refund_lines", `
      __ID__,
      report_id INTEGER NOT NULL REFERENCES consignment_reports(id),
      deal_id INTEGER REFERENCES consignment_deals(id),
      sku TEXT,
      name TEXT NOT NULL,
      qty INTEGER NOT NULL DEFAULT 0,
      /* What came off the settlement, as money, positive. It is subtracted. */
      amount DOUBLE PRECISION NOT NULL,
      note TEXT,
      created_by INTEGER,
      created_at TEXT NOT NULL
    `),

    t("consignment_report_lines", `
      __ID__,
      report_id INTEGER NOT NULL REFERENCES consignment_reports(id),
      sku TEXT,
      name TEXT,
      qty_sold INTEGER NOT NULL,
      avg_price DOUBLE PRECISION,
      /* NULL = unmatched. Unmatched stay visible; confirming never hides
         them. */
      placement_line_id INTEGER REFERENCES consignment_placement_lines(id),
      match_confidence TEXT,
      /* v80 — **what the settlement says comes back to us for this line.**
         VIP's settlements print a Supplier column against every SKU: 465 PSUDO
         Shoes, $8,038.31 of revenue, **$3,554.16 to the supplier**. We were
         ignoring it and recomputing the figure from a 50/50 model, which gave
         $3,706.55 — near enough to look right and wrong enough to be wrong. On
         that settlement VIP's actual share runs 42% to 50% by line and 46.1%
         overall, so no single percentage reproduces it.

         **A figure the counterparty has stated is not ours to derive.** Where
         this is filled in it is the answer, the seller's cut is the difference
         from gross, and no fee or refund is applied on top: the number is
         already final. NULL keeps the computed split, which is all the older
         settlements can offer. */
      supplier_amount DOUBLE PRECISION,
      /* v77 — **which deal this sale came off, said by a person.**
         *"When I upload a statement from Kevin, I should be able to select
         which deal each line belongs to."*

         This is the deal, not the line: a settlement line is a model and a
         quantity, and matching it to one specific invoice line was tried twice
         and failed (0 of 199). Naming the deal is a question somebody can
         actually answer.

         NULL means nobody has said, and then the app infers it from the model
         links, oldest deal first. **A person's answer always wins over the
         inference** — that is the whole point of the column. */
      placement_id INTEGER REFERENCES consignment_placements(id),
      sort_order INTEGER NOT NULL DEFAULT 0`),
    /* v75 — an account money can land in.
     *
     * **Because a receipt was asserting something the bank contradicts.** The
     * document said "RECEIVED BY: Unlimited Appliances Corp" on every payment,
     * which was a constant in the template rather than anything the record
     * knew. Two of the thirteen went into **Torch12 Corp's** Bank of America
     * account. A receipt is the one document whose whole job is to be checkable
     * against a statement, and those two would not check out.
     *
     * So which account a payment landed in is a fact the payment carries, and
     * it is a row rather than a column because there are few accounts and many
     * payments, and because a bank and an entity name typed onto each payment
     * would disagree with itself by the third.
     *
     * **The number is never stored.** `account_hint` is the last few digits and
     * nothing else — enough to line a receipt up against a statement, useless
     * to anybody who gets hold of it. There is deliberately no column that
     * could hold a full account number. */
    t("consignment_deposit_accounts", `
      __ID__,
      /* The legal entity that owns the account. This is who a receipt names as
         having received the money, so it is the field that has to be right. */
      entity_name TEXT NOT NULL,
      bank_name TEXT,
      /* Last four digits. Never the whole number. */
      account_hint TEXT,
      notes TEXT,
      active INTEGER NOT NULL DEFAULT 1,
      created_by INTEGER NOT NULL REFERENCES employees(id),
      created_at TEXT NOT NULL`),
    /* v76 — who owns a deal, and in what proportion.
     *
     * **A deal stopped being ours.** Other people's product goes to VIP through
     * us now, and each truck has its own funding: *"we bought a truck 50/50 with
     * somebody else... he gets 50% of everything, we get the remainder 50%, and
     * then we divide that with the other guy."* And separately: *"I bought
     * $15,000 of product on a $115,000 deal, so I own roughly 13%."*
     *
     * So a deal is a set of slices, and this is the table of slices. One row per
     * owner, us included — `consignment_providers` already flags exactly one row
     * as us, so our own share is an ownership row like anybody else's and the
     * arithmetic has no special case for "ours".
     *
     * **`pct` is a share of the POOL, not of the gross.** The pool is what is
     * left after the seller's cut and after freight, if this deal takes freight
     * off the pool. On a 50/50 truck under VIP's 50%, each owner's 50 is 25% of
     * gross. That reading is the only one under which both of the owner's own
     * worked examples come out right — see `CONSIGNMENT_SPLITS.md` §4.
     *
     * A row rather than a column because three partners on a truck is three rows
     * and a fourth needs no migration. `consignment_placements.provider_id` and
     * `.provider_of_remainder_pct` describe one partner and one number; they are
     * superseded by this table and deliberately not dropped, so an old figure
     * stays checkable against what replaced it. */
    /* v78 — **a deal is an agreement, not an invoice.**
     *
     * This is the correction of a modelling mistake. Until now a "deal" was one
     * placement — one invoice to VIP — and ownership hung off it. The owner set
     * it straight on 3 Sep 2026: *"It's not a specific deal, it's more of like a
     * lifetime deal with that person. I should be able to apply the first 11
     * invoices to one VIP deal in which we both are 50-50."*
     *
     * So the agreement is the thing that has owners, and invoices belong to it.
     * One 50-50 partnership can carry twenty shipments; adding the twenty-first
     * should not mean typing the split again, and it certainly should not mean
     * twenty chances to type it differently.
     *
     * `size` is an override for the total the percentages divide. Normally the
     * cost of the invoices in the deal answers that, but plenty of consignment
     * invoices carry no cost at all, and a partnership whose worth nobody can
     * state is a partnership whose split cannot be derived. */
    t("consignment_deals", `
      __ID__,
      name TEXT NOT NULL,
      note TEXT,
      /* What the whole deal is worth, when the invoices cannot say. NULL means
         "add up the invoices", which is the better answer whenever it exists. */
      size DOUBLE PRECISION,
      /* v93 — **a deal is two costs and their proof.** Owner, 10 Sep 2026:
         "We have the product total cost, and then we have the shipping total
         cost. And then we have the product invoice, the shipping invoice, and
         the bill of lading. We have to have all the proof for where the
         hundred k is going."

         Both are STATED, not summed. He chose that deliberately over adding up
         the filed papers, because the figure is known the day the deal is
         agreed and the paperwork arrives over the following weeks. The papers
         are filed against the deal and their total is printed beside the stated
         one, so a gap is visible without either number pretending to be the
         other. NULL means nobody has said yet, which is not the same as zero.

         **Neither is a deduction from anybody's split, and shipping least of
         all.** Owner, 10 Sep 2026, correcting an earlier design that took
         freight out of the pool: "It doesn't really matter who paid for the
         shipping, because it's factored into the deal size. It's not about who
         paid for shipping. It's about who owns what percent of the deal size.
         The shipping is just a metric we have to track to understand the deal
         better."

         So the deal size is product plus shipping, and a party holding 40
         percent of the deal holds 40 percent of that whole, shipping included.
         Nothing here is subtracted from what the sales divide.
         NO BACKTICKS IN THIS COMMENT. */
      product_cost DOUBLE PRECISION,
      shipping_cost DOUBLE PRECISION,
      warehouse_id INTEGER NOT NULL DEFAULT 1,
      created_by INTEGER NOT NULL REFERENCES employees(id),
      created_at TEXT NOT NULL`),
    t("consignment_deal_owners", `
      __ID__,
      deal_id INTEGER NOT NULL REFERENCES consignment_deals(id),
      provider_id INTEGER NOT NULL REFERENCES consignment_providers(id),
      /* Share of the owners' pool, used when nobody has recorded what was put
         in. Where a contribution is set on any row of a deal, this is ignored
         and the percentages are derived from the money instead. */
      pct DOUBLE PRECISION NOT NULL,
      /* What they actually paid into the deal. The better record of the two:
         checkable against a bank transfer, where a percentage silently goes
         wrong the day the deal's size is corrected. */
      invested DOUBLE PRECISION,
      note TEXT,
      created_by INTEGER NOT NULL REFERENCES employees(id),
      created_at TEXT NOT NULL`),
    /* Superseded by consignment_deal_owners above and no longer read. Kept
       because it is the only record of what ownership was before the deal
       became its own thing, and a table that is dropped cannot be compared
       against. */
    t("consignment_placement_owners", `
      __ID__,
      placement_id INTEGER NOT NULL REFERENCES consignment_placements(id),
      provider_id INTEGER NOT NULL REFERENCES consignment_providers(id),
      /* Share of the owners' pool. The rows on one deal are expected to sum to
         100 and the action enforces it; the schema does not, because a deal
         being edited passes through states that do not add up. */
      pct DOUBLE PRECISION NOT NULL,
      /* Why they hold it: "put in $15,000 of $115,000". Free text, because the
         reason is a sentence and not a second number to keep in step. */
      note TEXT,
      created_by INTEGER NOT NULL REFERENCES employees(id),
      created_at TEXT NOT NULL`),
    t("consignment_wires", `
      __ID__,
      /* Incoming is from a seller; outgoing (schema-ready, first UI is
         incoming) is to a provider. Not 1:1 with a placement. */
      seller_id INTEGER REFERENCES buyers(id),
      provider_id INTEGER REFERENCES consignment_providers(id),
      direction TEXT NOT NULL CHECK (direction IN ('in','out')),
      /* What ARRIVED. Their send fee is theirs and is not our money, so it is
         not recorded as one of ours. */
      amount DOUBLE PRECISION NOT NULL,
      wired_on TEXT NOT NULL,
      /* Off the bank receipt, which is how a payment is identified. */
      confirmation_no TEXT,
      /* Their memo, which is a DATE RANGE and not an order number: "06/29
         07/03", "payment sales july 06 to 10". Kept verbatim, because it is
         the only thing tying the money to a period. */
      note TEXT,
      /* v75 — **how the money actually arrived.** The receipt used to print
         "received by wire" on every payment because the word was typed into
         the template. Only the June and early-July payments were wires: three
         arrived as Bank of America P2P pushes, two as internal transfers, and
         one says "ACH" in its own memo while the body of its receipt said wire.
         NULL means nobody has said, and a receipt with no method simply does
         not name one — "received on 25 Aug 2026" is true whatever the rail. */
      method TEXT CHECK (method IN
        ('wire','ach','p2p','online_transfer','mobile_transfer','check','cash','other')),
      /* v75 — which of our accounts it landed in. NULL until somebody says, and
         a receipt will not issue without it: naming the wrong entity on a
         document about money is the failure this column exists to stop. */
      deposit_account_id INTEGER REFERENCES consignment_deposit_accounts(id),
      warehouse_id INTEGER NOT NULL DEFAULT 1,
      created_by INTEGER NOT NULL REFERENCES employees(id),
      created_at TEXT NOT NULL,
      CHECK (
        (direction = 'in' AND seller_id IS NOT NULL) OR
        (direction = 'out' AND provider_id IS NOT NULL)
      )`),
    /* v70 — a wire settles a SETTLEMENT, not a placement.
       Their memo is a date range, and the money matches what a settlement
       said was owed: the 20 Jul wire of 3,045.00 is exactly the 13-17 Jul
       payout. Tying payment to a placement was wrong in the same way tying it
       to one order would be, because a placement can be sold across several
       shows and a show can sell from several placements. `placement_id` stays
       nullable for anything allocated before this. */
    t("consignment_wire_allocations", `
      __ID__,
      wire_id INTEGER NOT NULL REFERENCES consignment_wires(id),
      report_id INTEGER REFERENCES consignment_reports(id),
      placement_id INTEGER REFERENCES consignment_placements(id),
      amount DOUBLE PRECISION NOT NULL,
      created_at TEXT NOT NULL`),
    /* v71 — a bucket, which is what a consignment number is really counted in.
       "Braun (assorted models) — 67" can never point at a specific model, and
       the owner said so: *"we have to have a more free way to track these items
       that doesn't have to coincide with an actual item from database."*
       Buckets are that. Deliberately loose, deliberately owner-named.

       `kind` is the whole pod fix. A machine goes out one and comes back sold
       one, so subtraction means something. A pod goes out as a box nobody
       counted and comes back as a 10-pack, so it does not, and that mismatch
       is what made the tab print 561 when the real machine count was ~1,148.
       A consumable bucket reports revenue and refuses to report a holding. */
    t("consignment_buckets", `
      __ID__,
      seller_id INTEGER NOT NULL REFERENCES buyers(id),
      name TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'machine' CHECK (kind IN ('machine','consumable')),
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_by INTEGER NOT NULL REFERENCES employees(id),
      created_at TEXT NOT NULL`),
    /* The mapping, and the reason this works at all: it keys on the product
       NAME, not on a line.

       Line-to-line was 199 decisions and six more per settlement forever, and
       it never got made once. A name repeats: "10 CT Nespresso Vertuo Pods
       Assorted" appears on 19 separate settlements. Map the name and all 19 are
       mapped, including the ones that have not arrived yet.

       This never touches consignment_placement_lines or consignment_report_lines.
       Those rows say what the documents said and are not ours to reinterpret;
       the classification lives beside them and is joined at read time. Changing
       a mapping is editing our own classification rather than overwriting a
       document, so this one updates in place instead of superseding. */
    t("consignment_bucket_names", `
      __ID__,
      bucket_id INTEGER NOT NULL REFERENCES consignment_buckets(id),
      /* Which vocabulary the name came out of. The two sides never share
         wording, and a name can legitimately exist on both. */
      side TEXT NOT NULL CHECK (side IN ('placed','sold')),
      /* Lowercase, alphanumerics only. What the join actually uses, so
         "De'Longhi Dedica" and "DeLonghi  Dedica" cannot land in two buckets. */
      name_key TEXT NOT NULL,
      /* As written on the document, for the screen to show. */
      name TEXT NOT NULL,
      /* 'suggested' was proposed by the name score and nobody has confirmed it.
         'confirmed' means a person said so. Counts stay honest either way; the
         marker is there so a suggestion is never mistaken for a decision. */
      confidence TEXT NOT NULL DEFAULT 'suggested'
        CHECK (confidence IN ('suggested','confirmed')),
      created_by INTEGER NOT NULL REFERENCES employees(id),
      created_at TEXT NOT NULL`),
    /* v73 — the master model list, and the spine of the whole reconciliation.

       Two attempts came before it and both are in git rather than here.
       Pointing a settlement line at a deal line needed an identifier the two
       sides do not share, and 0 of 199 lines were ever linked. Grouping names
       into families by score worked and nobody trusted it, because nobody had
       chosen the groups.

       This is the third shape and the difference is who does the choosing:
       a person writes the list, and BOTH sides link to it. Neither side ever
       links to the other, so there is nothing to keep in step and no join that
       depends on VIP and us having used the same words.

       It lives under Consignment rather than beside `catalog` on purpose. The
       catalog is what we sell and is keyed on a model number we control; this
       is the vocabulary of one reconciliation, and it has rows ("RANDOM",
       "PODS") that are not products we stock. */
    t("consignment_skus", `
      __ID__,
      /* Short and typed by a person: VERTPOD, DEDICA. Unique. */
      sku TEXT NOT NULL,
      product TEXT NOT NULL,
      /* The owner's own headings: VERTUO, MANUAL machines, SMALL, PODS,
         Super automatic, Drip, other appliances, braun drip, RANDOM. Free
         text, because a second table would make him ask permission to invent
         a heading. */
      category TEXT,
      /* v94 — **the same machine in another colour.** Owner, 10 Sep 2026:
         "We should combine all these Vertuo Pops and Pluses into the same
         model families, not generally, but just for these two models, because
         I know that we mixed a lot of colours in and they might have just sold
         whatever."

         We ship a Liquorice Black and they report selling a Beige. Both are a
         Vertuo Pop, and matching them by exact SKU produced a Beige row with 9
         sold and nothing provided beside a Black row with 108 provided. A
         family is one person's statement that two codes are the same machine.

         **Set by hand, because no rule gets it right.** Grouping by product
         name merges the four Magnifica Evo models, which share a name and are
         genuinely different machines. Grouping by code prefix splits the
         Vertuo Pops, whose codes do not share one. Both were tried against the
         live list before this column existed. NULL means the model stands on
         its own, which is nearly all of them. NO BACKTICKS IN THIS COMMENT. */
      family TEXT,
      notes TEXT,
      /* **Retired, never deleted.** Existing links have to keep resolving:
         a settlement from June that was linked to a SKU we have since stopped
         carrying still says what it said, and deleting the row would turn a
         recorded decision into a dangling number. Retired rows drop out of
         the dropdown and stay in every figure they were already part of. */
      active INTEGER NOT NULL DEFAULT 1,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_by INTEGER NOT NULL REFERENCES employees(id),
      created_at TEXT NOT NULL`),
    /* The link, and it is its OWN table on purpose.

       Nothing is ever added to consignment_placement_lines or
       consignment_report_lines. Those rows record what a document SAID, and a
       document does not change because we changed our mind about which model
       it meant. The link sits beside them and is joined at read time, so
       relinking a line can never damage the record of the document.

       `line_id` carries no foreign key because it points at one of two tables
       depending on `side`. That is the cost of one link table instead of two
       nearly identical ones, and it is paid at read time by joining through
       the side we are asking about.

       `qty` is separate from the line's own quantity, and that separation is
       the point. A settlement line reading "45 x 10 CT Vertuo Pods" is 450
       capsules of VERTPOD. The line says 45 because that is what the document
       says. The person enters 450, because that is what it is. */
    t("consignment_line_sku", `
      __ID__,
      side TEXT NOT NULL CHECK (side IN ('placed','sold')),
      line_id INTEGER NOT NULL,
      sku_id INTEGER NOT NULL REFERENCES consignment_skus(id),
      qty INTEGER NOT NULL,
      /* **NULL means nobody has said so yet, and nothing counts it.**
         A link with no confirmation is a suggestion sitting where a person can
         see it. Every figure anywhere in the app reads confirmed rows only, so
         a suggestion can be wrong all day without moving a number. */
      confirmed_by INTEGER REFERENCES employees(id),
      confirmed_at TEXT,
      created_at TEXT NOT NULL`),
    /* **Everything a ZKTeco terminal says, exactly as it said it.**

       The fingerprint reader talks ADMS (ZK's "push" protocol): it is the
       client, we are the server, and it posts plain text over HTTP to
       `/iclock/...`. Firmware varies more than the documentation admits —
       field order, table names and even the path differ between models — so
       the first thing built is a tape recorder, not a parser.

       Nothing here is interpreted and nothing here touches `units` or `scans`.
       It is a landing strip: capture the traffic, read it, and only then decide
       what an attendance row means to this business. A parser written against
       the manual instead of against this table would be a guess.

       `sn` is the terminal's serial, which is how a device is identified and
       eventually how it is tied to a building. It is nullable because the very
       first packet from an unconfigured device may not carry one. */
    /* v82 — **one punch of a finger on the reader.**
     *
     * The terminal posts an ATTLOG batch whenever it has something to say, and
     * it re-sends freely: the same punch arrives more than once, and a device
     * that has been offline dumps its backlog at once. So this is keyed on what
     * the punch IS — the reader, the person's PIN, and the second it happened —
     * and ingestion is an upsert. Re-parsing every capture from the beginning is
     * then always safe, which is the property that lets the parser be corrected
     * later without anybody unpicking what it wrote.
     *
     * **The device's own in/out flag is recorded and not trusted.** People press
     * whichever key is under their thumb and plenty of readers are configured
     * with no state at all, so the hours come from pairing punches in order.
     * Keeping the byte costs nothing and leaves a better rule possible. */
    t("time_punches", `
      __ID__,
      sn TEXT NOT NULL,
      pin TEXT NOT NULL,
      punched_at TEXT NOT NULL,
      /* The device's attendance state and verify mode, exactly as sent. */
      status TEXT,
      verify TEXT,
      /* Which capture this came out of, so a punch reads back to the bytes the
         terminal actually sent. */
      push_id INTEGER,
      created_at TEXT NOT NULL`),
    /* v83 — **the reader's own user list, in the reader's own words.**
     *
     * The terminal knows every enrolled person by PIN and name and says so:
     * `USER PIN=5\tName=Domingo\tPri=0…`. Those lines arrive inside OPERLOG
     * batches, which is why they sat unread for a day while the app asked
     * somebody to type the numbers in by hand.
     *
     * Kept as its own table rather than written straight onto `employees`
     * because they are two different facts: this is what the device says, and
     * `employees.device_pin` is what a person has agreed to. The link between
     * them can be wrong and be corrected; the device's list cannot be wrong
     * about itself. */
    t("device_users", `
      __ID__,
      sn TEXT NOT NULL,
      pin TEXT NOT NULL,
      name TEXT,
      privilege TEXT,
      card TEXT,
      /* The whole line, so a field nobody parsed yet is still recoverable. */
      raw TEXT,
      first_seen TEXT NOT NULL,
      last_seen TEXT NOT NULL`),
    /* v83 — what we have asked the terminal to do.
     *
     * ADMS is pull-only from our side: the device polls `/iclock/getrequest`
     * asking whether there is anything for it, and until now the answer was
     * always "OK" — nothing. A command left here is handed over on the next
     * poll, which is how the user list gets refreshed when somebody new is
     * enrolled rather than only when the device volunteers it. */
    t("device_commands", `
      __ID__,
      sn TEXT,
      cmd TEXT NOT NULL,
      created_at TEXT NOT NULL,
      /* When it went out on a poll, and what the device said afterwards. */
      delivered_at TEXT,
      result TEXT,
      done_at TEXT`),
    /* **One row per terminal, overwritten forever.**

       The reader asks "anything for me?" every few seconds and never stops.
       `device_pushes` recorded every one of those asks, headers and all, and by
       10 Sep 2026 that was 36,141 empty rows and 142MB, the largest table in
       the database — bigger than orders, scans and units together, to hold 65
       rows of actual content. It pushed the nightly dump past GitHub's 100MB
       per-file limit and the off-site backup silently stopped working.

       All those rows ever answered was one question: when did we last hear from
       the box. That is a single timestamp per serial, so it is stored as one,
       and this table cannot grow beyond the number of readers on the wall.

       `last_body_at` is kept apart from `last_seen_at` because they mean
       different things on the Team page: a device can be perfectly alive and
       sending nothing, which is somebody not punching rather than a box that is
       off, and telling those two apart is the whole point of the health line. */
    t("device_seen", `
      __ID__,
      sn TEXT NOT NULL,
      last_seen_at TEXT NOT NULL,
      /* The last time it sent something with content in it. */
      last_body_at TEXT,
      polls INTEGER NOT NULL DEFAULT 0`),
    t("device_pushes", `
      __ID__,
      received_at TEXT NOT NULL,
      sn TEXT,
      method TEXT NOT NULL,
      path TEXT NOT NULL,
      query TEXT,
      /* Which table the device says this is: ATTLOG, OPERLOG, USERINFO,
         BIODATA. Pulled out of the query string only so the capture can be
         read at a glance. */
      table_name TEXT,
      headers TEXT,
      body TEXT,
      body_bytes INTEGER NOT NULL DEFAULT 0,
      /* What we said back, so a device that goes quiet can be diagnosed
         without guessing what it was told. */
      replied TEXT`),
    /* A line the document lists that is not consignment goods.

       Owner, 2 Sep 2026: *"order number 8 has replacement water tanks, that is
       not a consignment sell, it was for damaged product, so I should be able
       to delete that box and not have it count as items sent out."* He is
       right, and there are several: replacement parts, warranty swaps, a box
       sent to make somebody whole. They ride in on the same invoice as the
       goods and they are not goods.

       **It is a row beside the line, not a DELETE.** The invoice still says
       twenty water tanks and the PDF is still the PDF, so the line has to
       survive or the screen stops matching the paper somebody is holding. What
       changes is that nothing counts it: not units placed, not the "3 of 24
       linked" denominator, not a model total.

       This is `scans.bookkeeping` again, in a different corner of the app. A
       row that exists and must never be counted as work. It went wrong there
       once by being fixed query by query from memory, so every count reads one
       helper, `droppedSql`, rather than each remembering for itself. */
    t("consignment_line_dropped", `
      __ID__,
      side TEXT NOT NULL CHECK (side IN ('placed','sold')),
      line_id INTEGER NOT NULL,
      /* Why, in his words, and it is required. A line that vanished from every
         total with no reason attached is one nobody can defend a year later. */
      reason TEXT NOT NULL,
      dropped_by INTEGER NOT NULL REFERENCES employees(id),
      dropped_at TEXT NOT NULL`),
    /* Same shape as invoice_files, own table so the expense/sale CHECK on
       that one is not widened. A file belongs to exactly one parent. */
    t("consignment_files", `
      __ID__,
      kind TEXT NOT NULL CHECK (kind IN ('placement','report','wire','deal')),
      /* v69 — what the document IS, where kind says what it hangs off.
         A placement can carry the goods manifest and, on a brokered pickup,
         the shipping invoice. Both are proof; only the manifest describes
         what was placed. Shipping is deliberately NOT a fourth thing to
         reconcile: it never touches placed, sold or remaining.

         v90 adds the two that hang off a deal. A purchase invoice is what we
         paid a supplier for the goods; a freight invoice is what we paid to
         move them. Neither is consignment paperwork and neither touches the
         split. NO BACKTICKS IN THIS COMMENT. */
      doc_type TEXT NOT NULL DEFAULT 'other'
        CHECK (doc_type IN ('manifest','shipping_invoice','report','wire',
                            'purchase_invoice','freight_invoice','bol','other')),
      placement_id INTEGER REFERENCES consignment_placements(id),
      report_id INTEGER REFERENCES consignment_reports(id),
      wire_id INTEGER REFERENCES consignment_wires(id),
      deal_id INTEGER REFERENCES consignment_deals(id),
      /* v91 — which row of a deal's costs this file belongs to. A shipment has
         a freight invoice AND a bill of lading, so one cost carries several
         documents and the single file_id on the cost row could not say so.
         deal_id stays set beside it: this is a finer address, not a fifth
         parent, so the exactly-one-parent CHECK is untouched.
         NO BACKTICKS IN THIS COMMENT. */
      deal_doc_id INTEGER,
      storage_path TEXT NOT NULL,
      filename TEXT NOT NULL,
      content_type TEXT,
      size_bytes INTEGER,
      uploaded_by INTEGER NOT NULL REFERENCES employees(id),
      uploaded_at TEXT NOT NULL,
      CHECK (
        (CASE WHEN placement_id IS NOT NULL THEN 1 ELSE 0 END +
         CASE WHEN report_id IS NOT NULL THEN 1 ELSE 0 END +
         CASE WHEN wire_id IS NOT NULL THEN 1 ELSE 0 END +
         CASE WHEN deal_id IS NOT NULL THEN 1 ELSE 0 END) = 1
      )`),
    /* v90 — **what a deal's document says, beside the document itself.**
       Owner, 10 Sep 2026: *"Upload this to the FANATICS deal and parse the data
       correctly, and include that we paid about $4,800 for shipping. I will
       attach those invoices as well later."*

       So a row here is the paper read into figures: who billed us, the number
       on it, the date, how many pieces at what each, and the total. It exists
       because a PDF filed against a deal answers nothing until somebody opens
       it, and the figure people want is the one on the front page.

       **file_id is nullable on purpose.** He stated the freight before its
       invoices arrived, and a stated amount waiting for its paper is an
       ordinary state here rather than a reason to refuse the fact. Attaching
       the paper later fills the column in and nothing else changes.

       **Nothing in this table reaches the split.** Owner, same day: *"No base
       cost, the percentages are already set."* These are records of what we
       paid, kept beside the deal as proof, and no query that divides money
       reads them. NO BACKTICKS IN THIS COMMENT. */
    t("consignment_deal_docs", `
      __ID__,
      deal_id INTEGER NOT NULL REFERENCES consignment_deals(id),
      /* v90 kept one file per cost here. v91 reversed the arrow, because a
         shipment has an invoice and a bill of lading and one column cannot
         hold two. Files now point at the cost row through
         consignment_files.deal_doc_id, and this column is left in place as the
         record of what the first version pointed at. Nothing reads it.
         NO BACKTICKS IN THIS COMMENT. */
      file_id INTEGER REFERENCES consignment_files(id),
      doc_type TEXT NOT NULL DEFAULT 'purchase_invoice'
        CHECK (doc_type IN ('purchase_invoice','freight_invoice','other')),
      supplier TEXT,
      doc_number TEXT,
      doc_date TEXT,
      qty DOUBLE PRECISION,
      unit_price DOUBLE PRECISION,
      amount DOUBLE PRECISION,
      description TEXT,
      note TEXT,
      /* v92 — who bears this cost. A shipment is billed to somebody, and the
         person filing the paper is the only one who knows which of the deal's
         parties that was. NULL means nobody has said, which is different from
         nobody paying. paid_shared is the other honest answer: the parties
         carry it between them, by stake. Neither reaches the split. Nothing
         that divides money reads this table. NO BACKTICKS IN THIS COMMENT. */
      paid_by INTEGER REFERENCES consignment_providers(id),
      paid_shared INTEGER NOT NULL DEFAULT 0,
      entered_by INTEGER NOT NULL REFERENCES employees(id),
      entered_at TEXT NOT NULL`),
  ];
})();

const INDEXES = [
  "CREATE INDEX IF NOT EXISTS idx_resets_employee ON password_resets(employee_id, created_at)",
  "CREATE INDEX IF NOT EXISTS idx_units_state ON units(state, model_number)",
  "CREATE INDEX IF NOT EXISTS idx_units_source ON units(source_id)",
  "CREATE INDEX IF NOT EXISTS idx_scans_employee ON scans(employee_id, scanned_at)",
  "CREATE INDEX IF NOT EXISTS idx_scans_serial ON scans(serial, scanned_at)",
  "CREATE INDEX IF NOT EXISTS idx_scans_time ON scans(scanned_at)",
  "CREATE UNIQUE INDEX IF NOT EXISTS consignment_providers_name ON consignment_providers (LOWER(TRIM(name)))",
  "CREATE UNIQUE INDEX IF NOT EXISTS consignment_providers_us ON consignment_providers (is_us) WHERE is_us = 1",
  "CREATE INDEX IF NOT EXISTS consignment_placements_provider ON consignment_placements (provider_id, warehouse_id)",
  "CREATE INDEX IF NOT EXISTS consignment_placements_seller ON consignment_placements (seller_id)",
  "CREATE INDEX IF NOT EXISTS consignment_placement_lines_placement ON consignment_placement_lines (placement_id)",
  "CREATE INDEX IF NOT EXISTS consignment_reports_seller ON consignment_reports (seller_id, warehouse_id)",
  "CREATE INDEX IF NOT EXISTS consignment_report_lines_report ON consignment_report_lines (report_id)",
  "CREATE INDEX IF NOT EXISTS consignment_refund_lines_report ON consignment_refund_lines (report_id)",
  "CREATE INDEX IF NOT EXISTS consignment_refund_lines_deal ON consignment_refund_lines (deal_id)",
  "CREATE INDEX IF NOT EXISTS consignment_report_lines_match ON consignment_report_lines (placement_line_id)",
  "CREATE INDEX IF NOT EXISTS consignment_wires_seller ON consignment_wires (seller_id)",
  "CREATE INDEX IF NOT EXISTS consignment_wire_alloc_wire ON consignment_wire_allocations (wire_id)",
  "CREATE INDEX IF NOT EXISTS consignment_wire_alloc_placement ON consignment_wire_allocations (placement_id)",
  "CREATE INDEX IF NOT EXISTS consignment_files_placement ON consignment_files (placement_id)",
  "CREATE INDEX IF NOT EXISTS consignment_files_report ON consignment_files (report_id)",
  "CREATE INDEX IF NOT EXISTS consignment_files_wire ON consignment_files (wire_id)",
  /* consignment_files_deal is NOT here. INDEXES runs before migrate() on both
     drivers, so an index on a column the migration has yet to add fails on
     every database that already exists — which is all of them. It is created
     in the v90 block instead, right after the column. NO BACKTICKS. */
  "CREATE INDEX IF NOT EXISTS consignment_buckets_seller ON consignment_buckets (seller_id)",
  /* Two buckets called the same thing are two counts of the same goods that
     will disagree. One name, one bucket. */
  "CREATE UNIQUE INDEX IF NOT EXISTS consignment_buckets_one_name ON consignment_buckets (seller_id, name)",
  "CREATE INDEX IF NOT EXISTS consignment_bucket_names_bucket ON consignment_bucket_names (bucket_id)",
  /* THE guardrail on this table. A product name mapped into two buckets is
     counted twice on one side of a subtraction and the reconciliation quietly
     stops meaning anything. The unique index makes that unrepresentable rather
     than merely discouraged. */
  "CREATE UNIQUE INDEX IF NOT EXISTS consignment_bucket_names_one ON consignment_bucket_names (side, name_key)",
  /* v68 — a Clients consignment is imported once. The picker already hides
     lots that have been imported, but a stale tab or a double click would
     otherwise place the same 535 machines twice and double what is out. */
  `CREATE UNIQUE INDEX IF NOT EXISTS consignment_placements_one_import
     ON consignment_placements (bulk_move_buyer_id, bulk_move_at)
     WHERE bulk_move_buyer_id IS NOT NULL`,
  /* v73 — one SKU per code. Two rows called VERTPOD are two counts of the
     same product that will disagree, which is the failure this whole feature
     exists to stop. Matched case-insensitively and trimmed for the same reason
     providers are: "vertpod " typed in a hurry is not a second product. */
  "CREATE UNIQUE INDEX IF NOT EXISTS consignment_skus_code ON consignment_skus (LOWER(TRIM(sku)))",
  "CREATE INDEX IF NOT EXISTS consignment_skus_active ON consignment_skus (active, sort_order)",
  /* **THE guardrail on the link table.** One line means one thing. A second
     link on the same line would be counted twice on one side of a subtraction,
     and the outstanding figure would quietly stop meaning anything. The unique
     index makes it unrepresentable rather than merely discouraged, which also
     lets the write be a plain upsert instead of a read-then-write race. */
  "CREATE UNIQUE INDEX IF NOT EXISTS consignment_line_sku_one ON consignment_line_sku (side, line_id)",
  "CREATE INDEX IF NOT EXISTS consignment_line_sku_sku ON consignment_line_sku (sku_id, side)",
  "CREATE UNIQUE INDEX IF NOT EXISTS consignment_line_dropped_one ON consignment_line_dropped (side, line_id)",
  "CREATE INDEX IF NOT EXISTS device_pushes_seen ON device_pushes (received_at)",
  "CREATE INDEX IF NOT EXISTS device_pushes_sn ON device_pushes (sn, received_at)",
  "CREATE UNIQUE INDEX IF NOT EXISTS device_seen_sn ON device_seen (sn)",
];

async function migrate(c: Conn) {
  // v20: channel pricing. A model can hold an Amazon price and an eBay price
  // with a switch for which is live, or a single merged price. The live one is
  // fed into the price timeline (pricing.ts) so it applies from today, backfills
  // earlier $0 sales, and holds until changed. price_single seeds from whatever
  // the model was already priced at, so nothing shifts for existing models.
  for (const ddl of [
    "ALTER TABLE catalog ADD COLUMN price_amazon DOUBLE PRECISION",
    "ALTER TABLE catalog ADD COLUMN price_ebay DOUBLE PRECISION",
    "ALTER TABLE catalog ADD COLUMN price_single DOUBLE PRECISION",
    "ALTER TABLE catalog ADD COLUMN price_channel TEXT NOT NULL DEFAULT 'single'",
  ]) {
    try {
      await c.run(ddl);
    } catch {
      // column already exists — nothing to do
    }
  }
  try {
    await c.run("UPDATE catalog SET price_single = avg_price WHERE price_single IS NULL AND avg_price > 0");
  } catch {
    // fresh install with no rows yet — nothing to seed
  }

  // v21: average shipping cost per unit, per model. Reporting only — it is
  // subtracted in the finance math (net = gross − platform fee − shipping),
  // never stamped onto a sale. NULL means "not set" and counts as $0.
  try {
    await c.run("ALTER TABLE catalog ADD COLUMN ship_avg DOUBLE PRECISION");
  } catch {
    // column already exists — nothing to do
  }

  // v2: the money math runs on average SALE PRICE, not net profit.
  try {
    await c.run("ALTER TABLE catalog RENAME COLUMN avg_net_profit TO avg_price");
  } catch {
    // column already renamed (or fresh install) — nothing to do
  }
  // v3: per-client sale price captured on each bulk move to a client.
  try {
    await c.run("ALTER TABLE bulk_moves ADD COLUMN sale_price DOUBLE PRECISION NOT NULL DEFAULT 0");
  } catch {
    // column already exists — nothing to do
  }
  // v7: testing is decided per shipment at intake, not per catalog model.
  // Also drops avg_shipping_cost, left over from the original profit-based model.
  for (const col of ["skip_testing", "avg_shipping_cost"]) {
    try {
      await c.run(`ALTER TABLE catalog DROP COLUMN ${col}`);
    } catch {
      // already dropped / fresh install
    }
  }

  // v8: a unit remembers what it actually sold for.
  //
  // Revenue used to join live to catalog.avg_price, so correcting a price in the
  // catalog silently rewrote every past month. The price is now stamped onto the
  // unit at the moment it is fulfilled; the catalog price is only the default for
  // sales that have not happened yet. This mirrors bulk_moves.sale_price, which
  // has always worked this way for clients.
  try {
    await c.run("ALTER TABLE units ADD COLUMN sold_price DOUBLE PRECISION");
  } catch {
    // column already exists — nothing to do
  }
  // Units fulfilled before this migration have no stamp; freeze them at the
  // price the catalog holds right now, which is what they were being reported at.
  try {
    await c.run(
      `UPDATE units SET sold_price = (
         SELECT c.avg_price FROM catalog c WHERE c.model_number = units.model_number
       ) WHERE state = 'FULFILLED' AND sold_price IS NULL`
    );
  } catch {
    // nothing to backfill
  }

  // v9: everything in the building is refurbished unless someone says otherwise.
  // Condition is chosen per shipment at intake and stamped on each machine;
  // price_new is the sale price for the handful of products that are worth more
  // when they go out new (Aeroccinos, say). Left null, a new unit is simply
  // worth the normal price.
  try {
    await c.run("ALTER TABLE units ADD COLUMN condition TEXT NOT NULL DEFAULT 'REFURBISHED'");
  } catch {
    // column already exists — nothing to do
  }
  try {
    await c.run(
      `ALTER TABLE units ADD CONSTRAINT units_condition_check
       CHECK (condition IN ('REFURBISHED','NEW'))`
    );
  } catch {
    // SQLite, or the constraint is already there
  }
  try {
    await c.run("ALTER TABLE catalog ADD COLUMN price_new DOUBLE PRECISION");
  } catch {
    // column already exists — nothing to do
  }

  // v15: a person can work more than one station — cleaning in the morning,
  // packing in the afternoon. `stations` is the comma-separated truth; `station`
  // is kept as the first of them so older reads keep working.
  try {
    await c.run("ALTER TABLE employees ADD COLUMN stations TEXT");
  } catch {
    // column already exists — nothing to do
  }
  try {
    await c.run("UPDATE employees SET stations = station WHERE stations IS NULL AND station IS NOT NULL");
  } catch {
    // nothing to backfill
  }

  // v12: where a batch came from. Machines already sitting in the building are
  // entered the same way as a truck, but they are not a truck and the paperwork
  // should not pretend otherwise. `track` still decides who may scan them —
  // this is only about origin.
  try {
    await c.run("ALTER TABLE sources ADD COLUMN kind TEXT NOT NULL DEFAULT 'shipment'");
  } catch {
    // column already exists — nothing to do
  }
  try {
    await c.run("UPDATE sources SET kind = 'returns' WHERE track = 'returns'");
    /* Deliberately lists `delivery` too, even though it was added later.
       This statement and the one further down both add a constraint called
       `sources_kind_check`; whichever lands first wins and the other is
       swallowed by its catch. Production happened to end up with the permissive
       one, but a database built from scratch could just as easily have taken
       this one and then rejected every delivery — a rule nobody wrote, decided
       by the order two migrations ran. Keeping the two lists identical removes
       the race rather than relying on winning it. */
    await c.run(
      `ALTER TABLE sources ADD CONSTRAINT sources_kind_check
       CHECK (kind IN ('shipment','existing','delivery','returns'))`
    );
  } catch {
    // SQLite, or already migrated
  }

  // v6: LABELED and UNTESTED collapse into one state, UNPROCESSED.
  try {
    await c.run("UPDATE units SET state = 'UNPROCESSED' WHERE state IN ('LABELED','UNTESTED')");
    await c.run("UPDATE scans SET from_state = 'UNPROCESSED' WHERE from_state IN ('LABELED','UNTESTED')");
    await c.run("UPDATE scans SET to_state = 'UNPROCESSED' WHERE to_state IN ('LABELED','UNTESTED')");
  } catch {
    // nothing to migrate
  }
  try {
    await c.run("ALTER TABLE units ALTER COLUMN state SET DEFAULT 'UNPROCESSED'");
  } catch {
    // SQLite, or already the default
  }

  // The set of states, declared ONCE and applied LAST.
  //
  // This used to be re-declared by two migrations. They run top to bottom, not
  // in version order, so the older one ran second and re-installed a narrower
  // list — production silently rejected 'NEW' on every cold start, breaking the
  // whole new-in-box track. Anything that changes the state list changes it
  // here, and nowhere else.
  try {
    await c.run("ALTER TABLE units DROP CONSTRAINT IF EXISTS units_state_check");
    await c.run(
      `ALTER TABLE units ADD CONSTRAINT units_state_check
       CHECK (state IN ('UNPROCESSED','REPAIRED','CLEANED','NEW','TRASH','FULFILLED','BUYER'))`
    );
  } catch {
    // SQLite cannot alter a CHECK; its table is created with the full list.
  }

  // v19: per-machine piece rate. One person is paid by the machine, not the hour.
  try {
    await c.run("ALTER TABLE employees ADD COLUMN per_machine DOUBLE PRECISION NOT NULL DEFAULT 0");
  } catch {
    // column already exists — nothing to do
  }

  // v18: UPC on a catalog model. Reference data, nothing depends on it.
  try {
    await c.run("ALTER TABLE catalog ADD COLUMN upc TEXT");
  } catch {
    // column already exists — nothing to do
  }

  // v5: expenses get a category so the finance tab can break spending down.
  try {
    await c.run("ALTER TABLE expenses ADD COLUMN category TEXT NOT NULL DEFAULT 'Other'");
  } catch {
    // column already exists — nothing to do
  }
  // v4 + v22 + v29: the role CHECK, stated once.
  //
  // This was previously two drop/add pairs — widen for 'partner', then widen
  // again for 'manager' — each pair sharing a single try/catch. On Postgres
  // that combination destroyed the constraint permanently: the first pair's ADD
  // failed once a manager row existed (the narrow list no longer matched the
  // data), the catch swallowed it, and the second pair's DROP then failed
  // because the constraint was already gone — taking the ADD on the next line
  // with it. The table was left with NO role constraint and every later run
  // repeated the same failure, so it could never come back. Production was
  // found in exactly that state.
  //
  // Now: drop IF EXISTS (which cannot fail on Postgres), then add the final
  // wide constraint, each guarded separately so a failing drop can never skip
  // the add. Idempotent, and self-healing on a database already missing it.
  try {
    await c.run("ALTER TABLE employees DROP CONSTRAINT IF EXISTS employees_role_check");
  } catch {
    // SQLite — cannot alter CHECK constraints at all
  }
  try {
    await c.run(
      "ALTER TABLE employees ADD CONSTRAINT employees_role_check CHECK (role IN ('admin','partner','manager','worker'))"
    );
  } catch {
    // SQLite, or the constraint is already present
  }

  // v22: batch provenance + shipment grouping. Both columns are nullable, so
  // every existing batch keeps working untouched (no creator, no shipment).
  for (const ddl of [
    "ALTER TABLE sources ADD COLUMN created_by INTEGER",
    "ALTER TABLE sources ADD COLUMN shipment_id INTEGER",
  ]) {
    try {
      await c.run(ddl);
    } catch {
      // column already exists — nothing to do
    }
  }

  // v23: returns are ordinary units carrying one extra fact — when they came
  // back. Not a separate track, not a separate inventory: a returned machine
  // sits in normal stock and anyone may work it. The stamp only exists so the
  // returns view can answer "what came in, who processed it, did it resell".
  try {
    await c.run("ALTER TABLE units ADD COLUMN returned_at TEXT");
  } catch {
    // column already exists — nothing to do
  }

  // v24: a trash reason can belong to one station. NULL keeps the existing
  // behaviour (everyone sees it), so nothing changes for reasons already set up.
  try {
    await c.run("ALTER TABLE trash_reasons ADD COLUMN station TEXT");
  } catch {
    // column already exists — nothing to do
  }

  // v25: Spanish wording per trash reason. Nullable and only used when the
  // worker reads Spanish AND a translation exists, so an untranslated reason
  // shows exactly what it shows today — this cannot break the scanner.
  try {
    await c.run("ALTER TABLE trash_reasons ADD COLUMN label_es TEXT");
  } catch {
    // column already exists — nothing to do
  }

  // v26: a fourth batch kind, "delivery" — stock bought in to resell. It behaves
  // exactly like existing stock; the kind is recorded only so the paperwork says
  // where a batch came from. Widening the CHECK is all that is needed.
  // Same drop/add shape as the role constraint above, and the same latent trap,
  // so it is written the same defensive way.
  try {
    await c.run("ALTER TABLE sources DROP CONSTRAINT IF EXISTS sources_kind_check");
  } catch {
    // SQLite — cannot alter CHECK constraints
  }
  try {
    await c.run(
      `ALTER TABLE sources ADD CONSTRAINT sources_kind_check
       CHECK (kind IN ('shipment','existing','delivery','returns'))`
    );
  } catch {
    // SQLite, or the constraint is already present
  }

  // v27: trash dispositions. A scrapped machine no longer just vanishes — the
  // model decides where it goes (catalog.scrap_route), a reason can override
  // that (trash_reasons.disposition — "For parts"), and the unit records where
  // it actually landed (units.disposition). All three are nullable, and NULL
  // means "plain trash", so every existing scrapped unit keeps its old meaning
  // and the scanner behaves exactly as before until routes are set.
  for (const ddl of [
    "ALTER TABLE catalog ADD COLUMN scrap_route TEXT",
    "ALTER TABLE trash_reasons ADD COLUMN disposition TEXT",
    "ALTER TABLE units ADD COLUMN disposition TEXT",
  ]) {
    try {
      await c.run(ddl);
    } catch {
      // column already exists — nothing to do
    }
  }

  // v31: a trash reason can be aimed at named people, not just a station.
  // Nullable, so every existing reason keeps behaving exactly as it does now.
  try {
    await c.run("ALTER TABLE trash_reasons ADD COLUMN employee_ids TEXT");
  } catch {
    // column already exists — nothing to do
  }

  // v32: platform_map — one unique listing per platform, so re-running the
  // import cannot quietly double the table. Created by TABLES above; this only
  // adds the constraint that makes the import idempotent.
  try {
    await c.run(
      "CREATE UNIQUE INDEX IF NOT EXISTS platform_map_unique ON platform_map (platform, external_id)"
    );
  } catch {
    // index already exists — nothing to do
  }

  // v33: one live link per serial per platform. Superseded rows are kept — the
  // index ignores them — so a corrected pairing never destroys the guess it
  // replaced.
  for (const ddl of [
    `CREATE UNIQUE INDEX IF NOT EXISTS unit_order_link_live
       ON unit_order_link (serial, platform) WHERE superseded_at IS NULL`,
    `CREATE INDEX IF NOT EXISTS unit_order_link_order ON unit_order_link (order_id)`,
    /* v36 — one live reference per machine, and a fast lookup by reference. */
    `CREATE UNIQUE INDEX IF NOT EXISTS unit_return_ref_live
       ON unit_return_ref (serial) WHERE superseded_at IS NULL`,
    `CREATE INDEX IF NOT EXISTS unit_return_ref_norm ON unit_return_ref (ref_norm)`,
    /* One machine per order line. The matcher already avoids double-claiming in
       memory, but nothing stopped a future bug from selling the same order
       twice — two machines against one order would quietly double the revenue.
       The database refuses it now. */
    `CREATE UNIQUE INDEX IF NOT EXISTS unit_order_link_one_claim
       ON unit_order_link (platform, order_item_id)
       WHERE superseded_at IS NULL AND order_item_id IS NOT NULL`,
    // v34: the invoices for one expense, newest first, without a scan.
    `CREATE INDEX IF NOT EXISTS invoice_files_expense ON invoice_files (expense_id)`,
    // v49: a sale's notes, newest first.
    `CREATE INDEX IF NOT EXISTS bulk_move_notes_sale ON bulk_move_notes (bulk_move_id)`,
    /* v51 — **one live auction per machine, enforced by the database.**
       The relister checks before it lists, but a retry, a double-fired schedule
       or two runners racing would each happily list the same machine twice, and
       the second sale could not be honoured. Ended rows are ignored by the
       index, so the same machine can go up again tomorrow. */
    `CREATE UNIQUE INDEX IF NOT EXISTS auction_listings_live_serial
       ON auction_listings (serial) WHERE status = 'live'`,
    /* The poller reads by eBay's id, and the slot logic counts what is live for
       a model. Both are hot paths every few minutes. */
    `CREATE INDEX IF NOT EXISTS auction_listings_item ON auction_listings (ebay_item_id)`,
    `CREATE INDEX IF NOT EXISTS auction_listings_open
       ON auction_listings (status, model_number, ends_at)`,
    /* v52 — one slot per listing. Two slots pointed at the same item id would
       relist it twice on the same evening and compete with themselves. The
       model is deliberately NOT unique: one model can be two products, which is
       exactly what the "MACHINE ONLY" variant is. */
    `CREATE UNIQUE INDEX IF NOT EXISTS auction_slots_item
       ON auction_slots (ebay_item_id)`,
  ]) {
    try {
      await c.run(ddl);
    } catch {
      // index already exists — nothing to do
    }

  /* v51 — clients get an address, and the company gets one too.

     Invoices need both ends of the paperwork. The client's goes on `buyers`,
     because it belongs to the client and not to any one document — an address
     retyped per invoice disagrees with itself by the third one. Ours goes in
     `settings` as ordinary key/value rows, because there is exactly one of us
     and a table with a single row forever is a table nobody should have to
     read. */
  for (const col of [
    "address_line1 TEXT", "address_line2 TEXT", "city TEXT", "region TEXT",
    "postal_code TEXT", "email TEXT", "phone TEXT",
  ]) {
    try {
      await c.run(`ALTER TABLE buyers ADD COLUMN ${col}`);
    } catch {
      // column already exists
    }
  }
  /* Seeded from the invoice the owner supplied, so the first invoice is right
     without anybody typing it. Editable on the settings page. */
  for (const [k, v] of [
    ["company_name", "Unlimited Appliances Corp"],
    ["company_address1", "26444 CR-33"],
    ["company_address2", ""],
    ["company_city", "Groveland"],
    ["company_region", "FL"],
    ["company_postal", "34736"],
  ] as [string, string][]) {
    try {
      await c.run(
        `INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO NOTHING`,
        [k, v]
      );
    } catch {
      try { await c.run(`INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)`, [k, v]); }
      catch { /* already set */ }
    }
  }

  /* v57 — a generated document is stored, not re-rendered.

     It used to be built fresh on every request, which was wrong: an invoice is
     set in stone when it is generated. Rendering live meant a later correction
     to a client's address silently rewrote paperwork somebody already held, and
     no two prints of "the same" document were guaranteed to match.

     It is written once into the same bucket and the same table as an uploaded
     invoice, because a generated document is the same kind of object as one
     somebody scanned in — `invoice_files` already handles the bucket, the
     archiving and the download route.

     Regenerating **replaces**: the old row is archived rather than deleted, so
     what was replaced is still there to be found, and the client only ever sees
     one current document. */
  try {
    await c.run("ALTER TABLE invoice_files ADD COLUMN generated INTEGER NOT NULL DEFAULT 0");
  } catch {
    // column already exists
  }

  /* v56 — re-run the client-paperwork columns.
                                                                                    
     They were written under v51 and never reached production: another change
     landed SCHEMA_VERSION 55 first, production migrated to 55, and the gate
     `stored === SCHEMA_VERSION` then matched and skipped the whole pass. The
     ALTERs sat in the file doing nothing while /admin/clients crashed on a
     column that did not exist.
                                                                                    
     The lesson is about the gate, not these columns: **a migration added under a
     version number that production has already reached will never run.** Adding
     one always means bumping the number, even when the number looks current.
     Every ALTER here is idempotent, so re-running the pass costs nothing. */

  /* v51b — a client sale carries its own paperwork. */
  for (const ddl of [
    "ALTER TABLE bulk_moves ADD COLUMN deal_kind TEXT NOT NULL DEFAULT 'sale'",
    "ALTER TABLE bulk_moves ADD COLUMN order_number TEXT",
    "ALTER TABLE bulk_moves ADD COLUMN document_date TEXT",
    "ALTER TABLE bulk_moves ADD COLUMN split_pct DOUBLE PRECISION",
    "ALTER TABLE bulk_moves ADD COLUMN sale_note TEXT",
  ]) {
    try { await c.run(ddl); } catch { /* column already exists */ }
  }
  try {
    await c.run(
      `ALTER TABLE bulk_moves ADD CONSTRAINT bulk_moves_deal_kind_check
       CHECK (deal_kind IN ('sale','consignment'))`
    );
  } catch {
    // already constrained, or SQLite
  }

  /* v50 — a mis-printed label can be cancelled without being destroyed.

     About one label in twenty-five is printed by accident, and until now the
     only remedy was deleting the row by hand with a backup taken first. That is
     not a process, it is me being careful, and it does not survive me not being
     here.

     `VOID` is a state, not a flag. Every query that counts stock already names
     the states it wants — `state IN ('UNPROCESSED','REPAIRED',...)` — so a new
     state drops out of all of them with no edit. The alternative, a `voided_at`
     column, needed a filter added to 41 queries across 14 files, and the single
     one that got missed would have counted a cancelled label as real stock. The
     five places that ask the other way round, `state NOT IN ('FULFILLED',
     'TRASH')`, are fixed by hand and listed in GUARDRAILS §8g.

     The serial is never reused and the row never leaves: a voided label can be
     restored, which is the property deleting can never have. */
  try {
    await c.run("ALTER TABLE units DROP CONSTRAINT IF EXISTS units_state_check");
    await c.run(
      `ALTER TABLE units ADD CONSTRAINT units_state_check
       CHECK (state IN ('UNPROCESSED','REPAIRED','CLEANED','NEW','TRASH','FULFILLED','BUYER','VOID'))`
    );
  } catch {
    /* SQLite cannot alter a CHECK constraint, and CREATE TABLE IF NOT EXISTS
       leaves an existing sandbox on the old one. Production is Postgres, where
       the ALTER above is the real migration; a local sandbox predating this
       version has to be deleted and rebuilt. Say so rather than pretend. */
  }
  try {
    await c.run("ALTER TABLE units ADD COLUMN voided_by INTEGER REFERENCES employees(id)");
  } catch {
    // column already exists
  }

  /* v49 — a client sale can carry notes.

     `bulk_move_notes` mirrors `shipment_notes` exactly: a table rather than a
     column, so several remarks can accumulate over time and each keeps its
     author and date instead of overwriting the one before. Created by the table
     list above on both drivers, so there is no ALTER to run here — this note
     records why the version moved.

     What forced it: two Magnifica Plus went to a client at $50 because they had
     already been stripped for parts. Nothing in the sale row can say that, and
     in six months the price is the only thing left to read. */

  /* v48 — the strip pile gets an exit.

     `trash_reasons.requires_disposition`: only offer this reason when the
     machine is already on that shelf. Every ordinary reason leaves it NULL and
     behaves exactly as before.

     Set to 'parts' it is the way out of the technician's strip pile. A machine
     he has taken parts off cannot be sold — a machine with its lid off is not
     sellable, which is why the sale form deliberately never offered that pile —
     so until now it had nowhere left to go and sat in the building indefinitely.
     Five machines were in that position, the oldest since 29 July.

     Deliberately a column rather than a second hardcoded reason id beside
     STRIP_REASON_ID. That constant is the single reason routing cannot be
     changed from the admin page, and repeating the mistake to fix the symptom
     would have been the wrong trade. */
  try {
    await c.run("ALTER TABLE trash_reasons ADD COLUMN requires_disposition TEXT");
  } catch {
    // column already exists — nothing to do
  }

  /* v47 — what shipping a pallet cost, and who paid it.

     Two cases, and only one of them is money of ours:

     `expenses.bulk_move_id` — freight WE paid, tagged to the sale exactly as
     `shipment_id` tags a truck's cost. It is an ordinary expense, so every
     finance figure picks it up without a single query being changed.

     `bulk_moves.client_freight` — freight the CLIENT paid. Deliberately NOT an
     expense: it is not our money, and booking it as one would understate the
     profit on that sale. It is kept only so the record of the deal is complete,
     and nothing sums it as a cost.

     The rejected alternative was one expense row with a `paid_by` flag. Ten
     query sites across eight files read `expenses`; every one would have needed
     to exclude client-paid rows, and the one that got missed would have
     overstated costs quietly and forever. */
  try {
    await c.run("ALTER TABLE expenses ADD COLUMN bulk_move_id INTEGER REFERENCES bulk_moves(id)");
  } catch {
    // column already exists
  }
  try {
    await c.run("ALTER TABLE bulk_moves ADD COLUMN client_freight DOUBLE PRECISION");
  } catch {
    // column already exists
  }

  /* v46 — two things a truck and a client sale were missing.

     `shipment_notes`: a truck accumulates remarks — what condition it turned up
     in, a short count, a credit promised. A single editable column would mean
     each note destroys the last, and a truck note earns its keep months later
     when it settles an argument, which needs the earlier one still there.

     `invoice_files.bulk_move_id`: a client sale can have an invoice too. Rather
     than a second documents table, the existing one learns a second parent —
     same bucket, same upload, same archiving. `expense_id` gives up NOT NULL to
     make room, and a CHECK keeps exactly one of the two set so a file can never
     belong to both or to nothing. */
  try {
    await c.run("ALTER TABLE invoice_files ADD COLUMN bulk_move_id INTEGER REFERENCES bulk_moves(id)");
  } catch {
    // column already exists
  }
  try {
    await c.run("ALTER TABLE invoice_files ALTER COLUMN expense_id DROP NOT NULL");
  } catch {
    // SQLite rebuilds from the table definition above; nothing to alter
  }
  try {
    await c.run(
      `ALTER TABLE invoice_files ADD CONSTRAINT invoice_files_one_parent
         CHECK ((expense_id IS NOT NULL) <> (bulk_move_id IS NOT NULL))`
    );
  } catch {
    // SQLite, or the constraint is already there
  }

  /* v45 — one client per name, enforced by the database.
     "Dan Heisler" was created twice, 1.26 seconds apart, because the Save button
     stayed clickable while the action was in flight and somebody clicked again.
     The button now disables itself and the action checks before inserting, but
     neither of those survives a retried request or a stale tab — so the rule
     that actually holds lives here. LOWER(TRIM(...)) because "dan heisler " and
     "Dan Heisler" are one client, and a rule that can be walked around by a
     trailing space is not a rule. */
  try {
    await c.run("CREATE UNIQUE INDEX IF NOT EXISTS buyers_name_unique ON buyers (LOWER(TRIM(name)))");
  } catch {
    // index already exists, or SQLite is mid-rebuild
  }

  /* v44 — a model gets a second name, for the marketplace.
     `item_name` is the short name the floor reads off a screen — "Vertuo Next
     Chrome". A listing needs the opposite: the long, keyword-heavy title that
     ranks in search. Cramming both into one column meant the kiosk showed a
     70-word Amazon title, so this is a separate field for a separate job.
     Deliberately inert: nothing in this app reads it. It is written once from
     the model list and handed to the listing tool, and dropping it tomorrow
     would not break a single query. */
  try {
    await c.run("ALTER TABLE catalog ADD COLUMN listing_title TEXT");
  } catch {
    // column already exists — nothing to do
  }

  /* v43 — "verify only" becomes a station you can hold.
     It used to be the *absence* of a station: no station meant look-but-don't-
     touch, so the rule lived in the UI and an account could not say what it
     was. Now it is selected like any other, which means the CHECK has to allow
     it — widening the type without widening the constraint is how a feature
     ships that typechecks and then fails on the first insert (LESSONS #18).
     Purely additive: no existing account changes. */
  try {
    await c.run("ALTER TABLE employees DROP CONSTRAINT IF EXISTS employees_station_check");
    await c.run(
      `ALTER TABLE employees ADD CONSTRAINT employees_station_check
         CHECK (station IN ('tester','cleaner','fulfiller','returns','verify'))`
    );
  } catch {
    // SQLite rebuilds from the table definition above; nothing to alter
  }

  /* v42 — a station can be the author of a movement.
     `scans.employee_id` was NOT NULL, so anything a kiosk did left no trace at
     all: a return could go straight into TRASH with nothing recording that it
     had ever been a return, or who decided. Nullable now, with `kiosk_id`
     beside it — one or the other, never both.
     Every existing row keeps its employee; nothing is rewritten. */
  try {
    await c.run("ALTER TABLE scans ADD COLUMN kiosk_id INTEGER REFERENCES kiosks(id)");
  } catch {
    // column already exists
  }
  try {
    await c.run("ALTER TABLE scans ALTER COLUMN employee_id DROP NOT NULL");
  } catch {
    // SQLite, or already nullable
  }

  /* v41 — kiosks sign in with a username and password like everything else.
     The six-character code is dropped: it was justified by "typed on a shared
     keyboard", which does not survive the fact that it is typed once a year. */
  for (const ddl of [
    "ALTER TABLE kiosks ADD COLUMN username TEXT",
    "ALTER TABLE kiosks ADD COLUMN password_hash TEXT",
  ]) {
    try {
      await c.run(ddl);
    } catch {
      // column already exists
    }
  }
  try {
    /* Any kiosk made before this gets its old code as a username so it is not
       stranded; the admin can rename it. Nothing is deleted. */
    await c.run(
      "UPDATE kiosks SET username = LOWER(code) WHERE username IS NULL AND code IS NOT NULL"
    );
    await c.run("ALTER TABLE kiosks ALTER COLUMN code DROP NOT NULL");
    await c.run("CREATE UNIQUE INDEX IF NOT EXISTS kiosks_username ON kiosks (username)");
  } catch {
    // SQLite, or already done
  }

  /* v40 — batches remember which kiosk made them.
     `created_by` names a person, and a station is not one. Nullable, so every
     existing batch keeps exactly the attribution it already had. */
  try {
    await c.run("ALTER TABLE sources ADD COLUMN kiosk_id INTEGER REFERENCES kiosks(id)");
  } catch {
    // column already exists
  }

  /* v39 — `tracking` joins the reference types.
     The tracking number was added as a third way to link a return, and it was
     checked properly: the shape rules, the case folding, the lookup against
     Amazon. What was never exercised was the **insert** — so the CHECK
     constraint still read `('order','rma')` and the first real save failed. The
     lesson is already written down (`LESSONS.md` #18: verify the path you are
     shipping, not one like it) and this is it happening again a day later. */
  try {
    await c.run("ALTER TABLE unit_return_ref DROP CONSTRAINT IF EXISTS unit_return_ref_ref_type_check");
    await c.run(
      `ALTER TABLE unit_return_ref ADD CONSTRAINT unit_return_ref_ref_type_check
       CHECK (ref_type IN ('order','rma','tracking'))`
    );
  } catch {
    // SQLite, or already widened
  }

  /* v38 — a truck can be closed once it is fully QR-coded.
     Closing is not security, it is *done*: no more machines, no more paperwork.
     The numbers keep moving afterwards because the machines keep selling, which
     is the whole point of the page. Nullable, so every existing truck is open. */
  for (const ddl of [
    "ALTER TABLE shipments ADD COLUMN closed_at TEXT",
    "ALTER TABLE shipments ADD COLUMN closed_by INTEGER REFERENCES employees(id)",
  ]) {
    try {
      await c.run(ddl);
    } catch {
      // column already exists
    }
  }

  /* v37 — a shipment's cost is expenses tagged to it.
     Deliberately not a new money table. Invoices already hang off `expenses`
     and upload to Supabase Storage, and money already has one home; a second
     one would be a second answer to "what did this truck cost". One nullable
     column, so every existing expense is untouched and unchanged. */
  try {
    await c.run("ALTER TABLE expenses ADD COLUMN shipment_id INTEGER REFERENCES shipments(id)");
  } catch {
    // column already exists
  }
  try {
    await c.run("CREATE INDEX IF NOT EXISTS expenses_shipment ON expenses (shipment_id)");
  } catch {
    // index already exists
  }

  /* v35 — the Amazon returns queue is retired.
     `return_requests` held returns Amazon said were *coming*; `returns` was an
     older idea that was never written to (0 rows, ever). Neither carried money:
     every refund figure reads Airbyte's copy of Amazon's returns report, so
     dropping these changed nothing on the finance page.
     Both were exported to ~/UnlimitedAppBackups/retired-tables/ first —
     return_requests-2026-08-03.json (664 rows, ids 6..1554) and
     returns-2026-08-03.json (0 rows) — because retiring means exporting, never
     dropping. Guarded so a re-run is harmless. */
  for (const ddl of [
    "DROP TABLE IF EXISTS return_requests",
    "DROP TABLE IF EXISTS returns",
  ]) {
    try {
      await c.run(ddl);
    } catch {
      // already gone
    }
  }
  }

  // v28: a client sale records which shelf it came off, so selling broken
  // machines whole reads differently from selling working stock. Nullable —
  // every past move was working stock, which is what NULL means.
  try {
    await c.run("ALTER TABLE bulk_moves ADD COLUMN pool TEXT");
  } catch {
    // column already exists — nothing to do
  }

  /* v53 — `finish_time` became `start_time`. eBay ends an auction at the clock
     time it began, so the number never changed; the name was wrong. The page
     read as though the software scheduled an ending, when what it schedules is
     a beginning. */
  try {
    await c.run("ALTER TABLE auction_slots RENAME COLUMN finish_time TO start_time");
  } catch {
    // already renamed, or the table was created new with the right name
  }

  /* v54 — Promoted Listings per slot. A relisted item is NOT carried into the
     campaign by eBay: it is a new item id and the ad does not follow it, so the
     runner adds it after every relist or the listing goes up unpromoted. */
  for (const ddl of [
    "ALTER TABLE auction_slots ADD COLUMN promo_campaign_id TEXT",
    "ALTER TABLE auction_slots ADD COLUMN promo_percent DOUBLE PRECISION",
    /* v55 — the one-evening override behind "Relist today". */
    "ALTER TABLE auction_slots ADD COLUMN relist_today TEXT",
  ]) {
    try {
      await c.run(ddl);
    } catch {
      // column already exists
    }
  }

  /* v58 — a second building.

     Everything that belongs to a place gets a `warehouse_id`, and every existing
     row is backfilled to Groveland, because that is where all of it is. Nothing
     changes on screen: this step only gives every row an answer to "which
     building?" so the queries can start asking.

     Deliberately NOT given one: `catalog` (a model is a model), `trash_reasons`
     and `settings` (business rules, not building rules), and the auction tables —
     eBay is Groveland-only by decision, so a column there would be a lie that
     someone would eventually try to use. See WAREHOUSES.md. */
  for (const ddl of [
    "ALTER TABLE units ADD COLUMN warehouse_id INTEGER",
    "ALTER TABLE sources ADD COLUMN warehouse_id INTEGER",
    "ALTER TABLE shipments ADD COLUMN warehouse_id INTEGER",
    "ALTER TABLE employees ADD COLUMN warehouse_id INTEGER",
    "ALTER TABLE kiosks ADD COLUMN warehouse_id INTEGER",
    "ALTER TABLE expenses ADD COLUMN warehouse_id INTEGER",
    "ALTER TABLE bulk_moves ADD COLUMN warehouse_id INTEGER",
    /* Nullable on purpose: a client is separate per building today, and clearing
       this one field is what "shared across both" would mean. A second buyers
       table is the version that could not be undone. */
    "ALTER TABLE buyers ADD COLUMN warehouse_id INTEGER",
  ]) {
    try {
      await c.run(ddl);
    } catch {
      // column already exists
    }
  }

  /* The two buildings themselves. Groveland must be id 1: every backfill below
     points at it, and it is the default for anything that arrives without one. */
  const wh = await c.get<{ n: number }>("SELECT COUNT(*) AS n FROM warehouses");
  if (Number(wh?.n ?? 0) === 0) {
    await c.run(
      "INSERT INTO warehouses (code, name, refurbishes, goflow_warehouse_id, active, created_at) VALUES (?,?,?,?,?,?)",
      ["GROVELAND", "Groveland, FL", 1, "02050cb9-a0ae-4a15-a455-55e13d772f67", 1, nowIso()]
    );
    await c.run(
      "INSERT INTO warehouses (code, name, refurbishes, goflow_warehouse_id, active, created_at) VALUES (?,?,?,?,?,?)",
      ["NEWYORK", "New York, NY", 0, null, 1, nowIso()]
    );
  }

  /* Backfill. Every one of these is in Groveland — there has only ever been one
     building — so this is a statement of fact, not a guess. Scoped to rows with
     no answer yet, so it is safe to run again. */
  const groveland = await c.get<{ id: number }>("SELECT id FROM warehouses WHERE code = 'GROVELAND'");
  if (groveland?.id) {
    for (const table of ["units", "sources", "shipments", "employees", "kiosks", "expenses", "bulk_moves", "buyers"]) {
      try {
        await c.run(`UPDATE ${table} SET warehouse_id = ? WHERE warehouse_id IS NULL`, [groveland.id]);
      } catch {
        // table may not exist in an older sandbox
      }
    }
  }

  /* v62 — the scan log can finally say "this row is not work".

     Every screen that counts what a person did reads two fields: `accepted` and
     `to_state`. Bookkeeping wrote rows with both — the client-sale swap since 13
     Aug, the reservation swap since 17 Aug — so a note saying "the eBay flag
     moved to another machine" was read as "this cleaner repaired a machine", and
     a cleaner appeared on the technicians leaderboard having repaired nothing.

     The row itself is right and stays exactly where it is: it belongs in that
     machine's history. What was missing was any way to tell a note from a job.
     `bookkeeping = 1` is that way, and `REAL_WORK` in `src/lib/work.ts` is the
     single clause every counting query uses so no future screen can forget. */
  try {
    await c.run("ALTER TABLE scans ADD COLUMN bookkeeping INTEGER NOT NULL DEFAULT 0");
  } catch {
    // already there
  }
  /* Backfill, identified the only way they can be: by the exact sentences the
     three swap paths write. Narrow on purpose — a LIKE that matched more would
     erase real work from someone's day. */
  try {
    await c.run(
      `UPDATE scans SET bookkeeping = 1
        WHERE bookkeeping = 0
          AND (message LIKE 'Was reserved for an eBay auction%'
            OR message LIKE 'Still in stock — the client sale moved to%'
            OR message LIKE 'Sold to client #% in place of %')`
    );
  } catch {
    // nothing to backfill
  }
  /* Counting queries all filter on it, and it is the hot path on every page. */
  try {
    await c.run("CREATE INDEX IF NOT EXISTS scans_bookkeeping ON scans (bookkeeping)");
  } catch {
    // sqlite sandbox may already have it
  }

  /* v63 — a model knows what kind of thing it is.

     **Scrapping is a coffee-machine idea.** A dead Magnifica is worth its parts
     or nothing, and the trash reasons, the salvage route and the warranty route
     were all built around that. But the catalog had no way to tell a Magnifica
     from a Mavic, so every model carried the same disposal choices and the
     scanner offered "throw it out" on a drone. The owner, 20 Aug 2026: "we are
     not throwing out, for example, broken drones." They get put aside.

     Nullable, and left null on purpose where nothing is known: a null category
     means "not yet decided", which reads differently from a guess somebody has
     to go and undo. The backfill fills every existing row because a guess made
     once over 313 models is worth more than 313 blanks, and every one of them is
     overridable on the catalog page. */
  try {
    await c.run("ALTER TABLE catalog ADD COLUMN category TEXT");
  } catch {
    // already there
  }

  /* v64 — an auction remembers WHICH listing put it up.
                                                                                    
     `auction_listings` recorded the model number and nothing about the listing,
     so when two listings sell the same model — "Opera (no box)" and "Opera (with
     box)" — the runner could not tell their auctions apart. It counted live
     auctions per MODEL, so one live Opera made both listings believe they were
     at target. Three Operas were asked for and one was running. Same for the two
     Magnifica Evo 29084 listings.
                                                                                    
     Nullable, because rows created before this cannot always be attributed: an
     auction is matched back to its listing by eBay item id where that is
     unambiguous, and left null where it is not. A null counts for nothing rather
     than counting for the wrong listing. */
  try {
    await c.run("ALTER TABLE auction_listings ADD COLUMN slot_id INTEGER");
  } catch {
    // already there
  }
  /* Backfill: an eBay item id belongs to exactly one listing, so where a slot
     still carries that id the match is certain. Everything else stays null. */
  try {
    await c.run(
      `UPDATE auction_listings a SET slot_id = s.id
         FROM auction_slots s
        WHERE a.slot_id IS NULL AND s.ebay_item_id = a.ebay_item_id`
    );
    /* And where a model has only ONE listing, there is no ambiguity to resolve. */
    await c.run(
      `UPDATE auction_listings a SET slot_id = s.id
         FROM auction_slots s
        WHERE a.slot_id IS NULL AND s.model_number = a.model_number
          AND (SELECT COUNT(*) FROM auction_slots x WHERE x.model_number = a.model_number) = 1`
    );
  } catch {
    // sqlite sandbox has no UPDATE..FROM; the column is what matters
  }

  /* v65 — an auction can say the goods have gone.

     A machine was held from the moment its auction sold until the packer
     scanned that exact serial out. He almost never does: one machine of a model
     is as good as another, so he ships whichever is finished and the reservation
     sits on the serial the auction happened to name. Nothing ever released it.
     Fifteen sold auctions were holding stock, four of them for orders eBay had
     already shipped, the oldest six days.

     eBay knows. `GetOrders` returns `ShippedTime` and `ShipmentTrackingNumber`
     on the response we already fetch, and that is the honest end of the sale:
     the goods have left, whatever serial was on the paperwork. The count is what
     matters and the count stays right, exactly as it does when a client sale
     moves between two identical machines.

     'shipped' rather than deleting the row: the auction still happened, and the
     price and bid history are the only record of what it earned. */
  try {
    await c.run("ALTER TABLE auction_listings DROP CONSTRAINT auction_listings_status_check");
    await c.run(
      `ALTER TABLE auction_listings ADD CONSTRAINT auction_listings_status_check
         CHECK (status IN ('live','sold','shipped','unsold','cancelled'))`
    );
  } catch {
    /* sqlite cannot alter a CHECK and does not need to — its sandbox database is
       built fresh from the table definitions above, which already allow it. */
  }
  try {
    await c.run("ALTER TABLE auction_listings ADD COLUMN shipped_at TEXT");
  } catch {
    // already there
  }
  try {
    await c.run("ALTER TABLE auction_listings ADD COLUMN tracking_number TEXT");
  } catch {
    // already there
  }

  /* v66 — each dock prints its own address.

     An invoice names a supplier, and the supplier is the building the pallet
     left. With New York selling as well as shipping, one company address meant a
     New York invoice printing the Groveland street — right company, wrong dock.

     The address goes on `warehouses` because that is what it describes. The
     company NAME stays a single `settings` row: there is still exactly one of
     us, and two copies of one name is two names that will disagree.

     **Groveland is seeded from the existing `company_*` settings**, so nothing
     it prints today changes. New York is left blank on purpose — a blank falls
     back to those same settings, so an unfilled site prints exactly what it
     printed before rather than an invoice with no address on it. */
  for (const col of ["address1", "address2", "city", "region", "postal"]) {
    try {
      await c.run(`ALTER TABLE warehouses ADD COLUMN ${col} TEXT`);
    } catch {
      // already there
    }
  }
  try {
    /* Only where it is still empty: this must never overwrite an address
       somebody has since typed. */
    const s = await c.all<{ key: string; value: string }>(
      "SELECT key, value FROM settings WHERE key LIKE 'company_%'"
    );
    const g = (k: string) => s.find((r) => r.key === k)?.value ?? null;
    await c.run(
      `UPDATE warehouses
          SET address1 = COALESCE(address1, ?), address2 = COALESCE(address2, ?),
              city = COALESCE(city, ?), region = COALESCE(region, ?),
              postal = COALESCE(postal, ?)
        WHERE code = 'GROVELAND' AND address1 IS NULL`,
      [g("company_address1"), g("company_address2"), g("company_city"), g("company_region"), g("company_postal")]
    );
  } catch {
    // settings not there yet on a fresh database; the table defaults cover it
  }

  /* v61 — the SKU follows the LISTING, not whichever machine is picked.

     An eBay listing describes a condition: its title, its photos and its
     description are a refurbished machine or a sealed one, and that is what the
     buyer is buying. Deriving the SKU from whatever machine the runner happened
     to reach for meant one listing could send `UVG-` one evening and `NEW-` the
     next, filing the same listing's sales against two different products.

     Every listing today is used-very-good, which is why the default is UVG. A
     new-in-box listing is a dropdown, not a code change. */
  try {
    await c.run("ALTER TABLE auction_slots ADD COLUMN condition_code TEXT DEFAULT 'UVG'");
  } catch {
    // already there
  }
  try {
    await c.run("UPDATE auction_slots SET condition_code = 'UVG' WHERE condition_code IS NULL");
  } catch {
    // nothing to backfill
  }

  /* v60 — the listing's name comes from the catalog, not from a typed label.

     Every slot carried a hand-typed `label` — "Opera (no box)", "Magnifica Evo
     29084 (with box)" — which duplicated the catalog's own item name and then
     drifted from it. Two listings of one model differ by ONE thing, and it was
     buried in free text where nothing could read it.

     `variant` makes that one thing a field: "With box", "No box", "Machine
     only". The name is the catalog's, so it reads the same here as it does in
     inventory, and the difference between two listings of a model is visible
     rather than implied. */
  try {
    await c.run("ALTER TABLE auction_slots ADD COLUMN variant TEXT");
  } catch {
    // already there
  }

  /* v59 — Groveland is the default, in the database itself.

     Fifteen places insert into these tables. Rather than trust every one of them
     to be found and updated, the column defaults to Groveland, so anything
     written by a path nobody remembered lands in the building that has existed
     all along instead of nowhere at all. A row with no building is invisible on
     every screen, which is the worst way for this to fail.

     New York records say so explicitly; Florida carries on untouched. */
  const gr = await c.get<{ id: number }>("SELECT id FROM warehouses WHERE code = 'GROVELAND'");
  if (gr?.id) {
    for (const table of ["units", "sources", "shipments", "employees", "kiosks", "expenses", "bulk_moves", "buyers"]) {
      try {
        await c.run(`ALTER TABLE ${table} ALTER COLUMN warehouse_id SET DEFAULT ${gr.id}`);
      } catch {
        /* SQLite cannot change a default after the fact. The sandbox does not
           need it — every code path supplies one — and production is Postgres. */
      }
    }
  }

  /* Stock questions are always asked per building, so the index that matters is
     the one the inventory and the relister will both lean on. */
  for (const ddl of [
    "CREATE INDEX IF NOT EXISTS units_warehouse_state ON units (warehouse_id, state)",
    "CREATE INDEX IF NOT EXISTS units_warehouse_model ON units (warehouse_id, model_number)",
  ]) {
    try {
      await c.run(ddl);
    } catch {
      // index already there
    }
  }

  /* v67 — consignment books. Tables are created by TABLES above; this pass
     only adds the indexes and the one well-known provider row (us). Bumped
     even though 66 looks current: a migration added under a version
     production has already reached never runs. Every statement is
     idempotent.

     Deliberately not here: no ALTER on bulk_moves, expenses, units, or
     invoice_files. Wires are not expenses. Report prices are not sale_price.
     Historical lots do not move machines. */
  for (const ddl of [
    "CREATE UNIQUE INDEX IF NOT EXISTS consignment_providers_name ON consignment_providers (LOWER(TRIM(name)))",
    "CREATE UNIQUE INDEX IF NOT EXISTS consignment_providers_us ON consignment_providers (is_us) WHERE is_us = 1",
    "CREATE INDEX IF NOT EXISTS consignment_placements_provider ON consignment_placements (provider_id, warehouse_id)",
    "CREATE INDEX IF NOT EXISTS consignment_placements_seller ON consignment_placements (seller_id)",
    "CREATE INDEX IF NOT EXISTS consignment_placement_lines_placement ON consignment_placement_lines (placement_id)",
    "CREATE INDEX IF NOT EXISTS consignment_reports_seller ON consignment_reports (seller_id, warehouse_id)",
    "CREATE INDEX IF NOT EXISTS consignment_report_lines_report ON consignment_report_lines (report_id)",
    "CREATE INDEX IF NOT EXISTS consignment_report_lines_match ON consignment_report_lines (placement_line_id)",
    "CREATE INDEX IF NOT EXISTS consignment_wires_seller ON consignment_wires (seller_id)",
    "CREATE INDEX IF NOT EXISTS consignment_wire_alloc_wire ON consignment_wire_allocations (wire_id)",
    "CREATE INDEX IF NOT EXISTS consignment_wire_alloc_placement ON consignment_wire_allocations (placement_id)",
    "CREATE INDEX IF NOT EXISTS consignment_files_placement ON consignment_files (placement_id)",
    "CREATE INDEX IF NOT EXISTS consignment_files_report ON consignment_files (report_id)",
    "CREATE INDEX IF NOT EXISTS consignment_files_wire ON consignment_files (wire_id)",
    "CREATE INDEX IF NOT EXISTS consignment_buckets_seller ON consignment_buckets (seller_id)",
    /* Two buckets called the same thing are two counts of the same goods that
       will disagree. One name, one bucket. */
    "CREATE UNIQUE INDEX IF NOT EXISTS consignment_buckets_one_name ON consignment_buckets (seller_id, name)",
    "CREATE INDEX IF NOT EXISTS consignment_bucket_names_bucket ON consignment_bucket_names (bucket_id)",
    /* THE guardrail on this table. A product name mapped into two buckets is
       counted twice on one side of a subtraction and the reconciliation quietly
       stops meaning anything. The unique index makes that unrepresentable rather
       than merely discouraged. */
    "CREATE UNIQUE INDEX IF NOT EXISTS consignment_bucket_names_one ON consignment_bucket_names (side, name_key)",
    /* v68 — one placement per imported Clients consignment. */
    `CREATE UNIQUE INDEX IF NOT EXISTS consignment_placements_one_import
       ON consignment_placements (bulk_move_buyer_id, bulk_move_at)
       WHERE bulk_move_buyer_id IS NOT NULL`,
  ]) {
    try {
      await c.run(ddl);
    } catch {
      // index already there, or SQLite mid-rebuild
    }
  }

  /* v69 — a consignment document says what it is.
     A brokered pickup produces a shipping invoice alongside the manifest, and
     the two are not the same kind of proof. Existing rows keep 'other', which
     is honest: nobody said what they were. */
  try {
    await c.run(
      "ALTER TABLE consignment_files ADD COLUMN doc_type TEXT NOT NULL DEFAULT 'other'"
    );
  } catch {
    // column already exists
  }
  try {
    await c.run(
      `ALTER TABLE consignment_files ADD CONSTRAINT consignment_files_doc_type_check
       CHECK (doc_type IN ('manifest','shipping_invoice','report','wire','other'))`
    );
  } catch {
    // already constrained, or SQLite
  }

  /* v72 — an order can carry a manifest as well as an invoice. Existing rows
     become 'invoice', which is what every one of them is. */
  try {
    await c.run("ALTER TABLE invoice_files ADD COLUMN doc_type TEXT NOT NULL DEFAULT 'invoice'");
  } catch {
    // column already exists
  }
  try {
    await c.run(
      `ALTER TABLE invoice_files ADD CONSTRAINT invoice_files_doc_type_check
       CHECK (doc_type IN ('invoice','manifest','other'))`
    );
  } catch {
    // already constrained, or SQLite
  }

  /* v70 — the real documents, and the two term regimes that are both live.

     Every column is additive with a default that preserves what the scaffold
     already did: `terms` defaults to 'straight' with a 0% platform fee, which
     is the arithmetic that ran before this existed. */
  for (const ddl of [
    "ALTER TABLE consignment_placements ADD COLUMN terms TEXT NOT NULL DEFAULT 'straight'",
    "ALTER TABLE consignment_placements ADD COLUMN platform_fee_pct DOUBLE PRECISION NOT NULL DEFAULT 0",
    "ALTER TABLE consignment_placements ADD COLUMN order_number TEXT",
    "ALTER TABLE consignment_reports ADD COLUMN refunds DOUBLE PRECISION NOT NULL DEFAULT 0",
    "ALTER TABLE consignment_reports ADD COLUMN event_ids TEXT",
    "ALTER TABLE consignment_reports ADD COLUMN channel TEXT",
    "ALTER TABLE consignment_reports ADD COLUMN partial INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE consignment_wires ADD COLUMN confirmation_no TEXT",
    "ALTER TABLE consignment_wire_allocations ADD COLUMN report_id INTEGER REFERENCES consignment_reports(id)",
  ]) {
    try { await c.run(ddl); } catch { /* column already exists */ }
  }
  try {
    await c.run(
      `ALTER TABLE consignment_placements ADD CONSTRAINT consignment_placements_terms_check
       CHECK (terms IN ('straight','waterfall'))`
    );
  } catch {
    // already constrained, or SQLite
  }
  /* A wire allocated to a settlement no longer needs a placement. */
  try {
    await c.run("ALTER TABLE consignment_wire_allocations ALTER COLUMN placement_id DROP NOT NULL");
  } catch {
    // SQLite rebuilds from the table definition above; nothing to alter
  }

  /* v73 — the master model list and the link that hangs off it.

     The two tables are created by TABLES above; this pass adds their indexes,
     which is all a Postgres database that already exists needs. Nothing is
     altered on consignment_placement_lines or consignment_report_lines, and
     nothing ever will be: a document's own record is not ours to edit.

     There is no backfill. Every link is a decision a person makes, so an
     empty table is the correct starting state and 0 confirmed is the honest
     figure until somebody sits down with the PDFs. */
  for (const ddl of [
    "CREATE UNIQUE INDEX IF NOT EXISTS consignment_skus_code ON consignment_skus (LOWER(TRIM(sku)))",
    "CREATE INDEX IF NOT EXISTS consignment_skus_active ON consignment_skus (active, sort_order)",
    "CREATE UNIQUE INDEX IF NOT EXISTS consignment_line_sku_one ON consignment_line_sku (side, line_id)",
    "CREATE INDEX IF NOT EXISTS consignment_line_sku_sku ON consignment_line_sku (sku_id, side)",
    /* v74 — a line the document lists that is not consignment goods. Same
       story as above: TABLES creates it, this adds the index that keeps one
       line from being dropped twice. No backfill; nothing is dropped until
       somebody says so and says why. */
    "CREATE UNIQUE INDEX IF NOT EXISTS consignment_line_dropped_one ON consignment_line_dropped (side, line_id)",
  "CREATE INDEX IF NOT EXISTS device_pushes_seen ON device_pushes (received_at)",
  "CREATE INDEX IF NOT EXISTS device_pushes_sn ON device_pushes (sn, received_at)",
  "CREATE UNIQUE INDEX IF NOT EXISTS device_seen_sn ON device_seen (sn)",
    /* v75 — one deposit account per entity+bank+last four. Two rows for one
       account are two answers to "where did the money land". */
    "CREATE UNIQUE INDEX IF NOT EXISTS consignment_deposit_accounts_one ON consignment_deposit_accounts (LOWER(TRIM(entity_name)), LOWER(TRIM(COALESCE(bank_name,''))), LOWER(TRIM(COALESCE(account_hint,''))))",
  ]) {
    try { await c.run(ddl); } catch { /* index already there */ }
  }

  /* v76 — who owns a deal, and whether the owners share the freight.
   *
   * The owners table is created by TABLES above; this adds its indexes and the
   * one new column on a placement.
   *
   * **The backfill is exact and needs no judgement**, which is the only reason
   * there is one at all. Checked against production before writing it: all
   * eleven deals are `provider_id = 1` (us) with `provider_of_remainder_pct =
   * 0`, so each becomes a single owner row — us at 100% of the pool — and every
   * figure on the tab must come out unchanged. If one moves, this migration is
   * wrong rather than the figure.
   *
   * A deal with a real partner is a deal nobody has entered yet, so there is
   * nothing here to guess. `INSERT ... WHERE NOT EXISTS` so re-running the pass
   * cannot double a slice. */
  for (const ddl of [
    "ALTER TABLE consignment_placements ADD COLUMN freight_from_pool INTEGER NOT NULL DEFAULT 1",
  ]) {
    try { await c.run(ddl); } catch { /* column already exists */ }
  }
  for (const ddl of [
    "CREATE UNIQUE INDEX IF NOT EXISTS consignment_placement_owners_one ON consignment_placement_owners (placement_id, provider_id)",
    "CREATE INDEX IF NOT EXISTS consignment_placement_owners_provider ON consignment_placement_owners (provider_id)",
  ]) {
    try { await c.run(ddl); } catch { /* index already there */ }
  }
  try {
    await c.run(
      `INSERT INTO consignment_placement_owners
         (placement_id, provider_id, pct, note, created_by, created_at)
       SELECT p.id, p.provider_id, 100, 'migrated from the deal''s single provider',
              p.created_by, p.created_at
         FROM consignment_placements p
        WHERE NOT EXISTS (
          SELECT 1 FROM consignment_placement_owners o WHERE o.placement_id = p.id
        )`
    );
  } catch {
    // the table is not there yet on this driver, or the rows already exist
  }

  /* v98 — **a truck's shipped machines carry a price the owner types.**
     The table is created from TABLES; this is its one-live-price rule. Two
     live prices for one model on one truck would be two answers to what the
     truck made. NO BACKTICKS IN THIS COMMENT. */
  try {
    await c.run(
      `CREATE UNIQUE INDEX IF NOT EXISTS shipment_prices_live
         ON shipment_prices (shipment_id, model_number) WHERE superseded_at IS NULL`
    );
  } catch {
    // index already exists
  }

  /* v97 — **a listing may keep going past its cleaned machines.**
     Owner, 28 Sep 2026: *"give me the option to switch them on even if there
     is no ready stock, only if there is unclean stock... keep them going until
     the unclean stock runs out."* Five listings had 21, 37, 7, 6 and 2 machines
     tested or untested and none cleaned, so none of them could go up. The
     default stays 0, cleaned only, and the switch is per listing.
     NO BACKTICKS IN THIS COMMENT. */
  try { await c.run("ALTER TABLE auction_slots ADD COLUMN sell_uncleaned INTEGER NOT NULL DEFAULT 0"); }
  catch { /* column already exists */ }

  /* v96 — **a party owns its colour.**
     Owner, 10 Sep 2026: *"I don't fucking understand why each party's colour
     keeps changing. They should be the same in all deals... I want each party
     to have a set color which can be selected by the admin."* NULL means
     nobody has chosen and the id derives one, so no row is ever colourless.
     See src/lib/party-colors.ts for the resolution. NO BACKTICKS. */
  try { await c.run("ALTER TABLE consignment_providers ADD COLUMN color TEXT"); }
  catch { /* column already exists */ }

  /* v95 — **every Braun drip is one machine.**
     Owner, 10 Sep 2026: *"combine all drip and optibrew not blender just drip
     machines as i know we both had listing errors."* Seven codes, one family.
     Optibrew is in because he says it is; the blender is out because it is not
     a coffee maker. Same rule as v94 below: display only, seeded by code, and
     never over an existing hand-set family. NO BACKTICKS IN THIS COMMENT. */
  try {
    for (const code of [
      "KF7000BK", "KF7150", "KF7170", "KF6050WH",
      "KF5650BK", "KF5650WH", "KF5350",
    ]) {
      await c.run(
        "UPDATE consignment_skus SET family = ? WHERE UPPER(TRIM(sku)) = ? AND family IS NULL",
        ["Braun drip coffee maker", code]
      );
    }
  } catch {
    // the table is not there yet on this driver, or the work is already done
  }

  /* v94 — **colours of one machine, grouped by hand.**
     Only the three Vertuo families are seeded, because those are the ones the
     owner knows were mixed. Everything else is left NULL and stands alone.
     Seeded by SKU code rather than by name so a renamed product keeps its
     family, and only where the column is still empty, so an edit made on the
     model list is never overwritten by a later boot. NO BACKTICKS IN THIS
     COMMENT. */
  try { await c.run("ALTER TABLE consignment_skus ADD COLUMN family TEXT"); }
  catch { /* column already exists */ }
  try {
    for (const [family, codes] of [
      ["Nespresso Vertuo Pop", ["ENV92BE", "ENV92B", "ENV92Y", "ENV92A", "ENV92W"]],
      ["Nespresso Vertuo Next", ["ENV120B", "ENV120C", "ENV120GY", "ENV120WG"]],
      ["Nespresso Vertuo Plus", ["ENV155S"]],
    ] as [string, string[]][]) {
      for (const code of codes) {
        await c.run(
          "UPDATE consignment_skus SET family = ? WHERE UPPER(TRIM(sku)) = ? AND family IS NULL",
          [family, code]
        );
      }
    }
  } catch {
    // the table is not there yet on this driver, or the work is already done
  }

  /* v93 — **the deal states its own two costs.**
     Owner, 10 Sep 2026: *"We have the product total cost, and then we have the
     shipping total cost... one button that has the total deal size, let's say a
     hundred k. We have to have all the proof for where the hundred k is
     going."*

     **Shipping stops being a deduction, and that was measured before it was
     done.** It used to come out of the pool per invoice when a checkbox said
     so. Across the whole live book exactly one invoice carries freight —
     PSUDO's 7,000 — and its checkbox was off, so the freight going into every
     deal's pool was already 0.00 across the board. Removing the deduction
     entirely therefore reproduces every existing payout to the cent.

     Which is the right answer as well as a safe one. The checkbox was never a
     decision anybody made: owner, 10 Sep 2026, "no one said we absorb it. I
     didn't say we absorb it. I have yet to set who paid for it." A default
     nobody chose was standing in for a fact nobody had stated.

     product_cost and shipping_cost seed from the papers already filed against
     the deal, because a figure somebody can see on a document beats an empty
     box. A deal with neither stays NULL and asks.

     The old consignment_placements.freight columns are LEFT IN PLACE and stop
     being read. Data is added, never replaced: they are the record of what the
     per-invoice model held, and dropping them would destroy the only copy.
     NO BACKTICKS IN THIS COMMENT. */
  for (const ddl of [
    "ALTER TABLE consignment_deals ADD COLUMN product_cost DOUBLE PRECISION",
    "ALTER TABLE consignment_deals ADD COLUMN shipping_cost DOUBLE PRECISION",
  ]) {
    try { await c.run(ddl); } catch { /* column already exists */ }
  }
  try {
    const deals = await c.all<{ id: number }>("SELECT id FROM consignment_deals");
    for (const d of deals) {
      const already = await c.get<{ product_cost: number | null; shipping_cost: number | null }>(
        "SELECT product_cost, shipping_cost FROM consignment_deals WHERE id = ?",
        [d.id]
      );
      if (already?.product_cost != null || already?.shipping_cost != null) continue;

      const fr = await c.get<{ total: number }>(
        `SELECT COALESCE(SUM(freight), 0) AS total
           FROM consignment_placements WHERE deal_id = ?`,
        [d.id]
      );
      const papers = await c.get<{ product: number; shipping: number }>(
        `SELECT COALESCE(SUM(CASE WHEN doc_type = 'purchase_invoice' THEN amount END), 0) AS product,
                COALESCE(SUM(CASE WHEN doc_type = 'freight_invoice' THEN amount END), 0) AS shipping
           FROM consignment_deal_docs WHERE deal_id = ?`,
        [d.id]
      );
      /* Freight already stated on an invoice wins over a filed freight invoice:
         it is the figure the split has been using, and this must not move it. */
      const shipping = Number(fr?.total ?? 0) > 0
        ? Number(fr?.total)
        : Number(papers?.shipping ?? 0);
      const product = Number(papers?.product ?? 0);
      await c.run(
        `UPDATE consignment_deals SET product_cost = ?, shipping_cost = ? WHERE id = ?`,
        [product > 0 ? product : null, shipping > 0 ? shipping : null, d.id]
      );
    }
  } catch {
    // the tables are not there yet on this driver, or the work is already done
  }

  /* v92 — **who pays for it.** Owner, 10 Sep 2026, on filing a shipment's
     paperwork: *"You can add files like bills, a bill of lading and invoices
     for the shipment, and they can select who pays for it."*

     Two columns because there are two different answers and one of them is not
     a party: a named party bore it, or the parties share it by stake. NULL and
     0 together mean nobody has said yet, which is the state every row filed
     before today is honestly in. Both are a record filed beside the paper, and
     no query that divides money reads them. NO BACKTICKS IN THIS COMMENT. */
  for (const ddl of [
    "ALTER TABLE consignment_deal_docs ADD COLUMN paid_by INTEGER REFERENCES consignment_providers(id)",
    "ALTER TABLE consignment_deal_docs ADD COLUMN paid_shared INTEGER NOT NULL DEFAULT 0",
  ]) {
    try { await c.run(ddl); } catch { /* column already exists */ }
  }

  /* v91 — **one cost, several documents.** Owner, 10 Sep 2026: *"There were 2
     shipments, each $2,400. I want to be able to attach both invoices and
     BOLs."*

     A shipment bills once and ships on a bill of lading, so the money and the
     paper are one-to-many and v90's single file_id on the cost row could not
     say so. The arrow is reversed: a file names the cost it belongs to. The old
     column stays where it is, unread, because it is the record of what the
     first version pointed at.

     The backfill walks the existing rows rather than assuming any: whatever
     file_id said, deal_doc_id now says back. NO BACKTICKS IN THIS COMMENT. */
  for (const ddl of [
    "ALTER TABLE consignment_files ADD COLUMN deal_doc_id INTEGER",
    "ALTER TABLE consignment_files DROP CONSTRAINT IF EXISTS consignment_files_doc_type_check",
    `ALTER TABLE consignment_files ADD CONSTRAINT consignment_files_doc_type_check
       CHECK (doc_type IN ('manifest','shipping_invoice','report','wire',
                           'purchase_invoice','freight_invoice','bol','other'))`,
    "CREATE INDEX IF NOT EXISTS consignment_files_deal_doc ON consignment_files (deal_doc_id)",
  ]) {
    try { await c.run(ddl); } catch { /* already there, or sqlite */ }
  }
  try {
    await c.run(
      `UPDATE consignment_files SET deal_doc_id = (
         SELECT d.id FROM consignment_deal_docs d WHERE d.file_id = consignment_files.id
       ) WHERE deal_doc_id IS NULL AND EXISTS (
         SELECT 1 FROM consignment_deal_docs d WHERE d.file_id = consignment_files.id
       )`
    );
  } catch {
    // the tables are not there yet on this driver
  }

  /* **SQLite cannot alter a CHECK, so the sandbox has to be rebuilt.**
     The DROP CONSTRAINT above is a Postgres statement and fails silently here,
     and CREATE TABLE IF NOT EXISTS leaves an existing table exactly as it was.
     The result was a sandbox whose consignment_files still refused kind='deal'
     while production accepted it: the two databases disagreeing about what is
     legal, which is the worst kind of drift because it only shows up when
     somebody tries the feature locally.

     So the table is rebuilt from the definition at the top of this file,
     copying whatever columns it currently has. Only SQLite ever gets here, the
     rebuild really is one transaction, and it is skipped entirely once every
     CHECK the stored definition carries already admits every value the current
     definition allows. NO BACKTICKS IN THIS COMMENT. */
  try {
    const t = await c.get<{ sql: string }>(
      "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'consignment_files'"
    );

    /* **Ask every CHECK, not the first one, and ask the one that is refusing.**
       v91 tested whether the stored definition still carried the narrow KIND
       list. That is the wrong constraint twice over. The thing that refuses a
       bill of lading is the DOC_TYPE list, and a table can carry more than one
       CHECK over the same column: SQLite keeps an inline CHECK and a named
       CONSTRAINT side by side, and ALL of them have to pass.

       On a sandbox that had already been through v90, the stored definition
       held an inline doc_type list WITH bol and a stale named
       consignment_files_doc_type_check WITHOUT it. Looking for the word bol
       found the good one, the guard concluded there was nothing to do, and
       every attempt to file a freight invoice or a bill of lading went on
       failing. The old guard looked at kind, which had already been widened,
       and reached the same wrong answer by a different route.

       So: pull out every list the stored definition states for a column, and
       rebuild if ANY of them is missing a value the current definition allows.
       One narrow list anywhere is a table that refuses.
       NO BACKTICKS IN THIS COMMENT. */
    const refuses = (sql: string, column: string, needed: string[]): boolean => {
      const lists = [...sql.matchAll(new RegExp(`${column}\\s+IN\\s*\\(([^)]*)\\)`, "gi"))];
      if (lists.length === 0) return false;
      return lists.some((m) => needed.some((v) => !m[1].includes(`'${v}'`)));
    };

    const stale =
      !!t?.sql &&
      (refuses(t.sql, "kind", ["placement", "report", "wire", "deal"]) ||
        refuses(t.sql, "doc_type", [
          "manifest", "shipping_invoice", "report", "wire",
          "purchase_invoice", "freight_invoice", "bol", "other",
        ]));

    if (stale) {
      const want = TABLES.find((x) => x.name === "consignment_files")!.sqlite;
      const cols = (await c.all<{ name: string }>("PRAGMA table_info(consignment_files)"))
        .map((r) => r.name)
        .join(", ");

      /* **The rebuild is one transaction now.** The comment above claimed it
         already was, and it was not: migrate() runs bare, every statement
         committed itself, and a failure in the gap between DROP TABLE and the
         RENAME left the database with no consignment_files at all and an outer
         catch that said nothing about it. On a file table holding every
         manifest, invoice and bill of lading, that is the one outcome worth
         spending five lines to make impossible.

         PRAGMA foreign_keys is set outside the transaction because SQLite
         ignores it inside one, and the scratch table is dropped first in case
         an earlier run died between creating it and renaming it: CREATE TABLE
         IF NOT EXISTS would otherwise quietly reuse the old one and the INSERT
         would double every row. NO BACKTICKS IN THIS COMMENT. */
      await c.run("PRAGMA foreign_keys = OFF");
      try {
        await c.run("BEGIN");
        await c.run("DROP TABLE IF EXISTS consignment_files_v91");
        await c.run(want.replace("consignment_files", "consignment_files_v91"));
        await c.run(`INSERT INTO consignment_files_v91 (${cols}) SELECT ${cols} FROM consignment_files`);
        await c.run("DROP TABLE consignment_files");
        await c.run("ALTER TABLE consignment_files_v91 RENAME TO consignment_files");
        await c.run("COMMIT");
      } catch (e) {
        try { await c.run("ROLLBACK"); } catch { /* nothing was open */ }
        throw e;
      } finally {
        await c.run("PRAGMA foreign_keys = ON");
      }

      for (const i of INDEXES) {
        if (i.includes("consignment_files")) {
          try { await c.run(i); } catch { /* index already there */ }
        }
      }
      await c.run("CREATE INDEX IF NOT EXISTS consignment_files_deal ON consignment_files (deal_id)");
      await c.run("CREATE INDEX IF NOT EXISTS consignment_files_deal_doc ON consignment_files (deal_doc_id)");
    }
  } catch (e) {
    /* Postgres has no sqlite_master, so the first query throws here every time
       and the ALTERs above have already done the job. Anything else is a real
       failure on a real SQLite file and used to disappear without a word. */
    const why = e instanceof Error ? e.message : String(e);
    if (!/sqlite_master|no such table|does not exist|relation .* does not exist/i.test(why)) {
      console.error("v91: rebuilding consignment_files failed", why);
    }
  }

  /* v90 — **a deal can hold documents of its own.** Owner, 10 Sep 2026: *"There
     is no way to update the deal right now with an invoice. There should be a
     way to add these documents to the deal after."*

     Additive in every direction: a nullable column, and three CHECK constraints
     widened to admit a value they previously refused. No existing row changes
     and no existing row could fail the new checks, because every one of them
     already names exactly one parent and carries a doc_type that is still
     legal. The CHECKs have to be dropped and re-added because CREATE TABLE IF
     NOT EXISTS leaves an existing table's constraints exactly as they were,
     which is how a widened definition in TABLES reaches a fresh database and
     never reaches production. NO BACKTICKS IN THIS COMMENT. */
  try {
    await c.run("ALTER TABLE consignment_files ADD COLUMN deal_id INTEGER REFERENCES consignment_deals(id)");
  } catch {
    // already there
  }
  /* Postgres names the unnamed table-level CHECK consignment_files_check; the
     column CHECKs are consignment_files_kind_check and _doc_type_check. SQLite
     cannot alter a constraint at all, and does not need to: the sandbox builds
     its tables from the definition above, which already has the wider form. */
  for (const ddl of [
    "ALTER TABLE consignment_files DROP CONSTRAINT IF EXISTS consignment_files_check",
    `ALTER TABLE consignment_files ADD CONSTRAINT consignment_files_check CHECK (
       (CASE WHEN placement_id IS NOT NULL THEN 1 ELSE 0 END +
        CASE WHEN report_id IS NOT NULL THEN 1 ELSE 0 END +
        CASE WHEN wire_id IS NOT NULL THEN 1 ELSE 0 END +
        CASE WHEN deal_id IS NOT NULL THEN 1 ELSE 0 END) = 1)`,
    "ALTER TABLE consignment_files DROP CONSTRAINT IF EXISTS consignment_files_kind_check",
    `ALTER TABLE consignment_files ADD CONSTRAINT consignment_files_kind_check
       CHECK (kind IN ('placement','report','wire','deal'))`,
    /* The doc_type CHECK is NOT re-added here. v91 widens the same constraint
       and runs in the same pass, and a second place that names the legal list
       is a second place to forget: this block re-adding the v90 list after v91
       had already written the v91 one is exactly how "bol" became illegal on a
       database that had just been migrated to allow it. One constraint, one
       owner. NO BACKTICKS IN THIS COMMENT. */
  ]) {
    try { await c.run(ddl); } catch { /* sqlite, or the constraint is already this shape */ }
  }
  /* The indexes go here rather than in INDEXES, which runs before this pass. */
  for (const ddl of [
    "CREATE INDEX IF NOT EXISTS consignment_files_deal ON consignment_files (deal_id)",
    "CREATE INDEX IF NOT EXISTS consignment_deal_docs_deal ON consignment_deal_docs (deal_id)",
  ]) {
    try { await c.run(ddl); } catch { /* already there */ }
  }

  /* v89 — a line may carry its own terms, so one deal can hold lines that
     arrived under two agreements. NULL means the deal's. */
  for (const ddl of [
    "ALTER TABLE consignment_placement_lines ADD COLUMN terms TEXT",
    "ALTER TABLE consignment_placement_lines ADD COLUMN platform_fee_pct DOUBLE PRECISION",
  ]) {
    try { await c.run(ddl); } catch { /* already there */ }
  }

  /* v88 — a placement line remembers the order it arrived on when it is moved
     to another. Only the pod consolidation uses it; every other line is NULL. */
  try {
    await c.run("ALTER TABLE consignment_placement_lines ADD COLUMN moved_from_placement_id INTEGER REFERENCES consignment_placements(id)");
  } catch {
    // already there
  }

  /* v87 — **an invoice line that never became stock.** A pallet that arrives
     and leaves the same day has no serials to drain and no model to name, so
     the row carries `description` and the reserved word CUSTOM instead. Every
     existing row is a real move and keeps a NULL description, so nothing about
     what is already recorded changes. */
  try {
    await c.run("ALTER TABLE bulk_moves ADD COLUMN description TEXT");
  } catch {
    // the column is already there
  }

  /* v85 — **a settlement can take goods back off an invoice.**
   *
   * Owner, 6 Sep 2026: *"We place 1000 Nespresso, and then in a settlement we
   * have to deduct 400 for refunds — that has to deduct from one of the invoice
   * line items."*
   *
   * The deduction is entered on the settlement, because that is the document it
   * appears on, but what it changes is what the invoice covers. So it is stored
   * as **a placement line with a negative quantity**, linked and confirmed to
   * the same model as the line it reduces.
   *
   * **That choice is the whole design.** Placed quantity is summed in eight
   * different places — units, pods, open lines, cost, the FIFO supply that
   * attribution walks — and every one of them is a `SUM`. A negative row
   * deducts in all eight at once and cannot fall out of step with the others. A
   * "returns" table would have needed the subtraction written into each of
   * them, and the first one anybody missed would keep counting goods that came
   * back as still being out there.
   *
   * `from_report_id` records which settlement raised it, so the line can be
   * listed on that settlement and undone from it. NULL means an ordinary line
   * off the invoice itself. */
  for (const ddl of [
    "ALTER TABLE consignment_placement_lines ADD COLUMN from_report_id INTEGER",
  ]) {
    try { await c.run(ddl); } catch { /* column already exists */ }
  }

  /* v83 — the reader's user list, and a way to ask for it.
   *
   * Indexes only; both tables come from TABLES above. One row per person per
   * device, so re-reading the same capture updates rather than multiplies. */
  for (const ddl of [
    "CREATE UNIQUE INDEX IF NOT EXISTS device_users_one ON device_users (sn, pin)",
    "CREATE INDEX IF NOT EXISTS device_commands_pending ON device_commands (delivered_at)",
  ]) {
    try { await c.run(ddl); } catch { /* index already there */ }
  }

  /* v82 — the fingerprint reader becomes payroll.
   *
   * `time_punches` is created by TABLES above; this adds the index that makes
   * ingestion idempotent and the column that says which person a PIN belongs to.
   *
   * **A PIN is not an employee id and must never be assumed to be.** The reader
   * numbers its own users as an admin enrols them, in whatever order people
   * walk up, and the two sequences line up only by accident. Nothing is
   * backfilled: a punch whose PIN nobody has claimed shows as unclaimed rather
   * than attaching itself to whoever happens to share the number. */
  for (const ddl of [
    "ALTER TABLE employees ADD COLUMN device_pin TEXT",
    "ALTER TABLE device_pushes ADD COLUMN parsed_at TEXT",
  ]) {
    try { await c.run(ddl); } catch { /* column already exists */ }
  }
  for (const ddl of [
    "CREATE UNIQUE INDEX IF NOT EXISTS time_punches_one ON time_punches (sn, pin, punched_at)",
    "CREATE INDEX IF NOT EXISTS time_punches_when ON time_punches (punched_at)",
    "CREATE INDEX IF NOT EXISTS employees_device_pin ON employees (device_pin)",
  ]) {
    try { await c.run(ddl); } catch { /* index already there */ }
  }

  /* v80 — what the settlement states comes back to us, per line. Additive and
   * nullable, and deliberately not backfilled: the older settlements were read
   * without capturing it, and inventing one from a percentage is exactly the
   * habit this column exists to end. */
  for (const ddl of [
    "ALTER TABLE consignment_report_lines ADD COLUMN supplier_amount DOUBLE PRECISION",
  ]) {
    try { await c.run(ddl); } catch { /* column already exists */ }
  }

  /* v79 — **the seller is a party, not a stage in the maths.**
   *
   * Owner, 3 Sep 2026, describing the whole business rather than a screen:
   * *"VIP is not gonna be set in stone as 50% always — he is simply part deal
   * owner. It doesn't matter if he sells it or buys it, it's irrelevant."*
   *
   * That collapses a whole layer. The money used to come apart in two steps:
   * the seller took a cut, and then the owners divided what was left. There is
   * no reason for the first step to exist. **A deal's takings are divided among
   * its parties, and VIP is one of them, usually at 50%.** One rule instead of
   * two, and it generalises for free the day goods go to somebody other than
   * VIP — which is the point of a brokerage.
   *
   * **The figures must not move, and they do not.** An owner who held 40% of
   * the pool under the old rule held 40% of the half that was left, which is
   * 20% of the takings. So every existing slice is scaled by the share that was
   * NOT the seller's, and the seller is added at their own split. On this book
   * that is 50/50 either way, and `check:consignment` asserts the totals across
   * the change.
   *
   * `is_seller` marks the party goods are consigned to, so a screen can say
   * which one is the shop rather than inferring it from a name. */
  for (const ddl of [
    "ALTER TABLE consignment_providers ADD COLUMN is_seller INTEGER NOT NULL DEFAULT 0",
  ]) {
    try { await c.run(ddl); } catch { /* column already exists */ }
  }
  try {
    const already = await c.get<{ n: number }>(
      "SELECT COUNT(*) AS n FROM consignment_providers WHERE is_seller = 1"
    );
    if (Number(already?.n ?? 0) === 0) {
      /* The seller is a `buyers` row — that is who goods are consigned to — and
         it becomes a party under the same name so it can hold equity. */
      const sellers = await c.all<{ id: number; name: string }>(
        `SELECT DISTINCT b.id, b.name
           FROM consignment_placements p JOIN buyers b ON b.id = p.seller_id`
      );
      const now = nowIso();
      for (const sel of sellers) {
        await c.run(
          `INSERT INTO consignment_providers (name, is_us, is_seller, notes, created_at)
           VALUES (?, 0, 1, ?, ?)`,
          [sel.name, "the party goods are consigned to", now]
        );
      }
      const party = await c.get<{ id: number }>(
        "SELECT id FROM consignment_providers WHERE is_seller = 1 ORDER BY id LIMIT 1"
      );

      if (party) {
        /* Every deal: scale the existing slices down by what was not the
           seller's, and give the seller their own row. The seller's split is
           agreed per invoice, so a deal takes it from its earliest one. */
        const deals = await c.all<{ id: number }>("SELECT id FROM consignment_deals");
        for (const d of deals) {
          const inv = await c.get<{ pct: number; created_by: number }>(
            `SELECT p.seller_split_pct AS pct, p.created_by
               FROM consignment_placements p
              WHERE p.deal_id = ? ORDER BY p.placed_on, p.id LIMIT 1`,
            [d.id]
          );
          const sellerPct = Number(inv?.pct ?? 50);
          const keep = (100 - sellerPct) / 100;
          if (!(sellerPct > 0)) continue;
          const rows = await c.all<{ id: number; pct: number; invested: number | null }>(
            "SELECT id, pct, invested FROM consignment_deal_owners WHERE deal_id = ?",
            [d.id]
          );
          for (const r of rows) {
            await c.run("UPDATE consignment_deal_owners SET pct = ? WHERE id = ?", [
              Number(r.pct) * keep, r.id,
            ]);
          }
          await c.run(
            `INSERT INTO consignment_deal_owners
               (deal_id, provider_id, pct, note, created_by, created_at)
             VALUES (?, ?, ?, ?, ?, ?)`,
            [d.id, party.id, sellerPct, "the seller's share, made a party", inv?.created_by ?? 1, now]
          );
        }
      }
    }
  } catch {
    // the tables are not there yet on this driver, or the work is already done
  }

  /* v78 — a deal is an agreement, and invoices belong to it.
   *
   * The correction of a modelling mistake. A "deal" was one invoice to VIP, and
   * ownership hung off it, so a 50-50 partnership running across eleven
   * shipments had to be typed eleven times — eleven chances to type it
   * differently. Owner, 3 Sep 2026: *"It's not a specific deal, it's more of
   * like a lifetime deal with that person. I should be able to apply the first
   * 11 invoices to one VIP deal in which we both are 50-50."*
   *
   * **The backfill collapses rather than multiplies, and only when it is safe
   * to.** Checked against production first: all eleven invoices carry exactly
   * one owner row, us at 100%, with nothing invested. Identical ownership means
   * one agreement, so they become one deal and every figure must come out
   * unchanged. If a book is ever found where the owner sets differ, each
   * invoice keeps its own deal instead — merging two different agreements would
   * pay somebody out of a truck they were never in.
   *
   * `report_lines.deal_id` replaces the `placement_id` added in v77, and the
   * old column is carried across rather than read twice. Attribution now names
   * the agreement; which invoice inside it supplied the goods stays an
   * inference, because that is genuinely what it is. */
  for (const ddl of [
    "ALTER TABLE consignment_placements ADD COLUMN deal_id INTEGER REFERENCES consignment_deals(id)",
    "ALTER TABLE consignment_placement_lines ADD COLUMN deal_id INTEGER REFERENCES consignment_deals(id)",
    "ALTER TABLE consignment_report_lines ADD COLUMN deal_id INTEGER REFERENCES consignment_deals(id)",
  ]) {
    try { await c.run(ddl); } catch { /* column already exists */ }
  }
  for (const ddl of [
    "CREATE UNIQUE INDEX IF NOT EXISTS consignment_deal_owners_one ON consignment_deal_owners (deal_id, provider_id)",
    "CREATE INDEX IF NOT EXISTS consignment_deal_owners_provider ON consignment_deal_owners (provider_id)",
    "CREATE INDEX IF NOT EXISTS consignment_placements_deal ON consignment_placements (deal_id)",
    "CREATE INDEX IF NOT EXISTS consignment_report_lines_dealid ON consignment_report_lines (deal_id)",
  ]) {
    try { await c.run(ddl); } catch { /* index already there */ }
  }
  try {
    const orphans = await c.all<{ id: number; label: string; warehouse_id: number; created_by: number }>(
      `SELECT p.id, COALESCE(p.order_number, 'Deal ' || p.id) AS label,
              p.warehouse_id, p.created_by
         FROM consignment_placements p
        WHERE p.deal_id IS NULL
        ORDER BY p.id`
    );
    if (orphans.length > 0) {
      /* One signature per invoice: the owner rows it carries, sorted, as text.
         Identical signatures are one agreement; anything else is not. */
      const sigs = new Map<number, string>();
      for (const o of orphans) {
        const rows = await c.all<{ provider_id: number; pct: number; invested: number | null }>(
          `SELECT provider_id, pct, invested FROM consignment_placement_owners
            WHERE placement_id = ? ORDER BY provider_id`,
          [o.id]
        );
        sigs.set(
          o.id,
          rows.map((r) => `${r.provider_id}:${Number(r.pct)}:${r.invested ?? ""}`).join(",")
        );
      }
      const distinct = new Set(sigs.values());
      const now = nowIso();

      const makeDeal = async (name: string, warehouseId: number, by: number) => {
        await c.run(
          `INSERT INTO consignment_deals (name, note, warehouse_id, created_by, created_at)
           VALUES (?, ?, ?, ?, ?)`,
          [name, "made when deals became their own record", warehouseId, by, now]
        );
        const row = await c.get<{ id: number }>(
          `SELECT id FROM consignment_deals WHERE name = ? ORDER BY id DESC LIMIT 1`,
          [name]
        );
        return Number(row!.id);
      };
      const copyOwners = async (dealId: number, fromPlacement: number) => {
        const rows = await c.all<{ provider_id: number; pct: number; invested: number | null; note: string | null; created_by: number }>(
          `SELECT provider_id, pct, invested, note, created_by
             FROM consignment_placement_owners WHERE placement_id = ?`,
          [fromPlacement]
        );
        for (const r of rows) {
          try {
            await c.run(
              `INSERT INTO consignment_deal_owners
                 (deal_id, provider_id, pct, invested, note, created_by, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?)`,
              [dealId, r.provider_id, r.pct, r.invested, r.note, r.created_by, now]
            );
          } catch { /* the unique index already holds this slice */ }
        }
      };

      if (distinct.size === 1 && orphans.length > 1) {
        const first = orphans[0];
        /* Named for what it covers, not for who is in it. "VIP — everything so
           far" read as though the deal were the two companies, and the owner
           objected: *"our name is Unlimited Appliances — it is not us. We are a
           party just like anyone else."* A deal is product and a split. */
        const dealId = await makeDeal(
          "Everything so far", first.warehouse_id, first.created_by
        );
        await copyOwners(dealId, first.id);
        for (const o of orphans) {
          await c.run("UPDATE consignment_placements SET deal_id = ? WHERE id = ?", [dealId, o.id]);
        }
      } else {
        for (const o of orphans) {
          const dealId = await makeDeal(o.label, o.warehouse_id, o.created_by);
          await copyOwners(dealId, o.id);
          await c.run("UPDATE consignment_placements SET deal_id = ? WHERE id = ?", [dealId, o.id]);
        }
      }
      /* Carry v77's per-line statements across to the agreement they now name. */
      await c.run(
        `UPDATE consignment_report_lines SET deal_id = (
           SELECT p.deal_id FROM consignment_placements p
            WHERE p.id = consignment_report_lines.placement_id
         ) WHERE placement_id IS NOT NULL AND deal_id IS NULL`
      );
    }
  } catch {
    // the tables are not there yet on this driver, or the work is already done
  }

  /* v77 — the deal becomes the thing everything hangs off.
   *
   * Owner, 3 Sep 2026, describing the whole business rather than a screen:
   * *"Product comes in, we separate that product by which deal it belongs to,
   * and then when the settlement comes in we can see on that deal page how
   * much product was sent to VIP... X placed, X sold, X wired, X owed."*
   *
   * Three columns, and each one removes a guess:
   *
   * - **`consignment_placement_lines.provider_id`** — whose goods a line is.
   *   A percentage of a whole deal cannot describe a mixed truck; a column on
   *   the line can. NULL means the deal's own provider, which is what every
   *   existing line already means, so there is nothing to backfill.
   * - **`consignment_report_lines.placement_id`** — which deal a sale came off,
   *   stated by a person instead of inferred. The inference stays as the
   *   fallback for the 199 lines nobody will ever go back and label, and a
   *   person's answer overrides it.
   * - **`consignment_placement_owners.invested`** — what each partner actually
   *   put in. *"When we include the total deal cost and how much each person
   *   invested, you automatically get the percentages."* Right, and that is
   *   strictly better than a typed percentage: $15,000 of a $115,000 truck is a
   *   fact somebody can check against a bank transfer, where "13.04%" is a
   *   number that drifts the moment the truck's cost is corrected.
   *
   * **No backfill on any of them, and that is deliberate.** All eleven existing
   * deals are ours outright at 100%, which every NULL already says. Writing a
   * number into `invested` for those would be inventing a bank transfer that
   * never happened. */
  for (const ddl of [
    "ALTER TABLE consignment_placement_lines ADD COLUMN provider_id INTEGER REFERENCES consignment_providers(id)",
    "ALTER TABLE consignment_report_lines ADD COLUMN placement_id INTEGER REFERENCES consignment_placements(id)",
    "ALTER TABLE consignment_placement_owners ADD COLUMN invested DOUBLE PRECISION",
  ]) {
    try { await c.run(ddl); } catch { /* column already exists */ }
  }
  for (const ddl of [
    "CREATE INDEX IF NOT EXISTS consignment_placement_lines_provider ON consignment_placement_lines (provider_id)",
    "CREATE INDEX IF NOT EXISTS consignment_report_lines_deal ON consignment_report_lines (placement_id)",
  ]) {
    try { await c.run(ddl); } catch { /* index already there */ }
  }

  /* v75 — a receipt may only state what the record knows.
   *
   * Three facts the receipt was printing, guessing at, or missing entirely:
   *
   * - **How the money arrived.** "received by wire" was a constant in the PDF
   *   template. Most payments were not wires. `method` holds the real rail and
   *   NULL means nobody has said, in which case the receipt names no method.
   * - **Which account it landed in.** The template named our own company every
   *   time; two payments went into another entity's Bank of America account.
   *   `deposit_account_id` carries the answer and the receipt refuses to issue
   *   without it, because a wrong entity on a receipt is worse than no receipt.
   * - **Who the payer is on their bank statement.** `buyers.legal_name` prints
   *   beside the name we call them, so the reference chain survives.
   *
   * And `employees.title`, so a person issuing a document can be named with a
   * job title rather than an access level.
   *
   * Every one is additive and nullable. **No backfill**: which rail a payment
   * came in on and which account it reached are facts about the past that only
   * a person reading a bank statement can supply, and a default here would be
   * the same mistake the template made. */
  for (const ddl of [
    "ALTER TABLE consignment_wires ADD COLUMN method TEXT",
    "ALTER TABLE consignment_wires ADD COLUMN deposit_account_id INTEGER REFERENCES consignment_deposit_accounts(id)",
    "ALTER TABLE buyers ADD COLUMN legal_name TEXT",
    "ALTER TABLE employees ADD COLUMN title TEXT",
  ]) {
    try { await c.run(ddl); } catch { /* column already exists */ }
  }
  try {
    await c.run(
      `ALTER TABLE consignment_wires ADD CONSTRAINT consignment_wires_method_check
       CHECK (method IS NULL OR method IN
         ('wire','ach','p2p','online_transfer','mobile_transfer','check','cash','other'))`
    );
  } catch {
    // already constrained, or SQLite, which takes it from the table definition
  }
}

async function bootstrap(c: Conn) {
  const admin = await c.get<{ n: number }>("SELECT COUNT(*) AS n FROM employees WHERE role='admin'");
  if (Number(admin?.n ?? 0) === 0) {
    await c.run(
      `INSERT INTO employees (name, username, password_hash, role, language, hourly_wage, created_at)
       VALUES ('Admin', 'admin', ?, 'admin', 'en', 0, ?)`,
      [bcrypt.hashSync("admin123", 10), nowIso()]
    );
  }
  const reasons = await c.get<{ n: number }>("SELECT COUNT(*) AS n FROM trash_reasons");
  if (Number(reasons?.n ?? 0) === 0) {
    for (const r of ["Broken beyond repair", "Extremely dirty", "Missing parts"]) {
      await c.run("INSERT INTO trash_reasons (label, active) VALUES (?, 1)", [r]);
    }
  }
  /* **The model list the owner wrote, seeded into an empty table only.**

     It is the spine of the whole consignment reconciliation, and a spine that
     has to be typed in by hand before anything works is a feature that does
     not work on the day it ships. So it arrives with the deploy, the same way
     the trash reasons and the company provider row do.

     `active = 1 OR active = 0` in the count on purpose: this asks whether the
     table has ever been populated, not whether anything is live. Counting only
     live rows would re-seed all 44 the moment somebody retired the last one.

     Once anybody edits the list, the app is the list. There is deliberately no
     update pass: a seed that kept writing would undo a rename every night. */
  const skus = await c.get<{ n: number }>("SELECT COUNT(*) AS n FROM consignment_skus");
  if (Number(skus?.n ?? 0) === 0) {
    const owner = await c.get<{ id: number }>(
      "SELECT id FROM employees WHERE role = 'admin' ORDER BY id LIMIT 1"
    );
    if (owner?.id) {
      let order = 10;
      for (const row of CONSIGNMENT_SKU_SEED) {
        try {
          await c.run(
            `INSERT INTO consignment_skus
               (sku, product, category, notes, active, sort_order, created_by, created_at)
             VALUES (?, ?, ?, ?, 1, ?, ?, ?)`,
            [row.sku, row.product, row.category, row.notes ?? null, order, owner.id, nowIso()]
          );
        } catch {
          // the unique index already holds this code
        }
        order += 10;
      }
    }
  }

  /* The well-known consignment provider is us. One row, not sample deals.
     Name follows the company setting so the tab and the invoices agree. */
  const us = await c.get<{ n: number }>(
    "SELECT COUNT(*) AS n FROM consignment_providers WHERE is_us = 1"
  );
  if (Number(us?.n ?? 0) === 0) {
    const company = await c.get<{ value: string }>(
      "SELECT value FROM settings WHERE key = 'company_name'"
    );
    try {
      await c.run(
        "INSERT INTO consignment_providers (name, is_us, created_at) VALUES (?, 1, ?)",
        [company?.value?.trim() || "Unlimited Appliances Corp", nowIso()]
      );
    } catch {
      // unique index already caught a concurrent insert
    }
  }
}

// ---------------------------------------------------------- sqlite driver ----

function sqliteDb(): Promise<DB> {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const Database = require("better-sqlite3") as typeof import("better-sqlite3");
  const DATA_DIR = path.join(process.cwd(), "data");
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const raw = new Database(path.join(DATA_DIR, "app.db"));
  raw.pragma("journal_mode = WAL");
  raw.pragma("foreign_keys = ON");
  for (const t of TABLES) raw.exec(t.sqlite);
  for (const i of INDEXES) raw.exec(i);

  const conn: Conn = {
    async all<T>(sql: string, params: unknown[] = []) {
      return raw.prepare(sql).all(...params) as T[];
    },
    async get<T>(sql: string, params: unknown[] = []) {
      if (/^\s*(insert|update|delete)/i.test(sql) && /returning/i.test(sql)) {
        return raw.prepare(sql).get(...params) as T | undefined;
      }
      return raw.prepare(sql).get(...params) as T | undefined;
    },
    async run(sql: string, params: unknown[] = []) {
      const r = raw.prepare(sql).run(...params);
      return { changes: r.changes };
    },
  };

  const db: DB = {
    ...conn,
    async tx<T>(fn: (c: Conn) => Promise<T>): Promise<T> {
      raw.exec("BEGIN");
      try {
        const out = await fn(conn);
        raw.exec("COMMIT");
        return out;
      } catch (e) {
        raw.exec("ROLLBACK");
        throw e;
      }
    },
  };
  return migrate(conn)
    .then(() => bootstrap(conn))
    .then(() => db);
}

// -------------------------------------------------------- postgres driver ----

function toPgPlaceholders(sql: string): string {
  let i = 0;
  return sql.replace(/\?/g, () => `$${++i}`);
}

function pgDb(url: string): Promise<DB> {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const postgres = require("postgres") as typeof import("postgres");
  const sql = postgres(url, {
    /* Headroom. At 5 a page that ran six queries at once could deadlock: the
       outer ones held connections while waiting for inner ones that could never
       get one, and the page hung rather than merely being slow. The queries are
       now shaped not to nest like that, but a pool this shallow leaves no room
       for the next person to make the same mistake. */
    max: 12,
    prepare: false, // Supabase transaction-mode pooler (port 6543) requires this
    types: {
      // return bigint (COUNT(*)) and numeric as JS numbers, matching sqlite
      bigint: { to: 20, from: [20], parse: (x: string) => Number(x), serialize: (x: unknown) => String(x) },
      numeric: { to: 1700, from: [1700], parse: (x: string) => Number(x), serialize: (x: unknown) => String(x) },
    },
  });

  type Queryable = { unsafe: (q: string, params?: never[]) => Promise<unknown[] & { count?: number }> };
  const wrap = (q: Queryable): Conn => ({
    async all<T>(query: string, params: unknown[] = []) {
      const rows = await q.unsafe(toPgPlaceholders(query), params as never[]);
      return rows as unknown as T[];
    },
    async get<T>(query: string, params: unknown[] = []) {
      const rows = await q.unsafe(toPgPlaceholders(query), params as never[]);
      return (rows as unknown as T[])[0];
    },
    async run(query: string, params: unknown[] = []) {
      const r = await q.unsafe(toPgPlaceholders(query), params as never[]);
      return { changes: r.count ?? 0 };
    },
  });

  const conn = wrap(sql as unknown as Queryable);
  const db: DB = {
    ...conn,
    async tx<T>(fn: (c: Conn) => Promise<T>): Promise<T> {
      return (await sql.begin(async (txSql) => fn(wrap(txSql as unknown as Queryable)))) as T;
    },
  };

  return (async () => {
    // Schema work runs once per SCHEMA_VERSION, not on every cold start.
    try {
      const v = await conn.get<{ value: string }>(
        "SELECT value FROM settings WHERE key = 'schema_version'"
      );
      if (v && Number(v.value) === SCHEMA_VERSION) {
        await bootstrap(conn);
        return db;
      }
    } catch {
      // first boot — settings table doesn't exist yet; run the full pass
    }
    for (const t of TABLES) await conn.run(t.pg);
    for (const i of INDEXES) await conn.run(i);
    await migrate(conn);
    await conn.run(
      `INSERT INTO settings (key, value) VALUES ('schema_version', ?)
       ON CONFLICT (key) DO UPDATE SET value = excluded.value`,
      [String(SCHEMA_VERSION)]
    );
    await bootstrap(conn);
    return db;
  })().catch(async (e) => {
    /* The pool this attempt made is dead; close it before the next request
       opens another, or every failed attempt leaves one behind. */
    await sql.end({ timeout: 1 }).catch(() => {});
    throw e;
  });
}

// ------------------------------------------------------------------ entry ----

declare global {
  var __invDb: Promise<DB> | undefined;
}

export function db(): Promise<DB> {
  if (!globalThis.__invDb) {
    const url = process.env.DATABASE_URL;
    const opening = url ? pgDb(url) : sqliteDb();
    globalThis.__invDb = opening;
    /* **A failed open is forgotten, not kept.** On 29 Sep 2026 the Supabase
       project was paused by mistake for fifteen hours. It was unpaused at
       07:10 the next morning and the database answered from 07:13, but the
       site went on failing every page: each warm server had cached the
       rejected promise from its first attempt and handed that same error to
       every request, in 0.13 seconds, without ever trying again. It would have
       stayed down until the servers happened to be recycled.
       Clearing the slot on rejection means the next request opens a fresh
       connection, so the site comes back the moment the database does. */
    opening.catch(() => {
      if (globalThis.__invDb === opening) globalThis.__invDb = undefined;
    });
  }
  return globalThis.__invDb;
}

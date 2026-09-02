#!/usr/bin/env node
/**
 * Which queries know what building they are in — and which do not.
 *
 * The second warehouse was added by hand, function by function, and the result
 * was exactly what you would expect: the inventory was scoped, the dashboard was
 * scoped, and the truck picker quietly offered a New York user a Florida
 * shipment. Nobody had a list, so nobody could check.
 *
 * This is the list, generated rather than maintained. It reads the source, finds
 * every query that touches a table belonging to a building, and reports whether
 * that query filters by one.
 *
 *     node scripts/scope-audit.js          # the report
 *     node scripts/scope-audit.js --fail   # exit 1 if anything is unscoped
 *
 * The second form is the useful one: run it before shipping and an unscoped
 * query stops being something you have to remember to look for.
 *
 * It is deliberately dumb — it reads text, not types. A false positive costs a
 * comment; a false negative costs a warehouse showing another warehouse's stock.
 */

const fs = require("fs");
const path = require("path");

/** Tables that belong to a building. Everything else is shared on purpose. */
// `buyers` was here and is not any more. A client is not a building's client:
// the same company buys from both docks, and pinning them to one made a
// Florida client invisible in New York. What belongs to a building is the
// SALE, which is `bulk_moves` and is still scoped.
const SCOPED = ["units", "sources", "shipments", "employees", "kiosks", "expenses", "bulk_moves", "consignment_placements", "consignment_reports", "consignment_wires"];

/** Shared by design — listed so the next person does not have to wonder. */
const SHARED = ["catalog", "trash_reasons", "settings", "platform_map", "auction_slots", "auction_listings", "scans", "sessions", "unit_order_link", "unit_return_ref", "invoice_files", "warehouses", "catalog_prices", "print_runs", "password_resets", "bulk_move_notes", "shipment_notes", "consignment_providers", "consignment_placement_lines", "consignment_report_lines", "consignment_wire_allocations", "consignment_files", "buyers",
// The master model list is one vocabulary for the whole company. A Vertuo Pop
// is not a Groveland Vertuo Pop, and two buildings keeping two lists is two
// lists that drift. `consignment_line_sku` hangs off a document line, so it
// inherits whichever building that document belongs to.
"consignment_skus", "consignment_line_sku"];

const ROOT = path.join(__dirname, "..", "src");
const files = [];
(function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full);
    else if (/\.(ts|tsx)$/.test(e.name)) files.push(full);
  }
})(ROOT);

/* A query is "scoped" if the same statement mentions warehouse_id, or the
   function around it threads a warehouse through. Both are legitimate. */
const findings = [];

for (const file of files) {
  const src = fs.readFileSync(file, "utf8");
  const rel = path.relative(path.join(__dirname, ".."), file);
  /* A whole file can be reviewed at once, which is the honest shape for files
     where every query is about one batch, one truck or one sale. The note goes at
     the top and says why. */
  const fileReviewed = /scope-ok:/.test(src.slice(0, 1200));
  if (rel.includes("lib/db.ts") || rel.includes("lib/seed.ts") || rel.includes("lib/warehouse.ts")) continue;

  /* Split on template literals and quoted strings that look like SQL. Crude, and
     that is the point — anything SQL-shaped gets looked at. */
  const stmts = src.match(/(`|"|')[^`"']*\b(FROM|INTO|UPDATE)\s+\w+[\s\S]*?\1/gi) ?? [];
  for (const stmt of stmts) {
    const tables = new Set();
    for (const m of stmt.matchAll(/\b(?:FROM|JOIN|INTO|UPDATE)\s+([a-z_]+)/gi)) tables.add(m[1].toLowerCase());
    const hits = [...tables].filter((t) => SCOPED.includes(t));
    if (hits.length === 0) continue;

    /* The filter is often built just above the statement — `where.push("u.
       warehouse_id = ?")` — rather than written inside the SQL, so the few lines
       before it count as part of the query. */
    const at = src.indexOf(stmt);
    /* The filter is usually built earlier in the same function —
       `where.push("u.warehouse_id = ?")` — so the whole function counts, not
       just the SQL. Anything else reports scoped queries as leaks and buries the
       real ones. */
    const fnStart = Math.max(src.lastIndexOf("\nexport async function", at), src.lastIndexOf("\nasync function", at), src.lastIndexOf("\nfunction", at), at - 900);
    /* Reach back past the `function` keyword as well. The doc comment above a
       function is where somebody writes WHY it is whole-business rather than
       per-building — and anchoring exactly at the keyword excluded it, so three
       correctly-reasoned Finance queries stayed on the list with their reason
       sitting two lines above the window. */
    const near = src.slice(Math.max(0, fnStart - 500), at);
    const scoped = /warehouse_id|warehouseId/i.test(stmt) || /warehouse_id|warehouseId/i.test(near);
    /* A query can also be reviewed and found not to need a filter — a page that
       already reads one batch, a scan already pinned to one machine, or a thing
       that is Groveland's by decision. Writing `scope-ok: <reason>` within the
       few lines above it records that judgement, so the list ends with no
       unknowns rather than with 97 shrugs. */
    /* Two different windows on purpose. Detecting a filter wants a tight one —
       a `warehouse_id` from an unrelated function above would read as scoped
       when it is not. Detecting a written-down REASON wants the whole enclosing
       function plus its doc comment, because that is where somebody explains
       once that Finance is company-wide. Sharing one window made the strict
       need govern both, and three correctly-reasoned queries stayed on the list. */
    const fnHead = Math.max(
      src.lastIndexOf("\nexport async function", at),
      src.lastIndexOf("\nasync function", at),
      src.lastIndexOf("\nfunction", at)
    );
    const reviewedWindow = src.slice(Math.max(0, (fnHead === -1 ? at - 400 : fnHead) - 600), at);
    const before = src.slice(Math.max(0, src.indexOf(stmt) - 400), src.indexOf(stmt));
    /* A marker inside the statement counts too. A long query is exactly where
       the reason belongs — beside the join it is explaining — and demanding it
       sit above a 30-line literal sent people to the top of the file, where a
       note drifts away from the line it was written about. Two of those had
       already gone stale: the kiosk list carried a comment claiming it read
       only this building's stations while the query had no filter at all. */
    const reviewed =
      fileReviewed || /scope-ok:/.test(before) || /scope-ok:/.test(stmt) || /scope-ok:/.test(reviewedWindow);
    /* A statement that only ever reads one row by primary key cannot leak a
       list across buildings, so it is not interesting here. */
    const byId = /WHERE\s+\w*\.?id\s*=\s*\?/i.test(stmt) || /WHERE\s+serial\s*=\s*\?/i.test(stmt);

    const line = src.slice(0, src.indexOf(stmt)).split("\n").length;
    findings.push({
      file: rel,
      line,
      tables: hits.join(", "),
      scoped,
      reviewed,
      byId,
      snippet: stmt.replace(/\s+/g, " ").slice(1, 90),
    });
  }
}

const unscoped = findings.filter((f) => !f.scoped && !f.byId && !f.reviewed);
const ok = findings.filter((f) => f.scoped);
const single = findings.filter((f) => !f.scoped && f.byId);
const reviewed = findings.filter((f) => !f.scoped && !f.byId && f.reviewed);

console.log("\nSCOPE AUDIT — queries that touch a building's tables\n");
console.log(`  scoped by warehouse .......... ${ok.length}`);
console.log(`  single-row lookups (fine) .... ${single.length}`);
console.log(`  reviewed, no filter needed ... ${reviewed.length}`);
console.log(`  NOT scoped, NOT reviewed ..... ${unscoped.length}`);

if (unscoped.length) {
  console.log("\n  These can show one building another building's data:\n");
  const byFile = new Map();
  for (const f of unscoped) {
    if (!byFile.has(f.file)) byFile.set(f.file, []);
    byFile.get(f.file).push(f);
  }
  for (const [file, list] of [...byFile.entries()].sort((a, b) => b[1].length - a[1].length)) {
    console.log(`  ${file}`);
    for (const f of list) console.log(`     line ${String(f.line).padEnd(5)} [${f.tables}]  ${f.snippet}`);
  }
}

console.log(`\n  scoped tables: ${SCOPED.join(", ")}`);
console.log(`  shared on purpose: ${SHARED.slice(0, 8).join(", ")}, …\n`);

if (process.argv.includes("--fail") && unscoped.length) process.exit(1);

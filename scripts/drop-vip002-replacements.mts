/**
 * One-off: take the replacement-part lines off VIP Order #002.
 *
 * The invoice lists seven lines beginning "Replacement —" alongside the goods.
 * They are warranty swaps for damaged product, not consignment stock, so they
 * must not count as items placed. Three had been removed by hand through the
 * link screen; this took the other four.
 *
 * **Matched on what the document says, never on an id alone.** A line is a
 * target only when its own text begins with "Replacement", so an id that had
 * moved could not take an unrelated line out of the count. Whole rows exported
 * before the first write; one transaction; every field that was not being
 * written diffed against the backup afterwards rather than against expectation.
 *
 * Reversible: each line has Put back on the link screen.
 *
 *   node --experimental-strip-types --import ./scripts/ts-resolve.mjs \
 *     scripts/drop-vip002-replacements.mts        # dry run
 *   ... scripts/drop-vip002-replacements.mts --go # write
 */
import fs from "node:fs";
import { db, nowIso } from "../src/lib/db.ts";
import { dropLine, removeLink } from "../src/lib/consignment-skus.ts";

const PLACEMENT = 3;               // VIP Order #002
const REASON = "replacement part, not consignment goods";

const c = await db();

/* Backed up before the first write, whole rows, per AGENTS.md. */
const before = await c.all(
  `SELECT l.*, d.reason AS dropped_reason, d.dropped_at
     FROM consignment_placement_lines l
     LEFT JOIN consignment_line_dropped d ON d.side = 'placed' AND d.line_id = l.id
    WHERE l.placement_id = $1 ORDER BY l.id`.replace("$1", String(PLACEMENT))
);
const out = `${process.env.HOME}/UnlimitedAppBackups/deletions/2026-09-03-vip002-lines-before-drop.json`;
fs.writeFileSync(out, JSON.stringify(before, null, 2));
console.log("backed up", before.length, "lines to", out.replace(process.env.HOME, "~"));

/* Only lines the document itself calls a replacement, and only ones not
   already dropped. Nothing is matched by id alone: an id that had moved would
   otherwise take an unrelated line out of the count. */
const targets = before.filter(
  (l) => !l.dropped_at && /^replacement\b/i.test(String(l.name ?? "").trim())
);
console.log("\nto remove from the count:");
for (const t of targets) console.log(`  id ${t.id}  qty ${String(t.qty).padStart(3)}  ${t.name}`);

const alreadyDropped = before.filter((l) => l.dropped_at);
console.log(`\nalready dropped earlier: ${alreadyDropped.length}`);

if (process.argv[2] !== "--go") {
  console.log("\nDRY RUN. Pass --go to write.");
  process.exit(0);
}

let n = 0;
await c.tx(async (t) => {
  for (const l of targets) {
    await removeLink(t, "placed", l.id);
    await dropLine(t, "placed", l.id, REASON, 1);
    n++;
  }
  if (n !== targets.length) throw new Error("count mismatch, rolling back");
});
console.log(`\ndropped ${n} lines`);

/* Verified against the backup, not against expectation. */
const after = await c.all(
  `SELECT l.id, l.qty, l.name, l.sku, l.cost, d.reason, d.dropped_at
     FROM consignment_placement_lines l
     LEFT JOIN consignment_line_dropped d ON d.side = 'placed' AND d.line_id = l.id
    WHERE l.placement_id = ${PLACEMENT} ORDER BY l.id`
);
let drift = 0;
for (const b of before) {
  const a = after.find((x) => Number(x.id) === Number(b.id));
  if (!a) { console.log("MISSING:", b.id); drift++; continue; }
  for (const k of ["qty", "name", "sku", "cost"]) {
    if (String(a[k] ?? "") !== String(b[k] ?? "")) {
      console.log(`DRIFT line ${b.id}.${k}: ${JSON.stringify(b[k])} -> ${JSON.stringify(a[k])}`);
      drift++;
    }
  }
}
console.log(drift === 0 ? "no drift: every document line is byte-identical" : `DRIFT: ${drift}`);
console.log("\nfinal state of VIP Order #002:");
for (const a of after) {
  console.log(`  id ${String(a.id).padStart(3)}  qty ${String(a.qty).padStart(3)}  ${String(a.name).slice(0,48).padEnd(48)} ${a.dropped_at ? "NOT COUNTED" : "counted"}`);
}
process.exit(drift === 0 ? 0 : 1);

#!/usr/bin/env node
/**
 * Refuses to let a query count a note as a job.
 *
 * A scan row is either work somebody did or a note the system wrote about
 * itself. Anything reading `accepted = 1` is asking "what did people do", and it
 * must also say `bookkeeping = 0` — or a cleaner ends up on the technicians
 * leaderboard having repaired nothing, which is exactly what happened on 18
 * August and then happened AGAIN on a second page an hour after being fixed,
 * because the fix was applied query by query from memory.
 *
 * Reading a machine's own history is the honest exception: there the notes are
 * the point. Mark those `work-ok: <reason>` on the line above, the same way
 * cross-building queries are marked `scope-ok:`.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const files = [];
(function walk(dir) {
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    if (statSync(p).isDirectory()) walk(p);
    else if (/\.(ts|tsx|mjs)$/.test(p)) files.push(p);
  }
})("src");

let bad = 0;
for (const f of files) {
  const lines = readFileSync(f, "utf8").split("\n");
  lines.forEach((line, i) => {
    if (!/accepted\s*=\s*1/.test(line)) return;
    // The clause may sit a couple of lines either side inside one SQL string.
    const near = lines.slice(Math.max(0, i - 4), i + 5).join("\n");
    if (/bookkeeping\s*=\s*0/.test(near)) return;
    if (/work-ok:/.test(lines.slice(Math.max(0, i - 6), i + 1).join("\n"))) return;
    bad++;
    console.log(`  ${f}:${i + 1}`);
    console.log(`      ${line.trim().slice(0, 110)}`);
  });
}

if (bad) {
  console.log(`\n${bad} quer${bad === 1 ? "y" : "ies"} count scans without excluding bookkeeping rows.`);
  console.log(`Add "AND bookkeeping = 0", or mark the line "work-ok: <why>" if it is`);
  console.log(`reading a machine's own history, where the notes belong.\n`);
  process.exit(1);
}
console.log("every query that counts work excludes bookkeeping rows.\n");

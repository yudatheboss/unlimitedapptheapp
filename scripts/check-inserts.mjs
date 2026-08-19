/**
 * Does every INSERT list as many values as it lists columns?
 *
 * On 19 Aug 2026 `createEmployeeAction` shipped with thirteen columns and twelve
 * placeholders. Postgres refused it with "INSERT has more target columns than
 * expressions", so adding a team member was impossible — and the page reported
 * that as "Name, username and password are required", so it read as a form
 * validation quibble rather than a broken write. It went unnoticed for as long
 * as nobody needed to hire.
 *
 * TypeScript cannot catch this: the SQL is a string and the values are an array.
 * Nothing checks the two against each other until the database does, at which
 * point it is in front of whoever was trying to do their job.
 *
 * Literal values are fine and common — `accepted` is often just `1` — so this
 * counts value EXPRESSIONS, not question marks. Statements built with `${...}`
 * are skipped: their shape is not knowable without running them.
 *
 *   node scripts/check-inserts.mjs
 */
import fs from 'fs';
import path from 'path';

function splitTop(s) {
  const out = [];
  let depth = 0, cur = '', quote = null;
  for (const ch of s) {
    if (quote) { cur += ch; if (ch === quote) quote = null; continue; }
    if (ch === "'" || ch === '"') { quote = ch; cur += ch; continue; }
    if (ch === '(') depth++;
    else if (ch === ')') depth--;
    if (ch === ',' && depth === 0) { out.push(cur.trim()); cur = ''; }
    else cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out.filter(Boolean);
}

function walk(dir, hits = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, hits);
    else if (/\.tsx?$/.test(e.name)) hits.push(p);
  }
  return hits;
}

const problems = [];
let checked = 0;

for (const file of walk('src')) {
  const src = fs.readFileSync(file, 'utf8');
  const re = /INSERT INTO\s+(\w+)\s*\(([^)]*)\)\s*VALUES\s*\(/gis;
  let m;
  while ((m = re.exec(src))) {
    const table = m[1], colsRaw = m[2];
    let i = re.lastIndex, depth = 1;
    const start = i;
    while (i < src.length && depth) {
      if (src[i] === '(') depth++;
      else if (src[i] === ')') depth--;
      i++;
    }
    const valsRaw = src.slice(start, i - 1);
    if (colsRaw.includes('${') || valsRaw.includes('${')) continue;
    const cols = splitTop(colsRaw.replace(/\n/g, ' '));
    const vals = splitTop(valsRaw.replace(/\n/g, ' '));
    checked++;
    if (cols.length !== vals.length) {
      const line = src.slice(0, m.index).split('\n').length;
      problems.push({ file, line, table, cols: cols.length, vals: vals.length });
    }
  }
}

if (!problems.length) {
  console.log(`  inserts: ${checked} checked, all balanced`);
  process.exit(0);
}

console.error('\nINSERT column/value mismatch — this fails at runtime, not at build:\n');
for (const p of problems) {
  console.error(`  ${p.file}:${p.line}  INTO ${p.table}: ${p.cols} columns, ${p.vals} values`);
}
console.error(`\n${problems.length} broken INSERT${problems.length === 1 ? '' : 's'}. Not shipping.\n`);
process.exit(1);

#!/usr/bin/env node
/**
 * Pull the whole database down to this Mac.
 *
 * The nightly Vercel backup writes into Supabase Storage — the same account the
 * database lives in. That covers "someone deleted a row"; it does not cover
 * "the Supabase project is gone". This is the independent copy: it runs from
 * here, talks straight to Postgres, and writes a plain JSON file to a folder
 * you control.
 *
 *   node scripts/backup-local.js                  → ~/UnlimitedAppBackups
 *   node scripts/backup-local.js /Volumes/Drive   → anywhere you like
 *
 * Keeps the newest KEEP files and deletes older ones.
 */
const fs = require("fs");
const path = require("path");
const os = require("os");

const KEEP = 60;

// Every table that holds business truth. Must match api/backup/route.ts.
// Discovered from the database, minus the transient ones — so a table added
// later is backed up without anyone remembering to edit this file.
const SKIP = new Set(["sessions", "password_resets"]);

function loadEnv() {
  const file = path.join(__dirname, "..", ".env.local");
  if (!fs.existsSync(file)) throw new Error("No .env.local next to the project — cannot reach the database.");
  const m = fs.readFileSync(file, "utf8").match(/^DATABASE_URL=(.*)$/m);
  if (!m) throw new Error("DATABASE_URL is not in .env.local");
  return m[1].trim().replace(/^["']|["']$/g, "");
}

async function main() {
  const dir = process.argv[2] || path.join(os.homedir(), "UnlimitedAppBackups");
  fs.mkdirSync(dir, { recursive: true });

  const postgres = require(path.join(__dirname, "..", "node_modules", "postgres"));
  const sql = postgres(loadEnv(), { prepare: false, max: 1 });

  const found = await sql.unsafe(
    "SELECT tablename AS name FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename"
  );
  const TABLES = found.map((r) => r.name).filter((n) => !SKIP.has(n));

  const tables = {};
  let rows = 0;
  for (const t of TABLES) {
    try {
      tables[t] = await sql.unsafe(`SELECT * FROM ${t}`);
      rows += tables[t].length;
    } catch (e) {
      // A table that doesn't exist yet is worth saying out loud, not skipping quietly.
      console.warn(`  ! could not read ${t}: ${e.message.split("\n")[0]}`);
      tables[t] = [];
    }
  }

  const now = new Date();
  const stamp = now.toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const file = path.join(dir, `unlimitedapp-${stamp}.json`);
  fs.writeFileSync(file, JSON.stringify({ takenAt: now.toISOString(), rowCount: rows, tables }, null, 1));

  const size = (fs.statSync(file).size / 1024).toFixed(1);
  console.log(`Saved ${rows} rows across ${TABLES.length} tables → ${file} (${size} KB)`);
  for (const [t, r] of Object.entries(tables)) {
    if (r.length) console.log(`    ${t}: ${r.length}`);
  }

  // Prune, keeping the newest KEEP.
  const old = fs
    .readdirSync(dir)
    .filter((f) => f.startsWith("unlimitedapp-") && f.endsWith(".json"))
    .sort()
    .reverse()
    .slice(KEEP);
  for (const f of old) fs.unlinkSync(path.join(dir, f));
  if (old.length) console.log(`Removed ${old.length} older backup(s), keeping the newest ${KEEP}.`);

  await sql.end();
}

main().catch((e) => {
  console.error("Backup FAILED:", e.message);
  process.exit(1);
});

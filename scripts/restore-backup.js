#!/usr/bin/env node
/**
 * Restore the database from a backup JSON file produced by /api/backup.
 *
 *   node scripts/restore-backup.js <backup-file.json>
 *
 * Reads DATABASE_URL from .env.local (or the environment). REPLACES the
 * current contents of every table with what's in the backup — it asks for
 * confirmation first. Download backup files from Supabase Dashboard →
 * Storage → backups, or with scripts/download-backup.js.
 */

const fs = require("fs");
const path = require("path");
const readline = require("readline");

function loadEnv() {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  const envPath = path.join(__dirname, "..", ".env.local");
  const m = fs.readFileSync(envPath, "utf8").match(/^DATABASE_URL=(.+)$/m);
  if (!m) throw new Error("DATABASE_URL not found in environment or .env.local");
  return m[1].trim();
}

// Insert order respects foreign keys.
const TABLE_ORDER = [
  "employees", "catalog", "catalog_prices", "sources", "trash_reasons", "buyers",
  "units", "scans", "returns", "bulk_moves", "expenses", "print_runs", "settings",
];
// Tables with a serial `id` whose sequence must be bumped after explicit-id inserts.
const SERIAL_TABLES = ["employees", "sources", "trash_reasons", "buyers", "scans", "returns", "bulk_moves", "expenses", "print_runs"];

async function main() {
  const file = process.argv[2];
  if (!file) {
    console.error("Usage: node scripts/restore-backup.js <backup-file.json>");
    process.exit(1);
  }
  const backup = JSON.parse(fs.readFileSync(file, "utf8"));
  if (!backup.tables) throw new Error("Not a valid backup file (no .tables)");

  console.log(`Backup taken at: ${backup.takenAt}`);
  for (const t of TABLE_ORDER) {
    const rows = backup.tables[t];
    console.log(`  ${t}: ${rows === undefined ? "not in this backup" : rows.length + " rows"}`);
  }
  const absent = TABLE_ORDER.filter((t) => backup.tables[t] === undefined);
  if (absent.length) {
    console.log(`\nNote: this backup predates ${absent.join(", ")} — those tables will end up empty.`);
  }
  console.log("\nThis will REPLACE everything currently in the database.");
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const answer = await new Promise((res) => rl.question('Type "restore" to continue: ', res));
  rl.close();
  if (answer.trim() !== "restore") {
    console.log("Aborted — nothing was changed.");
    process.exit(0);
  }

  const postgres = require("postgres");
  const sql = postgres(loadEnv(), { prepare: false, max: 1 });

  await sql.begin(async (tx) => {
    // Clear in reverse dependency order.
    await tx.unsafe("DELETE FROM sessions");
    for (const t of [...TABLE_ORDER].reverse()) {
      await tx.unsafe(`DELETE FROM ${t}`);
    }
    // Insert in dependency order.
    for (const t of TABLE_ORDER) {
      const rows = backup.tables[t] ?? [];
      for (const row of rows) {
        const cols = Object.keys(row);
        const placeholders = cols.map((_, i) => `$${i + 1}`).join(", ");
        await tx.unsafe(
          `INSERT INTO ${t} (${cols.join(", ")}) VALUES (${placeholders})`,
          cols.map((c) => row[c])
        );
      }
      console.log(`restored ${t}: ${rows.length} rows`);
    }
    // Fix id sequences so future inserts don't collide.
    for (const t of SERIAL_TABLES) {
      await tx.unsafe(
        `SELECT setval(pg_get_serial_sequence('${t}', 'id'), GREATEST(COALESCE((SELECT MAX(id) FROM ${t}), 0), 1))`
      );
    }
  });

  console.log("\nRestore complete. Everyone must log in again (sessions were cleared).");
  await sql.end();
}

main().catch((e) => {
  console.error("Restore failed — database unchanged (transaction rolled back).");
  console.error(e.message);
  process.exit(1);
});

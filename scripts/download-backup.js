#!/usr/bin/env node
/**
 * List or download backups from the private Supabase Storage bucket.
 *
 *   node scripts/download-backup.js               -> list available backups
 *   node scripts/download-backup.js <filename>    -> download it to ./<filename>
 *
 * Reads SUPABASE_URL and SUPABASE_SECRET_KEY from .env.local (or the environment).
 */

const fs = require("fs");
const path = require("path");

function env(name) {
  if (process.env[name]) return process.env[name];
  const envPath = path.join(__dirname, "..", ".env.local");
  const m = fs.readFileSync(envPath, "utf8").match(new RegExp(`^${name}=(.+)$`, "m"));
  if (!m) throw new Error(`${name} not found in environment or .env.local`);
  return m[1].trim();
}

async function main() {
  const url = env("SUPABASE_URL");
  const key = env("SUPABASE_SECRET_KEY");
  const headers = { Authorization: `Bearer ${key}`, apikey: key };
  const file = process.argv[2];

  if (!file) {
    const res = await fetch(`${url}/storage/v1/object/list/backups`, {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify({ prefix: "", limit: 100, sortBy: { column: "name", order: "desc" } }),
    });
    const items = await res.json();
    if (!Array.isArray(items)) throw new Error(JSON.stringify(items));
    console.log("Available backups (newest first):");
    for (const i of items) console.log(`  ${i.name}  (${((i.metadata?.size ?? 0) / 1024).toFixed(1)} KB)`);
    console.log("\nDownload one with: node scripts/download-backup.js <filename>");
    return;
  }

  const res = await fetch(`${url}/storage/v1/object/backups/${file}`, { headers });
  if (!res.ok) throw new Error(`Download failed: ${res.status} ${await res.text()}`);
  fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
  console.log(`Saved ./${file}`);
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});

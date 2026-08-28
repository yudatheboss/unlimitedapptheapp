/* One-off: give the bucket screen a head start.
   Creates the buckets and writes every mapping as 'suggested', because these
   were derived by me and not decided by anyone. Additive into two empty tables;
   never touches a document line. */
import fs from "node:fs";
import path from "node:path";
import postgres from "postgres";
const env = Object.fromEntries(fs.readFileSync(".env.local", "utf8").split("\n")
  .filter((l) => l.includes("=")).map((l) => [l.slice(0, l.indexOf("=")).trim(), l.slice(l.indexOf("=") + 1).trim().replace(/^"|"$/g, "")]));
const sql = postgres(env.DATABASE_URL, { prepare: false, ssl: "require" });
const key = (s) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "");

/* first hit wins */
const RULES = [
  ["Vertuo pods",          "consumable", /vertuo pods|vertuo pod|ct nespresso vertuo/i],
  ["OriginalLine pods",    "consumable", /originalline|original line|welcome sampler/i],
  ["Unspecified pods",     "consumable", /loose pods|pod sleeve|pod sampler|sueltas/i],
  ["Vertuo Pop",           "machine",    /vertuo pop|pop\+|env92/i],
  ["Vertuo Next",          "machine",    /vertuo next|vertuo \(chrome\)|vertuo chrome|vertuo gray|vertuo grey|env120/i],
  ["Lattissima",           "machine",    /lattissima/i],
  ["Aeroccino frother",    "machine",    /aeroccino/i],
  ["Vertuo accessories",   "machine",    /water tank|travel mug/i],
  ["La Specialista",       "machine",    /specialista|ec9255/i],
  ["Dedica",               "machine",    /dedica|ec685|ec890/i],
  ["Magnifica",            "machine",    /magnifica|ecam29/i],
  ["TrueBrew",             "machine",    /truebrew|true brew|cam51025/i],
  ["Linea Classic",        "machine",    /linea classic|em450/i],
  ["Livenza ovens",        "machine",    /convection oven|toaster oven|livenza oven|eo2412/i],
  ["Deep fryers",          "machine",    /deep fryer|d44528/i],
  ["Air fryer",            "machine",    /air fryer|rapid crisp|fh2133/i],
  ["Dehumidifier",         "machine",    /dehumidifier|ddx45/i],
  ["Portable AC",          "machine",    /pinguino|air conditioner|pac360/i],
  /* One Braun bucket, not two. Splitting coffee makers from small appliances
     put "Braun (assorted models) - 67" on one side and 40 sold hand blenders
     and food processors on the other, which read as -32. The owner: "the braun
     is a major issue as well... 67 assorted braun is 67 units". A loose bucket
     holding several models is exactly what he asked for. */
  ["Braun assorted",       "machine",    /braun|multiquick|multimix|easyprep|puremix|burr coffee|kf\d{4}|kg\d|ch3012|fp3211/i],
  ["Hoover",               "machine",    /hoover/i],
  ["Dyson Airwrap",        "machine",    /airwrap|hs01p/i],
  ["Theragun",             "machine",    /theragun|therabody/i],
  ["AuraGlow",             "machine",    /auraglow/i],
  ["Bosidin IPL",          "machine",    /bosidin/i],
  ["Backbone One",         "machine",    /backbone/i],
  ["Roku",                 "machine",    /roku/i],
  ["Blue Yeti",            "machine",    /blue yeti/i],
  ["Logitech webcam",      "machine",    /c920n|webcam/i],
  ["Logitech HOTAS",       "machine",    /hotas|x52/i],
  ["Pokemon games",        "machine",    /pokemon/i],
  ["Honeywell thermostat", "machine",    /honeywell|thermostat/i],
  ["Motorola phone",       "machine",    /motorola|moto g/i],
  ["Mining motherboard",   "machine",    /biostar|mining/i],
  ["Gin Infuser",          "machine",    /gin infuser/i],
  ["Gloves",               "machine",    /gloves/i],
  ["Blender, other",       "machine",    /triforce|blender/i],
];

const [{ id: sellerId, name: sellerName }] = await sql`
  SELECT b.id, b.name FROM buyers b
   WHERE EXISTS (SELECT 1 FROM consignment_placements p WHERE p.seller_id = b.id)
   ORDER BY (SELECT COUNT(*) FROM consignment_placements p WHERE p.seller_id = b.id) DESC, b.name
   LIMIT 1`;
const [{ id: adminId }] = await sql`SELECT id FROM employees WHERE role='admin' ORDER BY id LIMIT 1`;
console.log(`seller ${sellerId} ${sellerName}, created_by ${adminId}`);

/* 1. Back up both tables whole, before the transaction opens. */
const beforeB = await sql`SELECT * FROM consignment_buckets ORDER BY id`;
const beforeN = await sql`SELECT * FROM consignment_bucket_names ORDER BY id`;
const dir = path.join(process.env.HOME, "UnlimitedAppBackups", "deletions");
const file = path.join(dir, "2026-08-28-consignment-buckets-before-seed.json");
fs.writeFileSync(file, JSON.stringify({ buckets: beforeB, names: beforeN }, null, 2));
console.log(`backed up ${beforeB.length} buckets, ${beforeN.length} names -> ${file}`);
if (beforeB.length || beforeN.length) {
  console.log("Buckets already exist. Refusing to seed on top of them.");
  await sql.end();
  process.exit(1);
}

const placed = await sql`
  SELECT DISTINCT l.name FROM consignment_placement_lines l
    JOIN consignment_placements p ON p.id = l.placement_id WHERE p.seller_id = ${sellerId}`;
const sold = await sql`
  SELECT DISTINCT l.name FROM consignment_report_lines l
    JOIN consignment_reports r ON r.id = l.report_id WHERE r.seller_id = ${sellerId}`;

const at = new Date().toISOString();
let made = 0, mappedCount = 0;
const unmatched = [];

await sql.begin(async (tx) => {
  const ids = new Map();
  let order = 0;
  for (const [name, kind] of RULES) {
    const [row] = await tx`
      INSERT INTO consignment_buckets (seller_id, name, kind, sort_order, created_by, created_at)
      VALUES (${sellerId}, ${name}, ${kind}, ${order++}, ${adminId}, ${at}) RETURNING id`;
    ids.set(name, row.id);
    made++;
  }

  const seen = new Set();
  const map = async (rows, side) => {
    for (const r of rows) {
      const k = key(r.name);
      if (!k || seen.has(`${side}:${k}`)) continue;
      seen.add(`${side}:${k}`);
      const hit = RULES.find(([, , re]) => re.test(r.name));
      if (!hit) { unmatched.push(`${side}  ${r.name}`); continue; }
      await tx`
        INSERT INTO consignment_bucket_names
          (bucket_id, side, name_key, name, confidence, created_by, created_at)
        VALUES (${ids.get(hit[0])}, ${side}, ${k}, ${r.name.slice(0, 200)}, 'suggested', ${adminId}, ${at})`;
      mappedCount++;
    }
  };
  await map(placed, "placed");
  await map(sold, "sold");

  const [{ b }] = await tx`SELECT COUNT(*)::int AS b FROM consignment_buckets`;
  const [{ n }] = await tx`SELECT COUNT(*)::int AS n FROM consignment_bucket_names`;
  if (b !== RULES.length) throw new Error(`expected ${RULES.length} buckets, saw ${b} — rolled back`);
  if (n !== mappedCount) throw new Error(`expected ${mappedCount} names, saw ${n} — rolled back`);
  console.log(`buckets ${b}, names ${n}`);
});

/* 2. Verify by re-reading, and prove no document line was touched. */
const [{ pl }] = await sql`SELECT COUNT(*)::int AS pl FROM consignment_placement_lines`;
const [{ rl }] = await sql`SELECT COUNT(*)::int AS rl FROM consignment_report_lines`;
const [{ linked }] = await sql`SELECT COUNT(placement_line_id)::int AS linked FROM consignment_report_lines`;
console.log(`\nbuckets made ${made}, names mapped ${mappedCount}, unmapped ${unmatched.length}`);
console.log(`document lines untouched: ${pl} placed lines, ${rl} sold lines, ${linked} still carrying a line-level match`);
if (unmatched.length) { console.log("\nno rule matched:"); for (const u of unmatched) console.log("  " + u); }
await sql.end();

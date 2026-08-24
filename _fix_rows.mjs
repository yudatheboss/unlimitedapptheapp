/**
 * Backfill the 15 stuck auction rows.
 *
 * Backs up EVERY auction_listings row to a named file BEFORE the transaction,
 * then, inside one transaction with a count check:
 *   - a sold auction whose eBay order has shipped  -> status 'shipped', + shipped_at, tracking
 *   - a sold auction whose order has not shipped   -> left alone, still reserved
 *   - sold_price / current_price filled in from the order total where eBay gives one
 *
 * Pass --apply to write. Without it, it reports and writes nothing.
 */
import fs from "fs";
import os from "os";
import path from "path";
import postgres from "postgres";

const APPLY = process.argv.includes("--apply");
const env = Object.fromEntries(
  fs.readFileSync(".env.local", "utf8").split("\n")
    .filter(l => l.trim() && !l.trim().startsWith("#"))
    .map(l => { const i = l.indexOf("="); return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^["']|["']$/g, "")]; })
);
const sql = postgres(env.DATABASE_URL, { ssl: "require", max: 3 });

// ---------------------------------------------------------------- eBay ----
const SCOPES = [
  "https://api.ebay.com/oauth/api_scope/sell.inventory",
  "https://api.ebay.com/oauth/api_scope/sell.account",
  "https://api.ebay.com/oauth/api_scope/sell.marketing",
].join(" ");

const tr = await (await fetch("https://api.ebay.com/identity/v1/oauth2/token", {
  method: "POST",
  headers: {
    "Content-Type": "application/x-www-form-urlencoded",
    Authorization: "Basic " + Buffer.from(`${env.EBAY_CLIENT_ID}:${env.EBAY_CLIENT_SECRET}`).toString("base64"),
  },
  body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: env.EBAY_REFRESH_TOKEN, scope: SCOPES }),
})).json();
if (!tr.access_token) { console.error("token failed"); process.exit(1); }

const pages = [];
for (let PAGE = 1; PAGE <= 20; PAGE++) {
const xml = await (await fetch("https://api.ebay.com/ws/api.dll", {
  method: "POST",
  headers: {
    "X-EBAY-API-CALL-NAME": "GetOrders", "X-EBAY-API-SITEID": "0",
    "X-EBAY-API-COMPATIBILITY-LEVEL": "1193", "X-EBAY-API-IAF-TOKEN": tr.access_token,
    "Content-Type": "text/xml",
  },
  body: `<?xml version="1.0" encoding="utf-8"?><GetOrdersRequest xmlns="urn:ebay:apis:eBLBaseComponents">` +
    `<ErrorLanguage>en_US</ErrorLanguage><WarningLevel>High</WarningLevel>` +
    `<CreateTimeFrom>${new Date(Date.now() - 45 * 86400000).toISOString()}</CreateTimeFrom>` +
    `<CreateTimeTo>${new Date().toISOString()}</CreateTimeTo>` +
    `<OrderRole>Seller</OrderRole><DetailLevel>ReturnAll</DetailLevel>` +
    `<Pagination><EntriesPerPage>100</EntriesPerPage><PageNumber>${PAGE}</PageNumber></Pagination></GetOrdersRequest>`,
})).text();

pages.push(...xml.split("<Order>").slice(1));
if ((xml.match(/<HasMoreOrders>([^<]+)</) ?? [])[1] !== "true") break;
}

const one = (s, t) => (s.match(new RegExp(`<${t}(?:\\s[^>]*)?>([^<]*)</${t}>`)) ?? [])[1] ?? "";
const orders = [];
for (const blk of pages) {
  const o = blk.split("</Order>")[0];
  const id = one(o, "OrderID");
  if (!id) continue;
  orders.push({
    orderId: id,
    createdAt: one(o, "CreatedTime"),
    shippedTime: one(o, "ShippedTime"),
    tracking: one(o, "ShipmentTrackingNumber"),
    total: Number(one(o, "AmountPaid") || one(o, "Total") || 0) || null,
    itemIds: [...o.matchAll(/<ItemID>([^<]+)<\/ItemID>/g)].map(m => m[1]),
  });
}
console.log(`eBay: ${orders.length} orders read\n`);

// ---------------------------------------------------------------- backup ----
const all = await sql`SELECT * FROM auction_listings ORDER BY id`;
const dir = path.join(os.homedir(), "UnlimitedAppBackups", "deletions");
fs.mkdirSync(dir, { recursive: true });
const file = path.join(dir, "2026-08-24-auction-listings-before-shipped-backfill.json");
fs.writeFileSync(file, JSON.stringify(all, null, 1));
console.log(`backup: ${all.length} rows -> ${file}\n`);

// ---------------------------------------------------------------- plan ----
const sold = all.filter(r => r.status === "sold");
const match = (itemId, startedAt) =>
  orders.filter(o => o.itemIds.includes(itemId) && (!startedAt || !o.createdAt || o.createdAt >= startedAt))
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0];

const plan = [];
for (const r of sold) {
  const o = match(r.ebay_item_id, r.started_at);
  plan.push({
    id: r.id, model: r.model_number, serial: r.serial,
    order: o?.orderId ?? "(none)",
    shipped: o?.shippedTime ? o.shippedTime.slice(0, 10) : "",
    tracking: o?.tracking ?? "",
    price: o?.total ?? null,
    action: !o ? "no order" : o.shippedTime ? "-> shipped" : "stays reserved",
  });
}
console.table(plan);
const toShip = plan.filter(p => p.action === "-> shipped");
const stay = plan.filter(p => p.action === "stays reserved");
console.log(`\n${toShip.length} to mark shipped · ${stay.length} stay reserved · ${plan.length - toShip.length - stay.length} with no order`);

if (!APPLY) { console.log("\nDRY RUN — nothing written. Re-run with --apply\n"); await sql.end(); process.exit(0); }

// ---------------------------------------------------------------- write ----
await sql.begin(async (tx) => {
  let shipped = 0, priced = 0;
  for (const p of plan) {
    if (p.action === "-> shipped") {
      const r = await tx`UPDATE auction_listings
                            SET status='shipped', shipped_at=${p.shipped}, tracking_number=${p.tracking || null}
                          WHERE id=${p.id} AND status='sold'`;
      shipped += r.count;
    }
    if (p.price != null) {
      const r = await tx`UPDATE auction_listings
                            SET sold_price=COALESCE(sold_price,${p.price}),
                                current_price=COALESCE(current_price,${p.price})
                          WHERE id=${p.id}`;
      priced += r.count;
    }
  }
  if (shipped !== toShip.length) {
    throw new Error(`expected to ship ${toShip.length} rows, changed ${shipped} — rolling back`);
  }
  console.log(`\nin transaction: ${shipped} marked shipped, ${priced} given a price`);
});

// ---------------------------------------------------------------- verify ----
const after = await sql`SELECT * FROM auction_listings ORDER BY id`;
const before = new Map(all.map(r => [r.id, r]));
const FIELDS = ["serial", "model_number", "ebay_item_id", "relisted_from", "started_at",
                "ends_at", "bid_count", "ended_at", "created_at", "slot_id"];
let drift = 0;
for (const r of after) {
  const b = before.get(r.id);
  if (!b) { console.log(`NEW ROW ${r.id}`); drift++; continue; }
  for (const f of FIELDS) {
    if (String(b[f] ?? "") !== String(r[f] ?? "")) {
      console.log(`DRIFT id=${r.id} ${f}: ${b[f]} -> ${r[f]}`); drift++;
    }
  }
}
console.log(`\nrows: ${all.length} before, ${after.length} after`);
console.log(`untouched fields changed: ${drift}  ${drift === 0 ? "(byte-identical, as intended)" : "<-- INVESTIGATE"}`);
const counts = await sql`SELECT status, COUNT(*) AS n FROM auction_listings GROUP BY status ORDER BY n DESC`;
console.table(counts);
const held = await sql`SELECT COUNT(*) AS n FROM auction_listings a JOIN units u ON u.serial=a.serial
                        WHERE a.status IN ('live','sold')`;
console.log(`machines still held (live + sold): ${held[0].n}`);
await sql.end();

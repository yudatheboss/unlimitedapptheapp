/**
 * Consignment scaffold, exercised end to end against the LOCAL SQLITE SANDBOX.
 *
 * Never point this at production: it writes placements, reports and wires. It
 * refuses to run when DATABASE_URL is set, for that reason.
 *
 *   node --experimental-strip-types scripts/consignment-smoke.mts
 *
 * What it proves, which reading the SQL cannot:
 *   - the split arithmetic, on a 50/50 lot and on a brokered 25/25 one
 *   - remaining is placed minus sold, with unmatched lines not reducing it
 *   - a wire allocates onto sold-and-owed and leaves the rest unallocated
 *   - `units` and `bulk_moves` are byte-identical afterwards
 */

import { db, nowIso } from "../src/lib/db.ts";
import {
  consignmentTally,
  existingConsignmentMoves,
  figuresByProvider,
  filesFor,
  getPlacement as getPlacementRow,
  importedLotFor,
  insertFile,
  insertPlacement,
  insertReport,
  insertIncomingWire,
  linesFromBulkMoveGroup,
  openLinesForSeller,
  placementLines,
  owedOnReports,
  recognizeOurSheet,
} from "../src/lib/consignment.ts";
import { allocateFifo } from "../src/lib/consignment-match.ts";
import {
  isPodCategory,
  linkLines,
  saveLink,
  settlementBySku,
} from "../src/lib/consignment-skus.ts";
import {
  attribute, dealBook, dealCosts, dealSlices, dealSteps, ledger, ownersFor, providerBook, replaceOwners,
} from "../src/lib/consignment-owners.ts";
import {
  apportionRefunds, distributePool, poolForPlacement, poolOf, splitLine,
} from "../src/lib/consignment-math.ts";

if (process.env.DATABASE_URL) {
  console.error("REFUSING: DATABASE_URL is set. This writes rows; sandbox only.");
  process.exit(1);
}

let failures = 0;
function check(label: string, got: unknown, want: unknown) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failures++;
  console.log(`  ${ok ? "ok  " : "FAIL"}  ${label}: got ${JSON.stringify(got)}${ok ? "" : `, want ${JSON.stringify(want)}`}`);
}

const conn = await db();

/**
 * Sweep up after any run that did not finish.
 *
 * **A crashed run leaves its fixtures behind, and the next run's baseline then
 * quietly absorbs them** — which is how six placements, two providers and a
 * seller sat in the sandbox while every run kept reporting the warehouse was
 * exactly as it found it. The end-of-run assertion catches a leak; it cannot
 * catch one that happened before it existed, and a crash never reaches it.
 *
 * So the sweep runs first, keyed on the fixture names rather than on any ids a
 * previous run would have had to survive to record. It is safe because nothing
 * real is ever called `Smoke…`, and it is idempotent.
 */
async function sweepLeftovers(): Promise<string[]> {
  const swept: string[] = [];
  const sellers = await conn.all<{ id: number }>("SELECT id FROM buyers WHERE name LIKE 'Smoke%'");
  const sources = await conn.all<{ id: number }>("SELECT id FROM sources WHERE name LIKE 'Smoke%'");
  const provs = await conn.all<{ id: number }>(
    "SELECT id FROM consignment_providers WHERE name LIKE 'Smoke%'"
  );
  const deals = await conn.all<{ id: number }>(
    `SELECT id FROM consignment_placements
      WHERE seller_id IN (SELECT id FROM buyers WHERE name LIKE 'Smoke%')
         OR provider_id IN (SELECT id FROM consignment_providers WHERE name LIKE 'Smoke%')`
  );
  if (!sellers.length && !sources.length && !provs.length && !deals.length) return swept;

  await conn.tx(async (t) => {
    for (const d of deals) {
      const id = Number(d.id);
      await t.run(
        `DELETE FROM consignment_line_sku WHERE side = 'placed' AND line_id IN
           (SELECT id FROM consignment_placement_lines WHERE placement_id = ?)`, [id]
      );
      await t.run("DELETE FROM consignment_wire_allocations WHERE placement_id = ?", [id]);
      /* Refund lines carry no placement, so they are swept by their marker.
         A row left behind would be absorbed into the next run's baseline and
         quietly change what "before" means — the exact leak LESSONS.md records. */
      await t.run("DELETE FROM consignment_refund_lines WHERE note = 'smoke'");
      await t.run("DELETE FROM consignment_line_sku WHERE side = 'placed' AND line_id IN (SELECT id FROM consignment_placement_lines WHERE name = 'Smoke returned')");
      await t.run("DELETE FROM consignment_placement_lines WHERE name = 'Smoke returned'");
      await t.run(
        `DELETE FROM consignment_report_lines WHERE placement_line_id IN
           (SELECT id FROM consignment_placement_lines WHERE placement_id = ?)`, [id]
      );
      await t.run("DELETE FROM consignment_placement_owners WHERE placement_id = ?", [id]);
      await t.run("UPDATE consignment_report_lines SET placement_id = NULL WHERE placement_id = ?", [id]);
      await t.run(
        `DELETE FROM consignment_deal_owners WHERE deal_id IN
           (SELECT deal_id FROM consignment_placements WHERE id = ?)`, [id]
      );
      await t.run(
        `UPDATE consignment_report_lines SET deal_id = NULL WHERE deal_id IN
           (SELECT deal_id FROM consignment_placements WHERE id = ?)`, [id]
      );
    }
    for (const b of sellers) {
      const id = Number(b.id);
      await t.run(
        `DELETE FROM consignment_line_sku WHERE side = 'sold' AND line_id IN
           (SELECT rl.id FROM consignment_report_lines rl
              JOIN consignment_reports r ON r.id = rl.report_id WHERE r.seller_id = ?)`, [id]
      );
      await t.run(
        `DELETE FROM consignment_wire_allocations WHERE wire_id IN
           (SELECT id FROM consignment_wires WHERE seller_id = ?)`, [id]
      );
      await t.run(
        `DELETE FROM consignment_wire_allocations WHERE report_id IN
           (SELECT id FROM consignment_reports WHERE seller_id = ?)`, [id]
      );
      await t.run("DELETE FROM consignment_wires WHERE seller_id = ?", [id]);
      await t.run(
        `DELETE FROM consignment_report_lines WHERE report_id IN
           (SELECT id FROM consignment_reports WHERE seller_id = ?)`, [id]
      );
      await t.run(
        `DELETE FROM consignment_files WHERE report_id IN
           (SELECT id FROM consignment_reports WHERE seller_id = ?)`, [id]
      );
      await t.run("DELETE FROM consignment_reports WHERE seller_id = ?", [id]);
      await t.run(
        `DELETE FROM invoice_files WHERE bulk_move_id IN
           (SELECT id FROM bulk_moves WHERE buyer_id = ?)`, [id]
      );
      await t.run("DELETE FROM bulk_moves WHERE buyer_id = ?", [id]);
    }
    for (const pr of provs) {
      await t.run("DELETE FROM consignment_wires WHERE provider_id = ?", [Number(pr.id)]);
      await t.run("DELETE FROM consignment_placement_owners WHERE provider_id = ?", [Number(pr.id)]);
      await t.run("UPDATE consignment_placement_lines SET provider_id = NULL WHERE provider_id = ?", [Number(pr.id)]);
    }
    const dealIds = new Set<number>();
    for (const d of deals) {
      const owner = await t.get<{ deal_id: number | null }>(
        "SELECT deal_id FROM consignment_placements WHERE id = ?", [Number(d.id)]
      );
      if (owner?.deal_id != null) dealIds.add(Number(owner.deal_id));
      await t.run("DELETE FROM consignment_files WHERE placement_id = ?", [Number(d.id)]);
      await t.run("DELETE FROM consignment_placement_lines WHERE placement_id = ?", [Number(d.id)]);
      await t.run("DELETE FROM consignment_placements WHERE id = ?", [Number(d.id)]);
    }
    for (const dealId of dealIds) {
      await t.run("DELETE FROM consignment_deal_owners WHERE deal_id = ?", [dealId]);
      await t.run("UPDATE consignment_report_lines SET deal_id = NULL WHERE deal_id = ?", [dealId]);
      await t.run("DELETE FROM consignment_deals WHERE id = ?", [dealId]);
    }
    for (const pr of provs) await t.run("DELETE FROM consignment_providers WHERE id = ?", [Number(pr.id)]);
    for (const src of sources) {
      await t.run("DELETE FROM scans WHERE serial IN (SELECT serial FROM units WHERE source_id = ?)", [Number(src.id)]);
      await t.run("DELETE FROM units WHERE source_id = ?", [Number(src.id)]);
      await t.run("DELETE FROM sources WHERE id = ?", [Number(src.id)]);
    }
    await t.run("DELETE FROM buyers WHERE name LIKE 'Smoke%'");
    await t.run("DELETE FROM catalog WHERE model_number LIKE 'SMOKE-%'");
  });

  if (deals.length) swept.push(`${deals.length} deals`);
  if (provs.length) swept.push(`${provs.length} providers`);
  if (sellers.length) swept.push(`${sellers.length} sellers`);
  if (sources.length) swept.push(`${sources.length} batches`);
  return swept;
}

const swept = await sweepLeftovers();
if (swept.length) {
  console.log(`swept up after an unfinished run: ${swept.join(", ")}`);
}

const fingerprint = async () => {
  const u = await conn.get<{ n: number; cleaned: number; buyer: number }>(
    `SELECT COUNT(*) AS n,
            SUM(CASE WHEN state = 'CLEANED' THEN 1 ELSE 0 END) AS cleaned,
            SUM(CASE WHEN state = 'BUYER' THEN 1 ELSE 0 END) AS buyer
       FROM units`
  );
  const b = await conn.get<{ n: number; p: number }>(
    "SELECT COUNT(*) AS n, COALESCE(SUM(sale_price),0) AS p FROM bulk_moves"
  );
  const e = await conn.get<{ n: number }>("SELECT COUNT(*) AS n FROM expenses");
  const s = await conn.get<{ n: number }>("SELECT COUNT(*) AS n FROM scans");
  return {
    units: Number(u?.n ?? 0),
    cleaned: Number(u?.cleaned ?? 0),
    buyer: Number(u?.buyer ?? 0),
    moves: Number(b?.n ?? 0),
    salePrice: Number(b?.p ?? 0),
    expenses: Number(e?.n ?? 0),
    scans: Number(s?.n ?? 0),
  };
};

// --- fixtures -------------------------------------------------------------
const stamp = Date.now();
const sellerName = `SmokeSeller ${stamp}`;
await conn.run("INSERT INTO buyers (name, created_at) VALUES (?, ?)", [sellerName, nowIso()]);
const seller = (await conn.get<{ id: number }>("SELECT id FROM buyers WHERE name = ?", [sellerName]))!;

/* Real stock and a real Clients consignment, so "nothing moved" is a claim
   about something rather than 0 === 0, and so the historical link has a lot to
   point at. */
const model = `SMOKE${stamp}`;
await conn.run("INSERT INTO catalog (model_number, item_name, avg_price) VALUES (?, ?, 0)", [model, "Smoke Machine"]);
await conn.run(
  "INSERT INTO sources (name, track, kind, created_at, warehouse_id) VALUES (?, 'main', 'existing', ?, 1)",
  [`SmokeBatch ${stamp}`, nowIso()]
);
const source = (await conn.get<{ id: number }>("SELECT id FROM sources WHERE name = ?", [`SmokeBatch ${stamp}`]))!;
for (let i = 0; i < 5; i++) {
  await conn.run(
    "INSERT INTO units (serial, model_number, source_id, state, warehouse_id, created_at) VALUES (?, ?, ?, 'CLEANED', 1, ?)",
    [`SMOKE-${stamp}-${i}`, model, source.id, nowIso()]
  );
}
/* A consignment that already left through Clients: sale_price 0, which is what
   consignment means there. The new tab must never rewrite it. */
const movedAt = "2026-07-15T12:00:00.000Z";
await conn.run(
  `INSERT INTO bulk_moves (buyer_id, model_number, quantity, sale_price, deal_kind, order_number, split_pct, performed_by, performed_at, warehouse_id)
   VALUES (?, ?, 6, 0, 'consignment', ?, 50, 1, ?, 1)`,
  [seller.id, model, `SMOKE ORDER #${stamp}`, movedAt]
);
/* And its Sale & Profit-Share Agreement, exactly as Clients stores one. */
const anchorMove = (await conn.get<{ id: number }>(
  "SELECT id FROM bulk_moves WHERE buyer_id = ? AND performed_at = ? ORDER BY id LIMIT 1",
  [seller.id, movedAt]
))!;
const sheetName = `SMOKE ORDER #${stamp}.pdf`;
await conn.run(
  `INSERT INTO invoice_files (bulk_move_id, storage_path, filename, content_type, size_bytes, uploaded_by, uploaded_at, generated)
   VALUES (?, ?, ?, 'application/pdf', 1024, 1, ?, 1)`,
  [anchorMove.id, `documents/${stamp}-smoke.pdf`, sheetName, nowIso()]
);

/* Figures are asserted as DELTAS against whatever the sandbox already held.
   Absolutes would pass once and then fail on the next run, which is how a test
   ends up being deleted rather than believed. */
const baseline = new Map(
  (await figuresByProvider(1)).map((f) => [f.provider.id, f])
);
const delta = async (providerId: number, field: "stillOut" | "soldQty" | "soldGross" | "ourShare" | "providerShare" | "paidIn" | "owedToUs" | "owedToThem") => {
  const now = (await figuresByProvider(1)).find((f) => f.provider.id === providerId);
  const was = baseline.get(providerId);
  return Number(now?.[field] ?? 0) - Number(was?.[field] ?? 0);
};

const before = await fingerprint();

const usProvider = (await conn.get<{ id: number; name: string }>(
  "SELECT id, name FROM consignment_providers WHERE is_us = 1"
))!;

const brokerName = `SmokeBroker ${stamp}`;
await conn.run("INSERT INTO consignment_providers (name, is_us, created_at) VALUES (?, 0, ?)", [brokerName, nowIso()]);
const broker = (await conn.get<{ id: number }>("SELECT id FROM consignment_providers WHERE name = ?", [brokerName]))!;

console.log("\nsplit arithmetic");
const straight = (sellerPct: number, providerPct = 0) => ({
  terms: "straight" as const, sellerSplitPct: sellerPct, providerOfRemainderPct: providerPct, platformFeePct: 0,
});
const waterfall = (feePct: number, sellerPct = 50) => ({
  terms: "waterfall" as const, sellerSplitPct: sellerPct, providerOfRemainderPct: 0, platformFeePct: feePct,
});
const plain = (gross: number, refund = 0, baseCost = 0) => ({ gross, refund, baseCost });

let s = splitLine(plain(1000), straight(50));
check("straight 50/50, provider is us", [s.sellerShare, s.ourShare, s.providerShare], [500, 500, 0]);
s = splitLine(plain(1000), straight(50, 50));
check("brokered 25/25", [s.sellerShare, s.ourShare, s.providerShare], [500, 250, 250]);
s = splitLine(plain(1000), straight(70));
check("70/30 seller heavy", [s.sellerShare, s.ourShare], [700, 300]);

/* The settlement of 13-17 Jul, stated on the document: gross 8,766 less
   refunds 2,676 is 6,090, and the supplier's half is 3,045. */
s = splitLine(plain(8766, 2676), straight(50));
check("refunds come off before the split", s.net, 6090);
check("and the supplier's half is 3,045", s.ourShare, 3045);
check("as is the seller's", s.sellerShare, 3045);

/* Waterfall, the older deals: fee off the gross, base cost back, then split. */
s = splitLine(plain(1000, 0, 400), waterfall(20));
check("waterfall fee is 20% of gross", s.platformFee, 200);
check("base cost is recovered whole", s.baseCostRecovered, 400);
check("the remainder is split", [s.sellerShare, s.ourShare], [200, 600]);
check("and ours includes the cost back", s.ourShare, 400 + 200);

/* Loose pods carry no base cost, so the line simply splits. */
s = splitLine(plain(1000, 0, 0), waterfall(20));
check("sueltas recover nothing", s.baseCostRecovered, 0);
check("and split what is left after the fee", [s.sellerShare, s.ourShare], [400, 400]);

/* A line that did not earn its cost back cannot invent the difference. */
s = splitLine(plain(100, 0, 500), waterfall(20));
check("cost recovery is capped at what came in", s.baseCostRecovered, 80);
check("nobody gets a negative share", [s.sellerShare, s.ourShare >= 0], [0, true]);
s = splitLine(plain(100, 500), straight(50));
check("refunds cannot exceed the gross", s.net, 0);

check("refunds spread by what each line sold", apportionRefunds(100, [300, 100]), [75, 25]);
check("no gross means nothing to apportion", apportionRefunds(100, [0, 0]), [0, 0]);

// --- the owners' pie ------------------------------------------------------
/* **The two deals the owner described, worked end to end.** These are the only
   check that matters on the new money model: if the arithmetic reproduces what
   he says he actually paid out, the model is right.

   His words, 3 Sep 2026: *"we bought a truck 50/50 with somebody else... he gets
   50% of everything, we get the remainder 50%, and then we divide that with the
   other guy."* And: *"I bought $15,000 of product on a $115,000 deal, so I own
   roughly 13%. VIP will get 50%, and then I get my percentage based on the
   percentage of the deal that I own."* */
console.log("\nthe owners' pie");

/* The truck. $100,000 gross, VIP takes half, two owners split what is left. */
const truck = splitLine(plain(100_000), straight(50));
check("VIP takes half the truck", truck.sellerShare, 50_000);
check("and the pool is the other half", poolOf(truck), 50_000);
/* `remainder` is NOT the pool — it is the figure the seller's cut comes out
   of. Asserted so a future edit reaching for the nearer field fails here. */
check("remainder is the pre-seller figure, not the pool", truck.remainder, 100_000);
check(
  "which the two owners halve",
  distributePool(poolOf(truck), [{ providerId: 1, pct: 50 }, { providerId: 2, pct: 50 }]),
  [{ providerId: 1, amount: 25_000 }, { providerId: 2, amount: 25_000 }]
);

/* The $115,000 buy. We funded $15,000, so 13.043478% of a $100,000 pool. */
const buy = splitLine(plain(200_000), straight(50));
const ourPct = (15_000 / 115_000) * 100;
const shares = distributePool(poolOf(buy), [
  { providerId: 1, pct: ourPct },
  { providerId: 2, pct: 100 - ourPct },
]);
check("the pool on the big buy", poolOf(buy), 100_000);
check("our slice is our share of the buy", shares[0].amount, 13_043.48);
check("and the rest is theirs", shares[1].amount, 86_956.52);
check("the slices are the pool exactly", shares[0].amount + shares[1].amount, 100_000);

/* **Every pool distributes to the penny.** Thirds of a hundred dollars round to
   33.33 three times and lose a cent; a partner owed money is entitled to
   notice. */
const thirds = distributePool(100, [
  { providerId: 1, pct: 1 }, { providerId: 2, pct: 1 }, { providerId: 3, pct: 1 },
]);
check("thirds of $100 add back to $100", thirds.reduce((a, o) => a + o.amount, 0), 100);
check("and the odd cent goes to the first", thirds.map((o) => o.amount), [33.34, 33.33, 33.33]);

/* Percentages are normalised, so a deal edited to 99 or 101 neither invents nor
   loses money. */
const off = distributePool(1000, [{ providerId: 1, pct: 60 }, { providerId: 2, pct: 60 }]);
check("a pie summing to 120 still pays out exactly the pool",
  off.reduce((a, o) => a + o.amount, 0), 1000);
check("and splits it in the stated ratio", off.map((o) => o.amount), [500, 500]);

check("no owners means nothing is distributed", distributePool(1000, []), []);
check("a zero pool pays nobody",
  distributePool(0, [{ providerId: 1, pct: 100 }]).map((o) => o.amount), [0]);

/* Freight is a per-deal switch: shared by the owners, or not. */
check("freight comes off the pool when the owners share it",
  poolForPlacement(10_000, 250, true), 9_750);
check("and does not when somebody shipped free",
  poolForPlacement(10_000, 250, false), 10_000);
check("freight bigger than the proceeds cannot make a debt",
  poolForPlacement(100, 500, true), 0);

// --- a placement, ours ----------------------------------------------------
console.log("\nplacement (ours, 50/50)");
const ourPlacement = await conn.tx((c) =>
  insertPlacement(c, {
    sellerId: seller.id,
    providerId: usProvider.id,
    placedOn: "2026-08-01",
    terms: "straight",
    platformFeePct: 0,
    orderNumber: null,
    freight: null,
    bulkMoveBuyerId: null,
    bulkMoveAt: null,
    sellerSplitPct: 50,
    providerOfRemainderPct: 0,
    note: null,
    warehouseId: 1,
    createdBy: 1,
    createdAt: nowIso(),
    lines: [
      { sku: "ECAM29084", name: "Magnifica Evo", qty: 10 },
      { sku: "EC885M", name: "Dedica", qty: 4 },
    ],
  })
);
let lines = await placementLines(ourPlacement);
check("placed qty", lines.map((l) => l.qty), [10, 4]);
check("sold before any report", lines.map((l) => Number(l.sold_qty)), [0, 0]);

// --- a brokered placement -------------------------------------------------
/* The broker's own agreement, made before the invoice that joins it. */
const brokerAgreement = await conn.tx(async (c) => {
  const made = await c.get<{ id: number }>(
    `INSERT INTO consignment_deals (name, warehouse_id, created_by, created_at)
     VALUES (?, 1, 1, ?) RETURNING id`,
    [`BROKER DEAL ${stamp}`, nowIso()]
  );
  await c.run(
    `INSERT INTO consignment_deal_owners (deal_id, provider_id, pct, created_by, created_at)
     VALUES (?, ?, 100, 1, ?)`,
    [made!.id, broker.id, nowIso()]
  );
  return made!.id;
});
const brokerPlacement = await conn.tx((c) =>
  insertPlacement(c, {
    sellerId: seller.id,
    providerId: broker.id,
    dealId: brokerAgreement,
    placedOn: "2026-08-02",
    terms: "straight",
    platformFeePct: 0,
    orderNumber: null,
    freight: 250,
    bulkMoveBuyerId: null,
    bulkMoveAt: null,
    sellerSplitPct: 50,
    providerOfRemainderPct: 50,
    note: null,
    warehouseId: 1,
    createdBy: 1,
    createdAt: nowIso(),
    lines: [{ sku: "EN124S", name: "Pixie", qty: 20 }],
  })
);

// --- the historical link --------------------------------------------------
console.log("\nhistorical import (a Clients consignment that already left)");
const offered = await existingConsignmentMoves(1);
const mine = offered.find((m) => m.buyer_id === seller.id && m.performed_at === movedAt);
check("the existing consignment is offered", Boolean(mine), true);
check("its quantity is read off bulk_moves", Number(mine!.qty), 6);
check("nobody re-keys the quantity", Number(mine!.models), 1);
check("its own sheet is found, not a new one", mine!.doc_filename, sheetName);
check("the anchor resolves the document route", Number(mine!.anchor_id), anchorMove.id);
check("its split comes across", Number(mine!.split_pct), 50);
const drawn = await linesFromBulkMoveGroup(seller.id, movedAt);
check("its lines come across", drawn.map((l) => [l.sku, Number(l.qty)]), [[model, 6]]);

/* He may download our sheet from Clients and upload it here instead. The lot
   it describes is already in the database, so the answer is which lot. */
check("our own sheet is recognised by filename", (await recognizeOurSheet(sheetName, 1))?.buyer_id, seller.id);
check("a second saved copy is recognised too", (await recognizeOurSheet(`SMOKE ORDER #${stamp} (1).pdf`, 1))?.buyer_id, seller.id);
check("a third-party manifest is not mistaken for ours", await recognizeOurSheet("vip-manifest-august.pdf", 1), null);

const historical = await conn.tx((c) =>
  insertPlacement(c, {
    sellerId: seller.id,
    providerId: usProvider.id,
    placedOn: "2026-07-15",
    terms: "straight",
    platformFeePct: 0,
    orderNumber: null,
    freight: null,
    bulkMoveBuyerId: seller.id,
    bulkMoveAt: movedAt,
    sellerSplitPct: 50,
    providerOfRemainderPct: 0,
    note: null,
    warehouseId: 1,
    createdBy: 1,
    createdAt: nowIso(),
    lines: drawn.map((l) => ({ sku: l.sku, name: l.name, qty: Number(l.qty), model_number: l.model_number })),
  })
);
check("the historical lot is placed", (await placementLines(historical)).map((l) => l.qty), [6]);
check(
  "and is not offered a second time",
  (await existingConsignmentMoves(1)).some((m) => m.buyer_id === seller.id && m.performed_at === movedAt),
  false
);
const linkedMove = await conn.get<{ sale_price: number; quantity: number }>(
  "SELECT sale_price, quantity FROM bulk_moves WHERE buyer_id = ? AND performed_at = ?",
  [seller.id, movedAt]
);
check("the linked sale still prices at 0", Number(linkedMove?.sale_price), 0);
check("the linked sale still holds its quantity", Number(linkedMove?.quantity), 6);

/* The sheet is reused where it lies. One row, read twice. */
const imported = await importedLotFor((await getPlacementRow(historical))!);
check("the placement points at the Clients sheet", imported?.doc_filename, sheetName);
check("and at the id the document route wants", Number(imported?.anchor_id), anchorMove.id);
check("no copy was made in consignment_files", (await filesFor("placement", historical)).length, 0);

/* Importing the same order twice would place the same machines twice. The
   picker hides it, and the database refuses it. */
let doubleImport = "allowed";
try {
  await conn.tx((c) =>
    insertPlacement(c, {
      sellerId: seller.id,
      providerId: usProvider.id,
      placedOn: "2026-07-15",
      terms: "straight",
      platformFeePct: 0,
      orderNumber: null,
      freight: null,
      bulkMoveBuyerId: seller.id,
      bulkMoveAt: movedAt,
      sellerSplitPct: 50,
      providerOfRemainderPct: 0,
      note: null,
      warehouseId: 1,
      createdBy: 1,
      createdAt: nowIso(),
      lines: [{ sku: model, name: "Smoke Machine", qty: 6 }],
    })
  );
} catch {
  doubleImport = "refused";
}
check("a Clients order cannot be imported twice", doubleImport, "refused");
check("and the first import is still the only one", (await placementLines(historical)).length, 1);

/* --- matching ------------------------------------------------------------
   Removed on 1 Sep 2026 along with the feature. `suggestMatch` and its three
   assertions lived here; the count is now placed minus sold and nothing is
   linked to anything. `openLinesForSeller` survives because the report writer
   still uses it to check nobody claims more sold than was ever placed. */
console.log("\nopen lines");
const open = await openLinesForSeller(seller.id, 1);
check("open lines for seller", open.length, 4);

// --- a report: 3 sold at $200, plus one unmatched line ---------------------
console.log("\nreport (3 Magnifica at $200, 1 unmatched)");
const magLine = open.find((o) => o.sku === "ECAM29084")!;
await conn.tx((c) =>
  insertReport(c, {
    sellerId: seller.id,
    periodStart: null,
    periodEnd: null,
    reportedOn: "2026-08-20",
    status: "confirmed",
    refunds: 0,
    eventIds: null,
    channel: null,
    partial: false,
    warehouseId: 1,
    createdBy: 1,
    createdAt: nowIso(),
    lines: [
      { sku: "ECAM29084", name: "Magnifica Evo", qty_sold: 3, avg_price: 200, placement_line_id: magLine.id, match_confidence: "auto" },
      { sku: "MYSTERY", name: "Mystery", qty_sold: 1, avg_price: 50, placement_line_id: null, match_confidence: null },
    ],
  })
);

lines = await placementLines(ourPlacement);
check("sold after report", lines.map((l) => Number(l.sold_qty)), [3, 0]);
check("remaining is placed minus sold", lines.map((l) => Number(l.qty) - Number(l.sold_qty)), [7, 4]);

check("our still out (14 + 6 historical - 3 sold)", await delta(usProvider.id, "stillOut"), 17);
check("our sold qty (unmatched not counted)", await delta(usProvider.id, "soldQty"), 3);
check("our sold gross 3 x 200", await delta(usProvider.id, "soldGross"), 600);
check("our share at 50/50", await delta(usProvider.id, "ourShare"), 300);
check("owed to us before any wire", await delta(usProvider.id, "owedToUs"), 300);
check(
  "we never owe ourselves",
  (await figuresByProvider(1)).find((f) => f.provider.id === usProvider.id)!.owedToThem,
  0
);

// --- the brokered lot: 4 sold at $100 -------------------------------------
console.log("\nbrokered report (4 Pixie at $100 -> 25/25)");
const pixieLine = open.find((o) => o.sku === "EN124S")!;
await conn.tx((c) =>
  insertReport(c, {
    sellerId: seller.id,
    periodStart: null,
    periodEnd: null,
    reportedOn: "2026-08-21",
    status: "confirmed",
    refunds: 0,
    eventIds: null,
    channel: null,
    partial: false,
    warehouseId: 1,
    createdBy: 1,
    createdAt: nowIso(),
    lines: [
      { sku: "EN124S", name: "Pixie", qty_sold: 4, avg_price: 100, placement_line_id: pixieLine.id, match_confidence: "auto" },
    ],
  })
);
/* The broker is created fresh each run, so absolutes are safe here. */
const brk = (await figuresByProvider(1)).find((f) => f.provider.id === broker.id)!;
check("broker still out (20 - 4)", brk.stillOut, 16);
check("broker sold gross 4 x 100", brk.soldGross, 400);
check("our quarter of the brokered lot", brk.ourShare, 100);
check("broker's quarter", brk.providerShare, 100);
check("owed to us on brokered", brk.owedToUs, 100);
check("we owe the broker", brk.owedToThem, 100);

// --- a wire settles a settlement, not a placement -------------------------
/* Their memo is a date range, and the money matches a settlement's payout. */
console.log("\nwire ($250 against settlements)");
const owed = await owedOnReports(seller.id, 1);
check("settlements are what is owed", owed.length >= 2, true);
check("owed is per settlement, oldest first", owed.map((o) => o.owed), [300, 100]);
const plan = allocateFifo(250, owed);
check("it fills the oldest settlement first", plan, [{ reportId: owed[0].report_id, amount: 250 }]);
await conn.tx((c) =>
  insertIncomingWire(c, {
    sellerId: seller.id,
    amount: 250,
    wiredOn: "2026-08-22",
    note: "payment sales august 20 to 22",
    confirmationNo: "CONF-12345",
    warehouseId: 1,
    createdBy: 1,
    createdAt: nowIso(),
    allocations: plan,
  })
);
check("our owed falls by the wire", await delta(usProvider.id, "owedToUs"), 50);
check("our paid rises by the wire", await delta(usProvider.id, "paidIn"), 250);
check(
  "the broker is untouched by a payment on our settlement",
  (await figuresByProvider(1)).find((f) => f.provider.id === broker.id)!.owedToUs,
  100
);

// --- an overpayment leaves a remainder, never a negative ------------------
console.log("\noverpayment");
const owed2 = await owedOnReports(seller.id, 1);
const plan2 = allocateFifo(1000, owed2);
const allocated2 = plan2.reduce((a, p) => a + p.amount, 0);
check("allocates only what is owed", allocated2, 150);
check("leftover stays unallocated", 1000 - allocated2, 850);

// --- the warehouse is untouched -------------------------------------------
console.log("\nnothing in the warehouse moved");
const after = await fingerprint();
check("there was stock to move in the first place", before.units > 0 && before.moves > 0, true);
check("units", after.units, before.units);
check("no unit left CLEANED", after.cleaned, before.cleaned);
/* Against the fingerprint, like every check around it. Comparing to a literal
   0 assumed a sandbox that had never sold anything to a client, so the moment
   one existed this went red and stayed red — and a check that always fails is
   one nobody reads, which is worse than not having it. What is being asserted
   is that consignment moved nothing, not that the warehouse is empty. */
check("no unit went to BUYER", after.buyer, before.buyer);
check("bulk_moves rows", after.moves, before.moves);
check("bulk_moves sale_price total", after.salePrice, before.salePrice);
check("expenses rows (a wire is not one)", after.expenses, before.expenses);
check("no scan was written", after.scans, before.scans);

// --- the recon key is a product and a quantity, never a serial ------------
/* Yehuda, 26 Aug 2026: "we place 200 Nespresso, they report 200 Nespresso
   sold. That is the match." Serials stop at the dock. These two checks are
   here so a later change cannot quietly reintroduce a serial key. */
console.log("\nrecon key (product and quantity, never a serial)");
const consTables = await conn.all<{ name: string }>(
  "SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'consignment%' ORDER BY name"
);
const serialColumns: string[] = [];
for (const t of consTables) {
  const cols = await conn.all<{ name: string }>(`PRAGMA table_info(${t.name})`);
  for (const c of cols) {
    if (/serial/i.test(c.name)) serialColumns.push(`${t.name}.${c.name}`);
  }
}
check("no consignment table keys on a serial", serialColumns, []);
check("there are consignment tables to check", consTables.length >= 8, true);

const nespresso = await conn.tx((c) =>
  insertPlacement(c, {
    sellerId: seller.id,
    providerId: usProvider.id,
    placedOn: "2026-08-03",
    terms: "straight",
    platformFeePct: 0,
    orderNumber: null,
    freight: null,
    bulkMoveBuyerId: null,
    bulkMoveAt: null,
    sellerSplitPct: 50,
    providerOfRemainderPct: 0,
    note: null,
    warehouseId: 1,
    createdBy: 1,
    createdAt: nowIso(),
    lines: [{ sku: "NESP200", name: "Nespresso Vertuo", qty: 200 }],
  })
);
const nespLine = (await placementLines(nespresso))[0];
check("200 placed as one product line", Number(nespLine.qty), 200);

/* Reported in two goes, because a seller reports a period and not a pallet.
   The product carries the count; nothing is reconciled per machine. */
for (const [qty, price] of [[120, 90], [80, 95]] as [number, number][]) {
  await conn.tx((c) =>
    insertReport(c, {
      sellerId: seller.id,
      periodStart: null,
      periodEnd: null,
      reportedOn: "2026-08-25",
      status: "confirmed",
      refunds: 0,
      eventIds: null,
      channel: null,
      partial: false,
      warehouseId: 1,
      createdBy: 1,
      createdAt: nowIso(),
      lines: [
        { sku: "NESP200", name: "Nespresso Vertuo", qty_sold: qty, avg_price: price, placement_line_id: nespLine.id, match_confidence: "auto" },
      ],
    })
  );
}
const nespAfter = (await placementLines(nespresso))[0];
check("200 reported sold across two periods", Number(nespAfter.sold_qty), 200);
check("remaining is zero, by quantity", Number(nespAfter.qty) - Number(nespAfter.sold_qty), 0);
check("the product is closed out, not the serials", (await openLinesForSeller(seller.id, 1)).some((o) => o.id === nespLine.id), false);
check("no machine was consumed doing it", (await fingerprint()).units, before.units);

/* A match cannot take more of a product than is still out. Summed across the
   submission, because two lines can each fit and still not fit together. The
   action performs exactly this comparison before it writes. */
const overshoot = (want: { placement_line_id: number | null; qty_sold: number }[], open: { id: number; name: string; remaining: number }[]) => {
  const byId = new Map(open.map((o) => [o.id, o]));
  const wanted = new Map<number, number>();
  for (const l of want) {
    if (l.placement_line_id) wanted.set(l.placement_line_id, (wanted.get(l.placement_line_id) ?? 0) + l.qty_sold);
  }
  return [...wanted.entries()]
    .filter(([id, q]) => q > (byId.get(id)?.remaining ?? 0))
    .map(([id, q]) => `${byId.get(id)?.name ?? "That product"} has ${byId.get(id)?.remaining ?? 0} still out, not ${q}`);
};
const stillOpen = await openLinesForSeller(seller.id, 1);
const magOpen = stillOpen.find((o) => o.sku === "ECAM29084")!;
check("a match within what is out is allowed", overshoot([{ placement_line_id: magOpen.id, qty_sold: magOpen.remaining }], stillOpen), []);
check(
  "a match beyond what is out is refused",
  overshoot([{ placement_line_id: magOpen.id, qty_sold: magOpen.remaining + 50 }], stillOpen).length,
  1
);
check(
  "two lines that only overshoot together are refused",
  overshoot(
    [
      { placement_line_id: magOpen.id, qty_sold: magOpen.remaining },
      { placement_line_id: magOpen.id, qty_sold: 1 },
    ],
    stillOpen
  ).length,
  1
);
check(
  "the excess left unmatched is allowed",
  overshoot(
    [
      { placement_line_id: magOpen.id, qty_sold: magOpen.remaining },
      { placement_line_id: null, qty_sold: 999 },
    ],
    stillOpen
  ),
  []
);
check("another seller's placement line is not matchable", overshoot([{ placement_line_id: 999999, qty_sold: 1 }], stillOpen).length, 1);

// --- the terms and the refunds survive the round trip ---------------------
/* The arithmetic is proved above as pure functions. This proves the columns
   actually reach it: a waterfall deal read back from the database must still
   recover its cost, and a settlement's refunds must still come off first. */
console.log("\nwaterfall and refunds, end to end");
const wfProviderName = `SmokeWaterfall ${stamp}`;
await conn.run("INSERT INTO consignment_providers (name, is_us, created_at) VALUES (?, 0, ?)", [wfProviderName, nowIso()]);
const wfProvider = (await conn.get<{ id: number }>("SELECT id FROM consignment_providers WHERE name = ?", [wfProviderName]))!;
const wfPlacement = await conn.tx((c) =>
  insertPlacement(c, {
    sellerId: seller.id,
    providerId: wfProvider.id,
    placedOn: "2026-06-01",
    terms: "waterfall",
    platformFeePct: 20,
    orderNumber: "Consignment Order #3",
    freight: null,
    bulkMoveBuyerId: null,
    bulkMoveAt: null,
    sellerSplitPct: 50,
    providerOfRemainderPct: 0,
    note: null,
    warehouseId: 1,
    createdBy: 1,
    createdAt: nowIso(),
    lines: [
      { sku: "WF-MACHINE", name: "Waterfall Machine", qty: 10, cost: 40 },
      { sku: "WF-PODS", name: "Loose Pods", qty: 100, cost: null },
    ],
  })
);
const wfLines = await placementLines(wfPlacement);
const wfMachine = wfLines.find((l) => l.sku === "WF-MACHINE")!;
const wfPods = wfLines.find((l) => l.sku === "WF-PODS")!;
await conn.tx((c) =>
  insertReport(c, {
    sellerId: seller.id,
    periodStart: "2026-06-10",
    periodEnd: "2026-06-14",
    reportedOn: "2026-06-14",
    status: "confirmed",
    /* Gross is 10x100 + 100x5 = 1500. Refunds of 300 spread by line gross:
       200 onto the machines, 100 onto the pods. */
    refunds: 300,
    eventIds: "live-abc12345",
    channel: "Whatnot",
    partial: false,
    warehouseId: 1,
    createdBy: 1,
    createdAt: nowIso(),
    lines: [
      { sku: "WF-MACHINE", name: "Waterfall Machine", qty_sold: 10, avg_price: 100, placement_line_id: wfMachine.id, match_confidence: "auto" },
      { sku: "WF-PODS", name: "Loose Pods", qty_sold: 100, avg_price: 5, placement_line_id: wfPods.id, match_confidence: "auto" },
    ],
  })
);
const wfFig = (await figuresByProvider(1)).find((f) => f.provider.id === wfProvider.id)!;
/* Machines: gross 1000, refund 200, net 800, fee 200, cost back 400,
   remainder 200 -> ours 400+100 = 500, seller 100.
   Pods: gross 500, refund 100, net 400, fee 100, no cost, remainder 300
   -> ours 150, seller 150. Ours across both = 650. */
check("the waterfall terms survived the round trip", wfFig.ourShare, 650);
check("gross is what sold, before refunds", wfFig.soldGross, 1500);
check("still out is by quantity, untouched by the money", wfFig.stillOut, 0);
const wfOwed = (await owedOnReports(seller.id, 1)).find((o) => o.reported_on === "2026-06-14");
check("the settlement owes us that same figure", wfOwed?.owed, 650);

// --- shipping is proof and a cost, never a recon leg ----------------------
/* Yehuda's Drive has three folders that reconcile: Deals, Settlements,
   Payments. Shipping invoices exist in real life and are not a fourth. They
   hang off a placement as proof of what a brokered pickup cost. */
console.log("\nshipping invoice (proof and cost, not a fourth leg)");
const brokerBefore = (await figuresByProvider(1)).find((f) => f.provider.id === broker.id)!;
await conn.tx(async (c) => {
  await insertFile(c, "placement", brokerPlacement, { path: `documents/${stamp}-ship.pdf`, name: "pickup-invoice.pdf", type: "application/pdf", size: 2048 }, 1, nowIso(), "shipping_invoice");
});
const brokerFiles = await filesFor("placement", brokerPlacement);
check("the shipping invoice is filed on the placement", brokerFiles.length, 1);
check("and says what it is", brokerFiles[0].doc_type, "shipping_invoice");

const brokerAfter = (await figuresByProvider(1)).find((f) => f.provider.id === broker.id)!;
check("still out did not move", brokerAfter.stillOut, brokerBefore.stillOut);
check("sold did not move", brokerAfter.soldQty, brokerBefore.soldQty);
check("our share did not move", brokerAfter.ourShare, brokerBefore.ourShare);
check("owed to us did not move", brokerAfter.owedToUs, brokerBefore.owedToUs);
check("what we owe them did not move", brokerAfter.owedToThem, brokerBefore.owedToThem);

/* The brokered placement carries freight of 250. It is recorded and it is not
   netted off anybody's share, which is a decision the owner has not made. */
const brokerPl = (await getPlacementRow(brokerPlacement))!;
check("freight is recorded on the placement", Number(brokerPl.freight), 250);
check("and is not deducted from our share", brokerAfter.ourShare, 100);
check("nor from the provider's", brokerAfter.providerShare, 100);
check("a shipping invoice is not an expense", (await fingerprint()).expenses, before.expenses);

// --- pods are their own number -------------------------------------------
/* **A capsule is never added to a unit.** The rule and the reason are in
   `consignment-skus.ts`; this proves it end to end, because reading the SQL
   cannot tell you whether 450 landed in the right column.

   Everything here is a delta against the tally as it stands, so it does not
   care what the fixtures above already put in the book. */
console.log("\npods (counted apart from units)");

const skuId = async (code: string) =>
  (await conn.get<{ id: number }>("SELECT id FROM consignment_skus WHERE sku = ?", [code]))?.id ?? 0;
const podSkuId = await skuId("VERTPOD");
const machineSkuId = await skuId("ENV120C");
check("the pod model is on the list", podSkuId > 0, true);
check("and a machine to sit beside it", machineSkuId > 0, true);

const tallyBefore = await consignmentTally(1, seller.id, 0);
const bySkuBefore = await settlementBySku(1);

/* The agreement is made first and by hand, because that is the only way one
   gets made now. An invoice joins a deal somebody chose; it never mints one. */
const podAgreement = await conn.tx(async (c) => {
  const made = await c.get<{ id: number }>(
    `INSERT INTO consignment_deals (name, warehouse_id, created_by, created_at)
     VALUES (?, 1, 1, ?) RETURNING id`,
    [`PODS DEAL ${stamp}`, nowIso()]
  );
  await c.run(
    `INSERT INTO consignment_deal_owners (deal_id, provider_id, pct, created_by, created_at)
     VALUES (?, ?, 100, 1, ?)`,
    [made!.id, usProvider.id, nowIso()]
  );
  return made!.id;
});

/* One deal: two machines, and forty-five boxes of ten. The document counts
   boxes; the link counts capsules. */
const podPlacement = await conn.tx((c) =>
  insertPlacement(c, {
    sellerId: seller.id, providerId: usProvider.id, placedOn: "2026-09-01",
    dealId: podAgreement,
    terms: "straight", platformFeePct: 0, orderNumber: `PODS-${stamp}`, freight: null,
    bulkMoveBuyerId: null, bulkMoveAt: null, sellerSplitPct: 50, providerOfRemainderPct: 0,
    note: null, warehouseId: 1, createdBy: 1, createdAt: nowIso(),
    lines: [
      { sku: "ENV120C", name: "Vertuo Pop", qty: 2 },
      { sku: "VERTPOD", name: "45 x 10 CT Vertuo Pods", qty: 45 },
    ],
  })
);
const podReport = await conn.tx((c) =>
  insertReport(c, {
    sellerId: seller.id, periodStart: "2026-09-02", periodEnd: "2026-09-02",
    reportedOn: "2026-09-02", status: "confirmed", refunds: 0, eventIds: null,
    channel: null, partial: false, warehouseId: 1, createdBy: 1, createdAt: nowIso(),
    lines: [
      { sku: "ENV120C", name: "Vertuo Pop", qty_sold: 1, avg_price: 90, placement_line_id: null, match_confidence: null },
      { sku: null, name: "Vertuo Pods 30 CT", qty_sold: 20, avg_price: 25, placement_line_id: null, match_confidence: null },
    ],
  })
);

/* Nothing is linked yet, so nothing counts and both sides say how much is
   waiting to be read. */
const unlinked = await consignmentTally(1, seller.id, 0);
check("an unlinked deal adds no units", unlinked.placed.units - tallyBefore.placed.units, 0);
check("and no pods", unlinked.placed.pods - tallyBefore.placed.pods, 0);
check("its lines are waiting to be linked", unlinked.placed.openLines - tallyBefore.placed.openLines, 2);
check("as printed on the paperwork", unlinked.placed.openQty - tallyBefore.placed.openQty, 47);
check("and the settlement's too", unlinked.sold.openLines - tallyBefore.sold.openLines, 2);

/* Linked, and multiplied on the way in: 45 boxes of ten is 450 capsules, and
   20 boxes of thirty is 600. */
const placedLines = await placementLines(podPlacement);
const soldLines = await linkLines("sold", podReport);
await conn.tx(async (c) => {
  await saveLink(c, { side: "placed", lineId: placedLines[0].id, skuId: machineSkuId, qty: 2, confirm: true, employeeId: 1, now: nowIso() });
  await saveLink(c, { side: "placed", lineId: placedLines[1].id, skuId: podSkuId, qty: 450, confirm: true, employeeId: 1, now: nowIso() });
  await saveLink(c, { side: "sold", lineId: soldLines[0].id, skuId: machineSkuId, qty: 1, confirm: true, employeeId: 1, now: nowIso() });
  await saveLink(c, { side: "sold", lineId: soldLines[1].id, skuId: podSkuId, qty: 600, confirm: true, employeeId: 1, now: nowIso() });
});

const linked = await consignmentTally(1, seller.id, 0);
check("the machines land in units", linked.placed.units - tallyBefore.placed.units, 2);
check("the capsules land in pods", linked.placed.pods - tallyBefore.placed.pods, 450);
check("and never in units", linked.placed.units - unlinked.placed.units, 2);
check("sold machines are units", (linked.sold.units ?? 0) - (tallyBefore.sold.units ?? 0), 1);
check("sold capsules are pods", (linked.sold.pods ?? 0) - (tallyBefore.sold.pods ?? 0), 600);
check("nothing is left waiting on the deal", linked.placed.openLines - tallyBefore.placed.openLines, 0);
check("nor on the settlement", linked.sold.openLines - tallyBefore.sold.openLines, 0);

/* Still out, twice. One machine of two is still there; 150 more capsules were
   reported sold than this deal placed, and that is allowed to show. */
check("still out counts machines", (linked.stillOut ?? 0) - (tallyBefore.stillOut ?? 0), 1);
check("pods still out is its own subtraction", (linked.podsStillOut ?? 0) - (tallyBefore.podsStillOut ?? 0), -150);
check("and a shortfall is not clamped away", (linked.podsStillOut ?? 0) < (tallyBefore.podsStillOut ?? 0), true);

/* The per-document row splits the same way, which is what the tab prints. */
const podDeal = linked.deals.find((d) => d.id === podPlacement)!;
check("the deal row says 2 units", podDeal.units, 2);
check("and 450 pods beside them", podDeal.pods, 450);

/* By model agrees with the tally, because both read the same links. */
const bySku = await settlementBySku(1);
const podRow = bySku.rows.find((r) => r.sku.id === podSkuId)!;
check("the pod model is marked as pods", podRow.pods, true);
check("by-model totals keep them apart", bySku.pods.provided >= 450, true);
/* A delta, like every check above it. The absolute form asserted that the
   warehouse holds more capsules than machines, which is a fact about whatever
   else happens to be in the database, not about this fixture: any sandbox
   carrying a large machine placement failed it while the split worked
   perfectly. What the fixture actually proves is that its own 450 capsules
   landed on the pod side and none of them on the machine side: the machine
   total moves by the two machines it placed and not one capsule more. */
check(
  "and the machine total excludes them",
  bySku.units.provided - bySkuBefore.units.provided,
  2
);
check(
  "while the pod total takes all of them",
  bySku.pods.provided - bySkuBefore.pods.provided,
  450
);

/* The heading is the whole rule, so it is asserted rather than assumed. */
check("PODS is what counts as pods", isPodCategory("pods"), true);
check("and nothing else is", isPodCategory("VERTUO"), false);
check("a model with no heading is a unit", isPodCategory(null), false);

// --- the pie, on money that really moved ---------------------------------
/* **The whole chain, on the fixture's own linked lines.** The pod section above
   linked a machine and a pod line on both sides and confirmed them, so there is
   attributable money in this book. This proves what the unit tests cannot: that
   changing who owns a deal changes who is owed, and by exactly the pie. */
console.log("\nthe pie, end to end");

/* v78 — ownership hangs off the agreement, so the deal to ask about is the one
   this invoice was pointed at when it was written down. */
const dealOf = async (placementId: number) =>
  Number((await conn.get<{ d: number | null }>(
    "SELECT deal_id AS d FROM consignment_placements WHERE id = ?", [placementId]
  ))!.d ?? 0);
check("an invoice sent to a deal lands in it", await dealOf(podPlacement), podAgreement);

/* **And an invoice sent to no deal makes none.** This is the rule the owner
   asked for on 10 Sep 2026 after "VIP ORDER #12" appeared on the deals page as
   though it were a standing partnership. An order is a shipment; a deal is who
   shares in it, and only a person knows which one a shipment belongs to. */
check("an invoice with no deal chosen stays unassigned", await dealOf(ourPlacement), 0);
check("and no deal was invented in its name",
  (await conn.all<{ n: number }>(
    "SELECT COUNT(*) AS n FROM consignment_deals WHERE name LIKE ?", [`Deal for invoice %`]
  ))[0].n, 0);
/* Its lines are still there. They used to be written after the deal block, and
   the branch that joins an existing deal returned early. */
check("its lines were written down all the same", (await placementLines(podPlacement)).length, 2);

const podDealOwners = await ownersFor(podAgreement);
check("the deal owns itself until somebody is added",
  podDealOwners.map((o) => [o.pct, o.is_us]), [[100, 1]]);

const base = await ledger(0, seller.id);
const oursBase = base.owners.find((o) => o.providerId === usProvider.id)?.earned ?? 0;
check("we earn something before any partner is added", oursBase > 0, true);
check("and nobody else is on the book yet",
  base.owners.filter((o) => o.providerId !== usProvider.id && o.earned > 0).length, 0);

/* Hand the broker 40% of this one deal. */
await conn.tx((c) =>
  replaceOwners(c, podAgreement, [
    { providerId: usProvider.id, pct: 60, invested: null, note: null },
    { providerId: broker.id, pct: 40, invested: null, note: "smoke test" },
  ], 1, nowIso())
);
const split = await ledger(0, seller.id);
const oursSplit = split.owners.find((o) => o.providerId === usProvider.id)?.earned ?? 0;
const theirs = split.owners.find((o) => o.providerId === broker.id)?.earned ?? 0;

check("the broker now earns from that deal", theirs > 0, true);
check("we earn less by exactly what they gained",
  Math.abs((oursBase - oursSplit) - theirs) < 0.02, true);
/* **The pie moves money between owners; it never creates any.** The one
   assertion that would catch a split paying out more than came in. */
check("the book's total earnings did not change",
  Math.abs(base.owners.reduce((a, o) => a + o.earned, 0)
         - split.owners.reduce((a, o) => a + o.earned, 0)) < 0.02, true);
check("and the seller's cut did not move either",
  Math.abs(base.sellerShare - split.sellerShare) < 0.02, true);

/* Paying them clears the balance and nothing else. */
const owedToBroker = split.owners.find((o) => o.providerId === broker.id)?.owed ?? 0;
check("what they are owed is what they earned, before any payment", Math.abs(owedToBroker - theirs) < 0.005, true);
await conn.tx(async (c) => {
  await c.run(
    `INSERT INTO consignment_wires (provider_id, direction, amount, wired_on, warehouse_id, created_by, created_at)
     VALUES (?, 'out', ?, ?, 1, 1, ?)`,
    [broker.id, owedToBroker, "2026-09-03", nowIso()]
  );
});
const settled = await ledger(0, seller.id);
const brokerNow = settled.owners.find((o) => o.providerId === broker.id)!;
check("paying them clears the balance", Math.abs(brokerNow.owed) < 0.02, true);
check("and does not touch what they earned", Math.abs(brokerNow.earned - theirs) < 0.005, true);
check("nor what we earned",
  Math.abs((settled.owners.find((o) => o.providerId === usProvider.id)?.earned ?? 0) - oursSplit) < 0.005, true);

/* **Shipping is not a deduction from what the sales divide (v93).**
   Owner, 10 Sep 2026: *"It doesn't really matter who paid for the shipping,
   because it's factored into the deal size. It's not about who paid for
   shipping. It's about who owns what percent of the deal size."*

   These three assertions used to say the opposite, because the app did. They
   are inverted rather than deleted: the rule that freight moved the owners'
   money is exactly the thing that must never come back by accident. */
await conn.run("UPDATE consignment_placements SET freight = 500, freight_from_pool = 1 WHERE id = ?", [podPlacement]);
const withFreight = await ledger(0, seller.id);
check("freight on an invoice no longer moves what the owners share",
  Math.abs(withFreight.owners.reduce((a, o) => a + o.earned, 0)
         - split.owners.reduce((a, o) => a + o.earned, 0)) < 0.02, true);
await conn.run("UPDATE consignment_placements SET freight_from_pool = 0 WHERE id = ?", [podPlacement]);
const freeShipping = await ledger(0, seller.id);
check("and the old shared switch does nothing either way",
  Math.abs(freeShipping.owners.reduce((a, o) => a + o.earned, 0)
         - split.owners.reduce((a, o) => a + o.earned, 0)) < 0.02, true);
/* The deal's own stated shipping is a tracked figure and must not move it. */
await conn.run("UPDATE consignment_deals SET shipping_cost = 5000 WHERE id = ?", [podAgreement]);
const shipped = await ledger(0, seller.id);
check("and a deal's stated shipping cost does not move it either",
  Math.abs(shipped.owners.reduce((a, o) => a + o.earned, 0)
         - split.owners.reduce((a, o) => a + o.earned, 0)) < 0.02, true);
await conn.run("UPDATE consignment_deals SET shipping_cost = NULL WHERE id = ?", [podAgreement]);
await conn.run("UPDATE consignment_placements SET freight = NULL, freight_from_pool = 1 WHERE id = ?", [podPlacement]);

/* --- a stake and a contribution are two different facts ------------------
   *"Each one of the parties is gonna have an investment amount or whatever —
   none of this amount is stake ownership."* For a day the percentage was
   derived from the money. These assertions say it is not, and that recording
   what somebody paid in changes nothing about what they own. */
const houseRow = await conn.get<{ id: number; name: string; is_us: number }>(
  "SELECT id, name, is_us FROM consignment_providers WHERE is_us = 1 ORDER BY id LIMIT 1"
);
const sellerRow = await conn.get<{ id: number }>(
  "SELECT id FROM consignment_providers WHERE is_seller = 1 ORDER BY id LIMIT 1"
);

await conn.tx((c) =>
  replaceOwners(c, podAgreement, [
    { providerId: sellerRow!.id, pct: 50, invested: null, note: null },
    { providerId: houseRow!.id, pct: 30, invested: null, note: null },
    { providerId: broker.id, pct: 20, invested: null, note: "for finding it" },
  ], 1, nowIso())
);
const stakesOnly = await ledger(0, seller.id);
const brokerStakeEarn = stakesOnly.owners.find((o) => o.providerId === broker.id)?.earned ?? 0;
check("a party with a stake and no money in still earns", brokerStakeEarn > 0, true);

/* Now record a contribution against the same stakes. Nothing may move. */
await conn.tx((c) =>
  replaceOwners(c, podAgreement, [
    { providerId: sellerRow!.id, pct: 50, invested: null, note: null },
    { providerId: houseRow!.id, pct: 30, invested: 9000, note: null },
    { providerId: broker.id, pct: 20, invested: 1000, note: "for finding it" },
  ], 1, nowIso())
);
const withMoney = await ledger(0, seller.id);
check("recording what people put in does not change what they own",
  Math.abs((withMoney.owners.find((o) => o.providerId === broker.id)?.earned ?? 0) - brokerStakeEarn) < 0.005,
  true);
check("and the money is kept as a fact",
  (await ownersFor(podAgreement)).find((o) => o.provider_id === broker.id)?.invested, 1000);
/* The party who put in nine times as much still owns only their stake. */
const slicesNow = dealSlices(await ownersFor(podAgreement));
check("nine tenths of the money is still a thirty percent stake",
  Math.abs((slicesNow.find((x) => x.providerId === houseRow!.id)?.pct ?? 0) - 30) < 0.005, true);
check("and nobody is added for the part nobody funded", slicesNow.length, 3);

/* --- the seller's share is kept, never owed ------------------------------
   *"It's impossible that we both have $56,000. It's not true."* Their cut comes
   off before the money is sent, so booking it as a debt claims we owe them
   money we never held. */
const sellerLedgerRow = withMoney.owners.find((o) => o.providerId === sellerRow!.id);
check("the seller earns their share", (sellerLedgerRow?.earned ?? 0) > 0, true);
check("but is never owed it", sellerLedgerRow?.owed, 0);
check("and what the seller still owes us excludes their own share",
  withMoney.sellerOwesUs <= withMoney.owners
    .filter((o) => o.providerId !== sellerRow!.id)
    .reduce((a, o) => a + o.earned, 0) + 0.005,
  true);

/* --- a deal costs what somebody says it costs ----------------------------
   The old rule added up the cost on the invoice lines and produced $44,033 for
   a deal with no cost at all. Nothing is inferred now. */
const costs = await dealCosts(0, seller.id);
check("a deal nobody has priced has no cost", costs.get(podAgreement) ?? null, null);
await conn.run("UPDATE consignment_deals SET size = 12345 WHERE id = ?", [podAgreement]);
check("and takes exactly the cost it is given",
  (await dealCosts(0, seller.id)).get(podAgreement), 12345);
await conn.run("UPDATE consignment_deals SET size = NULL WHERE id = ?", [podAgreement]);

/* Put the deal back on the two owners the rest of the run expects. */
await conn.tx((c) =>
  replaceOwners(c, podAgreement, [
    { providerId: usProvider.id, pct: 60, invested: null, note: null },
    { providerId: broker.id, pct: 40, invested: null, note: "smoke test" },
  ], 1, nowIso())
);

/* --- what the settlement states beats what we would compute ---------------
   VIP's settlements print a Supplier column against every SKU. The app was
   ignoring it and recomputing from a 50/50 model: on the real book that gave
   $3,706.55 where the document said $3,554.16. A figure the counterparty has
   stated is not ours to derive. */
const pricedLine = (await attribute(0, seller.id)).rows[0];
const pricedGross = pricedLine.gross;
const statedToUs = Math.round(pricedGross * 0.31 * 100) / 100;
await conn.run("UPDATE consignment_report_lines SET supplier_amount = ? WHERE id = ?",
  [statedToUs, pricedLine.reportLineId]);

const priced = await dealBook(0, seller.id);
const pricedDeal = priced.find((d) => d.placementId === pricedLine.dealId)!;
const sellerHere = pricedDeal.earned.find((e) =>
  pricedDeal.slices.find((sl) => sl.providerId === e.providerId)?.isSeller);
check("the stated payout is honoured rather than recomputed",
  pricedDeal.earned.filter((e) => e.providerId !== sellerHere?.providerId)
    .reduce((a, e) => a + e.amount, 0) >= statedToUs - 0.05, true);
/* Nothing may be created: gross still equals what the seller kept plus what
   everybody else got. */
check("the seller keeps exactly the difference from gross, and nothing leaks",
  Math.abs(pricedDeal.earned.reduce((a, e) => a + e.amount, 0) - pricedDeal.gross) < 0.05
    || pricedDeal.gross > pricedGross + 0.05,
  true);
/* And a priced line is out of the refund apportionment: the document already
   said what comes back, so a document-level refund must not reduce it again. */
const beforeRefund = pricedDeal.refunds;
await conn.run("UPDATE consignment_report_lines SET supplier_amount = NULL WHERE id = ?",
  [pricedLine.reportLineId]);
const unpriced = (await dealBook(0, seller.id)).find((d) => d.placementId === pricedLine.dealId)!;
check("pricing a line takes it out of the refund spread",
  beforeRefund <= unpriced.refunds + 0.005, true);

/* --- what the parties are shown must add to what the deal handed out -------
   Owner, 10 Sep 2026: *"PSUDO says $20,269 when it should be more."* It was
   short by $4,484.15, and the deal's own party rows said so: they added to
   $24,753.31 under a headline of $20,269.16. Coffee Appliances was $5,490.89
   short and VIP PODS $487.00, all of it the seller's stated cut, which `earned`
   paid out and the headline never counted.

   **The first version of this guard was decorative and it is worth saying why.**
   It asserted the invariant over every deal and passed with the bug reinstated,
   because by the time it ran the fixture had already set `supplier_amount` back
   to NULL. With no stated line anywhere in the book, `statedSellerCut` is zero
   on every deal and the invariant cannot fail however wrong the code is.

   So the condition is now built on purpose before the assertion: a settlement
   line carrying the figure the counterparty printed, on a deal whose seller
   holds a stake. That is the whole shape of the bug, and reverting the fix in
   `dealBook` now turns these two checks red.                                */
{
  const sellerParty = (await conn.get<{ id: number }>(
    "SELECT id FROM consignment_providers WHERE is_seller = 1 ORDER BY id LIMIT 1"
  ))!;

  /* **The condition is built, not hoped for.** Whether the fixture happens to
     leave a deal with both a selling party and a stated line is not something
     to depend on: it did not, which is how the first version of this guard came
     to pass with the bug reinstated. So the deal is given the seller a stake
     and a line is given a supplier figure, both restored afterwards. */
  const target = (await dealBook(0, seller.id)).find((d) => d.gross > 0.05)!;
  check("there is a deal with sales to test the invariant against",
    Boolean(target), true);

  const owners0 = await ownersFor(target.placementId);
  await conn.tx((c) =>
    replaceOwners(c, target.placementId, [
      { providerId: sellerParty.id, pct: 50, invested: null, note: null },
      { providerId: usProvider.id, pct: 50, invested: null, note: null },
    ], 1, nowIso())
  );

  const onTarget = (await attribute(0, seller.id)).rows
    .filter((r) => r.dealId === target.placementId && r.gross > 0.05);
  check("and a settlement line on it to state a supplier figure against",
    onTarget.length > 0, true);

  const line = onTarget[0];
  const stated = Math.round(line.gross * 0.44 * 100) / 100;
  await conn.run("UPDATE consignment_report_lines SET supplier_amount = ? WHERE id = ?",
    [stated, line.reportLineId]);

  const withStated = await dealBook(0, seller.id);
  const hit = withStated.find((d) => d.placementId === target.placementId)!;
  /* The seller's stated cut is real and non-zero, or the rest proves nothing. */
  check("the stated line gives the seller a cut off the top",
    hit.gross - stated > 0.05, true);

  let rowsOff = 0;
  let columnOff = 0;
  const offenders: string[] = [];
  for (const d of withStated) {
    /* **The screens' own function, not a copy of it.** Asserting a formula
       retyped here would pass while the page drifted, which is exactly how the
       column came to disagree with the headline in the first place. All three
       screens and this check now read `dealSteps`. */
    const { steps, total: handedOut } = dealSteps(d);
    const toParties = d.earned.reduce((a, e) => a + e.amount, 0);
    const column = steps.reduce((a, st) => a + st.value, 0);
    if (Math.abs(toParties - handedOut) > 0.05) { rowsOff++; offenders.push(`${d.label} rows`); }
    if (Math.abs(column - handedOut) > 0.05) { columnOff++; offenders.push(`${d.label} column`); }
  }
  check("every deal's party rows add to what it handed out", rowsOff, 0);
  check("every deal's money column adds to the same figure", columnOff, 0);
  if (offenders.length) console.log("        offenders:", offenders.join(", "));

  /* And the same two, narrowed to the one deal now carrying a stated line, so a
     future book with no such deal cannot make this pass by being empty. */
  const hitSteps = dealSteps(hit);
  check("the stated deal's rows add to its headline",
    Math.abs(hit.earned.reduce((a, e) => a + e.amount, 0) - hitSteps.total) < 0.05, true);
  check("and its column adds to the same figure",
    Math.abs(hitSteps.steps.reduce((a, st) => a + st.value, 0) - hitSteps.total) < 0.05, true);
  /* **The arithmetic alone is not enough, and finding that out was the point.**
     Re-adding a "Seller kept" deduction and a "Cost back" addition to
     `dealSteps` left both totals equal on this fixture, because its target deal
     has no refunds, no fee and no recovered cost, so both spurious rows come
     out as zero. A guard that only adds numbers up passes a broken column
     whenever the numbers happen to be degenerate.

     So the column is also checked for its SHAPE. Only three things may appear
     in it, because only three things are true of it: what sold, and the two
     kinds of money that actually leave the deal. Anything else is either a
     party's dividend or a reallocation inside the sale, and both have been put
     here before. */
  const allowed = new Set(["Sold", "Refunds", "Platform fee"]);
  const strange = hitSteps.steps.map((st) => st.label).filter((l) => !allowed.has(l));
  check("the column names only what actually leaves the deal", strange, []);

  await conn.run("UPDATE consignment_report_lines SET supplier_amount = NULL WHERE id = ?",
    [line.reportLineId]);
  await conn.tx((c) =>
    replaceOwners(c, target.placementId, owners0.map((o) => ({
      providerId: o.provider_id,
      pct: Number(o.pct),
      invested: o.invested === null ? null : Number(o.invested),
      note: o.note,
    })), 1, nowIso())
  );
}

/* --- every deduction is reported, not just felt -------------------------
   *"It says $403 on the shoes. I don't know where that is coming from."* It was
   $7,000 of freight on an $8,038 sale, taken before anybody's share and named
   nowhere. A figure nobody can trace back is worth less than no figure, so the
   deal reports each deduction and they have to reconcile. */
await conn.run("UPDATE consignment_placements SET freight = 100, freight_from_pool = 1 WHERE id = ?", [podPlacement]);
const withFreightRow = (await dealBook(0, seller.id)).find((d) => d.placementId === podAgreement)!;
/* gross − refunds − fee + base back === what was shared out. No freight term:
   v93 stopped taking shipping off the sales entirely. */
const reconciled =
  withFreightRow.gross - withFreightRow.refunds - withFreightRow.platformFee
  + withFreightRow.recoveredCost;
check("and the deductions reconcile with what was shared out",
  Math.abs(reconciled - (withFreightRow.pool + withFreightRow.recoveredCost)) < 0.05, true);
check("the shared-out figure is what the parties actually got",
  Math.abs(withFreightRow.earned.reduce((a, e) => a + e.amount, 0)
    - (withFreightRow.pool + withFreightRow.recoveredCost)) < 0.05, true);
/* Freight big enough to swallow the sale used to leave nothing. Now it leaves
   the pool alone entirely, which is the point: a shipping bill is not a claim
   on somebody's share of what sold. */
await conn.run("UPDATE consignment_placements SET freight = 9999999 WHERE id = ?", [podPlacement]);
const drowned = (await dealBook(0, seller.id)).find((d) => d.placementId === podAgreement)!;
check("freight larger than the sale cannot touch the pool at all",
  Math.abs(drowned.pool - withFreightRow.pool) < 0.005, true);
await conn.run("UPDATE consignment_placements SET freight = NULL, freight_from_pool = 1 WHERE id = ?", [podPlacement]);

/* --- a deal can take a sale before it has an invoice --------------------
   The settlement often arrives before the paperwork for the goods. A person who
   says "this sale came off that deal" is right whether or not an invoice exists
   yet, and the old code quietly dropped the line into "traced to nothing" —
   $8,038 of shoes sat there on the real book. */
const emptyDeal = await conn.tx(async (c) => {
  await c.run(
    "INSERT INTO consignment_deals (name, warehouse_id, created_by, created_at) VALUES (?, 1, 1, ?)",
    ["SmokeEmptyDeal", nowIso()]
  );
  const row = await c.get<{ id: number }>(
    "SELECT id FROM consignment_deals WHERE name = ? ORDER BY id DESC LIMIT 1", ["SmokeEmptyDeal"]
  );
  await c.run(
    `INSERT INTO consignment_deal_owners (deal_id, provider_id, pct, note, created_by, created_at)
     VALUES (?, ?, 100, NULL, 1, ?)`,
    [row!.id, broker.id, nowIso()]
  );
  return row!.id;
});
check("the empty deal has no invoices",
  (await conn.all("SELECT 1 FROM consignment_placements WHERE deal_id = ?", [emptyDeal])).length, 0);

const strayLine = (await attribute(0, seller.id)).rows[0].reportLineId;
const grossBefore = (await attribute(0, seller.id)).rows
  .filter((r) => r.reportLineId === strayLine).reduce((a, r) => a + r.gross, 0);
await conn.run("UPDATE consignment_report_lines SET deal_id = ? WHERE id = ?", [emptyDeal, strayLine]);

const withEmpty = await attribute(0, seller.id);
const landed = withEmpty.rows.filter((r) => r.reportLineId === strayLine);
check("a deal with no invoice still takes the line", landed.map((r) => r.dealId), [emptyDeal]);
check("and it carries no invoice with it", landed[0]?.placementId, null);
check("the money did not change on the way",
  Math.abs(landed.reduce((a, r) => a + r.gross, 0) - grossBefore) < 0.02, true);
const emptyRow = (await dealBook(0, seller.id)).find((d) => d.placementId === emptyDeal)!;
check("and the deal shows what it took", Math.abs(emptyRow.gross - grossBefore) < 0.02, true);
check("with no base cost to recover", emptyRow.recoveredCost, 0);
check("and it pays its only party", emptyRow.earned.length, 1);

await conn.run("UPDATE consignment_report_lines SET deal_id = NULL WHERE id = ?", [strayLine]);
await conn.run("DELETE FROM consignment_deal_owners WHERE deal_id = ?", [emptyDeal]);
await conn.run("DELETE FROM consignment_deals WHERE id = ?", [emptyDeal]);

/* --- a settlement takes goods back off an invoice -----------------------
   *"We place 1000 Nespresso, and then in a settlement we have to deduct 400 for
   refunds — that has to deduct from one of the invoice line items."*

   The thing to hold is that a negative placed line reaches the placed totals.
   It is stored that way precisely so eight separate SUMs deduct at once, and a
   filter added anywhere later that drops negative rows would silently start
   counting returned goods as still out there. */
{
  const line = await conn.get<{ id: number; placement_id: number; sku_id: number }>(
    `SELECT l.id, l.placement_id, ls.sku_id
       FROM consignment_placement_lines l
       JOIN consignment_placements p ON p.id = l.placement_id
       JOIN consignment_line_sku ls
         ON ls.side = 'placed' AND ls.line_id = l.id AND ls.confirmed_at IS NOT NULL
      WHERE p.seller_id = ? AND l.qty > 0 LIMIT 1`, [seller.id]
  );

  if (line) {
    const outNow = async () => Number((await conn.get<{ n: number }>(
      `SELECT COALESCE(SUM(ls.qty), 0) AS n
         FROM consignment_placement_lines l
         JOIN consignment_line_sku ls ON ls.side = 'placed' AND ls.line_id = l.id
        WHERE l.placement_id = ? AND ls.sku_id = ?`,
      [line.placement_id, line.sku_id]
    ))!.n);

    const before = await outNow();
    const back = Math.max(1, Math.floor(before / 4));

    await conn.run(
      `INSERT INTO consignment_placement_lines
         (placement_id, deal_id, sku, name, model_number, qty, cost, sort_order, from_report_id)
       VALUES (?, NULL, 'SMOKE-RET', 'Smoke returned', 'SMOKE-RET', ?, NULL, 998, -1)`,
      [line.placement_id, -back]
    );
    const made = await conn.get<{ id: number }>(
      "SELECT id FROM consignment_placement_lines WHERE name = 'Smoke returned'"
    );
    await saveLink(conn, {
      side: "placed", lineId: Number(made!.id), skuId: Number(line.sku_id),
      qty: -back, confirm: true, employeeId: 1, now: nowIso(),
    });

    check("a settlement return deducts from what is placed", await outNow(), before - back);

    await conn.run("DELETE FROM consignment_line_sku WHERE side = 'placed' AND line_id = ?", [made!.id]);
    await conn.run("DELETE FROM consignment_placement_lines WHERE name = 'Smoke returned'");
    check("and undoing it puts the goods back out", await outNow(), before);
  }
}

/* --- a refund is a line, and it comes off one deal ----------------------
   *"I should be able to add a line item that says refund in the settlement, and
   then link the amount of refunds and the product, to understand that that
   would deduct."*

   The thing this has to prove is not that a refund subtracts — that is one
   line of arithmetic — but that it subtracts from **one deal only**. The
   previous model spread a document's refund total across its lines in
   proportion to gross, which is how a shoe line belonging to one deal came to
   absorb a refund raised against another. A stated line must not leak. */
{
  const anyLine = (await attribute(0, seller.id)).rows[0];
  const dealUnderTest = anyLine.dealId!;
  const reportOfLine = await conn.get<{ report_id: number }>(
    "SELECT report_id FROM consignment_report_lines WHERE id = ?", [anyLine.reportLineId]
  );

  const before = await dealBook(0, seller.id);
  const mineBefore = before.find((d) => d.placementId === dealUnderTest)!;

  await conn.run(
    `INSERT INTO consignment_refund_lines
       (report_id, deal_id, sku, name, qty, amount, note, created_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [reportOfLine!.report_id, dealUnderTest, "SMOKE-RF", "Smoke refund", 2, 50, "smoke", null, new Date().toISOString()]
  );

  const after = await dealBook(0, seller.id);
  const mineAfter = after.find((d) => d.placementId === dealUnderTest)!;

  check("a stated refund lands on its deal",
    Math.abs((mineAfter.refunds - mineBefore.refunds) - 50) < 0.02, true);
  check("and comes off what there is to divide",
    Math.abs((mineBefore.pool - mineAfter.pool) - 50) < 0.02 || mineAfter.pool === 0, true);

  /* The whole point: nobody else moves. */
  const leaked = after.filter((d) => {
    if (d.placementId === dealUnderTest) return false;
    const was = before.find((x) => x.placementId === d.placementId);
    return was ? Math.abs(was.pool - d.pool) > 0.005 || Math.abs(was.refunds - d.refunds) > 0.005 : false;
  });
  check("and no other deal is touched by it", leaked.length, 0);

  await conn.run("DELETE FROM consignment_refund_lines WHERE note = 'smoke'");
  const restored = (await dealBook(0, seller.id)).find((d) => d.placementId === dealUnderTest)!;
  check("removing the line puts the money back",
    Math.abs(restored.pool - mineBefore.pool) < 0.02, true);
}

/* --- a mixed truck: one invoice, two deals ------------------------------
   *"Every line item on an invoice belongs to a deal."* An invoice's lines can
   point at different deals, and each line's goods must count towards the deal
   the LINE names — not towards whatever the invoice around it says. Grouping by
   invoice would put a whole mixed truck on one deal.

   The pod invoice is the one with confirmed model links, so it is the only one
   whose goods count at all; an unlinked line contributes nothing and moving it
   would prove nothing. */
const mixedLines = await conn.all<{ id: number }>(
  `SELECT l.id FROM consignment_placement_lines l
     JOIN consignment_line_sku ls ON ls.side = 'placed' AND ls.line_id = l.id
                                 AND ls.confirmed_at IS NOT NULL
    WHERE l.placement_id = ? ORDER BY l.id`,
  [podPlacement]
);
check("the mixed-truck test has linked lines to move", mixedLines.length >= 2, true);

/* Somewhere for the line to go. A second agreement, made the way agreements
   are made: by hand, and named after who it is with. The invoice that started
   out unassigned is put into it here, which is the ordinary course of things —
   the paperwork arrives, and somebody says later which deal it belongs to. */
const awayAgreement = await conn.tx(async (c) => {
  const made = await c.get<{ id: number }>(
    `INSERT INTO consignment_deals (name, warehouse_id, created_by, created_at)
     VALUES (?, 1, 1, ?) RETURNING id`,
    [`OTHER DEAL ${stamp}`, nowIso()]
  );
  await c.run(
    `INSERT INTO consignment_deal_owners (deal_id, provider_id, pct, created_by, created_at)
     VALUES (?, ?, 100, 1, ?)`,
    [made!.id, usProvider.id, nowIso()]
  );
  await c.run("UPDATE consignment_placements SET deal_id = ? WHERE id = ?", [made!.id, ourPlacement]);
  return made!.id;
});
check("an unassigned invoice can be put into a deal afterwards",
  await dealOf(ourPlacement), awayAgreement);
const homeAgreement = podAgreement;
const goodsBefore = await dealBook(0, seller.id);
const homeBefore = goodsBefore.find((d) => d.placementId === homeAgreement)!;
const awayBefore = goodsBefore.find((d) => d.placementId === awayAgreement)!;

await conn.run("UPDATE consignment_placement_lines SET deal_id = ? WHERE id = ?",
  [awayAgreement, mixedLines[0].id]);
const goodsAfter = await dealBook(0, seller.id);
const homeAfter = goodsAfter.find((d) => d.placementId === homeAgreement)!;
const awayAfter = goodsAfter.find((d) => d.placementId === awayAgreement)!;

const goodsIn = (d: { placedUnits: number; placedPods: number }) => d.placedUnits + d.placedPods;
check("moving one line moves its goods off the invoice's deal",
  goodsIn(homeAfter) < goodsIn(homeBefore), true);
check("and onto the deal the line names", goodsIn(awayAfter) > goodsIn(awayBefore), true);
/* Goods cannot be created by re-pointing a line. */
const total = (rows: typeof goodsAfter) => rows.reduce((a, d) => a + goodsIn(d), 0);
check("the book still holds exactly the same goods", total(goodsAfter), total(goodsBefore));
await conn.run("UPDATE consignment_placement_lines SET deal_id = NULL WHERE id = ?", [mixedLines[0].id]);
check("and putting it back restores the invoice's deal",
  goodsIn((await dealBook(0, seller.id)).find((d) => d.placementId === homeAgreement)!),
  goodsIn(homeBefore));

/* --- a person's answer beats the inference ------------------------------
   *"When I upload a statement from Kevin, I should be able to select which deal
   each line belongs to."* Oldest-first is a guess; this is not, so it has to
   win outright. */
/* Taken from what the inference actually traced, not from the first line in
   the table: a line with no confirmed model is invisible to attribution, so
   picking one of those would test nothing. */
const beforeSaid = await attribute(0, seller.id);
check("the inference traced something to start with", beforeSaid.rows.length > 0, true);
const soldLineId = beforeSaid.rows[0].reportLineId;
const wentTo = beforeSaid.rows[0].placementId;

/* Point it at a different **agreement** on purpose. v78: the column names the
   deal, and which invoice inside that deal supplied the units is still worked
   out — so the assertion is that the money lands on the right agreement, not on
   a particular shipment. */
const otherPlacement = [ourPlacement, nespresso, podPlacement].find((x) => x !== wentTo)!;
const otherDeal = await dealOf(otherPlacement);
await conn.run("UPDATE consignment_report_lines SET deal_id = ? WHERE id = ?", [otherDeal, soldLineId]);
const afterSaid = await attribute(0, seller.id);
const chunks = afterSaid.rows.filter((a) => a.reportLineId === soldLineId);
const landedOn = await Promise.all(chunks.map((c) => dealOf(c.placementId)));
check("the stated deal takes the line", [...new Set(landedOn)], [otherDeal]);
check("and takes all of it, not a share", chunks.length, 1);
check("the line's money did not change on the way",
  Math.abs(chunks[0].gross
    - beforeSaid.rows.filter((a) => a.reportLineId === soldLineId)
        .reduce((a, c) => a + c.gross, 0)) < 0.02, true);
/* The book cannot grow just because somebody re-pointed a line. */
check("the book's traced total is unchanged",
  Math.abs(afterSaid.rows.reduce((a, r) => a + r.gross, 0)
         - beforeSaid.rows.reduce((a, r) => a + r.gross, 0)) < 0.02, true);
await conn.run("UPDATE consignment_report_lines SET deal_id = NULL WHERE id = ?", [soldLineId]);

/* Put the deal back exactly as it was found. */
await conn.run("UPDATE consignment_placement_lines SET cost = NULL WHERE placement_id = ? AND cost = 4", [podPlacement]);
await conn.tx((c) =>
  replaceOwners(c, podAgreement, [
    { providerId: usProvider.id, pct: 60, invested: null, note: null },
    { providerId: broker.id, pct: 40, invested: null, note: "smoke test" },
  ], 1, nowIso())
);

/* --- the seller is a party, not a stage ----------------------------------
   *"VIP is simply part deal owner. It doesn't matter if he sells it or buys it,
   it's irrelevant."* The money used to come apart in two steps; it now comes
   apart in one. The assertion that matters is that the answer did not change:
   a party on 50% takes exactly what the seller's cut used to be. */
const sellerParty = await conn.get<{ id: number; name: string }>(
  "SELECT id, name FROM consignment_providers WHERE is_seller = 1 ORDER BY id LIMIT 1"
);
check("the seller exists as a party that can hold equity", Boolean(sellerParty), true);

const partyBook = await dealBook(0, seller.id);
const withSeller = partyBook.filter((d) =>
  d.slices.some((sl) => sl.providerId === sellerParty!.id)
);
check("the seller holds a slice of the deals", withSeller.length > 0, true);
/* Whatever is left to divide must be divided completely: a party model that
   quietly keeps some back is the bug this whole change could introduce. */
for (const d of withSeller) {
  const handedOut = d.earned.reduce((a, e) => a + e.amount, 0);
  check(`"${d.label}" hands out everything it has to divide`,
    Math.abs(handedOut - d.pool) < 0.02, true);
  check(`"${d.label}" party percentages make a whole`,
    Math.abs(d.slices.reduce((a, sl) => a + sl.pct, 0) - 100) < 0.02, true);
}
/* And the ledger must not disagree with the deals it reads. The two used to
   round independently and drifted thirteen cents apart on the real book. */
const partyLedger = await ledger(0, seller.id);
const fromDeals = partyBook.reduce(
  (a, d) => a + d.earned.reduce((x, e) => x + e.amount, 0), 0
);
const fromLedger = partyLedger.owners.reduce((a, o) => a + o.earned, 0);
check("the ledger agrees with the deals to the cent",
  Math.abs(fromDeals - fromLedger) < 0.005, true);
check("and the seller's reported share is their party's share",
  Math.abs(partyLedger.sellerShare
    - (partyLedger.owners.find((o) => o.providerId === sellerParty!.id)?.earned ?? 0)) < 0.02, true);

/* --- narrowing the tab to one provider -----------------------------------
   The selector was twice a control that did nothing. These are the assertions
   that say it is no longer one: a partner on 40% of a single deal must show a
   figure that is theirs, smaller than the whole book, and consistent with the
   ledger row on the same screen. */
const bookAll = await ledger(0, seller.id);
const oursNarrow = await providerBook(0, seller.id, usProvider.id);
const brokerNarrow = await providerBook(0, seller.id, broker.id);

check("narrowing to us agrees with our ledger row",
  Math.abs(oursNarrow.earned - (bookAll.owners.find((o) => o.providerId === usProvider.id)?.earned ?? 0)) < 0.005, true);
check("narrowing to the broker agrees with theirs",
  Math.abs(brokerNarrow.earned - (bookAll.owners.find((o) => o.providerId === broker.id)?.earned ?? 0)) < 0.005, true);
/* **The figure that used to sit still.** Sold is what makes the selector real:
   before attribution it was the whole book's total whoever was chosen. */
check("the broker's sold total is theirs, not the book's",
  brokerNarrow.soldUnits + brokerNarrow.soldPods > 0
    && brokerNarrow.soldPods < (bookAll.unattributedQty + brokerNarrow.soldPods + oursNarrow.soldPods), true);
/* Two: the deal they supplied themselves, plus the 40% just handed to them. */
check("they are on both deals they hold a slice of", brokerNarrow.deals, 2);
/* Two owners of one deal must add up to that deal, not to twice it. */
const dealPods = (await conn.get<{ q: number }>(
  `SELECT COALESCE(SUM(ls.qty), 0) AS q
     FROM consignment_placement_lines l
     JOIN consignment_line_sku ls ON ls.side = 'placed' AND ls.line_id = l.id
                                 AND ls.confirmed_at IS NOT NULL
    WHERE l.placement_id = ?`, [podPlacement]
))?.q ?? 0;
check("the two owners' shares of that deal add up to the deal",
  Math.abs(brokerNarrow.placedPods - 0.4 * Number(dealPods)) <= 1, true);
/* **A provider on nothing must read as nothing, not as everything.** That was
   the exact failure of the first two attempts: an unowned provider narrowed to
   the whole book. Made and removed here rather than reused, because every other
   provider in this test owns something. */
const stranger = await conn.tx(async (c) => {
  await c.run("INSERT INTO consignment_providers (name, created_at) VALUES (?, ?)",
    ["Smoke Stranger", nowIso()]);
  return (await c.get<{ id: number }>(
    "SELECT id FROM consignment_providers WHERE name = ? ORDER BY id DESC", ["Smoke Stranger"]))!.id;
});
const strangerNarrow = await providerBook(0, seller.id, stranger);
check("a provider on no deals shows nothing at all",
  [strangerNarrow.deals, strangerNarrow.placedUnits, strangerNarrow.soldUnits,
   strangerNarrow.earned, strangerNarrow.attributedGross],
  [0, 0, 0, 0, 0]);
await conn.run("DELETE FROM consignment_providers WHERE id = ?", [stranger]);

// --- the combined view ----------------------------------------------------
console.log("\ncombined view (warehouse 0)");
const all = await figuresByProvider(0);
check("scope 0 sees the same providers", all.length >= 2, true);
check("scope 0 still-out matches scope 1", all.find((f) => f.provider.id === broker.id)!.stillOut, 16);

// --- put the sandbox back -------------------------------------------------
/* So the run is repeatable, and so a failure to clean up shows as a figure
   that did not return to where it started rather than as silent drift. */
console.log("\ncleanup");
const placements = [ourPlacement, brokerPlacement, historical, nespresso, wfPlacement, podPlacement];
await conn.tx(async (c) => {
  /* Links point at document lines, so they go before the lines do. Deleting a
     line out from under a link would leave a row pointing at nothing, which is
     exactly the dangling state `line_id` carrying no foreign key cannot catch
     for us. */
  for (const p of placements) {
    await c.run(
      `DELETE FROM consignment_line_sku
        WHERE side = 'placed' AND line_id IN (
          SELECT id FROM consignment_placement_lines WHERE placement_id = ?)`,
      [p]
    );
  }
  await c.run(
    `DELETE FROM consignment_line_sku
      WHERE side = 'sold' AND line_id IN (
        SELECT rl.id FROM consignment_report_lines rl
          JOIN consignment_reports r ON r.id = rl.report_id
         WHERE r.seller_id = ?)`,
    [seller.id]
  );
  /* Allocations reference wires, settlements and placements, so they go
     first; then the wires and settlements they pointed at. */
  await c.run(
    "DELETE FROM consignment_wire_allocations WHERE wire_id IN (SELECT id FROM consignment_wires WHERE seller_id = ?)",
    [seller.id]
  );
  await c.run(
    "DELETE FROM consignment_wire_allocations WHERE report_id IN (SELECT id FROM consignment_reports WHERE seller_id = ?)",
    [seller.id]
  );
  for (const p of placements) {
    await c.run("DELETE FROM consignment_wire_allocations WHERE placement_id = ?", [p]);
    await c.run(
      `DELETE FROM consignment_report_lines
        WHERE placement_line_id IN (SELECT id FROM consignment_placement_lines WHERE placement_id = ?)`,
      [p]
    );
  }
  await c.run("DELETE FROM consignment_wires WHERE seller_id = ?", [seller.id]);
  /* The outgoing wire the pie test made, and every ownership row on these
     deals: owners point at a placement, so they go before the placements do. */
  await c.run("DELETE FROM consignment_wires WHERE direction = 'out' AND provider_id IN (?, ?)", [broker.id, wfProvider.id]);
  for (const p of placements) {
    await c.run("DELETE FROM consignment_placement_owners WHERE placement_id = ?", [p]);
    /* v78 — and the agreement the invoice was put into, with its owners and any
       settlement line that named it. The fixture makes those deals itself now,
       so a run that does not remove them leaves one behind per invoice. */
    await c.run(
      `DELETE FROM consignment_deal_owners WHERE deal_id IN
         (SELECT deal_id FROM consignment_placements WHERE id = ?)`, [p]
    );
    await c.run(
      `UPDATE consignment_report_lines SET deal_id = NULL WHERE deal_id IN
         (SELECT deal_id FROM consignment_placements WHERE id = ?)`, [p]
    );
  }
  await c.run("DELETE FROM consignment_report_lines WHERE report_id IN (SELECT id FROM consignment_reports WHERE seller_id = ?)", [seller.id]);
  await c.run("DELETE FROM consignment_files WHERE report_id IN (SELECT id FROM consignment_reports WHERE seller_id = ?)", [seller.id]);
  await c.run("DELETE FROM consignment_reports WHERE seller_id = ?", [seller.id]);
  for (const p of placements) {
    await c.run("DELETE FROM consignment_files WHERE placement_id = ?", [p]);
    await c.run("DELETE FROM consignment_placement_lines WHERE placement_id = ?", [p]);
    const owner = await c.get<{ deal_id: number | null }>(
      "SELECT deal_id FROM consignment_placements WHERE id = ?", [p]
    );
    await c.run("DELETE FROM consignment_placements WHERE id = ?", [p]);
    if (owner?.deal_id != null) {
      await c.run("DELETE FROM consignment_deals WHERE id = ?", [owner.deal_id]);
    }
  }
  await c.run("DELETE FROM consignment_providers WHERE id = ?", [broker.id]);
  await c.run("DELETE FROM consignment_providers WHERE id = ?", [wfProvider.id]);
  /* The agreement hangs off the sale, so it goes before the sale does. */
  await c.run(
    "DELETE FROM invoice_files WHERE bulk_move_id IN (SELECT id FROM bulk_moves WHERE buyer_id = ?)",
    [seller.id]
  );
  await c.run("DELETE FROM bulk_moves WHERE buyer_id = ?", [seller.id]);
  await c.run("DELETE FROM units WHERE source_id = ?", [source.id]);
  await c.run("DELETE FROM sources WHERE id = ?", [source.id]);
  await c.run("DELETE FROM catalog WHERE model_number = ?", [model]);
  await c.run("DELETE FROM buyers WHERE id = ?", [seller.id]);
});

const restored = await figuresByProvider(1);
const oursNow = restored.find((f) => f.provider.id === usProvider.id);
const oursWas = baseline.get(usProvider.id);
check("our still out is back where it started", Number(oursNow?.stillOut ?? 0), Number(oursWas?.stillOut ?? 0));
check("our owed is back where it started", Number(oursNow?.owedToUs ?? 0), Number(oursWas?.owedToUs ?? 0));
check("the broker is gone", restored.some((f) => f.provider.id === broker.id), false);
const finally_ = await fingerprint();
check("the warehouse is exactly as found", finally_, { ...before, units: before.units - 5, cleaned: before.cleaned - 5, moves: before.moves - 1 });

/* **Nothing of this test may survive it.**
   On 3 Sep 2026 one run leaked: it was started while a dev server held the same
   SQLite file, its cleanup transaction failed on the lock, and it exited without
   saying so. Every run after that captured its baseline *including* the leak, so
   "our still out is back where it started" kept passing while six placements,
   two providers, a seller and five units sat in the sandbox.

   A self-cleaning test that measures itself against a baseline taken after the
   leak cannot see the leak. So the leak is asserted directly, against names
   rather than against the run's own bookkeeping. */
const survivors = {
  providers: (await conn.all<{ name: string }>(
    "SELECT name FROM consignment_providers WHERE name LIKE 'Smoke%'")).map((r) => r.name),
  placements: (await conn.all<{ id: number }>(
    `SELECT id FROM consignment_placements WHERE id IN (${placements.map(() => "?").join(",")})`,
    placements)).map((r) => r.id),
  sellers: (await conn.all<{ name: string }>(
    "SELECT name FROM buyers WHERE name LIKE 'Smoke%'")).map((r) => r.name),
  sources: (await conn.all<{ name: string }>(
    "SELECT name FROM sources WHERE name LIKE 'Smoke%'")).map((r) => r.name),
  /* A deal is made per invoice now, so a run that forgets one leaves an
     agreement behind that owns nothing. */
  deals: (await conn.all<{ n: number }>(
    `SELECT COUNT(*) AS n FROM consignment_deals d
      WHERE NOT EXISTS (SELECT 1 FROM consignment_placements p WHERE p.deal_id = d.id)
        AND d.note LIKE 'made with the invoice%'`))[0]?.n ?? 0,
  units: (await conn.all<{ serial: string }>(
    "SELECT serial FROM units WHERE serial LIKE 'SMOKE-%'")).map((r) => r.serial),
  owners: (await conn.all<{ n: number }>(
    `SELECT COUNT(*) AS n FROM consignment_placement_owners
      WHERE placement_id IN (${placements.map(() => "?").join(",")})`, placements))[0]?.n ?? 0,
};
const leaked = Object.entries(survivors).filter(([, v]) => Array.isArray(v) ? v.length > 0 : v > 0);
check("the test left nothing behind",
  leaked.length === 0 ? "clean" : JSON.stringify(Object.fromEntries(leaked)), "clean");

console.log(failures === 0 ? "\nALL PASS\n" : `\n${failures} FAILED\n`);
process.exit(failures === 0 ? 0 : 1);

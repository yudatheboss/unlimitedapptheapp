/**
 * A pod fixture for the LOCAL SQLITE SANDBOX, so the consignment pages can be
 * opened with pods on both sides of the book.
 *
 * Refuses when DATABASE_URL is set, for the same reason the smoke test does.
 *
 *   node --experimental-strip-types --import ./scripts/ts-resolve.mjs scripts/pod-fixture.mts up
 *   node --experimental-strip-types --import ./scripts/ts-resolve.mjs scripts/pod-fixture.mts down
 */
import { db, nowIso } from "../src/lib/db.ts";
import { insertPlacement, insertReport, placementLines } from "../src/lib/consignment.ts";
import { linkLines, saveLink } from "../src/lib/consignment-skus.ts";

if (process.env.DATABASE_URL) {
  console.error("REFUSING: DATABASE_URL is set. This writes rows; sandbox only.");
  process.exit(1);
}

const conn = await db();
/* Marked rather than named, and hung off the seller the tab already picks, so
   the fixture lands on the screen somebody opens rather than on a second
   counterparty the page will never choose. Teardown deletes exactly the marked
   rows and nothing beside them. */
const MARK = "PODFIX";
const down = process.argv[2] === "down";

const clear = async () => {
  await conn.tx(async (c) => {
    await c.run(
      `DELETE FROM consignment_line_sku WHERE side = 'sold' AND line_id IN (
         SELECT rl.id FROM consignment_report_lines rl
           JOIN consignment_reports r ON r.id = rl.report_id WHERE r.channel = ?)`,
      [MARK]
    );
    await c.run(
      `DELETE FROM consignment_line_sku WHERE side = 'placed' AND line_id IN (
         SELECT pl.id FROM consignment_placement_lines pl
           JOIN consignment_placements p ON p.id = pl.placement_id WHERE p.order_number = ?)`,
      [MARK]
    );
    await c.run("DELETE FROM consignment_report_lines WHERE report_id IN (SELECT id FROM consignment_reports WHERE channel = ?)", [MARK]);
    await c.run("DELETE FROM consignment_reports WHERE channel = ?", [MARK]);
    await c.run("DELETE FROM consignment_placement_lines WHERE placement_id IN (SELECT id FROM consignment_placements WHERE order_number = ?)", [MARK]);
    await c.run("DELETE FROM consignment_placements WHERE order_number = ?", [MARK]);
  });
};

if (down) {
  await clear();
  console.log("fixture removed");
  process.exit(0);
}
await clear();

const s = (await conn.get<{ id: number }>(
  `SELECT b.id FROM buyers b
    WHERE EXISTS (SELECT 1 FROM consignment_placements p WHERE p.seller_id = b.id)
    ORDER BY (SELECT COUNT(*) FROM consignment_placements p WHERE p.seller_id = b.id) DESC, b.name
    LIMIT 1`
))!;
const provider = (await conn.get<{ id: number }>("SELECT id FROM consignment_providers ORDER BY is_us DESC, id LIMIT 1"))!;
const skuId = async (code: string) =>
  (await conn.get<{ id: number }>("SELECT id FROM consignment_skus WHERE sku = ?", [code]))!.id;
const pod = await skuId("VERTPOD");
const machine = await skuId("ENV120C");

const placement = await conn.tx((c) =>
  insertPlacement(c, {
    sellerId: s.id, providerId: provider.id, placedOn: "2026-08-14",
    terms: "straight", platformFeePct: 0, orderNumber: MARK, freight: null,
    bulkMoveBuyerId: null, bulkMoveAt: null, sellerSplitPct: 50, providerOfRemainderPct: 0,
    note: null, warehouseId: 1, createdBy: 1, createdAt: nowIso(),
    lines: [
      { sku: "ENV120C", name: "Vertuo Pop", qty: 24, cost: 40 },
      { sku: "VERTPOD", name: "45 x 10 CT Vertuo Pods", qty: 45, cost: 3 },
      { sku: "MISC", name: "Assorted, not read yet", qty: 6, cost: 10 },
    ],
  })
);
const report = await conn.tx((c) =>
  insertReport(c, {
    sellerId: s.id, periodStart: "2026-08-20", periodEnd: "2026-08-24",
    reportedOn: "2026-08-25", status: "confirmed", refunds: 120, eventIds: null,
    channel: MARK, partial: false, warehouseId: 1, createdBy: 1, createdAt: nowIso(),
    lines: [
      { sku: "ENV120C", name: "Vertuo Pop", qty_sold: 9, avg_price: 95, placement_line_id: null, match_confidence: null },
      { sku: null, name: "Vertuo Pods 30 CT", qty_sold: 62, avg_price: 25, placement_line_id: null, match_confidence: null },
      { sku: null, name: "Something unread", qty_sold: 3, avg_price: 15, placement_line_id: null, match_confidence: null },
    ],
  })
);

const pl = await placementLines(placement);
const rl = await linkLines("sold", report);
await conn.tx(async (c) => {
  const now = nowIso();
  await saveLink(c, { side: "placed", lineId: pl[0].id, skuId: machine, qty: 24, confirm: true, employeeId: 1, now });
  await saveLink(c, { side: "placed", lineId: pl[1].id, skuId: pod, qty: 450, confirm: true, employeeId: 1, now });
  await saveLink(c, { side: "sold", lineId: rl[0].id, skuId: machine, qty: 9, confirm: true, employeeId: 1, now });
  await saveLink(c, { side: "sold", lineId: rl[1].id, skuId: pod, qty: 1860, confirm: true, employeeId: 1, now });
});
console.log(`fixture up: placement ${placement}, report ${report}`);
process.exit(0);

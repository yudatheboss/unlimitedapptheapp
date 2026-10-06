import { NextResponse } from "next/server";
import * as XLSX from "@e965/xlsx";
import { getCurrentUser } from "@/lib/auth";
import { inventoryCounts } from "@/lib/metrics";
import { BRAND_NAMES, brandOf } from "@/lib/brand";
import { etToday } from "@/lib/format";
import { currentView, currentWarehouse } from "@/lib/warehouse";

/**
 * The whole inventory as a spreadsheet, one tab per condition.
 *
 * Owner, 6 Oct 2026: *"I want to be able to export my entire inventory, and I
 * want them to be separated by condition."* A lens on the Stock page, not a
 * second count: it reads `inventoryCounts`, the same rows the page draws, so the
 * file and the screen cannot disagree. It follows the page's brand and truck
 * filters, so with none picked it is everything in the building.
 *
 * **The building comes from the signed-in user, never from the request**, the
 * same rule as the consignment export: a number in the query string would let
 * anybody ask for the other warehouse's stock by editing it.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** In the building, in the order the floor works them. */
const CONDITIONS = [
  { state: "UNPROCESSED", label: "Unprocessed" },
  { state: "REPAIRED", label: "Tested" },
  { state: "CLEANED", label: "Cleaned" },
  { state: "NEW", label: "New in box" },
] as const;

function text(message: string, status: number) {
  return new NextResponse(message, { status, headers: { "content-type": "text/plain; charset=utf-8" } });
}

export async function GET(req: Request) {
  const user = await getCurrentUser();
  /* The Stock page's own guard: admin, partner and manager. */
  if (!user || !["admin", "partner", "manager"].includes(user.role)) return text("Not permitted.", 403);

  const url = new URL(req.url);
  const brandParam = url.searchParams.get("brand");
  const brand = brandParam && BRAND_NAMES.includes(brandParam) ? brandParam : null;
  const shipmentParam = Number(url.searchParams.get("shipment"));
  const shipmentId = Number.isInteger(shipmentParam) && shipmentParam > 0 ? shipmentParam : undefined;

  const here = await currentWarehouse(user);
  const view = await currentView(user);
  const scope = view.all ? 0 : here.id;

  const all = await inventoryCounts(scope, undefined, undefined, shipmentId);
  const rows = all
    .filter((r) => !brand || brandOf(r.itemName) === brand)
    .map((r) => ({ ...r, brand: brandOf(r.itemName) ?? "" }))
    .filter((r) => CONDITIONS.some((c) => (r.counts[c.state] ?? 0) > 0));

  const wb = XLSX.utils.book_new();
  const money = (n: number) => Math.round(n * 100) / 100;

  /* Every model on one tab, its conditions side by side. */
  const summary: (string | number)[][] = [
    ["Model", "Item", "Brand", "UPC", ...CONDITIONS.map((c) => c.label), "Total", "Price each", "Value"],
  ];
  const sum = { byState: CONDITIONS.map(() => 0), total: 0, value: 0 };
  for (const r of [...rows].sort((a, b) => a.itemName.localeCompare(b.itemName))) {
    const qty = CONDITIONS.map((c) => r.counts[c.state] ?? 0);
    const total = qty.reduce((a, b) => a + b, 0);
    qty.forEach((q, i) => (sum.byState[i] += q));
    sum.total += total;
    sum.value += total * r.avgPrice;
    summary.push([r.model, r.itemName, r.brand, r.upc ?? "", ...qty, total, money(r.avgPrice), money(total * r.avgPrice)]);
  }
  summary.push(["Total", "", "", "", ...sum.byState, sum.total, "", money(sum.value)]);
  const ws = XLSX.utils.aoa_to_sheet(summary);
  ws["!cols"] = [{ wch: 16 }, { wch: 44 }, { wch: 14 }, { wch: 15 }, ...CONDITIONS.map(() => ({ wch: 12 })), { wch: 8 }, { wch: 11 }, { wch: 12 }];
  XLSX.utils.book_append_sheet(wb, ws, "All conditions");

  /* Then one tab per condition, biggest pile first. */
  for (const c of CONDITIONS) {
    const these = rows
      .filter((r) => (r.counts[c.state] ?? 0) > 0)
      .sort((a, b) => (b.counts[c.state] ?? 0) - (a.counts[c.state] ?? 0));
    const sheet: (string | number)[][] = [["Model", "Item", "Brand", "UPC", "Quantity", "Price each", "Value"]];
    let qtyAll = 0;
    let valueAll = 0;
    for (const r of these) {
      const q = r.counts[c.state] ?? 0;
      qtyAll += q;
      valueAll += q * r.avgPrice;
      sheet.push([r.model, r.itemName, r.brand, r.upc ?? "", q, money(r.avgPrice), money(q * r.avgPrice)]);
    }
    sheet.push(["Total", "", "", "", qtyAll, "", money(valueAll)]);
    const s = XLSX.utils.aoa_to_sheet(sheet);
    s["!cols"] = [{ wch: 16 }, { wch: 44 }, { wch: 14 }, { wch: 15 }, { wch: 10 }, { wch: 11 }, { wch: 12 }];
    XLSX.utils.book_append_sheet(wb, s, `${c.label} (${qtyAll})`);
  }

  const buf = XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
  const where = view.all ? "both-buildings" : here.code;
  const filename = `inventory-${where}${brand ? `-${brand.replace(/[^A-Za-z0-9]+/g, "")}` : ""}-${etToday()}.xlsx`;
  return new NextResponse(new Uint8Array(buf), {
    headers: {
      "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "content-disposition": `attachment; filename="${filename}"`,
      "content-length": String(buf.length),
      "cache-control": "private, no-store",
    },
  });
}

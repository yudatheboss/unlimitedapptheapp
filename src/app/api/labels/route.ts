/* scope-ok: renders labels for serials it is handed. It reads no lists. */
import { NextRequest, NextResponse } from "next/server";
import { requireView } from "@/lib/auth";
import { logPrintRun } from "@/lib/prints";
import { db } from "@/lib/db";

/**
 * ZPL label export for Zebra printers.
 *
 * The printer renders the QR natively from its own ^BQ command, which is far
 * sharper and much faster than sending a rasterised image through the browser
 * driver — the difference matters at thousands of labels.
 *
 * Defaults to 2" x 1" at 203 dpi (406 x 203 dots).
 * Query: ?source=<id> [&model=X] [&since=ISO] [&all=1] [&dpi=203|300]
 */

/** ^ and ~ are ZPL control characters — strip them out of any user text. */
function zplSafe(s: string, max = 40): string {
  return s.replace(/[\^~]/g, " ").slice(0, max);
}

export async function GET(req: NextRequest) {
  const user = await requireView();

  const p = req.nextUrl.searchParams;
  const sourceId = Number(p.get("source"));
  if (!sourceId) return NextResponse.json({ error: "source required" }, { status: 400 });

  const model = p.get("model");
  const since = p.get("since");
  const all = p.get("all");
  const dpi = p.get("dpi") === "300" ? 300 : 203;

  // 2in x 1in in dots, and a QR magnification that keeps the code ~0.6in wide.
  const W = dpi === 300 ? 609 : 406;
  const H = dpi === 300 ? 304 : 203;
  const MAG = dpi === 300 ? 7 : 5;
  const textX = dpi === 300 ? 225 : 150;

  const where: string[] = ["u.source_id = ?"];
  const params: (string | number)[] = [sourceId];
  if (model) { where.push("u.model_number = ?"); params.push(model); }
  if (since && !all) { where.push("u.created_at >= ?"); params.push(since); }

  const conn = await db();
  const source = await conn.get<{ name: string }>("SELECT name FROM sources WHERE id = ?", [sourceId]);
  if (!source) return NextResponse.json({ error: "shipment not found" }, { status: 404 });

  const units = await conn.all<{ serial: string; model_number: string; item_name: string | null; condition: string }>(
    `SELECT u.serial, u.model_number, c.item_name, u.condition
     FROM units u LEFT JOIN catalog c ON c.model_number = u.model_number
     WHERE ${where.join(" AND ")}
     ORDER BY u.model_number, u.serial`,
    params
  );

  const labels = units.map((u) => {
    const name = zplSafe(u.item_name ?? u.model_number, 44);
    // Refurbished is the norm and needs no ink; NEW is what must be obvious.
    const badge = u.condition === "NEW" ? "NEW  " : "";
    return [
      "^XA",
      "^CI28",
      `^PW${W}`,
      `^LL${H}`,
      `^FO16,26^BQN,2,${MAG}^FDMA,${u.serial}^FS`,
      `^FO${textX},26^A0N,24,24^FB${W - textX - 12},2,3,L^FD${name}^FS`,
      `^FO${textX},92^A0N,20,20^FD${badge}${zplSafe(u.model_number, 22)}^FS`,
      `^FO${textX},124^A0N,17,17^FD${u.serial}^FS`,
      "^XZ",
    ].join("\n");
  });

  await logPrintRun({
    sourceId,
    modelNumber: model,
    format: "zpl",
    since: since && !all ? since : null,
    all: Boolean(all),
    serials: units.map((u) => u.serial),
    printedBy: user.id,
  });

  const filename = `${source.name.replace(/[^A-Za-z0-9]+/g, "-")}${model ? "-" + model : ""}-${units.length}labels.zpl`;

  return new NextResponse(labels.join("\n") + "\n", {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
    },
  });
}

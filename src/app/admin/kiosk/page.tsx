import { requireInventoryWrite } from "@/lib/auth";
import { db } from "@/lib/db";
import type { CatalogModel } from "@/lib/types";
import { KioskClient } from "./KioskClient";

export const dynamic = "force-dynamic";

/**
 * The labelling station.
 *
 * A screen for one job done thousands of times, so it is stripped to the two
 * things that job needs and nothing else — no navigation, no tables, no reading.
 * It runs on the warehouse PC with the USB scanner, which behaves as a keyboard:
 * it types the barcode and presses Enter, so Enter is always the action.
 */
export default async function KioskPage() {
  await requireInventoryWrite();
  const conn = await db();
  const catalog = await conn.all<CatalogModel>(
    "SELECT * FROM catalog ORDER BY item_name, model_number"
  );
  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-lg font-bold text-slate-500">Labelling station</h1>
      <KioskClient catalog={catalog} />
    </div>
  );
}

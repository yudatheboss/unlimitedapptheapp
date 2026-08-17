import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import type { CatalogModel } from "@/lib/types";
import { currentKiosk, capabilitiesOf, kioskTrashReasons } from "@/lib/kiosk";
import { KioskStation } from "./KioskStation";

export const dynamic = "force-dynamic";

/**
 * The labelling station.
 *
 * Deliberately outside `/admin`: this is not a person's screen and it never
 * shows the admin navigation. It signs in as itself, with its own code, and can
 * do exactly what an admin has granted it.
 */
export default async function KioskPage() {
  const kiosk = await currentKiosk();

  /* No login form here any more. A station signs in at `/login` like everyone
     else — one door, one habit — and is simply sent here instead of to the
     dashboard. Arriving without a session means the cookie has gone or the
     station was switched off, so it goes back to the same door. */
  if (!kiosk) redirect("/login");

  const conn = await db();
  const catalog = await conn.all<CatalogModel>(
    "SELECT * FROM catalog ORDER BY item_name, model_number"
  );
  const trucks = await conn.all<{ id: number; name: string }>(
    "SELECT id, name FROM shipments WHERE closed_at IS NULL AND warehouse_id = ? ORDER BY id DESC", [kiosk.warehouse_id ?? 1]
  );
  const trashReasons = await kioskTrashReasons();

  return (
    <KioskStation
      kioskName={kiosk.name}
      capabilities={capabilitiesOf(kiosk)}
      catalog={catalog}
      trucks={trucks}
      trashReasons={trashReasons}
    />
  );
}

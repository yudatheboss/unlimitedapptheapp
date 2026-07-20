import Link from "next/link";
import { canWrite, requireView } from "@/lib/auth";
import { db } from "@/lib/db";
import type { CatalogModel } from "@/lib/types";
import { Card, inputCls, btnCls, thCls, tdCls } from "@/components/ui";
import { InventoryTabs } from "@/components/InventoryTabs";
import { ModelQuantityGrid } from "@/components/ModelQuantityGrid";
import { createShipmentAction } from "./actions";
import { fmtDateTime } from "@/lib/format";

export const dynamic = "force-dynamic";

export default async function IntakePage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const me = await requireView();
  const writable = canWrite(me);
  const { error } = await searchParams;
  const conn = await db();
  const catalog = await conn.all<CatalogModel>("SELECT * FROM catalog ORDER BY item_name");
  const shipments = await conn.all<{
    id: number; name: string; track: string;
    created_at: string; total: number; labeled: number;
  }>(
    `SELECT src.id, src.name, src.track, src.created_at,
            COUNT(u.serial) AS total,
            COALESCE(SUM(CASE WHEN u.state = 'LABELED' THEN 1 ELSE 0 END), 0) AS labeled
     FROM sources src LEFT JOIN units u ON u.source_id = src.id
     GROUP BY src.id, src.name, src.track, src.created_at
     ORDER BY src.id DESC`
  );

  return (
    <div className="flex flex-col gap-6">
      <InventoryTabs active="intake" />

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          {error}
        </div>
      )}

      {writable && (
        <Card title="New shipment">
          {catalog.length === 0 ? (
            <p className="text-sm text-slate-500">
              Your catalog is empty, so there&apos;s nothing to count yet.{" "}
              <Link href="/admin/catalog" className="font-medium text-sky-700 hover:underline">
                Add your models
              </Link>{" "}
              — upload the sheet once and it&apos;s here for every future truck.
            </p>
          ) : (
            <form action={createShipmentAction} className="flex flex-col gap-4">
              <div className="grid grid-cols-1 items-end gap-3 sm:grid-cols-[2fr_1fr]">
                <label className="flex flex-col gap-1">
                  <span className="text-xs font-medium text-slate-500">Shipment name</span>
                  <input name="name" placeholder='e.g. "Shipment 3"' required className={inputCls} />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-xs font-medium text-slate-500">Type</span>
                  <select name="track" className={inputCls} defaultValue="main">
                    <option value="main">Regular shipment</option>
                    <option value="returns">Returns batch</option>
                  </select>
                </label>
              </div>
              <div>
                <div className="mb-2 text-sm font-medium text-slate-600">
                  How many of each came in?
                </div>
                <ModelQuantityGrid catalog={catalog} />
              </div>
              <div>
                <button className={btnCls}>Create shipment &amp; print stickers</button>
              </div>
            </form>
          )}
        </Card>
      )}

      <Card title="Shipments">
        {shipments.length === 0 ? (
          <p className="text-sm text-slate-500">
            No shipments yet. {writable ? "Log the first one above." : ""}
          </p>
        ) : (
          <table className="w-full">
            <thead>
              <tr className="border-b border-slate-200">
                <th className={thCls}>Shipment</th>
                <th className={thCls}>Type</th>
                <th className={thCls}>Machines</th>
                <th className={thCls}>Awaiting stickers</th>
                <th className={thCls}>Logged</th>
              </tr>
            </thead>
            <tbody>
              {shipments.map((s) => (
                <tr key={s.id} className="border-b border-slate-100 hover:bg-slate-50">
                  <td className={tdCls}>
                    <Link href={`/admin/intake/${s.id}`} className="font-medium text-sky-700 hover:underline">
                      {s.name}
                    </Link>
                  </td>
                  <td className={tdCls}>{s.track === "returns" ? "Returns batch" : "Shipment"}</td>
                  <td className={tdCls}>{s.total}</td>
                  <td className={tdCls}>
                    {s.labeled > 0 ? <span className="font-semibold text-amber-700">{s.labeled}</span> : "—"}
                  </td>
                  <td className={`${tdCls} text-xs`}>{fmtDateTime(s.created_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </div>
  );
}

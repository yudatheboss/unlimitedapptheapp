import Link from "next/link";
import { canWrite, requireView } from "@/lib/auth";
import { db } from "@/lib/db";
import { SOURCE_KINDS, type CatalogModel } from "@/lib/types";
import { Card, inputCls, btnCls, thCls, tdCls } from "@/components/ui";
import { InventoryTabs } from "@/components/InventoryTabs";
import { ModelQuantityGrid } from "@/components/ModelQuantityGrid";
import StartStagePicker from "@/components/StartStagePicker";
import ConditionPicker from "@/components/ConditionPicker";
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
    id: number; name: string; track: string; kind: string;
    created_at: string; total: number;
  }>(
    `SELECT src.id, src.name, src.track, src.kind, src.created_at,
            COUNT(u.serial) AS total
     FROM sources src LEFT JOIN units u ON u.source_id = src.id
     GROUP BY src.id, src.name, src.track, src.kind, src.created_at
     ORDER BY src.id DESC`
  );
  const kindLabel = (k: string) =>
    SOURCE_KINDS.find((x) => x.value === k)?.short ?? "Shipment";

  return (
    <div className="flex flex-col gap-6">
      <InventoryTabs active="intake" />

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          {error}
        </div>
      )}

      {writable && (
        <Card title="New batch">
          {catalog.length === 0 ? (
            <p className="text-sm text-slate-500">
              Your catalog is empty, so there&apos;s nothing to count yet.{" "}
              <Link href="/admin/catalog" className="font-medium text-sky-700 hover:underline">
                Add your models
              </Link>{" "}
              — upload the sheet once and it&apos;s here for every batch after that.
            </p>
          ) : (
            <form action={createShipmentAction} className="flex flex-col gap-4">
              <div className="grid grid-cols-1 items-end gap-3 sm:grid-cols-[2fr_1fr]">
                <label className="flex flex-col gap-1">
                  <span className="text-xs font-medium text-slate-500">Batch name</span>
                  <input
                    name="name"
                    placeholder='e.g. "Shipment 3" or "Warehouse — back shelves"'
                    required
                    className={inputCls}
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-xs font-medium text-slate-500">Type</span>
                  <select name="kind" className={inputCls} defaultValue="shipment">
                    {SOURCE_KINDS.map((k) => (
                      <option key={k.value} value={k.value}>{k.label}</option>
                    ))}
                  </select>
                </label>
              </div>
              <div>
                <div className="mb-2 text-sm font-medium text-slate-600">
                  How many of each are there?
                </div>
                <ModelQuantityGrid catalog={catalog} />
              </div>
              <StartStagePicker />
              <ConditionPicker />
              <div>
                <button className={btnCls}>Create batch &amp; print stickers</button>
              </div>
            </form>
          )}
        </Card>
      )}

      <Card title="Batches">
        {shipments.length === 0 ? (
          <p className="text-sm text-slate-500">
            No batches yet. {writable ? "Log the first one above." : ""}
          </p>
        ) : (
          <table className="w-full">
            <thead>
              <tr className="border-b border-slate-200">
                <th className={thCls}>Batch</th>
                <th className={thCls}>Type</th>
                <th className={thCls}>Machines</th>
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
                  <td className={tdCls}>{kindLabel(s.kind)}</td>
                  <td className={tdCls}>{s.total}</td>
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

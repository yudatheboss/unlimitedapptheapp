import Link from "next/link";
import { canManageInventory, requireView } from "@/lib/auth";
import { db } from "@/lib/db";
import { SOURCE_KINDS, type CatalogModel } from "@/lib/types";
import { Card, inputCls, btnCls, thCls, tdCls } from "@/components/ui";
import { InventoryTabs } from "@/components/InventoryTabs";
import { IntakeComposer } from "@/components/IntakeComposer";
import BatchOptions from "@/components/BatchOptions";
import { createShipmentAction } from "./actions";
import { fmtDateTime } from "@/lib/format";

export const dynamic = "force-dynamic";

export default async function IntakePage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const me = await requireView();
  const writable = canManageInventory(me); // admins and managers log batches
  const { error } = await searchParams;
  const conn = await db();
  const catalog = await conn.all<CatalogModel>("SELECT * FROM catalog ORDER BY item_name");
  const shipmentOptions = await conn.all<{ id: number; name: string }>(
    "SELECT id, name FROM shipments ORDER BY name"
  );
  const batches = await conn.all<{
    id: number; name: string; track: string; kind: string;
    created_at: string; total: number; creator: string | null; creator_role: string | null; shipment: string | null;
  }>(
    `SELECT src.id, src.name, src.track, src.kind, src.created_at,
            COUNT(u.serial) AS total,
            e.name AS creator, e.role AS creator_role, sh.name AS shipment
     FROM sources src
     LEFT JOIN units u ON u.source_id = src.id
     LEFT JOIN employees e ON e.id = src.created_by
     LEFT JOIN shipments sh ON sh.id = src.shipment_id
     WHERE src.kind <> 'returns'
     GROUP BY src.id, src.name, src.track, src.kind, src.created_at, e.name, e.role, sh.name
     ORDER BY src.id DESC`
  );
  /* Returns, counted separately, with how many carry a slip. `linked` is the
     count of machines whose reference Amazon actually recognised — a typo is
     never stored, so this is a true count of what can be priced, not of what
     somebody typed. */
  const returnBatches = await conn.all<{
    id: number; name: string; created_at: string; total: number; linked: number; creator: string | null;
  }>(
    `SELECT src.id, src.name, src.created_at,
            COUNT(u.serial) AS total,
            COUNT(r.serial) AS linked,
            e.name AS creator
     FROM sources src
     LEFT JOIN units u ON u.source_id = src.id
     LEFT JOIN unit_return_ref r ON r.serial = u.serial AND r.superseded_at IS NULL
     LEFT JOIN employees e ON e.id = src.created_by
     WHERE src.kind = 'returns'
     GROUP BY src.id, src.name, src.created_at, e.name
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
            <form action={createShipmentAction} className="flex flex-col gap-5">
              {/* Kind, truck and contents in one place: each answer decides what
                  the next question means, so they belong together rather than
                  scattered across a switch, a dropdown and a wall of boxes. */}
              <IntakeComposer catalog={catalog} shipments={shipmentOptions} />
              <label className="flex max-w-md flex-col gap-1">
                <span className="text-xs font-medium text-slate-500">Name this batch</span>
                <input
                  name="name"
                  placeholder='e.g. "Pallet 2" or "Back shelves"'
                  required
                  className={inputCls}
                />
              </label>
              {/* Untouched — the condition and start-stage picker already works. */}
              <BatchOptions />
              <div>
                <button className={btnCls}>Create batch &amp; print stickers</button>
              </div>
            </form>
          )}
        </Card>
      )}

      {/* Two lists, not one with a Type column. A returns batch and a shipment
          are different things that happen to share a table, and the whole point
          of the switch above is that the two are never confused. Splitting them
          here means a returns batch can be found without reading every row. */}
      {/* Both lists fold away. They are reference — you look one up when you
          need it — and open they pushed the form that people actually use off
          the top of the screen. */}
      <details className="rounded-xl border border-amber-200 bg-white shadow-sm">
        <summary className="cursor-pointer px-4 py-3 text-sm font-semibold text-amber-900">
          Return batches · {returnBatches.length}
        </summary>
        <div className="border-t border-amber-100 p-4">
        {returnBatches.length === 0 ? (
          <p className="text-sm text-slate-500">
            No returns logged yet. {writable ? "Flip the switch above to log one." : ""}
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="border-b border-slate-200">
                  <th className={thCls}>Batch</th>
                  <th className={thCls}>Machines</th>
                  <th className={thCls}>Linked to Amazon</th>
                  <th className={thCls}>Logged by</th>
                  <th className={thCls}>When</th>
                </tr>
              </thead>
              <tbody>
                {returnBatches.map((s) => (
                  <tr key={s.id} className="border-b border-slate-100 hover:bg-amber-50/50">
                    <td className={tdCls}>
                      <span className="mr-2 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-amber-900">
                        Return
                      </span>
                      <Link href={`/admin/intake/${s.id}`} className="font-medium text-sky-700 hover:underline">
                        {s.name}
                      </Link>
                    </td>
                    <td className={tdCls}>{s.total}</td>
                    <td className={tdCls}>
                      {Number(s.linked) > 0 ? (
                        <span className="font-semibold text-emerald-700">
                          {s.linked} of {s.total}
                        </span>
                      ) : (
                        <span className="text-slate-400">none yet</span>
                      )}
                    </td>
                    <td className={`${tdCls} text-xs`}>
                      {s.creator ?? <span className="text-slate-300">—</span>}
                    </td>
                    <td className={`${tdCls} text-xs text-slate-500`}>{fmtDateTime(s.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        </div>
      </details>

      <details className="rounded-xl border border-slate-200 bg-white shadow-sm">
        <summary className="cursor-pointer px-4 py-3 text-sm font-semibold text-slate-700">
          All batches · {batches.length}
        </summary>
        <div className="border-t border-slate-100 p-4">
        {batches.length === 0 ? (
          <p className="text-sm text-slate-500">
            No batches yet. {writable ? "Log the first one above." : ""}
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="border-b border-slate-200">
                  <th className={thCls}>Batch</th>
                  <th className={thCls}>Shipment</th>
                  <th className={thCls}>Type</th>
                  <th className={thCls}>Machines</th>
                  <th className={thCls}>Created by</th>
                  <th className={thCls}>Logged</th>
                </tr>
              </thead>
              <tbody>
                {batches.map((s) => (
                  <tr key={s.id} className="border-b border-slate-100 hover:bg-slate-50">
                    <td className={tdCls}>
                      <Link href={`/admin/intake/${s.id}`} className="font-medium text-sky-700 hover:underline">
                        {s.name}
                      </Link>
                    </td>
                    <td className={`${tdCls} text-slate-600`}>{s.shipment ?? <span className="text-slate-300">—</span>}</td>
                    <td className={tdCls}>{kindLabel(s.kind)}</td>
                    <td className={tdCls}>{s.total}</td>
                    <td className={`${tdCls} text-xs`}>
                      {s.creator ? (
                        <>
                          {s.creator}
                          <span className="text-slate-400"> · {s.creator_role}</span>
                        </>
                      ) : (
                        <span className="text-slate-300">—</span>
                      )}
                    </td>
                    <td className={`${tdCls} text-xs`}>{fmtDateTime(s.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        </div>
      </details>
    </div>
  );
}

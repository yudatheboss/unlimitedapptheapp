import { notFound } from "next/navigation";
import Link from "next/link";
import { canWrite, requireView } from "@/lib/auth";
import { db } from "@/lib/db";
import type { CatalogModel, Source } from "@/lib/types";
import { Card, StateBadge, btnCls, btnSecondary, tdCls, thCls } from "@/components/ui";
import { addToUntestedAction, addUnitsAction } from "../actions";
import { ModelQuantityGrid } from "@/components/ModelQuantityGrid";

export const dynamic = "force-dynamic";

export default async function SourceDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ msg?: string; error?: string }>;
}) {
  const me = await requireView();
  const writable = canWrite(me);
  const { id } = await params;
  const { msg, error } = await searchParams;
  const conn = await db();
  const source = await conn.get<Source>("SELECT * FROM sources WHERE id = ?", [Number(id)]);
  if (!source) notFound();

  const catalog = await conn.all<CatalogModel>("SELECT * FROM catalog ORDER BY item_name");

  const perModel = await conn.all<{ model_number: string; item_name: string | null; state: string; n: number }>(
    `SELECT u.model_number, c.item_name, u.state, COUNT(*) AS n
     FROM units u LEFT JOIN catalog c ON c.model_number = u.model_number
     WHERE u.source_id = ? GROUP BY u.model_number, c.item_name, u.state ORDER BY u.model_number`,
    [source!.id]
  );

  const models = new Map<string, { itemName: string; counts: Record<string, number>; total: number }>();
  for (const r of perModel) {
    if (!models.has(r.model_number)) {
      models.set(r.model_number, { itemName: r.item_name ?? r.model_number, counts: {}, total: 0 });
    }
    const m = models.get(r.model_number)!;
    m.counts[r.state] = Number(r.n);
    m.total += Number(r.n);
  }
  const labeledCount = perModel.filter((r) => r.state === "LABELED").reduce((a, b) => a + Number(b.n), 0);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-center justify-between">
        <div>
          <Link href="/admin/intake" className="text-xs text-sky-700 hover:underline">← All shipments</Link>
          <h1 className="text-xl font-bold">{source!.name}</h1>
          <div className="text-sm text-slate-500">{source!.track === "returns" ? "Returns batch" : "Shipment"}</div>
        </div>
        <Link href={`/admin/intake/${source!.id}/print`} className={btnSecondary}>
          🖨 Print stickers
        </Link>
      </div>

      {msg && <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{msg}</div>}
      {error && <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>}

      {writable && (
      <Card title="Add more machines to this shipment">
        {catalog.length === 0 ? (
          <p className="text-sm text-slate-500">
            Your catalog is empty.{" "}
            <Link href="/admin/catalog" className="font-medium text-sky-700 hover:underline">
              Add your models
            </Link>{" "}
            first.
          </p>
        ) : (
          <form action={addUnitsAction}>
            <input type="hidden" name="source_id" value={source!.id} />
            <ModelQuantityGrid catalog={catalog} />
            <div className="mt-4">
              <button className={btnCls}>Add machines &amp; print stickers</button>
            </div>
          </form>
        )}
      </Card>
      )}

      {writable && (
      <Card title="Sticker them, then add to Untested">
        <div className="flex items-center justify-between gap-4">
          <p className="text-sm text-slate-500">
            <span className="font-semibold text-slate-700">{labeledCount}</span> machines stickered and waiting.
          </p>
          <form action={addToUntestedAction}>
            <input type="hidden" name="source_id" value={source!.id} />
            <button className={btnCls} disabled={labeledCount === 0}>
              Add {labeledCount} machines to Untested
            </button>
          </form>
        </div>
      </Card>
      )}

      <Card title="Machines in this shipment">
        <table className="w-full">
          <thead>
            <tr className="border-b border-slate-200">
              <th className={thCls}>Item</th>
              <th className={thCls}>Model</th>
              <th className={thCls}>Total</th>
              <th className={thCls}>By state</th>
            </tr>
          </thead>
          <tbody>
            {models.size === 0 && (
              <tr><td colSpan={4} className={tdCls}>No machines yet — add quantities above.</td></tr>
            )}
            {[...models.entries()].map(([model, m]) => (
              <tr key={model} className="border-b border-slate-100">
                <td className={`${tdCls} font-medium`}>{m.itemName}</td>
                <td className={`${tdCls} font-mono text-xs`}>{model}</td>
                <td className={tdCls}>{m.total}</td>
                <td className={tdCls}>
                  <div className="flex flex-wrap gap-1.5">
                    {Object.entries(m.counts).map(([state, n]) => (
                      <span key={state} className="inline-flex items-center gap-1">
                        <StateBadge state={state} />
                        <span className="text-xs font-semibold">{n}</span>
                      </span>
                    ))}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </div>
  );
}

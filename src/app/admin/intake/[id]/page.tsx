import { notFound } from "next/navigation";
import Link from "next/link";
import { requireAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import type { Source } from "@/lib/types";
import { Card, StateBadge, btnCls, btnSecondary, inputCls, tdCls, thCls } from "@/components/ui";
import { addToUntestedAction, manualLineAction, uploadExcelAction } from "../actions";

export const dynamic = "force-dynamic";

export default async function SourceDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ msg?: string; error?: string }>;
}) {
  await requireAdmin();
  const { id } = await params;
  const { msg, error } = await searchParams;
  const conn = await db();
  const source = await conn.get<Source>("SELECT * FROM sources WHERE id = ?", [Number(id)]);
  if (!source) notFound();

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
          <Link href="/admin/intake" className="text-xs text-sky-700 hover:underline">← All sources</Link>
          <h1 className="text-xl font-bold">{source.name}</h1>
          <div className="text-sm text-slate-500">{source.track} track · {source.excel_filename ?? "no file uploaded yet"}</div>
        </div>
        <div className="flex gap-2">
          <Link href={`/admin/intake/${source.id}/print`} className={btnSecondary}>
            🖨 Print sticker packs
          </Link>
        </div>
      </div>

      {msg && <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{msg}</div>}
      {error && <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error === "nofile" ? "Choose a file first." : error}</div>}

      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="1 · Upload the Excel file">
          <p className="mb-3 text-sm text-slate-500">
            Columns: <span className="font-mono">model number · item name · quantity</span>
          </p>
          <form action={uploadExcelAction} className="flex flex-wrap items-center gap-3">
            <input type="hidden" name="source_id" value={source.id} />
            <input type="file" name="file" accept=".xlsx,.xls,.csv" required className="text-sm" />
            <button className={btnCls}>Upload &amp; generate codes</button>
          </form>
        </Card>

        <Card title="Or add a line manually">
          <form action={manualLineAction} className="flex flex-wrap items-center gap-3">
            <input type="hidden" name="source_id" value={source.id} />
            <input name="model" placeholder="Model number" required className={`${inputCls} w-40`} />
            <input name="name" placeholder="Item name (new models)" className={`${inputCls} w-44`} />
            <input name="quantity" type="number" min="1" placeholder="Qty" required className={`${inputCls} w-24`} />
            <button className={btnCls}>Add units</button>
          </form>
        </Card>
      </div>

      <Card title="2 · Print stickers">
        <p className="text-sm text-slate-500">
          One pack per model, model name on the pack header.{" "}
          <Link href={`/admin/intake/${source.id}/print`} className="font-medium text-sky-700 hover:underline">
            Open the print page →
          </Link>
        </p>
      </Card>

      <Card title="3 · Add to Untested Inventory">
        <div className="flex items-center justify-between gap-4">
          <p className="text-sm text-slate-500">
            <span className="font-semibold text-slate-700">{labeledCount}</span> labeled units waiting.
          </p>
          <form action={addToUntestedAction}>
            <input type="hidden" name="source_id" value={source.id} />
            <button className={btnCls} disabled={labeledCount === 0}>
              Add {labeledCount} units to Untested
            </button>
          </form>
        </div>
      </Card>

      <Card title="Units in this source">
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
              <tr><td colSpan={4} className={tdCls}>No units yet — upload the Excel file above.</td></tr>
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

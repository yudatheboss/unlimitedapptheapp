import { requireAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import type { CatalogModel } from "@/lib/types";
import { money2 } from "@/lib/format";
import { Card, inputCls, btnCls, tdCls, thCls } from "@/components/ui";
import { SettingsTabs } from "@/components/SettingsTabs";
import { upsertModelAction } from "./actions";

export const dynamic = "force-dynamic";

export default async function CatalogPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  await requireAdmin();
  const { error } = await searchParams;
  const conn = await db();
  const models = await conn.all<CatalogModel>("SELECT * FROM catalog ORDER BY item_name");
  const missingProfit = models.filter((m) => m.avg_net_profit === 0);

  return (
    <div className="flex flex-col gap-6">
      <SettingsTabs active="/admin/catalog" />
      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          Model number and item name are required.
        </div>
      )}
      {missingProfit.length > 0 && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
          ⚠ No avg net profit set (sales won&apos;t count): {missingProfit.map((m) => m.item_name).join(", ")}
        </div>
      )}

      <Card>
        <table className="w-full">
          <thead>
            <tr className="border-b border-slate-200">
              <th className={thCls}>Item name</th>
              <th className={thCls}>Model number</th>
              <th className={thCls}>Avg net profit / unit</th>
              <th className={thCls}>Avg shipping / unit</th>
              <th className={thCls}>Testing</th>
            </tr>
          </thead>
          <tbody>
            {models.map((m) => (
              <tr key={m.model_number} className="border-b border-slate-100">
                <td className={`${tdCls} font-medium`}>{m.item_name}</td>
                <td className={`${tdCls} font-mono text-xs`}>{m.model_number}</td>
                <td className={`${tdCls} ${m.avg_net_profit === 0 ? "font-semibold text-amber-600" : ""}`}>
                  {money2(m.avg_net_profit)}
                </td>
                <td className={tdCls}>{money2(m.avg_shipping_cost)}</td>
                <td className={tdCls}>
                  {m.skip_testing ? (
                    <span className="text-slate-500">skips testing → straight to cleaning</span>
                  ) : (
                    "tested first"
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>

      <details className="rounded-xl border border-slate-200 bg-white shadow-sm">
        <summary className="cursor-pointer select-none px-4 py-3 text-sm font-semibold text-sky-700">
          + Add / edit a model
        </summary>
        <form action={upsertModelAction} className="grid grid-cols-1 gap-3 border-t border-slate-100 p-4 sm:grid-cols-3">
          <input name="model" placeholder="Model number (e.g. SMB5000A)" required className={inputCls} />
          <input name="name" placeholder='Item name (e.g. "Specialista")' required className={inputCls} />
          <input name="profit" type="number" step="0.01" placeholder="Avg net profit $" className={inputCls} />
          <input name="shipping" type="number" step="0.01" placeholder="Avg shipping $" className={inputCls} />
          <label className="flex items-center gap-2 text-sm text-slate-600">
            <input type="checkbox" name="skip_testing" className="h-4 w-4" />
            Skips testing (straight to cleaning, like the Vertuos)
          </label>
          <div>
            <button className={btnCls}>Save model</button>
          </div>
        </form>
      </details>
    </div>
  );
}

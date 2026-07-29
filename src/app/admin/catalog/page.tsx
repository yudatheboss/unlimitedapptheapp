import { canSeeFinance, canWrite, requireView } from "@/lib/auth";
import { db } from "@/lib/db";
import type { CatalogModel } from "@/lib/types";
import { money2 } from "@/lib/format";
import { Card, inputCls, btnCls, tdCls, thCls } from "@/components/ui";
import { SettingsTabs } from "@/components/SettingsTabs";
import { upsertModelAction } from "./actions";
import { CatalogUpload } from "./CatalogUpload";
import ItemPricing from "./ItemPricing";
import ScrapRoute from "./ScrapRoute";

export const dynamic = "force-dynamic";

export default async function CatalogPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; msg?: string }>;
}) {
  const me = await requireView();
  const writable = canWrite(me);
  const showMoney = canSeeFinance(me); // managers see the model list + UPC for QR, never prices
  const { error, msg } = await searchParams;
  const conn = await db();
  const models = await conn.all<CatalogModel>("SELECT * FROM catalog ORDER BY item_name");
  const missingPrice = models.filter((m) => m.avg_price === 0);

  return (
    <div className="flex flex-col gap-6">
      <SettingsTabs active="/admin/catalog" />

      {msg && <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{msg}</div>}
      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          {error === "1"
            ? "Use a valid model number, item name, and non-negative sale price."
            : error === "nofile"
              ? "Choose a file first."
              : error}
        </div>
      )}
      {showMoney && missingPrice.length > 0 && (
        <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-600">
          <span className="font-medium text-slate-700">
            {missingPrice.length} model{missingPrice.length === 1 ? " has" : "s have"} no price yet.
          </span>{" "}
          That is fine — you can take them in and print stickers today. They just count as $0 when
          sold, so add the prices before you start shipping them:{" "}
          {missingPrice.map((m) => m.item_name).join(", ")}
        </div>
      )}

      {writable && (
      <Card title="Upload catalog sheet">
          <CatalogUpload
            existing={models.map((m) => ({
              model_number: m.model_number,
              item_name: m.item_name,
              avg_price: Number(m.avg_price),
              upc: m.upc ?? null,
            }))}
          />
      </Card>
      )}

      <Card>
        <table className="w-full">
          <thead>
            <tr className="border-b border-slate-200">
              <th className={thCls}>Item name</th>
              <th className={thCls}>Model number</th>
              <th className={thCls}>UPC</th>
              <th className={thCls}>When scrapped</th>
              {showMoney && <th className={thCls}>Sale price</th>}
              {showMoney && <th className={thCls}>Shipping avg</th>}
              {showMoney && <th className={thCls}>New price</th>}
            </tr>
          </thead>
          <tbody>
            {models.length === 0 && (
              <tr><td colSpan={showMoney ? 7 : 4} className={tdCls}>No models yet — upload the catalog sheet above.</td></tr>
            )}
            {models.map((m) => (
              <tr key={m.model_number} className="border-b border-slate-100">
                <td className={`${tdCls} font-medium`}>{m.item_name}</td>
                <td className={`${tdCls} font-mono text-xs`}>{m.model_number}</td>
                <td className={`${tdCls} font-mono text-xs text-slate-400`}>{m.upc || "—"}</td>
                <td className={tdCls}>
                  <ScrapRoute model={m.model_number} route={m.scrap_route ?? null} writable={writable} />
                </td>
                {showMoney && (
                  <td className={tdCls}>
                    <ItemPricing
                      model={m.model_number}
                      itemName={m.item_name}
                      avgPrice={Number(m.avg_price)}
                      amazon={m.price_amazon ?? null}
                      ebay={m.price_ebay ?? null}
                      single={m.price_single ?? null}
                      channel={m.price_channel ?? "single"}
                      shipAvg={m.ship_avg ?? null}
                      writable={writable}
                    />
                  </td>
                )}
                {showMoney && (
                  <td className={`${tdCls} tabular-nums text-slate-500`}>
                    {m.ship_avg == null ? "—" : money2(Number(m.ship_avg))}
                  </td>
                )}
                {showMoney && (
                  <td className={`${tdCls} text-slate-500`}>
                    {m.price_new === null || m.price_new === undefined ? "—" : money2(Number(m.price_new))}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </Card>

      {writable && (
      <details className="rounded-xl border border-slate-200 bg-white shadow-sm">
        <summary className="cursor-pointer select-none px-4 py-3 text-sm font-semibold text-sky-700">
          + Add / edit a single model
        </summary>
        <form action={upsertModelAction} className="grid grid-cols-1 gap-3 border-t border-slate-100 p-4 sm:grid-cols-3">
          <input name="model" placeholder="Model number (e.g. SMB5000A)" required className={inputCls} />
          <input name="name" placeholder='Item name (e.g. "Specialista")' required className={inputCls} />
          <input name="price" type="number" step="0.01" placeholder="Refurbished price $" className={inputCls} />
          <input name="price_new" type="number" step="0.01" placeholder="New price $ (optional)" className={inputCls} />
          <input name="upc" placeholder="UPC (optional)" className={inputCls} />
          <div>
            <button className={btnCls}>Save model</button>
          </div>
        </form>
      </details>
      )}
    </div>
  );
}

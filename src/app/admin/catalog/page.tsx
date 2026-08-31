import { canEditCatalog, canSetPrice, canWrite, requireView } from "@/lib/auth";
import { db } from "@/lib/db";
import type { CatalogModel } from "@/lib/types";
import { Card, tdCls, thCls } from "@/components/ui";
import { SettingsTabs } from "@/components/SettingsTabs";
import { CatalogUpload } from "./CatalogUpload";
import { ModelForm } from "./ModelForm";
import ScrapRoute from "./ScrapRoute";
import ModelPrice from "./ModelPrice";
import CategoryPick from "./CategoryPick";
import { canScrap, type Category } from "@/lib/category";

export const dynamic = "force-dynamic";

export default async function CatalogPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; msg?: string }>;
}) {
  const me = await requireView();
  const writable = canWrite(me);
  /* A manager may describe a model. He may not price one, upload the sheet, or
     change where a scrapped machine goes. See `canEditCatalog`. */
  const canEdit = canEditCatalog(me);
  const { error, msg } = await searchParams;
  const conn = await db();
  const models = await conn.all<CatalogModel>("SELECT * FROM catalog ORDER BY item_name");

  /* scope-ok: deliberately BOTH buildings. The catalog is shared — one price per
     model, not one per site — so "is this blank worth filling" is a question
     about every machine we hold, wherever it sits. Scoping this to the current
     building would hide New York's 767 webcams from a Florida admin and make the
     list look shorter than the problem is. */
  const heldRows = await conn.all<{ model_number: string; n: number }>(
    `SELECT model_number, COUNT(*) AS n FROM units
      WHERE state IN ('UNPROCESSED','REPAIRED','CLEANED','NEW')
      GROUP BY model_number`
  );
  const held = new Map(heldRows.map((r) => [r.model_number, Number(r.n)]));
  const priceOf = (m: CatalogModel) => Number(m.avg_price ?? 0);
  /* The price editor is the partner's one write. Everything else on this page
     stays behind `writable`, which is admin-only. */
  const canPrice = canSetPrice(me);

  /* Unpriced models that we actually hold, worst first. Ten rows here is most
     of the missing value; three hundred rows sorted by name is an afternoon. */
  const missing = canPrice
    ? models
        .filter((m) => priceOf(m) <= 0 && (held.get(m.model_number) ?? 0) > 0)
        .sort((a, b) => (held.get(b.model_number) ?? 0) - (held.get(a.model_number) ?? 0))
    : [];
  const unpricedUnits = missing.reduce((a, m) => a + (held.get(m.model_number) ?? 0), 0);
  const valued = models.reduce((a, m) => a + priceOf(m) * (held.get(m.model_number) ?? 0), 0);

  return (
    <div className="flex flex-col gap-6">
      <SettingsTabs active="/admin/catalog" isAdmin={me.role === "admin"} />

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
      {/* Adding or editing a model is the thing done most often, so it is the
          thing at the top. It used to sit *below* the whole catalog, which meant
          scrolling past three hundred rows to reach a form with three fields in
          it — and reaching an existing model meant retyping its number exactly.
          Both are now one dropdown. */}
      {canEdit && (
      <Card title="Add / edit a model">
        <ModelForm
          models={models.map((m) => ({
            model_number: m.model_number,
            item_name: m.item_name,
            upc: m.upc ?? null,
          }))}
        />
      </Card>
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

      {canPrice && missing.length > 0 && (
        <Card title={`Missing prices · ${unpricedUnits.toLocaleString()} machines counted as $0`}>
          <p className="-mt-1 mb-3 max-w-2xl text-xs text-slate-500">
            One price per model: what a machine is worth to us. Inventory value uses it and
            nothing else. Click a dash to set one. Sorted by how many machines are on the
            shelf, so the top of this list is most of the missing value.
          </p>
          <div className="max-h-96 overflow-y-auto rounded-xl border border-slate-200">
            <table className="w-full">
              <tbody>
                {missing.map((m) => (
                  <tr key={m.model_number} className="border-b border-slate-100 last:border-0">
                    <td className={`${tdCls} font-medium`}>{m.item_name}</td>
                    <td className={`${tdCls} font-mono text-xs text-slate-400`}>{m.model_number}</td>
                    <td className={`${tdCls} text-right text-xs text-slate-500`}>
                      {(held.get(m.model_number) ?? 0).toLocaleString()} on hand
                    </td>
                    <td className={`${tdCls} text-right`}>
                      <ModelPrice
                        model={m.model_number}
                        price={priceOf(m) || null}
                        units={held.get(m.model_number) ?? 0}
                        editable
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* The whole catalog, folded away. It is reference — looked at
          occasionally, scrolled past constantly. */}
      <details className="rounded-xl border border-slate-200 bg-white shadow-sm">
        <summary className="cursor-pointer select-none px-4 py-3 text-sm font-semibold text-slate-700">
          All {models.length} model{models.length === 1 ? "" : "s"}
          {canPrice && (
            <span className="ml-2 font-normal text-slate-400">
              · stock valued at ${Math.round(valued).toLocaleString()}
            </span>
          )}
        </summary>
        <div className="border-t border-slate-100">
          <table className="w-full">
            <thead>
              <tr className="border-b border-slate-200">
                <th className={thCls}>Item name</th>
                <th className={thCls}>Model number</th>
                <th className={thCls}>UPC</th>
                {canPrice && <th className={`${thCls} text-right`}>Price</th>}
                <th className={thCls}>Kind</th>
                <th className={thCls}>When scrapped</th>
              </tr>
            </thead>
            <tbody>
              {models.length === 0 && (
                <tr><td colSpan={canPrice ? 6 : 5} className={tdCls}>No models yet — upload the catalog sheet above.</td></tr>
              )}
              {models.map((m) => (
                <tr key={m.model_number} className="border-b border-slate-100">
                  <td className={`${tdCls} font-medium`}>{m.item_name}</td>
                  <td className={`${tdCls} font-mono text-xs`}>{m.model_number}</td>
                  <td className={`${tdCls} font-mono text-xs text-slate-400`}>{m.upc || "—"}</td>
                  {canPrice && (
                    <td className={`${tdCls} text-right`}>
                      <ModelPrice
                        model={m.model_number}
                        price={priceOf(m) || null}
                        units={held.get(m.model_number) ?? 0}
                        editable
                      />
                    </td>
                  )}
                  <td className={tdCls}>
                    <CategoryPick
                      model={m.model_number}
                      category={(m.category as Category) ?? null}
                      writable={canEdit}
                    />
                  </td>
                  <td className={tdCls}>
                    {/* **Only a coffee machine can be scrapped.** Everything else
                        is put aside when it breaks, so offering salvage, warranty
                        or trash on a drone is offering a decision nobody makes. */}
                    {canScrap(m.category as Category) ? (
                      <ScrapRoute model={m.model_number} route={m.scrap_route ?? null} writable={writable} />
                    ) : (
                      <span className="text-xs text-slate-400">Put aside — not scrapped</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}

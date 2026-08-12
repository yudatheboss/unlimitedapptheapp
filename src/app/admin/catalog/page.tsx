import { canWrite, requireView } from "@/lib/auth";
import { db } from "@/lib/db";
import type { CatalogModel } from "@/lib/types";
import { Card, tdCls, thCls } from "@/components/ui";
import { SettingsTabs } from "@/components/SettingsTabs";
import { CatalogUpload } from "./CatalogUpload";
import { ModelForm } from "./ModelForm";
import ScrapRoute from "./ScrapRoute";

export const dynamic = "force-dynamic";

export default async function CatalogPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; msg?: string }>;
}) {
  const me = await requireView();
  const writable = canWrite(me);
  const { error, msg } = await searchParams;
  const conn = await db();
  const models = await conn.all<CatalogModel>("SELECT * FROM catalog ORDER BY item_name");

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
      {writable && (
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

      {/* The whole catalog, folded away. It is reference — looked at
          occasionally, scrolled past constantly. */}
      <details className="rounded-xl border border-slate-200 bg-white shadow-sm">
        <summary className="cursor-pointer select-none px-4 py-3 text-sm font-semibold text-slate-700">
          All {models.length} model{models.length === 1 ? "" : "s"}
        </summary>
        <div className="border-t border-slate-100">
          <table className="w-full">
            <thead>
              <tr className="border-b border-slate-200">
                <th className={thCls}>Item name</th>
                <th className={thCls}>Model number</th>
                <th className={thCls}>UPC</th>
                <th className={thCls}>When scrapped</th>
              </tr>
            </thead>
            <tbody>
              {models.length === 0 && (
                <tr><td colSpan={4} className={tdCls}>No models yet — upload the catalog sheet above.</td></tr>
              )}
              {models.map((m) => (
                <tr key={m.model_number} className="border-b border-slate-100">
                  <td className={`${tdCls} font-medium`}>{m.item_name}</td>
                  <td className={`${tdCls} font-mono text-xs`}>{m.model_number}</td>
                  <td className={`${tdCls} font-mono text-xs text-slate-400`}>{m.upc || "—"}</td>
                  <td className={tdCls}>
                    <ScrapRoute model={m.model_number} route={m.scrap_route ?? null} writable={writable} />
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

import { canWrite, requireView } from "@/lib/auth";
import { soldModels } from "@/lib/pricing";
import { money2 } from "@/lib/format";
import { Card } from "@/components/ui";
import { SettingsTabs } from "@/components/SettingsTabs";
import PriceRow from "./PriceRow";

export const dynamic = "force-dynamic";

export default async function PricingPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; msg?: string }>;
}) {
  const me = await requireView();
  const writable = canWrite(me);
  const { error, msg } = await searchParams;
  const rows = await soldModels();

  const unpricedUnits = rows.reduce((n, r) => n + Number(r.unpriced), 0);
  const unpricedModels = rows.filter((r) => Number(r.unpriced) > 0).length;

  return (
    <div className="flex flex-col gap-6">
      <SettingsTabs active="/admin/pricing" />

      {msg && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
          {msg}
        </div>
      )}
      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>
      )}

      <Card title="Price the things you already sold">
        <p className="text-sm text-slate-500">
          You don&apos;t have to price anything before you ship it. When a machine is fulfilled it
          records whatever price the catalog had at that moment — and if there wasn&apos;t one, it
          records <span className="font-semibold text-slate-700">$0</span>. Come here afterwards, say
          what a model actually sells for, and those sales are corrected and the price is used from
          then on.
        </p>
        <p className="mt-2 text-sm text-slate-500">
          Set a price again later and it applies from that day forward — the months before it stay
          exactly as they were. Use it or ignore it: if you keep prices up to date on the Catalog
          tab, there will never be anything on this page to fix.
        </p>

        {rows.length > 0 && (
          <div className="mt-4 flex flex-wrap gap-3">
            <div className="rounded-lg border border-slate-200 px-3 py-2">
              <div className="text-xl font-bold text-slate-800">{rows.length}</div>
              <div className="text-xs text-slate-500">models sold</div>
            </div>
            <div className="rounded-lg border border-slate-200 px-3 py-2">
              <div className={`text-xl font-bold ${unpricedUnits ? "text-amber-600" : "text-slate-800"}`}>
                {unpricedUnits}
              </div>
              <div className="text-xs text-slate-500">
                sales recorded as $0{unpricedModels ? ` · ${unpricedModels} model${unpricedModels === 1 ? "" : "s"}` : ""}
              </div>
            </div>
          </div>
        )}
      </Card>

      {rows.length === 0 ? (
        <Card>
          <p className="text-sm text-slate-500">
            Nothing has been fulfilled yet. Once machines start shipping, every model that went out
            shows up here so you can set what it sold for.
          </p>
        </Card>
      ) : (
        <div className="flex flex-col gap-3">
          {rows.map((r) => (
            <PriceRow
              key={r.model_number}
              model={r.model_number}
              itemName={r.item_name ?? r.model_number}
              catalogPrice={Number(r.catalog_price)}
              sold={Number(r.sold)}
              unpriced={Number(r.unpriced)}
              firstSale={r.first_sale}
              lastSale={r.last_sale}
              pricedAt={r.priced_at === null ? null : Number(r.priced_at)}
              writable={writable}
            />
          ))}
        </div>
      )}

      {unpricedUnits > 0 && (
        <p className="text-xs text-slate-400">
          Those {unpricedUnits} sales are currently worth {money2(0)} on the dashboard and in
          Finance. Pricing them here updates both.
        </p>
      )}
    </div>
  );
}

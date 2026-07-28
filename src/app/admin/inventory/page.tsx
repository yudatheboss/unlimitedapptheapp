import Link from "next/link";
import { canSeeFinance, canWrite, requireView } from "@/lib/auth";
import { db } from "@/lib/db";
import { inventoryCounts } from "@/lib/metrics";
import { Card, StateBadge, stateLabel, inputCls, btnCls, tdCls, thCls } from "@/components/ui";
import { InventoryTabs } from "@/components/InventoryTabs";
import { NavSelect } from "@/components/NavFilters";
import { money } from "@/lib/format";
import { returnIntakeAction } from "../returns/actions";
import InventoryChart from "./InventoryChart";

export const dynamic = "force-dynamic";

/** Still in the warehouse — this is "what do I actually have". */
const IN_BUILDING = ["UNPROCESSED", "REPAIRED", "CLEANED", "NEW"] as const;
/** Already gone — historical, kept for the record. */
const LEFT_BUILDING = ["FULFILLED", "BUYER", "TRASH"] as const;

const BLURB: Record<string, string> = {
  UNPROCESSED: "no work done yet",
  REPAIRED: "ready to clean",
  CLEANED: "ready to sell",
  NEW: "new in box, ready to sell",
  FULFILLED: "shipped to customers",
  BUYER: "sold to clients",
  TRASH: "written off",
};

/** How many models the chart shows before you ask for the rest. */
const CHART_TOP_N = 12;

export default async function InventoryPage({
  searchParams,
}: {
  searchParams: Promise<{
    track?: string; source?: string; msg?: string; error?: string;
    state?: string; measure?: string; all?: string;
  }>;
}) {
  const me = await requireView();
  const writable = canWrite(me);
  const showMoney = canSeeFinance(me); // managers see counts, never dollar values
  const { track = "main", source, msg, error, state, measure, all } = await searchParams;
  const isReturns = track === "returns";

  // Clicking a stage tile filters the whole page — headline, chart and table —
  // to that stage, so "what new stock do I hold" is one click, not a new screen.
  const stageFilter = IN_BUILDING.includes(state as (typeof IN_BUILDING)[number])
    ? (state as (typeof IN_BUILDING)[number])
    : null;
  const activeStates: readonly string[] = stageFilter ? [stageFilter] : IN_BUILDING;
  // Money is the default lens — it answers "where is my capital sitting" —
  // but both numbers are always printed, so the toggle only re-sizes the bars.
  const byValue = showMoney && measure !== "qty";
  const showAll = all === "1";

  const conn = await db();
  const sources = await conn.all<{ id: number; name: string; track: string }>(
    "SELECT id, name, track FROM sources ORDER BY id DESC"
  );
  const sourceId = source ? Number(source) : undefined;
  const rows = await inventoryCounts(track, sourceId);

  const totals: Record<string, number> = {};
  for (const st of [...IN_BUILDING, ...LEFT_BUILDING]) totals[st] = 0;
  for (const r of rows) for (const st of Object.keys(totals)) totals[st] += r.counts[st] ?? 0;

  const inBuildingTotal = IN_BUILDING.reduce((a, st) => a + totals[st], 0);
  const leftTotal = LEFT_BUILDING.reduce((a, st) => a + totals[st], 0);

  // Both the graph and the per-model table answer "what do I actually have",
  // so they count only what is still in the building (or the one stage being
  // filtered to). A fulfilled, sold or trashed unit is not inventory.
  //
  // Sorted by whichever measure is showing — biggest pile first. This used to
  // inherit inventoryCounts' all-time ordering, so a model with 500 shipped and
  // 2 on the floor outranked one with 100 on the floor, and the chart looked
  // arbitrary.
  const stockRows = rows
    .map((r) => {
      const units = activeStates.reduce((a, st) => a + (r.counts[st] ?? 0), 0);
      return { ...r, inBuilding: units, value: units * r.avgPrice };
    })
    .filter((r) => r.inBuilding > 0)
    .sort((a, b) => (byValue ? b.value - a.value : b.inBuilding - a.inBuilding));

  // Dollars sitting in the building: each model's retail value (avg_price) times
  // how many of it are still here, totalled and split by pipeline stage.
  const stockValue = stockRows.reduce((a, r) => a + r.value, 0);
  const stockUnits = stockRows.reduce((a, r) => a + r.inBuilding, 0);
  const valueByState: Record<string, number> = {};
  for (const st of IN_BUILDING) {
    valueByState[st] = rows.reduce((a, r) => a + (r.counts[st] ?? 0) * r.avgPrice, 0);
  }

  // Filter links keep whatever else is set (batch, measure, expanded).
  const href = (over: Record<string, string | null>) => {
    const p = new URLSearchParams();
    const base: Record<string, string | null> = {
      track: track === "main" ? null : track,
      source: source ?? null,
      state: stageFilter,
      measure: byValue ? null : "qty",
      all: showAll ? "1" : null,
      ...over,
    };
    for (const [k, v] of Object.entries(base)) if (v) p.set(k, v);
    const q = p.toString();
    return `/admin/inventory${q ? `?${q}` : ""}`;
  };
  const chartRows = showAll ? stockRows : stockRows.slice(0, CHART_TOP_N);
  const hidden = stockRows.length - chartRows.length;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <InventoryTabs active={isReturns ? "returns" : "stock"} />
        <div className="w-52">
          <NavSelect
            param="source"
            value={source ?? ""}
            allLabel="All batches"
            options={sources
              .filter((s) => (isReturns ? s.track === "returns" : s.track === "main"))
              .map((s) => ({ value: String(s.id), label: s.name }))}
          />
        </div>
      </div>

      {msg && <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{msg}</div>}
      {error && <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>}

      {isReturns && writable && (
        <Card title="Add a return">
          <form action={returnIntakeAction} className="flex flex-wrap items-center gap-3">
            <input
              name="serial"
              placeholder="Scan or type the unit's serial"
              required
              className={`${inputCls} max-w-md font-mono`}
            />
            <button className={btnCls}>Add to returns</button>
          </form>
        </Card>
      )}

      {/* In the building — the number that answers "what do I have" */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div>
            <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              {stageFilter ? `In the building · ${stateLabel(stageFilter)}` : "In the building"}
            </div>
            <div className="mt-1 text-4xl font-bold tracking-tight text-slate-900">
              {stageFilter ? stockUnits : inBuildingTotal}
              <span className="ml-1 text-lg font-semibold text-slate-400">units</span>
            </div>
          </div>
          {showMoney && (
            <div className="text-right">
              <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                {stageFilter ? "Value of this stage" : "Inventory value on hand"}
              </div>
              <div className="mt-1 text-4xl font-bold tracking-tight text-emerald-700">
                {money(stockValue)}
              </div>
            </div>
          )}
        </div>
        {/* Each tile is a filter. Clicking one narrows the whole page to that
            stage; clicking the active one clears it. */}
        <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
          {IN_BUILDING.map((st) => {
            const on = stageFilter === st;
            return (
              <Link
                key={st}
                href={href({ state: on ? null : st })}
                aria-pressed={on}
                className={`rounded-xl border p-3 transition ${
                  on
                    ? "border-slate-900 bg-slate-900/[0.04] ring-1 ring-slate-900"
                    : "border-slate-200 hover:border-slate-400 hover:bg-slate-50"
                }`}
              >
                <StateBadge state={st} />
                <div className="mt-1 text-2xl font-bold">{totals[st]}</div>
                <div className="text-[11px] text-slate-400">{BLURB[st]}</div>
                {showMoney && <div className="mt-1 text-xs font-semibold text-emerald-700">{money(valueByState[st])}</div>}
              </Link>
            );
          })}
        </div>
        {stageFilter && (
          <div className="mt-3 text-xs text-slate-500">
            Showing <span className="font-semibold text-slate-700">{stateLabel(stageFilter)}</span> only ·{" "}
            <Link href={href({ state: null })} className="font-medium text-sky-700 hover:underline">
              show all stages
            </Link>
          </div>
        )}
      </section>

      {/* Left the building — historical, deliberately quieter */}
      <section>
        <div className="mb-2 flex items-baseline gap-2">
          <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
            Left the building
          </span>
          <span className="text-xs text-slate-400">{leftTotal} all-time</span>
        </div>
        <div className="grid grid-cols-3 gap-3">
          {LEFT_BUILDING.map((st) => (
            <div key={st} className="rounded-xl border border-slate-200 bg-slate-50/60 p-3">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                {stateLabel(st)}
              </div>
              <div className="mt-0.5 text-xl font-semibold text-slate-600">{totals[st]}</div>
              <div className="text-[11px] text-slate-400">{BLURB[st]}</div>
            </div>
          ))}
        </div>
      </section>

      {stockRows.length > 0 && (
        <Card title={stageFilter ? `${stateLabel(stageFilter)}, by model` : "In the building, by model"}>
          <div className="-mt-1 mb-3 flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-slate-500">
              {showAll ? `All ${stockRows.length} models` : `Top ${chartRows.length} of ${stockRows.length} models`}
              {" · "}bars sized by <span className="font-semibold text-slate-700">{byValue ? "value" : "quantity"}</span>
              {showMoney && " · each row shows both"}
            </p>
            <div className="flex items-center gap-1 text-xs">
              {showMoney && (
                <>
                  <Link
                    href={href({ measure: null })}
                    className={`rounded-lg px-2.5 py-1 font-medium ${byValue ? "bg-slate-900 text-white" : "border border-slate-300 bg-white text-slate-600"}`}
                  >
                    Value
                  </Link>
                  <Link
                    href={href({ measure: "qty" })}
                    className={`rounded-lg px-2.5 py-1 font-medium ${!byValue ? "bg-slate-900 text-white" : "border border-slate-300 bg-white text-slate-600"}`}
                  >
                    Quantity
                  </Link>
                </>
              )}
              {hidden > 0 && (
                <Link href={href({ all: "1" })} className="ml-2 rounded-lg border border-slate-300 bg-white px-2.5 py-1 font-medium text-sky-700">
                  Show all {stockRows.length}
                </Link>
              )}
              {showAll && stockRows.length > CHART_TOP_N && (
                <Link href={href({ all: null })} className="ml-2 rounded-lg border border-slate-300 bg-white px-2.5 py-1 font-medium text-sky-700">
                  Show top {CHART_TOP_N}
                </Link>
              )}
            </div>
          </div>
          <InventoryChart
            rows={chartRows.map((r) => ({ itemName: r.itemName, model: r.model, counts: r.counts, avgPrice: r.avgPrice }))}
            states={activeStates}
            measure={byValue ? "value" : "qty"}
            showMoney={showMoney}
          />
          {hidden > 0 && (
            <p className="mt-2 text-center text-xs text-slate-400">
              {hidden} smaller model{hidden === 1 ? "" : "s"} not shown — all {stockRows.length} are in the table below.
            </p>
          )}
        </Card>
      )}

      <Card title={`Every model${stageFilter ? ` · ${stateLabel(stageFilter)}` : " in the building"} (${stockRows.length})`}>
        {stockRows.length === 0 ? (
          <p className="text-sm text-slate-500">
            Nothing in the building.{" "}
            <Link href="/admin/intake" className="font-medium text-sky-700 hover:underline">
              Log a batch
            </Link>{" "}
            to add machines.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="border-b border-slate-200">
                  <th className={thCls}>Item</th>
                  {activeStates.map((st) => (
                    <th key={st} className={`${thCls} text-center`}>{stateLabel(st)}</th>
                  ))}
                  <th className={`${thCls} text-center`}>In stock</th>
                  {showMoney && <th className={`${thCls} text-right`}>Value</th>}
                </tr>
              </thead>
              <tbody>
                {/* Keyed by model + name: one model can appear twice —
                    refurbished and new-in-box — so the model number alone is
                    not a unique key. */}
                {stockRows.map((r) => (
                  <tr key={`${r.model}|${r.itemName}`} className="border-b border-slate-100 hover:bg-slate-50">
                    <td className={tdCls}>
                      <div className="font-medium">{r.itemName}</div>
                      {r.upc && (
                        <div className="font-mono text-[10px] text-slate-400">UPC {r.upc}</div>
                      )}
                      <div className="font-mono text-xs text-slate-400">{r.model}</div>
                    </td>
                    {activeStates.map((st) => (
                      <td key={st} className={`${tdCls} text-center ${r.counts[st] ? "font-semibold" : "text-slate-300"}`}>
                        {r.counts[st] ?? 0}
                      </td>
                    ))}
                    <td className={`${tdCls} text-center font-bold`}>{r.inBuilding}</td>
                    {showMoney && <td className={`${tdCls} text-right font-semibold text-emerald-700`}>{money(r.value)}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}

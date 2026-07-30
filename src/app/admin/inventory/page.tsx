import Link from "next/link";
import { canSeeFinance, requireView } from "@/lib/auth";
import { db } from "@/lib/db";
import {
  addedToday,
  dispositionByModel,
  dispositionCounts,
  inventoryCounts,
  returnedUnits,
  returnsSummary,
  unitsByDisposition,
} from "@/lib/metrics";
import { DISPOSITION_LABELS, type Disposition } from "@/lib/types";
import { Card, StateBadge, stateLabel, tdCls, thCls } from "@/components/ui";
import { InventoryTabs } from "@/components/InventoryTabs";
import { NavSelect } from "@/components/NavFilters";
import { fmtDateTime, money } from "@/lib/format";
import InventoryChart from "./InventoryChart";
import ReturnsArrivals from "./ReturnsArrivals";

export const dynamic = "force-dynamic";

/** Still in the warehouse — this is "what do I actually have". */
const IN_BUILDING = ["UNPROCESSED", "REPAIRED", "CLEANED", "NEW"] as const;
/** Already gone — historical, kept for the record. */
const LEFT_BUILDING = ["FULFILLED", "BUYER", "TRASH"] as const;

/** Pill colours for the four scrap piles, so each reads as its own thing. */
const PILE_ACCENT: Record<string, string> = {
  parts: "bg-sky-100 text-sky-800",
  salvage: "bg-violet-100 text-violet-800",
  warranty: "bg-amber-100 text-amber-800",
  trash: "bg-slate-200 text-slate-700",
};

const BLURB: Record<string, string> = {
  UNPROCESSED: "no work done yet",
  REPAIRED: "ready to clean",
  CLEANED: "ready to sell",
  NEW: "new in box, ready to sell",
  FULFILLED: "shipped to customers",
  BUYER: "sold to clients",
  TRASH: "written off",
};

export default async function InventoryPage({
  searchParams,
}: {
  searchParams: Promise<{
    track?: string; shipment?: string; msg?: string; error?: string; state?: string; view?: string;
  }>;
}) {
  const me = await requireView();
  const showMoney = canSeeFinance(me); // managers see counts, never dollar values
  const { track = "main", shipment, msg, error, state, view } = await searchParams;
  // Returns aren't a separate inventory — this is a lens over the same stock,
  // showing only machines that carry a "came back on" date.
  const isReturns = view === "returns";
  // The four piles a scrapped machine can land in. Clicking a disposition tile
  // opens that pile as a serial-level list, the same way returns does.
  const PILES: Disposition[] = ["parts", "salvage", "warranty", "trash"];
  const pile = PILES.includes(view as Disposition) ? (view as Disposition) : null;

  // Clicking a stage tile filters the whole page — headline, chart and table —
  // to that stage, so "what new stock do I hold" is one click, not a new screen.
  const stageFilter = IN_BUILDING.includes(state as (typeof IN_BUILDING)[number])
    ? (state as (typeof IN_BUILDING)[number])
    : null;
  const activeStates: readonly string[] = stageFilter ? [stageFilter] : IN_BUILDING;
  // One lens, not two. A bar's length can only honestly encode one number, so
  // it encodes value — the "where is my capital" question — and every row
  // prints its unit count alongside. Managers see no money, so they get
  // quantity-sized bars instead.
  const byValue = showMoney;

  const conn = await db();
  // Batches are logged many times a day off random shelves, so filtering by one
  // is noise. Shipments — the group a batch rolls up under — are the unit that
  // actually means something, so that is the only filter offered, and only once
  // some exist.
  const shipments = await conn.all<{ id: number; name: string }>(
    "SELECT id, name FROM shipments ORDER BY name"
  );
  const shipmentId = shipment ? Number(shipment) : undefined;
  const rows = await inventoryCounts(track, undefined, shipmentId);

  const totals: Record<string, number> = {};
  for (const st of [...IN_BUILDING, ...LEFT_BUILDING]) totals[st] = 0;
  for (const r of rows) for (const st of Object.keys(totals)) totals[st] += r.counts[st] ?? 0;

  const inBuildingTotal = IN_BUILDING.reduce((a, st) => a + totals[st], 0);
  // Sold-and-gone (shipped + client bulk) vs pulled-from-stock (everything in
  // the four scrap piles). Kept separate so each section counts its own thing.
  const soldGoneTotal = totals.FULFILLED + totals.BUYER;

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

  // Filter links keep whatever else is set (batch, stage).
  const href = (over: Record<string, string | null>) => {
    const p = new URLSearchParams();
    const base: Record<string, string | null> = {
      track: track === "main" ? null : track,
      shipment: shipment ?? null,
      state: stageFilter,
      ...over,
    };
    for (const [k, v] of Object.entries(base)) if (v) p.set(k, v);
    const q = p.toString();
    return `/admin/inventory${q ? `?${q}` : ""}`;
  };

  // Stock with no price would draw a zero-length bar and read as "we have none
  // of these" — which is the opposite of the truth. Those models are pulled out
  // of the chart and called out as an action instead: they are real machines
  // whose worth nobody can see until a price is set.
  const unpriced = showMoney ? stockRows.filter((r) => r.avgPrice <= 0) : [];
  const chartRows = showMoney ? stockRows.filter((r) => r.avgPrice > 0) : stockRows;

  // The returns lens: the same stock, narrowed to machines carrying a
  // "came back on" date, plus the ledger of what happened to each of them.
  const rsum = isReturns ? await returnsSummary() : null;
  const ledger = isReturns ? await returnedUnits(300) : [];
  // The four scrap piles, split the same way this page is filtered so the tiles
  // always add up to the trash total shown. The pile list only loads when open.
  const disp = await dispositionCounts(track, shipmentId);
  const pileRows = pile ? await unitsByDisposition(pile, 300, track, shipmentId) : [];
  const pileByModel = pile ? await dispositionByModel(pile, track, shipmentId) : [];
  const intake = await addedToday();

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <InventoryTabs active="stock" />
        {shipments.length > 0 && (
          <div className="w-52">
            <NavSelect
              param="shipment"
              value={shipment ?? ""}
              allLabel="All shipments"
              options={shipments.map((s) => ({ value: String(s.id), label: s.name }))}
            />
          </div>
        )}
      </div>

      {msg && <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{msg}</div>}
      {error && <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>}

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
        {/* Each tile is a filter, and "All stages" is one of them. Making the
            way back a tile in the same row — rather than a button that only
            appears once you have filtered — means the full set of choices is
            always visible and you return by clicking where you clicked out. */}
        <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-5">
          <Link
            href={href({ state: null })}
            aria-pressed={!stageFilter}
            className={`rounded-xl border p-3 transition ${
              !stageFilter
                ? "border-slate-900 bg-slate-900/[0.04] ring-1 ring-slate-900"
                : "border-slate-200 hover:border-slate-400 hover:bg-slate-50"
            }`}
          >
            <span className="inline-flex items-center rounded-full bg-slate-800 px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-white">
              All stages
            </span>
            <div className="mt-1 text-2xl font-bold">{inBuildingTotal}</div>
            <div className="text-[11px] text-slate-400">everything in the building</div>
            {showMoney && (
              <div className="mt-1 text-xs font-semibold text-emerald-700">
                {money(IN_BUILDING.reduce((a, st) => a + valueByState[st], 0))}
              </div>
            )}
          </Link>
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

        {/* Returns are the same stock seen through a different lens, so the way
            in sits with the stage filters rather than in a tab of its own. */}
        <div className="mt-3">
          <Link
            href={isReturns ? href({ view: null }) : href({ view: "returns", state: null })}
            aria-pressed={isReturns}
            className={`inline-flex items-center gap-2 rounded-xl border px-3 py-2 text-sm transition ${
              isReturns
                ? "border-amber-500 bg-amber-50 text-amber-900 ring-1 ring-amber-500"
                : "border-slate-200 text-slate-600 hover:border-slate-400 hover:bg-slate-50"
            }`}
          >
            <span>↩</span>
            <span className="font-semibold">Returns</span>
            <span className="text-xs text-slate-500">
              {isReturns ? "showing — click to go back to all stock" : "machines that came back"}
            </span>
          </Link>
        </div>

        {/* What came in today. Deliberately a quiet line, not a tile — worth a
            glance, but it isn't what this page is about. Opens in place. */}
        {intake.total > 0 && (
          <details className="mt-3 border-t border-slate-100 pt-3">
            <summary className="cursor-pointer select-none text-xs text-slate-500 marker:text-slate-300">
              <span className="font-semibold text-slate-700">+{intake.total}</span> machine
              {intake.total === 1 ? "" : "s"} added today
              <span className="text-slate-400">
                {" "}· {intake.batches.length} batch{intake.batches.length === 1 ? "" : "es"} — see them
              </span>
            </summary>
            <table className="mt-2 w-full">
              <tbody>
                {intake.batches.map((b) => (
                  <tr key={b.sourceId} className="border-b border-slate-100 last:border-0">
                    <td className="py-1.5 pr-2 text-sm">
                      <Link href={`/admin/intake/${b.sourceId}`} className="font-medium text-sky-700 hover:underline">
                        {b.name}
                      </Link>
                      {b.creator && <span className="ml-2 text-xs text-slate-400">{b.creator}</span>}
                    </td>
                    <td className="py-1.5 text-right text-sm font-semibold tabular-nums">{b.units}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        )}
      </section>

      {/* The returns lens. Same stock, narrowed to what came back, with the
          ledger of what has happened to each one since. */}
      {isReturns && rsum && (
        <>
          <section className="rounded-2xl border border-amber-200 bg-amber-50/40 p-5">
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
              <div>
                <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">Came in today</div>
                <div className="mt-1 text-3xl font-bold text-slate-900">{rsum.receivedToday}</div>
                {showMoney && (
                  <div className="text-sm font-bold text-amber-700">{money(rsum.receivedTodayValue)}</div>
                )}
                <div className="text-[11px] text-slate-400">worth of product back</div>
              </div>
              <div>
                <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">Returns in stock</div>
                <div className="mt-1 text-3xl font-bold text-slate-900">{rsum.inStock}</div>
                {showMoney && (
                  <div className="text-sm font-bold text-amber-700">{money(rsum.inStockValue)}</div>
                )}
                <div className="text-[11px] text-slate-400">waiting to be resold</div>
              </div>
              <div>
                <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">Sold today</div>
                <div className="mt-1 text-3xl font-bold text-slate-900">{rsum.soldToday}</div>
                {showMoney && (
                  <div className="text-sm font-bold text-emerald-700">{money(rsum.soldTodayValue)}</div>
                )}
                <div className="text-[11px] text-slate-400">recovered today</div>
              </div>
              <div>
                <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">Resold, all time</div>
                <div className="mt-1 text-3xl font-bold text-slate-900">{rsum.resoldAllTime}</div>
                {showMoney && (
                  <div className="text-sm font-bold text-emerald-700">{money(rsum.resoldValue)}</div>
                )}
                <div className="text-[11px] text-slate-400">of {rsum.totalReturned} returned</div>
              </div>
            </div>
          </section>

          <div className="grid gap-6 lg:grid-cols-3">
            <Card title="Coming back today, by hour" className="lg:col-span-2">
              <ReturnsArrivals data={rsum.byHourToday} />
            </Card>
            <Card title="Returns processed, by person">
              {rsum.perPerson.length === 0 ? (
                <p className="text-sm text-slate-500">Nobody has processed a return yet.</p>
              ) : (
                <table className="w-full">
                  <tbody>
                    {rsum.perPerson.map((p) => (
                      <tr key={p.name} className="border-b border-slate-100 last:border-0">
                        <td className={tdCls}>{p.name}</td>
                        <td className={`${tdCls} text-right font-bold`}>{p.units}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </Card>
          </div>

          <Card title={`Returns ledger (${ledger.length})`}>
            {ledger.length === 0 ? (
              <p className="text-sm text-slate-500">
                Nothing has come back yet. A machine becomes a return when the returns worker scans
                it, or when you log a <strong>Returns batch</strong> on{" "}
                <Link href="/admin/intake" className="font-medium text-sky-700 hover:underline">Intake</Link>.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full">
                  <thead>
                    <tr className="border-b border-slate-200">
                      <th className={thCls}>Serial</th>
                      <th className={thCls}>Item</th>
                      <th className={thCls}>Came back</th>
                      <th className={thCls}>Processed by</th>
                      <th className={thCls}>Now</th>
                      <th className={thCls}>Shipped again</th>
                    </tr>
                  </thead>
                  <tbody>
                    {ledger.map((r) => (
                      <tr key={r.serial} className="border-b border-slate-100 hover:bg-slate-50">
                        <td className={`${tdCls} font-mono text-[11px]`}>{r.serial}</td>
                        <td className={tdCls}>
                          <div className="font-medium">{r.item_name ?? r.model_number}</div>
                          <div className="font-mono text-[10px] text-slate-400">{r.model_number}</div>
                        </td>
                        <td className={`${tdCls} whitespace-nowrap text-xs`}>{fmtDateTime(r.returned_at)}</td>
                        <td className={`${tdCls} text-xs`}>
                          {r.processed_by ?? <span className="text-amber-700">not yet</span>}
                        </td>
                        <td className={tdCls}><StateBadge state={r.state} /></td>
                        <td className={`${tdCls} whitespace-nowrap text-xs`}>
                          {r.shipped_at ? fmtDateTime(r.shipped_at) : <span className="text-slate-300">—</span>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </>
      )}

      {/* One scrap pile: what we have, by model, then every serial. */}
      {pile && (
        <>
        <Card title={`${DISPOSITION_LABELS[pile].label} — by model`}>
          <p className="-mt-1 mb-3 text-xs text-slate-500">
            {DISPOSITION_LABELS[pile].blurb} ·{" "}
            <Link href={href({ view: null })} className="font-medium text-sky-700 hover:underline">
              ← back to all stock
            </Link>
          </p>
          {pileByModel.length === 0 ? (
            <p className="text-sm text-slate-500">Nothing in this pile yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full">
                <thead>
                  <tr className="border-b border-slate-200">
                    <th className={thCls}>Model</th>
                    <th className={`${thCls} text-right`}>How many</th>
                    {showMoney && <th className={`${thCls} text-right`}>Retail value</th>}
                  </tr>
                </thead>
                <tbody>
                  {pileByModel.map((r) => (
                    <tr key={r.model} className="border-b border-slate-100 hover:bg-slate-50">
                      <td className={tdCls}>
                        <div className="font-medium">{r.itemName}</div>
                        <div className="font-mono text-[10px] text-slate-400">{r.model}</div>
                      </td>
                      <td className={`${tdCls} text-right text-lg font-semibold tabular-nums`}>{r.units}</td>
                      {showMoney && (
                        <td className={`${tdCls} text-right tabular-nums text-slate-600`}>{money(r.value)}</td>
                      )}
                    </tr>
                  ))}
                  <tr className="border-t-2 border-slate-300 font-semibold">
                    <td className={tdCls}>Total</td>
                    <td className={`${tdCls} text-right text-lg tabular-nums`}>
                      {pileByModel.reduce((a, r) => a + r.units, 0)}
                    </td>
                    {showMoney && (
                      <td className={`${tdCls} text-right tabular-nums`}>
                        {money(pileByModel.reduce((a, r) => a + r.value, 0))}
                      </td>
                    )}
                  </tr>
                </tbody>
              </table>
            </div>
          )}
        </Card>

        <Card title={`Every machine in this pile (${pileRows.length})`}>
          {pileRows.length === 0 ? (
            <p className="text-sm text-slate-500">Nothing here yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full">
                <thead>
                  <tr className="border-b border-slate-200">
                    <th className={thCls}>Serial</th>
                    <th className={thCls}>Item</th>
                    <th className={thCls}>Batch</th>
                    <th className={thCls}>Reason</th>
                    <th className={thCls}>Scrapped</th>
                    {showMoney && <th className={`${thCls} text-right`}>Value</th>}
                  </tr>
                </thead>
                <tbody>
                  {pileRows.map((r) => (
                    <tr key={r.serial} className="border-b border-slate-100 hover:bg-slate-50">
                      <td className={`${tdCls} font-mono text-[11px]`}>{r.serial}</td>
                      <td className={tdCls}>
                        <div className="font-medium">{r.item_name ?? r.model_number}</div>
                        <div className="font-mono text-[10px] text-slate-400">{r.model_number}</div>
                      </td>
                      <td className={`${tdCls} text-xs`}>{r.source_name ?? "—"}</td>
                      <td className={`${tdCls} text-xs`}>{r.reason ?? "—"}</td>
                      <td className={`${tdCls} whitespace-nowrap text-xs`}>
                        {r.scrapped_at ? fmtDateTime(r.scrapped_at) : <span className="text-slate-300">—</span>}
                      </td>
                      {showMoney && (
                        <td className={`${tdCls} text-right text-xs`}>{money(r.avg_price ?? 0)}</td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
        </>
      )}

      {/* Left the building by sale — shipped or sold to a client. Quiet flat
          tiles: nothing to drill into. */}
      <section>
        <div className="mb-2 flex items-baseline gap-2">
          <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
            Left the building
          </span>
          <span className="text-xs text-slate-400">{soldGoneTotal} all-time</span>
        </div>
        <div className="grid grid-cols-2 gap-3">
          {(["FULFILLED", "BUYER"] as const).map((st) => (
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

      {/* Pulled from stock — every machine taken off the resale line, split into
          its four piles. Each is a real clickable tile (matching the stage tiles
          up top) that opens the pile broken down by model. All four always show
          so an empty pile — e.g. warranty — is still one tap away. */}
      <section>
        <div className="mb-2 flex items-baseline gap-2">
          <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
            Pulled from stock
          </span>
          <span className="text-xs text-slate-400">{totals.TRASH} all-time · not for resale</span>
        </div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {PILES.map((p) => {
            const on = pile === p;
            const accent = PILE_ACCENT[p];
            return (
              <Link
                key={p}
                href={href({ view: on ? null : p, state: null })}
                aria-pressed={on}
                className={`rounded-xl border p-3 transition ${
                  on
                    ? "border-slate-900 bg-slate-900/[0.04] ring-1 ring-slate-900"
                    : "border-slate-200 hover:border-slate-400 hover:bg-slate-50"
                }`}
              >
                <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide ${accent}`}>
                  {DISPOSITION_LABELS[p].label}
                </span>
                <div className="mt-1 text-2xl font-bold">{disp[p].units}</div>
                {showMoney && (
                  <div className={`mt-0.5 text-xs font-semibold ${p === "trash" ? "text-red-700" : "text-emerald-700"}`}>
                    {money(disp[p].value)}
                  </div>
                )}
                <div className="text-[11px] text-slate-400">{DISPOSITION_LABELS[p].blurb}</div>
              </Link>
            );
          })}
        </div>
      </section>

      {stockRows.length > 0 && (
        <Card title={stageFilter ? `${stateLabel(stageFilter)}, by model` : "In the building, by model"}>
          <p className="-mt-1 mb-3 text-xs text-slate-500">
            {chartRows.length} model{chartRows.length === 1 ? "" : "s"}, biggest first
            {showMoney && " · bar length is value, unit count is on every row"}
          </p>
          <InventoryChart
            rows={chartRows.map((r) => ({ itemName: r.itemName, model: r.model, counts: r.counts, avgPrice: r.avgPrice }))}
            states={activeStates}
            measure={byValue ? "value" : "qty"}
            showMoney={showMoney}
          />
          {unpriced.length > 0 && (
            <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
              <span className="font-semibold">
                {unpriced.reduce((a, r) => a + r.inBuilding, 0)} machines have no price set
              </span>{" "}
              — so they count as $0 and can&apos;t appear in the chart above:{" "}
              {unpriced.map((r) => `${r.itemName} (${r.inBuilding})`).join(", ")}.{" "}
              <Link href="/admin/catalog" className="font-medium underline">
                Set their prices
              </Link>{" "}
              and they&apos;ll show up with everything else.
            </div>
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

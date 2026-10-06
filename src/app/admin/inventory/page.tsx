import Link from "next/link";
import { canSeeFinance, canSeeShipments, requireView } from "@/lib/auth";
import { db } from "@/lib/db";
import { BRAND_NAMES, brandOf } from "@/lib/brand";
import {
  addedToday,
  dispositionByModel,
  dispositionCounts,
  inventoryCounts,
  returnedUnits,
  returnsSummary,
  stageFlowToday,
  unitsByDisposition,
} from "@/lib/metrics";
import { ledgerReturns, onTruck, returnsMoney, scrappedReturns } from "@/lib/return-refs";
import { reasonInfo, FAULT_LABEL } from "@/lib/return-reasons";
import { DISPOSITION_LABELS, type Disposition } from "@/lib/types";
import { StateBadge, btnSecondary, stateLabel, tdCls, thCls } from "@/components/ui";
import { InventoryTabs } from "@/components/InventoryTabs";
import { NavSelect } from "@/components/NavFilters";
import { fmtDateTime, money } from "@/lib/format";
import InventoryChart from "./InventoryChart";
/* Plain module, not the chart: the chart is `"use client"`, so calling one of
   its exports here would hit a client reference and throw the route away. */
import { MIN_BAR_UNITS, chartableRows } from "./chart-rows";
import ReturnsArrivals from "./ReturnsArrivals";
import { reservedByModel, reservedUnits, sellableHeldByModel } from "@/lib/reserved";
import { currentWarehouse, currentView } from "@/lib/warehouse";

export const dynamic = "force-dynamic";

/**
 * **The pass of 10 Sep 2026, written down once because this page carries most
 * of it.**
 *
 * Owner, that day, in four sentences: *"I want all white panes on white
 * background to be the colour blue, for contrast"*, *"I want feedback when
 * clicking"*, *"I want things to look fucking normal"*, *"needs to be optimized
 * UI as well."*
 *
 * What follows from each, here:
 *
 * - **`pane`, not `Card`.** `Card` in `components/ui` is still `bg-white`, and
 *   the ground it sits on is now `#e7eefb`. A white card on a blue page is the
 *   exact thing being complained about, so this page draws its own panes. Same
 *   padding, same heading, one colour different.
 * - **One dark block, and it is the headline.** Units on hand and what they are
 *   worth is what this page is opened for, and on a page of eleven equal white
 *   boxes it had no more weight than a filter tile. `pane-ink` is the
 *   dashboard's navy. Every text colour inside it is chosen for navy; a
 *   `text-slate-900` added to that block disappears.
 * - **`press` on everything that navigates.** Every tile, tab and pile here is
 *   a `Link` that reloads the whole page, which on a slow query looks like a
 *   dead click for most of a second.
 * - **A selected tile is white and ringed, not white and slightly grey.** The
 *   unselected ones are `pane` now, so "selected" had to stop being a 4% tint
 *   that the blue ground swallowed.
 *
 * Nothing here changed a query, a count or what a row says.
 */
function Pane({
  title, children, className = "",
}: { title: string; children: React.ReactNode; className?: string }) {
  return (
    <section className={`pane p-4 ${className}`}>
      <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-slate-500">{title}</h2>
      {children}
    </section>
  );
}

/** A tile that filters the page. Selected reads as picked up off the pane. */
const tileOn = "border-slate-900 bg-white ring-1 ring-slate-900";
const tileOff = "border-pane-edge bg-pane hover:border-sky-400 hover:bg-white";
/** The header of a table, as a band rather than a rule. `bg-app` is the page's
    own ground, so this adds no colour that is not already on screen. */
const theadRow = "border-b border-pane-edge bg-app/70";
/** A total line under a table. `border-t-2 border-slate-300` was heavier than
    every rule above it and read as the start of a second table. */
const footRow = "border-t border-pane-edge bg-app/70";

/** Still in the warehouse — this is "what do I actually have". */
const IN_BUILDING = ["UNPROCESSED", "REPAIRED", "CLEANED", "NEW"] as const;
/** Already gone or set aside — kept for the record, counted for totals. */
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
  TRASH: "pulled from stock",
};

/** The four piles a scrapped machine can land in, in display order. */
const PILES: Disposition[] = ["parts", "salvage", "warranty", "trash"];
/** The three views the page swaps between — one main area, never stacked. */
const LENSES = ["building", "reserved", "pulled", "returns"] as const;
type Lens = (typeof LENSES)[number];

export default async function InventoryPage({
  searchParams,
}: {
  searchParams: Promise<{
    track?: string; shipment?: string; msg?: string; error?: string;
    state?: string; lens?: string; pile?: string; view?: string; conc?: string; brand?: string;
  }>;
}) {
  const me = await requireView();
  const showMoney = canSeeFinance(me); // managers see counts, never dollar values
  const { track = "main", shipment, msg, error, state, lens: lensParam, pile: pileParam, view, conc, brand } =
    await searchParams;

  // One page, three lenses, one main area that swaps between them — so opening
  // Returns or a scrap pile replaces the view instead of growing the page.
  // Old links (?view=returns / ?view=salvage) still land in the right lens.
  const lens: Lens =
    LENSES.includes(lensParam as Lens) ? (lensParam as Lens)
    : view === "returns" ? "returns"
    : PILES.includes(view as Disposition) ? "pulled"
    : "building";
  const isReturns = lens === "returns";
  const pileChoice = (pileParam ?? view) as Disposition;
  const pile = lens === "pulled" && PILES.includes(pileChoice) ? pileChoice : null;

  /* Stage filter applies to the two lenses that count machines by stage: the
     building, and returns. Returns are the same machines read through one extra
     WHERE, so they get the same tiles rather than a second set built beside
     them. Owner, 1 Sep 2026: *"the returns tab is not a separate product tab.
     It's with every other product, but it's just a separate filter."* */
  const stageFilter =
    (lens === "building" || lens === "returns") && IN_BUILDING.includes(state as (typeof IN_BUILDING)[number])
      ? (state as (typeof IN_BUILDING)[number])
      : null;
  const activeStates: readonly string[] = stageFilter ? [stageFilter] : IN_BUILDING;
  /* **The bars count machines. They never measure money.**
     There used to be a By value / By how many switch, and value was the default.
     It hid most of the warehouse: only 37 of 137 models carry a price, so the
     other 100 — 1,234 machines — could not be drawn on a money scale at all and
     the chart quietly answered a different question than the page title.
     Where the money is has its own panel, and that is where value belongs. */

  const conn = await db();
  const here = await currentWarehouse(me);
  /* **`scope` is the building this page is READING, and 0 means all of them.**
     `here` stays the real building for anything that has to name one. */
  const whView = await currentView(me);
  const scope = whView.all ? 0 : here.id;
  /* This building's trucks only — a New York filter offering Florida's shipment
     is how stock gets read against a building it never arrived at. On the
     combined view every building's trucks are the right answer, which is what
     the COALESCE gives: `scope` 0 compares the column to itself. Written the
     plain way it filtered `warehouse_id = 0`, matched nothing, and the filter
     silently offered no shipments at all. */
  const shipments = await conn.all<{ id: number; name: string }>(
    "SELECT id, name FROM shipments WHERE warehouse_id = COALESCE(NULLIF(?,0), warehouse_id) ORDER BY name",
    [scope]
  );
  const shipmentId = shipment ? Number(shipment) : undefined;
  /* One argument is the entire returns breakdown. Every figure downstream —
     the stage totals, the per-model bars, the value columns — is derived from
     `rows`, so narrowing it here gives the Returns lens the same tiles and the
     same chart as the building, with nothing counted in two places. */
  /* **No track filter on this page at all, either lens.**
     `track` separates the returns bench from the main line in the SCANNER,
     where it gates which station may touch a machine. It is not a fact about
     where stock is: a returned machine on the returns track is physically in
     the building and is stock. Filtering it out here meant the Returns tab read
     8 while the tiles beside it read 0, and it meant "In the building" quietly
     excluded the bench.

     Owner, 1 Sep 2026: *"add total to the In the building tab so that it's
     clear that everything is in there including returns."* So the building is
     everything, and returns are a subset of it — which is the same sentence as
     "returns are not a separate inventory", written as a query. */
  const rowsAll = await inventoryCounts(scope, undefined, undefined, shipmentId, isReturns);

  /* **The brand filter is applied here, once.** Brand is derived from the
     product name rather than stored, so this is the only place it can be done
     without a column: narrow the rows and every figure downstream — the stage
     tiles, the bars, the value columns — narrows with them. Doing it further
     down would leave the tiles counting one thing and the table another.

     "Easy money" was the ask: DJI sells fast and the owner wants to see what is
     on the shelf. A brand filter answers that without a DJI tab, which would
     have been the same page with a different WHERE and a second place to keep
     right. */
  const brandFilter = brand && BRAND_NAMES.includes(brand) ? brand : null;
  const rows = brandFilter ? rowsAll.filter((r) => brandOf(r.itemName) === brandFilter) : rowsAll;

  /* Brands with something on the shelf, biggest first, counted before the
     brand filter narrows anything — otherwise choosing DJI would leave DJI as
     the only option in the menu. */
  const brandsHeld = (() => {
    const t = new Map<string, number>();
    for (const r of rowsAll) {
      const b = brandOf(r.itemName);
      if (!b) continue;
      const units = IN_BUILDING.reduce((a, st) => a + (r.counts[st] ?? 0), 0);
      if (units > 0) t.set(b, (t.get(b) ?? 0) + units);
    }
    return [...t].map(([name, units]) => ({ name, units })).sort((a, b) => b.units - a.units);
  })();

  /* Tab counts must not move when the lens does. They used to be read off
     `rows`, which the line above narrows to returns — so standing on the
     Returns lens made the "In the building" tab report the returns figure. */
  const tabCounts = await conn.get<{ inBuilding: number; trash: number }>(
    `SELECT SUM(CASE WHEN state IN ('UNPROCESSED','REPAIRED','CLEANED','NEW') THEN 1 ELSE 0 END) AS "inBuilding",
            SUM(CASE WHEN state = 'TRASH' THEN 1 ELSE 0 END) AS trash
       FROM units u
      WHERE u.warehouse_id = COALESCE(NULLIF(?,0), u.warehouse_id)`,
    [scope]
  );

  const totals: Record<string, number> = {};
  for (const st of [...IN_BUILDING, ...LEFT_BUILDING]) totals[st] = 0;
  for (const r of rows) for (const st of Object.keys(totals)) totals[st] += r.counts[st] ?? 0;

  const inBuildingTotal = IN_BUILDING.reduce((a, st) => a + totals[st], 0);

  /* Machines committed to a live or won auction. They are still physically here
     and still count as being in the building — what they are not is *sellable*,
     and a stock screen that cannot say so will happily send one to Amazon. */
  /* **Scoped, not defaulted.** These three defaulted to Groveland, so New York's
     stock screen showed Groveland's reserved machines: an Arte Evo sitting in
     New York read as reserved because a Groveland one of the same model was on
     an auction. Nothing was stored wrong and no New York machine has ever been
     on a listing — the screen was answering about the wrong building. */
  const heldByModel = await reservedByModel(scope);
  /* Held AND actually sellable. See sellableHeldByModel — subtracting a reserved
     machine that was never sellable removes the same machine twice. */
  const sellableHeld = await sellableHeldByModel(scope);
  /* The machines themselves, for the Reserved view. */
  const reservedList = lens === "reserved" ? await reservedUnits(scope) : [];
  const heldTotal = [...heldByModel.values()].reduce((a, v) => a + v.live + v.sold, 0);
  /* How many returns are sitting in the building right now — cheap enough to
     count on every view, because the tab shows it on every view.

     **All-aware, like every other read on this page.** Written as
     `warehouse_id = ?` it compared the column to 0 on the combined view, matched
     no rows, and the Returns button read 0 with 110 machines on the bench. It
     was the partner who saw it, because the combined view is the one someone
     watching both buildings sits on; an admin working Groveland never saw a
     wrong number. `WAREHOUSES.md` names this exact shape. */
  const returnsOnHand = Number(
    (
      await conn.get<{ n: number }>(
        `SELECT COUNT(*) AS n FROM units
          WHERE returned_at IS NOT NULL
            AND warehouse_id = COALESCE(NULLIF(?,0), warehouse_id)
            AND state IN ('UNPROCESSED','REPAIRED','CLEANED','NEW')${onTruck(shipmentId, "units")}`,
        [scope]
      )
    )?.n ?? 0
  );

  // What's still in the building, by model — biggest pile first.
  const stockRows = rows
    .map((r) => {
      const units = activeStates.reduce((a, st) => a + (r.counts[st] ?? 0), 0);
      const h = heldByModel.get(r.model.toUpperCase());
      const held = (h?.live ?? 0) + (h?.sold ?? 0);
      /* **Free to sell is not "everything here minus holds".** An untested
         machine is not for sale, so the only thing that can be sold is what is
         cleaned or new in the box — which is exactly the number Goflow is sent.
         The old sum counted 3,637 unprocessed machines as sellable stock. */
      const sellable = (r.counts["CLEANED"] ?? 0) + (r.counts["NEW"] ?? 0);
      const free = Math.max(0, sellable - (sellableHeld.get(r.model.toUpperCase()) ?? 0));
      return { ...r, inBuilding: units, held, sellable, free, value: units * r.avgPrice };
    })
    .filter((r) => r.inBuilding > 0)
    .sort((a, b) => b.inBuilding - a.inBuilding);

  /* What the chart will actually draw. Asked from the chart rather than
     recomputed here, so the caption below can never claim a row the chart
     dropped. */
  const barRows = chartableRows(stockRows, activeStates);

  /* Four different machines are all called "DeLonghi Magnifica Evo" in the
     catalog, and eleven names in total are shared by more than one model. On a
     stock table that shows the name in black and the model number in small grey
     type, those rows are indistinguishable at a glance — two piles of 57 and 17
     read as the same thing, and the only fact telling them apart is the faintest
     thing in the row.

     So: where a name is shared, the model number is promoted to a badge beside
     it. Only where it is shared — badging all 41 rows would bury the four that
     actually need it. This is a display fix; the catalog names are the real
     problem and renaming them is the owner's call. */
  const nameCounts = new Map<string, number>();
  for (const r of stockRows) nameCounts.set(r.itemName, (nameCounts.get(r.itemName) ?? 0) + 1);
  const sharedName = (n: string) => (nameCounts.get(n) ?? 0) > 1;

  /* Free to sell only exists where cleaned or new-in-box machines are on the
     screen. On an Unprocessed or Repaired view it would be a column of zeros
     describing machines that were never for sale. */
  const showFree = activeStates.includes("CLEANED") || activeStates.includes("NEW");
  const freeTotal = stockRows.reduce((a, r) => a + r.free, 0);

  const stockValue = stockRows.reduce((a, r) => a + r.value, 0);
  const stockUnits = stockRows.reduce((a, r) => a + r.inBuilding, 0);
  const valueByState: Record<string, number> = {};
  for (const st of IN_BUILDING) {
    valueByState[st] = rows.reduce((a, r) => a + (r.counts[st] ?? 0) * r.avgPrice, 0);
  }
  const buildingValue = IN_BUILDING.reduce((a, st) => a + valueByState[st], 0);

  // Links keep track + shipment; each link says which lens/stage/pile it wants.
  const href = (over: Record<string, string | null>) => {
    const p = new URLSearchParams();
    const base: Record<string, string | null> = {
      track: track === "main" ? null : track,
      shipment: shipment ?? null,
      lens: lens === "building" ? null : lens,
      state: stageFilter,
      pile: pile,
      brand: brandFilter,
      ...over,
    };
    for (const [k, v] of Object.entries(base)) if (v) p.set(k, v);
    const q = p.toString();
    return `/admin/inventory${q ? `?${q}` : ""}`;
  };

  /* There used to be a banner here nagging that N machines "have no price set",
     linking to the catalog to type one in. It was the last survivor of the typed
     estimates: those prices were retired when Amazon's ledger arrived, the field
     it pointed at no longer exists, and the link went to a page that can no
     longer set it. It was asking for work that must not be done. Gone. */
  /* Ranking by value is still the right question for "where is the money", and
     it is the only place that needs a price. */
  const pricedRows = showMoney ? stockRows.filter((r) => r.avgPrice > 0) : [];

  /* Where the money actually sits.

     "Concentration" has two readings and they disagree loudly, which is the
     whole reason this is worth a panel. The Vertuo Next Chrome is a third of
     every machine in the building and a twentieth of its worth; the Dedica
     Deluxe is the reverse. Ranking by units answers "what fills the shelves",
     ranking by price answers "what is dear" — neither answers "where is the
     money", because that is the product of the two, and only the product tells
     you which pile actually hurts to be wrong about.

     Cumulative share is the point rather than decoration: a list says the
     Dedica is biggest, a running total says four models are half of everything,
     which is the sentence you can act on. Derived here from `stockRows`, not
     stored — the same units and the same catalog price the rest of the page
     reads, so it can never disagree with the chart above it. */
  const concRows = pricedRows.filter((r) => r.value > 0);
  const concTotal = concRows.reduce((a, r) => a + r.value, 0);
  let running = 0;
  const concentration = concRows.map((r) => {
    running += r.value;
    return { ...r, share: r.value / concTotal, cum: running / concTotal };
  });
  const modelsFor = (pct: number) => {
    const i = concentration.findIndex((r) => r.cum >= pct);
    return i === -1 ? concentration.length : i + 1;
  };
  const concHalf = modelsFor(0.5);
  const concEighty = modelsFor(0.8);
  // Counted honestly: a model with no price contributes nothing above, so say
  // how much stock that silently leaves out rather than implying full coverage.
  const unpricedRows = showMoney ? stockRows.filter((r) => r.avgPrice <= 0) : [];
  const unpricedUnits = unpricedRows.reduce((a, r) => a + r.inBuilding, 0);
  const showConc = showMoney && conc === "1";

  // Load only what the active lens needs.
  /* Today's movement per stage, for the tiles. A standing count says how much
     is there; it cannot say whether the floor moved. */
  const flow = await stageFlowToday(scope);
  /* On a truck, its returns: the ones that can be traced back to it. Owner,
     6 Oct 2026: *"if I click returns, I should only see items that got returned
     that were from truck one."* Every tile and list below reads the same filter. */
  const rsum = isReturns ? await returnsSummary(shipmentId) : null;
  const rmoney = isReturns ? await returnsMoney(shipmentId) : null;
  const scrapped = isReturns ? await scrappedReturns(100, shipmentId) : [];
  const ledger = isReturns ? await ledgerReturns(300, shipmentId) : [];
  /* Every return the customer sent back simply because they changed their mind.
     Amazon does not let a seller deduct the fee through the API, so this can
     only ever tell the desk to charge it in Seller Central — but it is money the
     business is entitled to and has never once collected. */
  const feeCases = ledger.filter((r) => r.reasonCode && reasonInfo(r.reasonCode).restock).length;
  const disp = lens === "pulled" ? await dispositionCounts(scope, track, shipmentId) : null;
  const PILE_LIST_CAP = 300;
  const pileRows = pile ? await unitsByDisposition(scope, pile, PILE_LIST_CAP, track, shipmentId) : [];
  const pileByModel = pile ? await dispositionByModel(scope, pile, track, shipmentId) : [];
  const intake = await addedToday(scope);

  // Headline numbers: stage-aware inside the building lens, total everywhere else.
  const headlineUnits = (lens === "building" || isReturns) && stageFilter ? stockUnits : inBuildingTotal;
  const headlineValue = (lens === "building" || isReturns) && stageFilter ? stockValue : buildingValue;
  const brandLabel = brandFilter ? ` · ${brandFilter}` : "";
  const headlineLabel = isReturns
    ? stageFilter ? `Returns · ${stateLabel(stageFilter)}` : "Returns on the bench"
    : lens === "building" && stageFilter ? `In the building · ${stateLabel(stageFilter)}${brandLabel}`
    : `In the building${brandLabel}`;

  const lensTabs: { key: Lens; label: string; count: number | null }[] = [
    { key: "building", label: "In the building", count: Number(tabCounts?.inBuilding ?? 0) },
    /* Machines an auction has spoken for. They are still on the shelf and still
       counted in the building — what they are not is available. */
    { key: "reserved", label: "Reserved", count: reservedList.length },
    { key: "pulled", label: "Pulled from stock", count: Number(tabCounts?.trash ?? 0) },
    /* Returned machines still on the bench — the ones actually sitting there.
       It read `null` and was the only tab without a number. */
    { key: "returns", label: "Returns", count: returnsOnHand },
  ];

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <InventoryTabs active="stock" isAdmin={canSeeShipments(me)} />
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
        {/* Brand. Only brands actually on the shelf are offered — a menu listing
            twenty makes with nothing behind them is a menu of dead ends. */}
        <div className="flex items-center gap-2">
          {brandsHeld.length > 0 && (
            <NavSelect
              param="brand"
              value={brandFilter ?? ""}
              allLabel="All brands"
              options={brandsHeld.map((b) => ({ value: b.name, label: `${b.name} · ${b.units}` }))}
            />
          )}
            {/* The whole inventory as a spreadsheet, a tab per condition. It
                follows the brand and truck picked here, so with neither it is
                everything in the building. A plain link: the file is built on
                the server and the browser saves it. */}
            <a
              href={`/api/inventory-export${
                brandFilter || shipment
                  ? `?${new URLSearchParams({
                      ...(brandFilter ? { brand: brandFilter } : {}),
                      ...(shipment ? { shipment: String(shipment) } : {}),
                    }).toString()}`
                  : ""
              }`}
              className={`${btnSecondary} whitespace-nowrap px-3 py-1.5`}
            >
              Export
            </a>
        </div>
      </div>

      {msg && <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{msg}</div>}
      {error && <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>}

      {/* Headline: what's on hand + its value. Added-today is a quiet link, not
          an inline expander — it opens the Intake page rather than pushing the
          rest of the page down. */}
      <section className="pane-ink p-5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div>
            <div className="text-xs font-semibold uppercase tracking-wider text-slate-400">{headlineLabel}</div>
            <div className="mt-1 text-4xl font-bold tracking-tight text-white">
              {headlineUnits}
              <span className="ml-1 text-lg font-semibold text-slate-400">units</span>
            </div>
            {/* Said out loud, because it is the thing people assume is not true.
                Returns are stock: they are in this total, not beside it. */}
            {lens === "building" && !stageFilter && !brandFilter && returnsOnHand > 0 && (
              <div className="mt-1 text-xs text-slate-400">
                Everything in the building, including{" "}
                <Link href={href({ lens: "returns", state: null })} className="press font-semibold text-sky-300 hover:underline">
                  {returnsOnHand} return{returnsOnHand === 1 ? "" : "s"}
                </Link>{" "}
                on the bench.
              </div>
            )}
          </div>
          {showMoney && (
            <div className="text-right">
              <div className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                {(lens === "building" || isReturns) && stageFilter ? "Value of this stage" : isReturns ? "Value on the bench" : "Inventory value on hand"}
              </div>
              <div className="mt-1 text-4xl font-bold tracking-tight tabular-nums text-emerald-400">{money(headlineValue)}</div>
            </div>
          )}
        </div>
        {intake.total > 0 && (
          <Link
            href="/admin/intake"
            className="press mt-3 inline-flex items-center gap-1.5 text-xs text-slate-400 hover:text-sky-300"
          >
            <span className="font-semibold tabular-nums text-white">+{intake.total}</span> added today
            {/* `slate-400`, not `slate-500`: on this navy the 500 is 3.9:1,
                which is under the bar for text this size. Everything else muted
                in this block is already 400. */}
            <span className="text-slate-400">
              · {intake.batches.length} batch{intake.batches.length === 1 ? "" : "es"} →
            </span>
          </Link>
        )}
      </section>

      {/* Lens selector — the one control that swaps the main area below. */}
      <div className="flex flex-wrap gap-2">
        {lensTabs.map((t) => {
          const on = lens === t.key;
          return (
            <Link
              key={t.key}
              href={href({ lens: t.key === "building" ? null : t.key, state: null, pile: null })}
              aria-pressed={on}
              className={`press inline-flex items-center gap-2 rounded-xl border px-4 py-2 text-sm font-semibold ${
                on
                  ? "border-slate-900 bg-slate-900 text-white shadow-sm"
                  : "border-pane-edge bg-pane text-slate-600 shadow-sm hover:border-sky-400 hover:bg-white"
              }`}
            >
              {t.label}
              {t.count !== null && (
                <span className={`text-xs tabular-nums ${on ? "text-slate-300" : "text-slate-400"}`}>{t.count}</span>
              )}
            </Link>
          );
        })}
      </div>

      {/* ---------- LENS: in the building, and returns ---------- */}
      {(lens === "building" || isReturns) && (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
            <Link
              href={href({ state: null })}
              aria-pressed={!stageFilter}
              className={`press rounded-xl border p-3 shadow-sm ${!stageFilter ? tileOn : tileOff}`}
            >
              <span className="inline-flex items-center rounded-full bg-slate-800 px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-white">
                All stages
              </span>
              <div className="mt-1 text-2xl font-bold tabular-nums">{inBuildingTotal}</div>
              <div className="text-[11px] text-slate-400">
                {isReturns ? "every return on the bench"
                  : brandFilter ? `every ${brandFilter} in the building`
                  : "everything in the building"}
              </div>
              {showMoney && <div className="mt-1 text-xs font-semibold tabular-nums text-emerald-700">{money(buildingValue)}</div>}
            </Link>
            {IN_BUILDING.map((st) => {
              const on = stageFilter === st;
              return (
                <Link
                  key={st}
                  href={href({ state: on ? null : st })}
                  aria-pressed={on}
                  className={`press rounded-xl border p-3 shadow-sm ${on ? tileOn : tileOff}`}
                >
                  <StateBadge state={st} />
                  <div className="mt-1 text-2xl font-bold tabular-nums">{totals[st]}</div>
                  {/* What moved today. The count above is a level; this is the
                      flow that produced it — ten machines going from untested to
                      tested leaves both tiles looking untouched otherwise. */}
                  {(() => {
                    const f = flow[st] ?? { in: 0, out: 0 };
                    const net = f.in - f.out;
                    if (f.in === 0 && f.out === 0) {
                      return <div className="mt-0.5 text-[11px] text-slate-300">no movement today</div>;
                    }
                    return (
                      <div className="mt-0.5 flex flex-wrap items-baseline gap-x-1.5 text-[11px]">
                        <span
                          className={`font-bold ${
                            net > 0 ? "text-emerald-700" : net < 0 ? "text-amber-700" : "text-slate-400"
                          }`}
                        >
                          {net > 0 ? "+" : ""}{net}
                        </span>
                        <span className="text-slate-400">
                          today · {f.in} in, {f.out} out
                        </span>
                      </div>
                    );
                  })()}
                  <div className="text-[11px] text-slate-400">{BLURB[st]}</div>
                  {showMoney && <div className="mt-1 text-xs font-semibold tabular-nums text-emerald-700">{money(valueByState[st])}</div>}
                </Link>
              );
            })}
          </div>

          {stockRows.length > 0 && (
            <Pane title={`${isReturns ? "Every returned model" : "Every model"}${stageFilter ? ` · ${stateLabel(stageFilter)}` : isReturns ? "" : " in the building"} (${stockRows.length})`}>
              <div className="-mt-1 mb-3 flex flex-wrap items-baseline justify-between gap-2">
                {/* Says what is drawn and what is not. The count used to be
                    every model in the building, which stopped being true the
                    moment the chart started at ten machines -- and a caption
                    that overcounts what is on screen is worse than no caption.
                    The remainder is named rather than dropped silently. */}
                <p className="text-xs text-slate-500">
                  {barRows.length} model{barRows.length === 1 ? "" : "s"} with {MIN_BAR_UNITS} or more,
                  biggest first · bar length is how many
                  {!stageFilter && " · colours are where they sit in the pipeline"}
                  {stockRows.length > barRows.length &&
                    ` · the other ${stockRows.length - barRows.length} are in the table below`}
                </p>
                <div className="flex shrink-0 items-center gap-2">
                {showMoney && concentration.length > 0 && (
                  <Link
                    href={href({ conc: showConc ? null : "1" })}
                    aria-pressed={showConc}
                    className={`press shrink-0 rounded-full border px-3 py-1 text-[11px] font-semibold ${
                      showConc
                        ? "border-slate-900 bg-slate-900 text-white"
                        : "border-slate-300 bg-white text-slate-600 hover:border-slate-500 hover:bg-sky-50"
                    }`}
                  >
                    {showConc ? "Hide concentration" : "Where the money is"}
                  </Link>
                )}
                </div>
              </div>

              {showConc && (
                <div className="mb-4 rounded-xl border border-pane-edge bg-white p-3">
                  <p className="text-sm font-semibold text-slate-900">
                    {concHalf} model{concHalf === 1 ? "" : "s"} hold half the money
                    <span className="font-normal text-slate-500"> · {concEighty} hold 80%</span>
                  </p>
                  <p className="mt-0.5 text-[11px] text-slate-500">
                    {money(concTotal)} across {concentration.length} priced model
                    {concentration.length === 1 ? "" : "s"}. Ranked by value — units × price — because
                    the biggest pile and the dearest machine are rarely the same one.
                  </p>
                  <ul className="mt-3 flex flex-col gap-1.5">
                    {concentration.slice(0, 10).map((r, i) => (
                      <li key={r.model} className="flex items-center gap-2 text-xs">
                        <span className="w-4 shrink-0 text-right tabular-nums text-slate-400">{i + 1}</span>
                        <span className="w-28 shrink-0 truncate font-medium text-slate-800" title={r.itemName ?? r.model}>
                          {r.model}
                        </span>
                        <span className="relative h-4 flex-1 overflow-hidden rounded bg-slate-200/70">
                          <span
                            className="absolute inset-y-0 left-0 rounded bg-emerald-500/80"
                            style={{ width: `${Math.max(r.share * 100, 1)}%` }}
                          />
                        </span>
                        <span className="w-20 shrink-0 text-right font-semibold tabular-nums text-emerald-700">
                          {money(r.value)}
                        </span>
                        <span className="w-10 shrink-0 text-right tabular-nums text-slate-400">
                          {r.inBuilding}u
                        </span>
                        <span className="w-9 shrink-0 text-right tabular-nums text-slate-500">
                          {Math.round(r.cum * 100)}%
                        </span>
                      </li>
                    ))}
                  </ul>
                  <p className="mt-2 text-[11px] text-slate-400">
                    Last column is the running share, so you can read straight down to the point where
                    the rest stops mattering.
                    {unpricedUnits > 0 &&
                      ` ${unpricedUnits} unit${unpricedUnits === 1 ? "" : "s"} across ${unpricedRows.length} model${
                        unpricedRows.length === 1 ? "" : "s"
                      } have no price and are not counted here.`}
                  </p>
                </div>
              )}
              {/* Only the models holding ten machines or more. Owner, 10 Sep
                  2026: *"there's no need to show them after ten units... it's
                  taking up way too much space."* Nothing disappears: the table
                  in the panel below this one lists every model in the building.

                  Sized by value, this draws only the models that have a price —
                  37 of 137, hiding 1,411 machines. That was survivable while a
                  table underneath listed every model; with the table gone it is
                  not, so "by how many" draws all of them and the line below says
                  so rather than letting stock quietly vanish off the page. */}
              <InventoryChart
                rows={stockRows.map((r) => ({
                  itemName: r.itemName,
                  model: r.model,
                  sharedName: sharedName(r.itemName),
                  counts: r.counts,
                  // Stripped for managers rather than merely hidden: a client
                  // component's props are serialised into the HTML, so passing
                  // the price and not drawing it still hands it over.
                  avgPrice: showMoney ? r.avgPrice : 0,
                }))}
                states={activeStates}
                measure="qty"
                showMoney={showMoney}
              />
            </Pane>
          )}

          {/* The numbers, back by request — somebody reads them every day.
              What was wrong with the old one was never the table, it was three
              columns that repeated each other: "In stock" was the four stage
              columns added up, "Free to sell" was identical to it on 137 of 137
              rows, and "On auction" was zero on every row.
              So: the stages, the total, and the value. On auction and free to
              sell appear only if a machine is actually held, and then only as
              one column instead of two. */}
          {stockRows.length > 0 && (
            <Pane title={`Every model, in numbers (${stockRows.length})`}>
              <div className="overflow-x-auto">
                <table className="w-full">
                  <thead>
                    <tr className={theadRow}>
                      <th className={thCls}>Item</th>
                      {activeStates.map((st) => (
                        <th key={st} className={`${thCls} text-center`}>{stateLabel(st)}</th>
                      ))}
                      {/* No total on a single-stage view — it would be the
                          stage column reprinted under a different name. */}
                      {!stageFilter && <th className={`${thCls} text-center`}>In stock</th>}
                      {/* Only where it means something. "Free to sell" is
                          cleaned + new in box, so on an Unprocessed or Repaired
                          view there is nothing for it to describe. */}
                      {showFree && <th className={`${thCls} text-center`}>Free to sell</th>}
                      {showMoney && <th className={`${thCls} text-right`}>Value</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {stockRows.map((r) => (
                      <tr key={`${r.model}|${r.itemName}`} className="border-b border-slate-100 hover:bg-sky-50/60">
                        <td className={tdCls}>
                          <div className="flex flex-wrap items-baseline gap-x-2">
                            <span className="font-medium">{r.itemName}</span>
                            {sharedName(r.itemName) && (
                              <span className="rounded bg-amber-100 px-1.5 py-0.5 font-mono text-[11px] font-bold text-amber-900">
                                {r.model}
                              </span>
                            )}
                          </div>
                          <div className="font-mono text-[11px] text-slate-400">{r.model}</div>
                        </td>
                        {activeStates.map((st) => (
                          <td
                            key={st}
                            className={`${tdCls} text-center tabular-nums ${
                              r.counts[st] ? "font-semibold" : "text-slate-300"
                            }`}
                          >
                            {r.counts[st] ?? 0}
                          </td>
                        ))}
                        {!stageFilter && (
                          <td className={`${tdCls} text-center font-bold tabular-nums`}>{r.inBuilding}</td>
                        )}
                        {showFree && (
                          <td className={`${tdCls} text-center tabular-nums`}>
                            {/* A real number, printed like one. It was greyed
                                out whenever nothing was on auction, which is
                                almost every row — so the column people came for
                                was the faintest thing in it. */}
                            <span className={r.free > 0 ? "font-bold text-sky-800" : "text-slate-400"}>{r.free}</span>
                            {r.held > 0 && (
                              <span className="ml-1 text-[11px] text-amber-700">({r.held} on auction)</span>
                            )}
                          </td>
                        )}
                        {showMoney && (
                          <td className={`${tdCls} text-right font-semibold tabular-nums text-emerald-700`}>
                            {r.value > 0 ? money(r.value) : <span className="text-slate-300">—</span>}
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className={`${footRow} font-bold`}>
                      <td className={tdCls}>All {stockRows.length} models</td>
                      {activeStates.map((st) => (
                        <td key={st} className={`${tdCls} text-center tabular-nums`}>{totals[st]}</td>
                      ))}
                      {!stageFilter && (
                        <td className={`${tdCls} text-center tabular-nums`}>{stockUnits}</td>
                      )}
                      {showFree && (
                        <td className={`${tdCls} text-center tabular-nums text-sky-800`}>{freeTotal}</td>
                      )}
                      {showMoney && (
                        <td className={`${tdCls} text-right tabular-nums text-emerald-700`}>{money(stockValue)}</td>
                      )}
                    </tr>
                  </tfoot>
                </table>
              </div>
            </Pane>
          )}

          {stockRows.length === 0 && (
            <Pane title={isReturns ? "Every returned model" : "Every model in the building"}>
              <p className="py-8 text-center text-sm text-slate-500">
                {isReturns ? (
                  "No returns on the bench. A machine lands here when the returns worker scans it."
                ) : (
                  <>
                    Nothing in the building.{" "}
                    <Link href="/admin/intake" className="press font-medium text-sky-700 hover:underline">Log a batch</Link>{" "}
                    to add machines.
                  </>
                )}
              </p>
            </Pane>
          )}

        </>
      )}

      {/* ---------- LENS: reserved for auction ---------- */}
      {lens === "reserved" && (
        <Pane title={`Reserved for auction (${reservedList.length})`}>
          {reservedList.length === 0 ? (
            <p className="py-8 text-center text-sm text-slate-500">
              Nothing is on an auction right now. Machines appear here the moment a listing goes up
              and leave when it sells and ships, or when it ends unsold.
            </p>
          ) : (
            <>
              <p className="mb-3 text-sm text-slate-600">
                These are <strong>still in the building</strong> and still counted in stock — they are simply
                not available to anyone else while their auction runs. A machine that does not sell comes
                straight back.
              </p>
              {/* Grouped by model and condition, because that is the question:
                  how many of what is spoken for. Which serial it is does not
                  matter to anybody — it is only there so the database can refuse
                  to put one machine on two auctions.

                  This was five columns, of which "Reserved" was the other two
                  added together in front of you. It is one line each now, and a
                  count that is zero is left unsaid rather than drawn as a dash. */}
              <ul className="flex flex-col">
                {[...reservedList.reduce((acc, r) => {
                  const key = `${r.model_number}|${r.state}`;
                  const cur = acc.get(key) ?? { model: r.model_number, state: r.state, live: 0, sold: 0 };
                  if (r.status === "sold") cur.sold += 1; else cur.live += 1;
                  acc.set(key, cur);
                  return acc;
                }, new Map<string, { model: string; state: string; live: number; sold: number }>()).values()]
                  .sort((a, b) => (b.live + b.sold) - (a.live + a.sold))
                  .map((g) => (
                    <li
                      key={`${g.model}|${g.state}`}
                      className="flex items-center gap-4 rounded-lg border-b border-slate-100 px-1 py-2.5 last:border-0 hover:bg-sky-50/60"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-baseline gap-x-2">
                          <span className="text-sm font-medium text-slate-900">
                            {rows.find((r) => r.model === g.model)?.itemName ?? g.model}
                          </span>
                          <span className="font-mono text-[11px] text-slate-400">{g.model}</span>
                          <StateBadge state={g.state} />
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-x-3 text-[11px]">
                          {g.live > 0 && (
                            <span className="text-amber-800">
                              <span className="font-semibold tabular-nums">{g.live}</span> on auction now
                            </span>
                          )}
                          {g.sold > 0 && (
                            <span className="font-semibold text-emerald-700">
                              <span className="tabular-nums">{g.sold}</span> sold, waiting to be packed
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="shrink-0 text-lg font-bold tabular-nums text-slate-900">{g.live + g.sold}</div>
                    </li>
                  ))}
              </ul>
              <p className="mt-3 text-xs text-slate-400">
                Manage the listings themselves on the <a href="/admin/ebay" className="press font-medium text-sky-700 underline underline-offset-2">eBay relisting</a> tab.
              </p>
            </>
          )}
        </Pane>
      )}

      {/* ---------- LENS: pulled from stock ---------- */}
      {lens === "pulled" && disp && (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {PILES.map((p) => {
              const on = pile === p;
              return (
                <Link
                  key={p}
                  href={href({ pile: on ? null : p })}
                  aria-pressed={on}
                  className={`press rounded-xl border p-3 shadow-sm ${on ? tileOn : tileOff}`}
                >
                  <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide ${PILE_ACCENT[p]}`}>
                    {DISPOSITION_LABELS[p].label}
                  </span>
                  <div className="mt-1 text-2xl font-bold tabular-nums">{disp[p].units}</div>
                  {showMoney && (
                    <div className={`mt-0.5 text-xs font-semibold tabular-nums ${p === "trash" ? "text-red-700" : "text-emerald-700"}`}>
                      {money(disp[p].value)}
                    </div>
                  )}
                  <div className="text-[11px] text-slate-400">{DISPOSITION_LABELS[p].blurb}</div>
                </Link>
              );
            })}
          </div>

          {!pile ? (
            <p className="pane px-4 py-8 text-center text-sm text-slate-500">
              Pick a pile above to see what&apos;s in it, broken down by model.
            </p>
          ) : (
            <>
              <Pane title={`${DISPOSITION_LABELS[pile].label} — by model`}>
                <p className="-mt-1 mb-3 text-xs text-slate-500">{DISPOSITION_LABELS[pile].blurb}</p>
                {pileByModel.length === 0 ? (
                  <p className="py-8 text-center text-sm text-slate-500">Nothing in this pile yet.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full">
                      <thead>
                        <tr className={theadRow}>
                          <th className={thCls}>Model</th>
                          <th className={`${thCls} text-right`}>How many</th>
                          {showMoney && <th className={`${thCls} text-right`}>Retail value</th>}
                        </tr>
                      </thead>
                      <tbody>
                        {pileByModel.map((r) => (
                          <tr key={r.model} className="border-b border-slate-100 hover:bg-sky-50/60">
                            <td className={tdCls}>
                              <div className="font-medium">{r.itemName}</div>
                              <div className="font-mono text-[10px] text-slate-400">{r.model}</div>
                            </td>
                            <td className={`${tdCls} text-right text-lg font-semibold tabular-nums`}>{r.units}</td>
                            {showMoney && <td className={`${tdCls} text-right tabular-nums text-slate-600`}>{money(r.value)}</td>}
                          </tr>
                        ))}
                        <tr className={`${footRow} font-semibold`}>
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
              </Pane>

              <Pane
                title={
                  pileRows.length >= PILE_LIST_CAP
                    ? `Machines in this pile — newest ${PILE_LIST_CAP}`
                    : `Every machine in this pile (${pileRows.length})`
                }
              >
                {pileRows.length === 0 ? (
                  <p className="py-8 text-center text-sm text-slate-500">Nothing here yet.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full">
                      <thead>
                        <tr className={theadRow}>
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
                          <tr key={r.serial} className="border-b border-slate-100 hover:bg-sky-50/60">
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
                            {showMoney && <td className={`${tdCls} text-right text-xs`}>{money(r.avg_price ?? 0)}</td>}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </Pane>
            </>
          )}
        </>
      )}

      {/* ---------- LENS: returns ---------- */}
      {lens === "returns" && rsum && (
        <>
          {/* Four numbers, not eight.

              It was four tiles each carrying a count *and* a value — and every
              one of those values came from `catalog.avg_price`, the typed
              estimate retired when Amazon's ledger arrived. So half the numbers
              on this panel were decoration, and the two that mattered were
              buried among them.

              What is left answers the only questions the floor actually asks:
              is work arriving, how much is sitting here, is it leaving, and are
              we getting the money back. "Resold, all time" went: it never
              changed what anybody did today. */}
          <section className="rounded-2xl border border-amber-200 bg-amber-50 p-5 shadow-sm">
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
              <div>
                {/* Was "came in today", which answered the wrong question: a
                    machine can arrive on Friday and be dealt with on Monday, and
                    what the floor is asked about is what got *done*. */}
                <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">Processed today</div>
                <div className="mt-1 text-3xl font-bold tabular-nums text-slate-900">{rsum.processedToday}</div>
                <div className="text-[11px] text-slate-400">
                  {rmoney?.inToday ?? rsum.receivedToday} came in today
                </div>
              </div>
              <div>
                <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Sitting in returns
                </div>
                <div className="mt-1 text-3xl font-bold tabular-nums text-slate-900">
                  {showMoney && rmoney ? money(rmoney.onHandValue) : rsum.inStock}
                </div>
                <div className="text-[11px] text-slate-400">
                  {(rmoney?.onHand ?? rsum.inStock)} waiting to be resold
                </div>
              </div>
              <div>
                <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">Sold today</div>
                <div className="mt-1 text-3xl font-bold tabular-nums text-slate-900">{rmoney?.outToday ?? rsum.soldToday}</div>
                <div className="text-[11px] text-slate-400">went back out</div>
              </div>
            </div>
            {showMoney && rmoney && (
              <p className="mt-3 text-[11px] text-slate-400">
                <strong>Sitting in returns</strong> values every returned machine at what its own model
                has fetched on Amazon in the last 90 days. Refund figures in the ledger below are
                Amazon&rsquo;s own and cover the{" "}
                <span className="font-semibold text-slate-500">
                  {rmoney.linked} of {rmoney.total}
                </span>{" "}
                machines carrying a return ID.
              </p>
            )}
          </section>


          <Pane title="Coming back today, by hour">
            <ReturnsArrivals data={rsum.byHourToday} />
          </Pane>

          <Pane title={`Returns ledger (${ledger.length})`}>
            {ledger.length === 0 ? (
              <p className="py-8 text-center text-sm text-slate-500">
                Nothing has come back yet. A machine becomes a return when the returns worker scans it,
                or when you log a <strong>Returns batch</strong> on{" "}
                <Link href="/admin/intake" className="press font-medium text-sky-700 hover:underline">Intake</Link>.
              </p>
            ) : (
              <>
                {/* The one number on this page that is money left on the table. */}
                {feeCases > 0 && (
                  <p className="mb-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                    <b>{feeCases}</b> of these came back because the customer changed their mind, which entitles
                    you to a <b>restocking fee</b>. Amazon gives no way to deduct one through the API, so it has to
                    be charged in Seller Central — they are marked below.
                  </p>
                )}
                <div className="overflow-x-auto">
                  <table className="w-full">
                    <thead>
                      <tr className={theadRow}>
                        <th className={thCls}>Machine</th>
                        <th className={thCls}>Sold as</th>
                        <th className={thCls}>Return reason</th>
                        <th className={thCls}>Assessed condition</th>
                        <th className={`${thCls} text-right`}>Refunded</th>
                        <th className={thCls}>Processed at</th>
                        <th className={thCls}>Shipped again</th>
                      </tr>
                    </thead>
                    <tbody>
                      {ledger.map((r) => {
                        const info = r.reasonCode ? reasonInfo(r.reasonCode) : null;
                        /* Sold new and it is not new any more. Worth its own
                           mark: the bench should expect seals and will not find
                           them, and it cannot go back out at the price it left
                           at. */
                        const wasNew = (r.soldAs ?? "").toLowerCase().includes("new");
                        return (
                          <tr key={r.serial} className="border-b border-slate-100 align-top hover:bg-sky-50/60">
                            <td className={tdCls}>
                              <div className="font-medium">{r.itemName ?? r.model}</div>
                              <div className="font-mono text-[10px] text-slate-400">{r.model}</div>
                              <div className="font-mono text-[10px] text-slate-400">{r.serial}</div>
                            </td>
                            <td className={tdCls}>
                              {r.soldAs ? (
                                <>
                                  <span
                                    className={`rounded px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide ${
                                      wasNew ? "bg-violet-100 text-violet-800" : "bg-slate-100 text-slate-600"
                                    }`}
                                  >
                                    {r.soldAs}
                                  </span>
                                </>
                              ) : (
                                <span className="text-slate-300">—</span>
                              )}
                            </td>
                            <td className={tdCls}>
                              {info ? (
                                <>
                                  <div className="text-xs font-medium text-slate-800">{info.label}</div>
                                  <div className="mt-0.5 flex flex-wrap items-center gap-1">
                                    <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-slate-600">
                                      {FAULT_LABEL[info.fault]}
                                    </span>
                                    {info.restock && (
                                      <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-amber-900">
                                        charge a fee
                                      </span>
                                    )}
                                    {info.claimable && (
                                      <span className="rounded bg-sky-100 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-sky-800">
                                        claimable
                                      </span>
                                    )}
                                  </div>
                                </>
                              ) : (
                                /* No reference was scanned, so Amazon has nothing
                                   to say about this one. Better said plainly than
                                   guessed at from the model. */
                                <span className="text-[11px] text-slate-400">no return ID scanned</span>
                              )}
                            </td>
                            <td className={tdCls}>
                              <StateBadge state={r.state} />
                              <div className="mt-0.5 text-[10px] text-slate-400">
                                {r.processedBy ? `by ${r.processedBy}` : "not processed yet"}
                              </div>
                            </td>
                            <td className={`${tdCls} whitespace-nowrap text-right`}>
                              {Number(r.refunded) > 0 ? (
                                <span className="text-sm font-semibold text-red-700">{money(Number(r.refunded))}</span>
                              ) : (
                                <span className="text-slate-300">—</span>
                              )}
                              {Number(r.labelCost) > 0 && (
                                <div className="text-[10px] text-slate-400">
                                  label {money(Number(r.labelCost))}
                                  {r.labelPaidBy ? ` · ${r.labelPaidBy}` : ""}
                                </div>
                              )}
                            </td>
                            <td className={`${tdCls} whitespace-nowrap text-xs`}>
                              {/* When it was worked on. A box can turn up on
                                  Friday and be dealt with on Monday, so the
                                  arrival sits underneath rather than instead. */}
                              {r.processedAt ? (
                                fmtDateTime(r.processedAt)
                              ) : (
                                <span className="text-amber-700">not yet</span>
                              )}
                              {r.returnedAt && (
                                <div className="text-[10px] text-slate-400">
                                  back {fmtDateTime(r.returnedAt)}
                                </div>
                              )}
                            </td>
                            <td className={`${tdCls} whitespace-nowrap text-xs`}>
                              {r.shippedAt ? fmtDateTime(r.shippedAt) : <span className="text-slate-300">—</span>}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <p className="mt-3 text-[11px] text-slate-400">
                  What the customer said and what we found are separate facts — a machine can arrive marked
                  &ldquo;doesn&rsquo;t work&rdquo; and work perfectly. The reason is theirs; the condition is our
                  verdict at the bench. &ldquo;Sold as&rdquo; is what left here, not what came back.
                </p>
              </>
            )}
          </Pane>
          {/* Last, not first. Four scrapped machines are the rarest thing on this
              page and were sitting above the 105-row ledger everybody opens it for. */}
          {/* Scrapped returns, with the two facts kept apart.
              What the customer said is theirs and comes from Amazon; the
              scrapping is the processor's verdict at the bench. A box can arrive
              marked "defective" and work perfectly, or marked "didn't want it"
              and be dead — so neither column explains the other, and showing one
              as though it did would turn a claim into a finding. */}
          {scrapped.length > 0 && (
            <Pane title={`Scrapped on arrival · ${scrapped.length}`}>
              <div className="overflow-x-auto">
                <table className="w-full">
                  <thead>
                    <tr className={theadRow}>
                      <th className={thCls}>Machine</th>
                      <th className={thCls}>What the customer said</th>
                      <th className={thCls}>What we found</th>
                      <th className={thCls}>What we did with it</th>
                      {showMoney && <th className={`${thCls} text-right`}>Refunded</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {scrapped.map((r) => (
                      <tr key={r.serial} className="border-b border-slate-100 hover:bg-sky-50/60">
                        <td className={tdCls}>
                          <div className="font-medium">{r.itemName ?? r.model}</div>
                          <div className="font-mono text-[11px] text-slate-400">{r.serial}</div>
                        </td>
                        <td className={`${tdCls} text-xs`}>
                          {r.customerReason ? (
                            <>
                              <span className="font-medium">{reasonInfo(r.customerReason).label}</span>
                              <span className="block text-[11px] text-slate-400">
                                {FAULT_LABEL[reasonInfo(r.customerReason).fault]}
                              </span>
                            </>
                          ) : (
                            <span className="text-slate-400">no return ID — nothing on file</span>
                          )}
                        </td>
                        <td className={`${tdCls} text-xs`}>
                          {r.ourReason ? (
                            <>
                              <span className="font-medium">{r.ourReason}</span>
                              {r.scrappedBy && (
                                <span className="block text-[11px] text-slate-400">
                                  by {r.scrappedBy}
                                  {r.scrappedByStation && " (station)"}
                                </span>
                              )}
                            </>
                          ) : (
                            <span className="text-slate-400">no reason logged</span>
                          )}
                        </td>
                        <td className={tdCls}>
                          <span
                            className={`rounded px-2 py-0.5 text-[11px] font-bold uppercase tracking-wider ${
                              r.disposition === "salvage"
                                ? "bg-amber-100 text-amber-900"
                                : r.disposition === "warranty"
                                  ? "bg-sky-100 text-sky-900"
                                  : "bg-slate-200 text-slate-700"
                            }`}
                          >
                            {r.disposition === "salvage"
                              ? "Sell for parts"
                              : r.disposition === "warranty"
                                ? "Warranty claim"
                                : "Thrown out"}
                          </span>
                        </td>
                        {showMoney && (
                          <td className={`${tdCls} text-right tabular-nums text-red-600`}>
                            {Number(r.refunded) > 0 ? money(Number(r.refunded)) : "—"}
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="mt-3 text-xs text-slate-400">
                Second column: the customer&rsquo;s stated reason. Third: what the bench found.
                Last: where it went. Destination is set by the model, not by who scrapped it.
              </p>
            </Pane>
          )}
        </>
      )}

    </div>
  );
}

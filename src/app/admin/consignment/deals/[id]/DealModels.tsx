"use client";

import { useState } from "react";
import Link from "next/link";
import { money } from "@/lib/format";
import type { DealModel } from "@/lib/consignment-owners";

const SORTS = [
  { key: "gap", label: "Still out" },
  { key: "provided", label: "Provided" },
  { key: "sold", label: "Sold" },
  { key: "sku", label: "A–Z" },
] as const;
type SortKey = (typeof SORTS)[number]["key"];

const SCALES = [
  { key: "units", label: "Units" },
  { key: "share", label: "Share" },
] as const;
type ScaleKey = (typeof SCALES)[number]["key"];

const VIEWS = [
  { key: "chart", label: "Chart" },
  { key: "list", label: "List" },
] as const;
type ViewKey = (typeof VIEWS)[number]["key"];

const count = (n: number) => n.toLocaleString("en-US");

/** The plot area. Everything else is measured against it.
 *
 *  Sized for half a page rather than all of it: the chart moved into the money
 *  column beside the paperwork, so a pair has to read at 56px across instead of
 *  74 and the box has to end where the viewer does. */
const PLOT = 190;
const PAIR = 56;
const BAR = "w-5";

/**
 * Every model this deal sent, against every model it sold.
 *
 * **It replaces one percentage that could not be right.** Owner, 10 Sep 2026:
 * *"I'm tired of the goofy progress bar that shows some items were sold
 * inaccurate, because we can have one SKU that sold zero and one SKU that sold
 * out and we wouldn't know — it would still say we're off by 100 for the total
 * deal."*
 *
 * On the live book that is exactly what was happening. Coffee Appliances is
 * 2,943 of 4,111 sold, which reads as a deal most of the way home. Per model:
 * one Vertuo Next has moved 2,220 of 3,094, and three other models have sold
 * three units between them out of 233.
 *
 * **Columns in a box that scrolls sideways, not rows down the page.** Owner,
 * same day: *"I have to scroll all the way down to see everything, which is
 * complete bullshit. I want this long horizontal bar chart the other
 * orientation, landscape, bars going upward, sort of like a scroll wheel within
 * a box so you could scroll the model."*
 *
 * Forty-four models as rows made the page four screens long. As columns the
 * chart is one fixed height whatever the deal holds, and the page stops growing
 * with the book.
 *
 * **Sorting is a control, not a decision**, and re-sorting replays the growth
 * so the eye follows the columns to their new places.
 */
export function DealModels({
  models,
  unlinkedProvided,
  dealId,
}: {
  models: DealModel[];
  unlinkedProvided: number;
  dealId: number;
}) {
  const [sort, setSort] = useState<SortKey>("gap");
  /* **One scale cannot answer both questions.** In units, Coffee Appliances'
     Vertuo Next stands at 3,094 and flattens every other model into a stub: a
     model with 50 provided and none sold is four pixels tall and reads as
     nothing at all, when it is in fact the worst one on the deal. Share gives
     every model the same height and fills it by how much of it has gone, so
     "which of these has not moved" is answerable at a glance whatever the
     quantities. Units answers "where is the volume", which is the other
     question and equally real. */
  const [scale, setScale] = useState<ScaleKey>("units");
  /* **The same rows, read instead of scanned.** Owner, 10 Sep 2026: *"there
     should also be a way to see everything, a button near the bar chart that
     shows everything in lines, e.g. we provided, they sold."* Columns are for
     spotting the shape of a deal; a list is for reading every model without
     scrolling sideways past thirty of them, and for copying a figure out. */
  const [view, setView] = useState<ViewKey>("chart");

  /* A model with nothing provided has no gap to show, so it is not a column.
     It is counted underneath instead: that money is inside the Sold figure and
     dropping it silently would make the chart disagree with the deal. */
  const sent = models.filter((m) => m.provided > 0);
  const soldOnly = models.filter((m) => m.provided === 0 && m.sold > 0);
  const soldOnlyUnits = soldOnly.reduce((a, m) => a + m.sold, 0);
  const soldOnlyGross = soldOnly.reduce((a, m) => a + m.soldGross, 0);

  /* Pods go out by the pack and sell by the capsule, so their two bars are not
     counted in the same unit and are not drawn on the same scale as machines. */
  const machines = sent.filter((m) => !m.isPod);
  const pods = sent.filter((m) => m.isPod);

  const order = (a: DealModel, b: DealModel) =>
    sort === "gap" ? b.out - a.out || b.provided - a.provided
    : sort === "provided" ? b.provided - a.provided
    : sort === "sold" ? b.sold - a.sold
    : a.sku.localeCompare(b.sku);

  return (
    <section className="pane p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h2 className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
            Provided against sold
          </h2>
          {view === "chart" && <Key />}
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <Switch options={VIEWS} value={view} onPick={setView} label="What to show" />
          {view === "chart" && (
            <Switch options={SCALES} value={scale} onPick={setScale} label="Scale" />
          )}
          <Switch options={SORTS} value={sort} onPick={setSort} label="Sort by" />
        </div>
      </div>

      {machines.length === 0 && pods.length === 0 ? (
        <p className="py-6 text-sm text-slate-500">
          Nothing has gone out on this deal under a model yet.
        </p>
      ) : view === "list" ? (
        /* **Everything, including what sold with no invoice behind it.**
           The list exists because the owner asked for *"a way to see
           everything, a button near the bar chart that shows everything in
           lines, e.g. we provided, they sold"* -- and it was built on `sent`,
           which is `provided > 0`, so the models that sold without ever being
           invoiced were the one thing it left out. On Coffee Appliances that
           is three models and 13 units. The chart has to drop them: a bar of
           nothing against a bar of something is not a comparison. A row is not
           a comparison, so the list can carry them and say what they are. */
        <Rows rows={[...machines, ...pods, ...soldOnly].sort(order)} />
      ) : (
        <Plot rows={[...machines].sort(order)} dealId={dealId} sort={sort} scale={scale} />
      )}

      {view === "chart" && pods.length > 0 && (
        <div className="mt-4 border-t border-slate-100 pt-3">
          <h3 className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Pods</h3>
          <p className="mb-2 text-[11px] text-slate-400">
            Sent by the pack and sold by the capsule, so the two columns are counted
            in different units. They are here to be read, not compared.
          </p>
          <Plot rows={[...pods].sort(order)} dealId={dealId} sort={sort} scale={scale} />
        </div>
      )}

      {view === "chart" && soldOnly.length > 0 && (
        <p className="mt-3 border-t border-slate-100 pt-3 text-[11px] text-slate-500">
          {[
            `${count(soldOnlyUnits)} units sold on this deal have no invoice behind them`,
            soldOnlyGross > 0.005 ? `, worth ${money(soldOnlyGross)}` : "",
            `, across ${soldOnly.length === 1 ? "one model" : `${soldOnly.length} models`}.`,
            " They are in the Sold figure above and in none of the columns.",
          ].join("")}
        </p>
      )}

      {unlinkedProvided > 0 && (
        <p className="mt-2 text-[11px] text-slate-500">
          {count(unlinkedProvided)}{" "}units on this deal&rsquo;s invoices are not linked
          to a model yet, so they are in none of the columns.{" "}
          <Link href="/admin/consignment/records" className="press inline-block font-semibold text-sky-700 hover:underline">
            Link them
          </Link>
        </p>
      )}
    </section>
  );
}

/**
 * Every model as a line: what went out, what sold, what is left.
 *
 * Pods sit in with the machines here rather than in their own section. In the
 * chart they had to be separated because two bars on one scale invite a
 * comparison that packs and capsules do not support; a number in a column
 * invites nothing, and the counts are true either way.
 */
function Rows({ rows }: { rows: DealModel[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[440px] text-sm">
        <thead>
          <tr className="text-[10px] uppercase tracking-wide text-slate-400">
            <th className="py-1.5 pr-3 text-left font-semibold">Model</th>
            <th className="py-1.5 pr-3 text-right font-semibold">Provided</th>
            <th className="py-1.5 pr-3 text-right font-semibold">Sold</th>
            <th className="py-1.5 pr-3 text-right font-semibold">Still out</th>
            <th className="py-1.5 text-right font-semibold">Sold for</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((m) => {
            const over = m.sold - m.provided;
            const cleared = m.provided > 0 && m.out === 0 && over <= 0;
            /* Nothing was ever sent under this model, so `sold - provided` is
               not an over-sell -- it is the whole sale, sitting on a model no
               invoice mentions. Saying "+12 over" there would read as a
               counting error rather than a missing invoice. */
            const noInvoice = m.provided === 0 && m.sold > 0;
            return (
              <tr key={m.skuId} className="border-t border-slate-100">
                <td className="py-1.5 pr-3">
                  <span className="font-semibold text-slate-900">{m.sku}</span>
                  {m.product && <span className="text-slate-500"> {m.product}</span>}
                  {m.members.length > 1 && (
                    <span className="text-[11px] text-slate-400"> · {m.members.join(", ")}</span>
                  )}
                  {m.isPod && <span className="text-[11px] text-slate-400"> · counted in capsules</span>}
                  {noInvoice && (
                    <span className="text-[11px] font-medium text-amber-700"> · no invoice behind it</span>
                  )}
                </td>
                <td className="py-1.5 pr-3 text-right tabular-nums text-slate-600">{count(m.provided)}</td>
                <td className="py-1.5 pr-3 text-right tabular-nums text-slate-600">{count(m.sold)}</td>
                <td className="py-1.5 pr-3 text-right tabular-nums">
                  {noInvoice ? (
                    <span className="text-slate-400">—</span>
                  ) : over > 0 ? (
                    <span className="text-amber-700">{count(over)} over</span>
                  ) : cleared ? (
                    <span className="font-semibold text-emerald-700">cleared</span>
                  ) : (
                    <span className="text-slate-900">{count(m.out)}</span>
                  )}
                </td>
                <td className="py-1.5 text-right font-semibold tabular-nums text-slate-900">
                  {m.soldGross > 0.005 ? money(m.soldGross) : "—"}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/**
 * One segmented control, for all three of them.
 *
 * **The three rows of buttons above this chart were three copies of the same
 * eleven classes**, and they had already drifted: two carried `transition-colors`
 * and the markup was indented three different ways. Owner, 10 Sep 2026: *"I want
 * feedback when clicking"* and *"I want things to look fucking normal"* — which
 * on a row of controls means they are the same control, not three that resemble
 * each other. `press` is that feedback, and it is defined once here rather than
 * pasted three times.
 *
 * Generic over its own options so the key type survives into `onPick` and a
 * sort key cannot be handed to the scale setter.
 */
function Switch<K extends string>({
  options, value, onPick, label,
}: {
  options: readonly { key: K; label: string }[];
  value: K;
  onPick: (k: K) => void;
  label: string;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className="flex overflow-hidden rounded-lg border border-slate-300 bg-white"
    >
      {options.map((o) => (
        <button
          key={o.key}
          type="button"
          aria-pressed={value === o.key}
          onClick={() => onPick(o.key)}
          className={`press px-2.5 py-1 text-[11px] font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-sky-600 ${
            value === o.key ? "bg-ink text-white" : "text-slate-600 hover:bg-slate-50"
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** What the two colours mean, said once instead of on every column. */
function Key() {
  return (
    <span className="flex items-center gap-3 text-[10px] uppercase tracking-wide text-slate-400">
      <span className="flex items-center gap-1.5">
        <span className="h-2 w-2 rounded-sm bg-slate-300" />
        provided
      </span>
      <span className="flex items-center gap-1.5">
        <span className="h-2 w-2 rounded-sm bg-sky-500" />
        sold
      </span>
    </span>
  );
}

function Plot({
  rows, dealId, sort, scale,
}: { rows: DealModel[]; dealId: number; sort: string; scale: ScaleKey }) {
  /* One scale across the whole box, so a column means the same thing wherever
     it sits. Per-column scaling would make every model look identical. */
  const max = Math.max(1, ...rows.map((r) => Math.max(r.provided, r.sold)));

  return (
    <div
      /* **The box scrolls, not the page.** `overscroll-x-contain` stops a
         sideways flick from walking the whole window back a page on a trackpad. */
      className="-mx-1 overflow-x-auto overscroll-x-contain px-1 pb-1"
    >
      <ul className="flex items-end gap-4" style={{ minHeight: PLOT + 70 }}>
        {rows.map((m, i) => (
          <Column
            key={`${sort}-${scale}-${m.skuId}`}
            m={m} max={max} dealId={dealId} index={i} scale={scale}
          />
        ))}
      </ul>
    </div>
  );
}

function Column({
  m, max, dealId, index, scale,
}: { m: DealModel; max: number; dealId: number; index: number; scale: ScaleKey }) {
  const over = m.sold - m.provided;
  const cleared = m.provided > 0 && m.out === 0 && over <= 0;

  /* A column with a real value never renders as nothing: one unit out of three
     thousand is still a unit, and an invisible bar reads as an absent model.

     In share, every model's provided bar is the full plot and its sold bar is
     the fraction that has gone, so the picture is how far through each model is
     rather than how big it is. Capped at the plot height: an over-sold model
     fills its lane and says so in amber underneath rather than growing past the
     top of the box. */
  const denom = scale === "share" ? Math.max(1, m.provided) : max;
  const span = scale === "share" ? PLOT : PLOT;
  const h = (v: number) =>
    v > 0 ? Math.min(span, Math.max(3, (v / denom) * span)) : 0;

  const soldTone =
    over > 0 ? "from-amber-400 to-amber-500"
    : cleared ? "from-emerald-400 to-emerald-500"
    : "from-sky-400 to-sky-600";

  /* Staggered, and capped: past about a dozen columns the delay stops adding
     anything and starts making the last ones look broken. */
  const delay = `${Math.min(index, 12) * 45}ms`;

  return (
    <li className="group relative flex shrink-0 flex-col items-center" style={{ width: PAIR }}>
      {/* The numbers ride above the columns, and the pair's own figures come
          forward on hover rather than being crowded in all at once. */}
      <div className="mb-1 flex h-4 items-end gap-1 text-[10px] font-semibold tabular-nums text-slate-400 opacity-0 transition-opacity duration-200 group-hover:opacity-100">
        {scale === "share" && m.provided > 0
          ? `${Math.round((m.sold / m.provided) * 100)}% sold`
          : `${count(m.provided)} / ${count(m.sold)}`}
      </div>

      <div className="flex items-end gap-1.5" style={{ height: PLOT }}>
        <div
          className={`bar-grow ${BAR} rounded-t-md bg-gradient-to-t from-slate-200 to-slate-300 transition-[filter] duration-200 group-hover:brightness-95`}
          style={{ height: h(m.provided), animationDelay: delay }}
        />
        <div
          className={`bar-grow ${BAR} rounded-t-md bg-gradient-to-t ${soldTone} shadow-sm transition-[filter] duration-200 group-hover:brightness-110`}
          style={{ height: h(m.sold), animationDelay: delay }}
        />
      </div>

      <div className="mt-2 h-px w-full bg-slate-200" />

      <Link
        href={`/consignment/sheet/${dealId}?view=dates`}
        className="press mt-1.5 w-full truncate text-center text-[10px] font-semibold text-slate-700 hover:text-sky-700"
        title={`${m.sku}${m.product ? ` · ${m.product}` : ""}${
          m.members.length > 1 ? ` · ${m.members.join(", ")}` : ""
        }`}
      >
        {m.sku}
      </Link>

      <span
        className={`mt-0.5 text-[10px] tabular-nums ${
          over > 0 ? "text-amber-700" : cleared ? "text-emerald-700" : "text-slate-400"
        }`}
      >
        {over > 0 ? `+${count(over)} over` : cleared ? "cleared" : `${count(m.out)} out`}
      </span>
    </li>
  );
}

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

const count = (n: number) => n.toLocaleString("en-US");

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
 * one Vertuo Next has moved 2,177 of 2,859, and three other models have sold
 * three units between them out of 233. An average of a cleared model and an
 * untouched one describes neither.
 *
 * **The gap is the thing, so the gap is what you see.** Two bars on one scale,
 * provided above sold, and the light tail on the right of the pair is what is
 * still sitting with them.
 *
 * **Sorting is a control, not a decision.** Owner, same day: *"there should
 * obviously be a filter as to which bar chart, sort by gap, quantity, sold,
 * etc."* Right — arriving to find a problem and arriving to look up one model
 * are different errands and neither order serves both.
 */
export function DealModels({
  models,
  unlinkedProvided,
  dealId,
}: {
  models: DealModel[];
  /** Goods on this deal's invoices that no model names yet. */
  unlinkedProvided: number;
  dealId: number;
}) {
  const [sort, setSort] = useState<SortKey>("gap");

  /* **Pods are counted in a unit machines do not share.** VIP PODS provided
     6,378 capsules and sold 13,510 of them, and both figures are right: what
     goes out is counted in packs and what sells is counted in capsules. Drawn
     on one scale beside machines it reads as a deal that sold twice what it
     had. They get their own section and say so. */
  /* **A model with nothing provided is not part of a provided-against-sold
     chart.** Owner, 10 Sep 2026: *"it should exclude sold, no invoice for it
     ones."* Right — the chart exists to show the gap between what went out and
     what came back, and a model with no out side has no gap to show. On Coffee
     Appliances five of them were padding the list with a bar that was always
     empty on top.

     **Excluded from the bars, not from the page.** That money is attributed to
     this deal and is inside the Sold figure above, so dropping it silently
     would make the chart quietly disagree with the number it sits under. It is
     counted in a line underneath instead, the same as goods no model names
     yet. */
  const sent = models.filter((m) => m.provided > 0);
  const soldOnly = models.filter((m) => m.provided === 0 && m.sold > 0);
  const soldOnlyUnits = soldOnly.reduce((a, m) => a + m.sold, 0);
  const soldOnlyGross = soldOnly.reduce((a, m) => a + m.soldGross, 0);

  const machines = sent.filter((m) => !m.isPod);
  const pods = sent.filter((m) => m.isPod);

  const order = (a: DealModel, b: DealModel) =>
    sort === "gap" ? b.out - a.out || b.provided - a.provided
    : sort === "provided" ? b.provided - a.provided
    : sort === "sold" ? b.sold - a.sold
    : a.sku.localeCompare(b.sku);

  if (sent.length === 0) {
    return (
      <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <Head />
        <p className="text-sm text-slate-500">
          Nothing has gone out on this deal under a model yet.
          {unlinkedProvided > 0 && ` ${count(unlinkedProvided)} units are waiting to be linked.`}
          {soldOnly.length > 0 &&
            ` ${count(soldOnlyUnits)} units have sold with no invoice behind them.`}
        </p>
      </section>
    );
  }

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <Head />
        <div className="flex shrink-0 overflow-hidden rounded-lg border border-slate-300">
          {SORTS.map((s) => (
            <button
              key={s.key}
              type="button"
              onClick={() => setSort(s.key)}
              className={`px-2 py-1 text-[11px] font-semibold ${
                sort === s.key ? "bg-slate-900 text-white" : "bg-white text-slate-600 hover:bg-slate-50"
              }`}
            >
              {s.label}
            </button>
          ))}
        </div>
      </div>

      <Bars rows={[...machines].sort(order)} dealId={dealId} />

      {pods.length > 0 && (
        <div className="mt-5 border-t border-slate-100 pt-3">
          <h3 className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Pods</h3>
          <p className="mb-2 text-[11px] text-slate-400">
            Sent by the pack and sold by the capsule, so the two bars are counted
            in different units. They are here to be read, not compared.
          </p>
          <Bars rows={[...pods].sort(order)} dealId={dealId} />
        </div>
      )}

      {soldOnly.length > 0 && (
        /* Sold before the paperwork for the goods arrived, which
           `Attribution.placementId` allows on purpose because that is the
           ordinary order of events with a new supplier. */
        <p className="mt-4 border-t border-slate-100 pt-3 text-[11px] text-slate-500">
          {/* One string, not four text nodes with newlines between them: JSX
              turns each of those breaks into a space and the sentence comes out
              as "behind them , worth $893 , across 5 models ." */}
          {[
            `${count(soldOnlyUnits)} units sold on this deal have no invoice behind them`,
            soldOnlyGross > 0.005 ? `, worth ${money(soldOnlyGross)}` : "",
            `, across ${soldOnly.length === 1 ? "one model" : `${soldOnly.length} models`}.`,
            " They are in the Sold figure above and in none of the bars.",
          ].join("")}
        </p>
      )}

      {unlinkedProvided > 0 && (
        /* Stated rather than drawn. "We do not know what this is" is not a
           model, and giving it a bar would sort it beside the real ones. */
        <p className="mt-4 border-t border-slate-100 pt-3 text-[11px] text-slate-500">
          {count(unlinkedProvided)}{" "}units on this deal&rsquo;s invoices are not linked
          to a model yet, so they are in none of the bars above.{" "}
          <Link href="/admin/consignment/records" className="font-semibold text-sky-700 hover:underline">
            Link them
          </Link>
        </p>
      )}
    </section>
  );
}

function Head() {
  return (
    <h2 className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
      Provided against sold
    </h2>
  );
}

function Bars({ rows, dealId }: { rows: DealModel[]; dealId: number }) {
  /* One scale for the whole group, so bar lengths mean the same thing from row
     to row. Per-row scaling would make every model look identical. */
  const max = Math.max(1, ...rows.map((r) => Math.max(r.provided, r.sold)));

  return (
    <ul className="flex flex-col gap-3">
      {rows.map((m) => {
        /* **More sold than sent is not "cleared", it is a question.** Five
           models on the live book are in this state — KF7000BK has sold 41
           against 3 provided — and it means either the invoice linking is
           short or the sold linking is wrong. `out` floors at zero, so both
           read as nothing outstanding, and calling them cleared hides exactly
           the kind of thing this chart was built to show. */
        const over = m.sold - m.provided;
        const cleared = m.provided > 0 && m.out === 0 && over <= 0;
        return (
          <li key={m.skuId}>
            <div className="flex flex-wrap items-baseline justify-between gap-x-3">
              <span className="min-w-0 truncate text-xs">
                <span className="font-semibold text-slate-900">{m.sku}</span>{" "}
                <span className="text-slate-500">{m.product}</span>
                {/* **The colours that add up to this row.** Owner, 10 Sep 2026:
                    *"VIP might have sold silver as grey or grey as silver."* So
                    the row is the machine and the codes are named underneath,
                    because which colours are inside it is still worth being able
                    to see even when it is not worth counting separately. */}
                {m.members.length > 1 && (
                  <span className="ml-1 text-[10px] text-slate-400">
                    {m.members.length} colours · {m.members.join(", ")}
                  </span>
                )}
              </span>
              <span className="shrink-0 text-[11px] tabular-nums text-slate-500">
                {over > 0 ? (
                  <span className="text-amber-700">{count(over)} more sold than sent</span>
                ) : cleared ? (
                  <span className="font-semibold text-emerald-700">cleared</span>
                ) : (
                  <>{count(m.out)} still out</>
                )}
              </span>
            </div>

            <div className="mt-1 flex flex-col gap-1">
              <Bar
                label="provided"
                value={m.provided}
                max={max}
                className="bg-slate-300"
              />
              <Bar
                label="sold"
                value={m.sold}
                max={max}
                className={over > 0 ? "bg-amber-500" : cleared ? "bg-emerald-500" : "bg-sky-600"}
              />
            </div>

            {/* Money under the pair, small: the bars answer what is still out
                there and this answers what it came to. */}
            <div className="mt-1 text-[11px] tabular-nums text-slate-400">
              {m.soldGross > 0.005 ? `${money(m.soldGross)} sold` : "nothing sold yet"}
              {" · "}
              <Link
                href={`/consignment/sheet/${dealId}?view=dates`}
                className="hover:text-sky-700 hover:underline"
              >
                the settlements
              </Link>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

function Bar({
  label, value, max, className,
}: { label: string; value: number; max: number; className: string }) {
  const pct = Math.max(value > 0 ? 1.5 : 0, (value / max) * 100);
  return (
    <div className="flex items-center gap-2">
      <span className="w-14 shrink-0 text-[10px] uppercase tracking-wide text-slate-400">{label}</span>
      {/* The track is the scale. A bar with nothing in it still shows its lane,
          so a model that sold none reads as none rather than as missing. */}
      <div className="h-3 min-w-0 flex-1 rounded-full bg-slate-100">
        <div className={`h-3 rounded-full ${className}`} style={{ width: `${pct}%` }} />
      </div>
      <span className="w-16 shrink-0 text-right text-[11px] font-semibold tabular-nums text-slate-700">
        {count(value)}
      </span>
    </div>
  );
}

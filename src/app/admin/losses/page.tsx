import Link from "next/link";
import { currentWarehouse, currentView } from "@/lib/warehouse";
import { canSeeFinance, requireView } from "@/lib/auth";
import { money } from "@/lib/format";
import { lossPerSource } from "@/lib/metrics";
import { Card, tdCls, thCls } from "@/components/ui";
import { PageHead } from "@/components/PageHead";

export const dynamic = "force-dynamic";

/** Loss per truck — the supplier negotiation number, with the reasons behind it. */
export default async function LossesPage() {
  const me = await requireView();
  const here = await currentWarehouse(me);
  /* **`scope` is the building this page is READING, and 0 means all of them.**
     `here` stays the real building for anything that has to name one. */
  const whView = await currentView(me);
  const scope = whView.all ? 0 : here.id;
  const showMoney = canSeeFinance(me); // managers see units trashed + reasons, not the $ lost
  const losses = await lossPerSource(scope);
  const totalLoss = [...losses.values()].reduce((a, l) => a + l.loss, 0);
  const totalUnits = [...losses.values()].reduce((a, l) => a + l.units, 0);

  const allReasons = new Map<string, number>();
  for (const l of losses.values()) {
    for (const [r, n] of l.reasons) allReasons.set(r, (allReasons.get(r) ?? 0) + n);
  }
  /* Sorted once. The tile used to sort the whole map twice inline — once for the
     reason and once for its count — which is two chances for them to disagree. */
  const topReason = [...allReasons.entries()].sort((a, b) => b[1] - a[1])[0];

  return (
    <div className="flex flex-col gap-6">
      <PageHead
        back={{ href: "/admin", label: "Dashboard" }}
        title="Losses"
        meta={
          <>
            Thrown-out units × model value, by source. Machines kept for parts, set aside to sell
            for parts, or held for a warranty claim aren&apos;t losses. They are on the Inventory
            page.
          </>
        }
      />

      {/* **These three tiles are written out here rather than taken from
          `Stat`.** Two of them are money and a count, which `Stat` renders well.
          The third is the name of a trash reason, and a reason set in 24px bold
          beside two figures reads as a third figure — the eye goes to it first
          and finds a word. So the top reason gets the shape it actually has: a
          count as the figure, and the reason named under it.

          The money tile is the one that matters on a page called Losses, so it
          is the one that carries a colour. The others stay quiet. */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {showMoney && (
          <div className="pane relative overflow-hidden p-4">
            <span aria-hidden="true" className="absolute inset-y-0 left-0 w-1 bg-red-500" />
            <div className="text-xs font-medium uppercase tracking-wide text-slate-500">
              Total money lost
            </div>
            <div className="mt-1 text-2xl font-bold tabular-nums text-red-700">{money(totalLoss)}</div>
            <div className="mt-0.5 text-xs text-slate-500">all time, all sources</div>
          </div>
        )}
        <div className="pane p-4">
          <div className="text-xs font-medium uppercase tracking-wide text-slate-500">
            Units thrown out
          </div>
          <div className="mt-1 text-2xl font-bold tabular-nums text-slate-900">{totalUnits}</div>
          <div className="mt-0.5 text-xs text-slate-500">every one has a reason</div>
        </div>
        <div className="pane p-4">
          <div className="text-xs font-medium uppercase tracking-wide text-slate-500">
            Top reason
          </div>
          {/* The reason, not its count. A tile labelled "Top reason" that
              prints a number is answering a question nobody asked -- and the
              figure it printed was already on the line below. Restored after
              review, 10 Sep 2026. */}
          <div className="mt-1 truncate text-2xl font-bold text-slate-900" title={topReason?.[0]}>
            {topReason ? topReason[0] : "\u2014"}
          </div>
          <div className="mt-0.5 text-xs tabular-nums text-slate-500">
            {topReason ? `${topReason[1]} units` : "nothing thrown out yet"}
          </div>
        </div>
      </div>

      <Card title="By source">
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr className="border-b border-pane-edge">
                <th className={thCls}>Source</th>
                <th className={`${thCls} text-right`}>Thrown out</th>
                {showMoney && <th className={`${thCls} text-right`}>Money lost</th>}
                <th className={thCls}>Reasons</th>
              </tr>
            </thead>
            <tbody>
              {losses.size === 0 && (
                <tr><td colSpan={showMoney ? 4 : 3} className={tdCls}>Nothing thrown out yet.</td></tr>
              )}
              {[...losses.entries()]
                .sort((a, b) => b[1].loss - a[1].loss)
                .map(([id, l]) => (
                  <tr key={id} className="border-b border-slate-200/70 transition hover:bg-sky-50/60">
                    <td className={`${tdCls} font-medium`}>
                      {l.name}
                      {/* **The worst supplier, without reading the column.** This
                          table is sorted by money lost and is the number taken
                          into a supplier negotiation, so the row at the top is
                          the point of the page. A bar under the name says how
                          much of the total sits on that one source — a share the
                          reader would otherwise have to work out from two
                          figures on different rows. */}
                      {showMoney && totalLoss > 0 && (
                        <span
                          aria-hidden="true"
                          className="mt-1 block h-1 max-w-40 overflow-hidden rounded-full bg-slate-200"
                        >
                          <span
                            className="block h-full rounded-full bg-red-500"
                            style={{ width: `${(l.loss / totalLoss) * 100}%` }}
                          />
                        </span>
                      )}
                    </td>
                    <td className={`${tdCls} text-right tabular-nums`}>{l.units}</td>
                    {showMoney && (
                      <td className={`${tdCls} text-right font-bold tabular-nums text-red-700`}>
                        {money(l.loss)}
                      </td>
                    )}
                    {/* Reasons as chips, not as one run-on string. Four reasons
                        joined by middots is a sentence you have to read; four
                        chips is a shape you can compare down the column. */}
                    <td className={tdCls}>
                      <span className="flex flex-wrap gap-1">
                        {[...l.reasons.entries()].map(([r, n]) => (
                          <span
                            key={r}
                            className="inline-flex items-center gap-1 rounded-md bg-slate-500/10 px-1.5 py-0.5 text-[11px] text-slate-700"
                          >
                            {r}
                            <span className="font-bold tabular-nums">{n}</span>
                          </span>
                        ))}
                      </span>
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      </Card>

      <div className="flex justify-end">
        <Link
          href="/admin/scans?stage=TRASH&disp=trash"
          className="pane press inline-flex items-center gap-1.5 px-3 py-2 text-sm font-semibold text-sky-800 transition hover:shadow-md"
        >
          See every thrown-out scan — who, when, and why <span aria-hidden="true">→</span>
        </Link>
      </div>
    </div>
  );
}

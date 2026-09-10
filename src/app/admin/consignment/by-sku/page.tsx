import Link from "next/link";
import { requireFinanceView } from "@/lib/auth";
import { currentWarehouse, currentView } from "@/lib/warehouse";
import { Card, tdCls, thCls } from "@/components/ui";
import { PageHead } from "@/components/PageHead";
import { settlementBySku, type QtyGroup } from "@/lib/consignment-skus";
import { count } from "@/lib/format";

export const dynamic = "force-dynamic";

/** One side's linking progress, stated as a fraction so partial reads as partial. */
function Count({ done, total, what }: { done: number; total: number; what: string }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white px-4 py-3">
      <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">{what}</div>
      <div className="mt-0.5 text-2xl font-bold tabular-nums text-slate-900">
        {done}
        <span className="text-base font-medium text-slate-400"> of {total}</span>
      </div>
      <div className="text-[11px] text-slate-500">
        {total - done === 0
          ? "every line is linked"
          : `${total - done} ${total - done === 1 ? "line is" : "lines are"} not linked yet`}
      </div>
    </div>
  );
}

/**
 * Provided, sold and outstanding for one kind of thing.
 *
 * The table below has one row per model, so it never adds a capsule to a
 * machine. These two tiles are where somebody would try to, and there are two
 * of them for that reason: the column has no single foot, and a screen that
 * printed one would be printing the number the owner asked us to stop printing.
 */
function Group({ what, unit, g }: { what: string; unit: string; g: QtyGroup }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white px-4 py-3">
      <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">{what}</div>
      {/* Number and noun on one baseline, and the number is slate whichever way
          it falls. A figure printed in violet or amber reads as a warning, and
          neither of these is one. */}
      <div className="mt-0.5 flex flex-wrap items-baseline gap-x-2">
        <span className="text-2xl font-bold tabular-nums text-slate-900">{count(g.outstanding)}</span>
        <span className="text-sm text-slate-500">{unit} outstanding</span>
      </div>
      <div className="text-[11px] tabular-nums text-slate-400">
        {count(g.provided)} provided · {count(g.sold)} sold
      </div>
    </div>
  );
}

/**
 * What the linking is for — **provided less sold, one row per model**.
 *
 * Every figure here counts confirmed links and nothing else. A suggestion is
 * not a number, and a line nobody has linked is not a zero: it is a line that
 * has not been read yet, which is a different claim entirely.
 *
 * So the count of unlinked lines sits beside every total, and the lines that
 * belong to no model get their own row at the bottom rather than being folded
 * away. Placed and sold on that row plus the columns above it come to the whole
 * book, which is what makes a partial figure legible as partial.
 */
export default async function BySkuPage() {
  const me = await requireFinanceView();
  const here = await currentWarehouse(me);
  const whView = await currentView(me);
  const scope = whView.all ? 0 : here.id;

  const { rows, unlinked, totals, units, pods } = await settlementBySku(scope);
  const seen = rows.filter((r) => r.placedLines + r.soldLines > 0);
  const untouched = rows.filter((r) => r.placedLines + r.soldLines === 0);

  const placedDone = totals.placedLines - unlinked.placedLines;
  const soldDone = totals.soldLines - unlinked.soldLines;
  const partial = unlinked.placedLines > 0 || unlinked.soldLines > 0;
  /* Both forms written out. "1 lines not linked" is the kind of thing that
     makes a screen read as unfinished, on the one column that has to be
     believed. */
  const lineWord = (n: number) => (n === 1 ? "line" : "lines");

  return (
    <div className="flex flex-col gap-5">
      <PageHead
        back={{ href: "/admin/consignment", label: "Consignment" }}
        title="By model"
        meta={
          <>
  <p className="mt-1 max-w-2xl text-sm text-slate-500">
            What we provided of each model and what they report sold of it. Only lines a person has
            confirmed are counted.{" "}
            <Link href="/admin/consignment/skus" className="font-semibold text-sky-700 hover:underline">
              Edit the model list
            </Link>
          </p>
          </>
        }
      />

      <div className="grid gap-3 sm:grid-cols-2">
        <Group what="Machines and goods" unit="units" g={units} />
        <Group what="Pods" unit="pods" g={pods} />
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <Count done={placedDone} total={totals.placedLines} what="Deal lines linked" />
        <Count done={soldDone} total={totals.soldLines} what="Settlement lines linked" />
      </div>

      {/* The amber banner that used to sit here said what the two tiles above
          already say, what both column headings already say, and what the row
          at the foot of the table already says. Four statements of one fact,
          and the loudest of the four was the redundant one. */}

      <Card>
        {/* The table scrolls itself at 375px; the global mobile rule already
            makes every `main table` its own scrolling box. */}
        <table className="w-full">
          <thead>
            <tr className="border-b border-slate-200">
              <th className={thCls}>SKU</th>
              <th className={thCls}>Product</th>
              <th className={`${thCls} text-right`}>
                Provided
                {unlinked.placedLines > 0 && (
                  <div className="font-normal normal-case tracking-normal text-amber-700">
                    {unlinked.placedLines} {lineWord(unlinked.placedLines)} not linked
                  </div>
                )}
              </th>
              <th className={`${thCls} text-right`}>
                Sold
                {unlinked.soldLines > 0 && (
                  <div className="font-normal normal-case tracking-normal text-amber-700">
                    {unlinked.soldLines} {lineWord(unlinked.soldLines)} not linked
                  </div>
                )}
              </th>
              <th className={`${thCls} text-right`}>Outstanding</th>
              <th className={`${thCls} text-right`}>Lines linked</th>
            </tr>
          </thead>
          <tbody>
            {seen.length === 0 && (
              <tr>
                <td className={`${tdCls} text-slate-500`} colSpan={6}>
                  Nothing has been linked yet. Open a deal or a settlement and link its lines.
                </td>
              </tr>
            )}
            {seen.map((r) => (
              <tr key={r.sku.id} className="border-b border-slate-100">
                <td className={`${tdCls} font-mono text-xs`}>
                  {r.sku.sku}
                  {r.sku.active !== 1 && (
                    <span className="ml-1 rounded bg-slate-100 px-1 text-[10px] font-semibold text-slate-500">
                      retired
                    </span>
                  )}
                </td>
                <td className={tdCls}>
                  {r.sku.product}
                  {r.sku.category && (
                    <div className="text-[11px] text-slate-400">
                      {r.sku.category}
                      {/* Which of the two tiles above this row lands in. Said on
                          the row rather than only in the heading, because the
                          three columns beside it are capsules and every other
                          row's are units. */}
                      {r.pods && <span className="ml-1">· counted in pods</span>}
                    </div>
                  )}
                </td>
                <td className={`${tdCls} text-right font-semibold tabular-nums`}>{count(r.provided)}</td>
                <td className={`${tdCls} text-right font-semibold tabular-nums`}>{count(r.sold)}</td>
                <td
                  className={`${tdCls} text-right font-bold tabular-nums ${
                    r.outstanding < 0 ? "text-red-700" : "text-slate-900"
                  }`}
                >
                  {count(r.outstanding)}
                </td>
                <td className={`${tdCls} text-right text-xs tabular-nums text-slate-500`}>
                  {r.placedLines} deal · {r.soldLines} settlement
                </td>
              </tr>
            ))}
            {/* Lines that belong to no model. Their own row rather than folded
                away, because the columns above plus this row are the whole
                book, and that is what makes a partial total legible. */}
            {partial && (
              <tr className="border-t-2 border-amber-200 bg-amber-50">
                <td className={`${tdCls} font-semibold text-amber-900`} colSpan={2}>
                  Not linked to any model yet
                </td>
                <td className={`${tdCls} text-right font-semibold tabular-nums text-amber-900`}>
                  {unlinked.placedQty}
                </td>
                <td className={`${tdCls} text-right font-semibold tabular-nums text-amber-900`}>
                  {unlinked.soldQty}
                </td>
                <td className={`${tdCls} text-right text-amber-900`}>—</td>
                <td className={`${tdCls} text-right text-xs tabular-nums text-amber-900`}>
                  {unlinked.placedLines} deal · {unlinked.soldLines} settlement
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </Card>

      {untouched.length > 0 && (
        <Card title={`On the list, nothing linked yet (${untouched.length})`}>
          <p className="-mt-1 mb-2 text-xs text-slate-500">
            These models are on the list and no line points at them.
          </p>
          <ul className="flex flex-wrap gap-1.5">
            {untouched.map((r) => (
              <li
                key={r.sku.id}
                className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] text-slate-600"
              >
                <span className="font-mono font-semibold">{r.sku.sku}</span> {r.sku.product}
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}

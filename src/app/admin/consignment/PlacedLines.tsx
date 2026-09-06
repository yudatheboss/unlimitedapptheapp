import { inputCls, tdCls, thCls } from "@/components/ui";
import { SubmitButton } from "@/components/SubmitButton";
import type { PlacementLine } from "@/lib/consignment";
import {
  addPlacementLineAction, deletePlacementLineAction, setPlacementLineDealAction,
} from "./actions";

/**
 * What an invoice covers, and the controls to change it.
 *
 * **It lives in a component because it has to appear in two places.** Owner,
 * 6 Sep 2026: *"Am I retarded? I'm looking at the pseudo deal and I don't see
 * a line item I can add."* He was not: the editor was on the invoice page and
 * he was on the deal page, where the invoice is a small blue link labelled by
 * its order number. Three rounds of "it's shipped" and "it still isn't there"
 * were that gap, and both earlier fixes — writing the form, then moving it
 * above the document — were on the page he was not looking at.
 *
 * His rule for this whole area, given weeks ago and still right: *"A deal is a
 * deal. You open the deal page and everything should be there."* So the same
 * editor renders under each invoice on the deal, and a page is no longer
 * somewhere you have to know to go.
 */
export function PlacedLines({
  placementId,
  lines,
  deals,
  canEdit,
  /** On the deal page several of these stack, so each says what it belongs to. */
  heading,
}: {
  placementId: number;
  lines: PlacementLine[];
  deals: { id: number; name: string }[];
  canEdit: boolean;
  heading?: string;
}) {
  const covered = lines.reduce((a, l) => a + Number(l.qty), 0);

  return (
    <div>
      {heading && (
        <div className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-400">
          {heading}
        </div>
      )}
      <table className="w-full">
        <thead>
          <tr className="border-b border-slate-200 text-left">
            <th className={thCls}>Item</th>
            <th className={thCls}>Deal</th>
            <th className={thCls}>Qty</th>
            <th className={thCls} />
          </tr>
        </thead>
        <tbody>
          {lines.length === 0 && (
            <tr>
              <td colSpan={4} className={`${tdCls} text-slate-500`}>
                Nothing booked in yet. Add the first line below.
              </td>
            </tr>
          )}
          {lines.map((l) => (
            <tr key={l.id} className="border-b border-slate-100">
              <td className={tdCls}>
                <div className="font-medium">
                  {l.name}
                  {Number(l.qty) < 0 && (
                    <span className="ml-2 rounded bg-rose-100 px-1.5 py-px text-[10px] font-semibold text-rose-800">
                      return
                    </span>
                  )}
                </div>
                {l.sku && <div className="font-mono text-[11px] text-slate-400">{l.sku}</div>}
              </td>
              <td className={tdCls}>
                {/* **One truck can carry two agreements.** The column has been
                    here since v77 and attribution has always read
                    `COALESCE(l.deal_id, p.deal_id)`; nothing on screen ever let
                    anybody set it. Blank means "whatever the invoice says",
                    which is not the same as belonging to no deal. */}
                {canEdit ? (
                  <form action={setPlacementLineDealAction} className="flex items-center gap-1">
                    <input type="hidden" name="line_id" value={l.id} />
                    <input type="hidden" name="placement_id" value={placementId} />
                    <select
                      name="deal_id"
                      defaultValue={String(l.deal_id ?? "")}
                      className="min-w-0 max-w-[9rem] rounded border border-slate-300 px-1 py-0.5 text-xs"
                    >
                      <option value="">same as invoice</option>
                      {deals.map((d) => (
                        <option key={d.id} value={d.id}>{d.name}</option>
                      ))}
                    </select>
                    <button className="text-[11px] font-medium text-sky-700 hover:underline">
                      Set
                    </button>
                  </form>
                ) : (
                  <span className="text-xs text-slate-500">{l.deal_name ?? "same as invoice"}</span>
                )}
              </td>
              <td
                className={`${tdCls} tabular-nums ${
                  Number(l.qty) < 0 ? "font-semibold text-rose-700" : ""
                }`}
              >
                {l.qty}
              </td>
              <td className={tdCls}>
                {/* Only while nothing points at it. A matched line is
                    load-bearing: removing it would orphan the match and change
                    what a deal is owed without saying so. */}
                {canEdit && Number(l.sold_qty) === 0 && (
                  <form action={deletePlacementLineAction}>
                    <input type="hidden" name="line_id" value={l.id} />
                    <input type="hidden" name="placement_id" value={placementId} />
                    <button className="text-xs font-medium text-slate-400 hover:text-rose-700 hover:underline">
                      Remove
                    </button>
                  </form>
                )}
              </td>
            </tr>
          ))}
        </tbody>
        {lines.length > 0 && (
          <tfoot>
            <tr>
              <td className={`${tdCls} font-semibold`} colSpan={2}>Covered by this invoice</td>
              <td className={`${tdCls} font-semibold tabular-nums`}>{covered}</td>
              <td />
            </tr>
          </tfoot>
        )}
      </table>

      {/* **A return is a negative quantity, not a second kind of row.** Owner,
          6 Sep 2026: *"Add a line item that is a return, which would deduct from
          items placed."* Every count of what an invoice covers is `SUM(l.qty)`,
          so one negative line deducts everywhere at once and cannot drift out of
          step. A `kind` column would need the subtraction repeated in each of
          the thirty-five places that read this table, and the first one missed
          would quietly count a return as stock. */}
      {canEdit && (
        <form
          action={addPlacementLineAction}
          className="mt-3 flex flex-col gap-2 border-t border-slate-100 pt-3"
        >
          <input type="hidden" name="placement_id" value={placementId} />
          <div className="flex flex-wrap items-end gap-2">
            <label className="flex min-w-0 flex-1 flex-col gap-1">
              <span className="text-xs font-medium text-slate-500">Item</span>
              <input name="name" required placeholder="what was placed" className={inputCls} />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-slate-500">Qty</span>
              <input
                name="qty" type="number" min="1" step="1" required
                className={`${inputCls} w-20 tabular-nums`}
              />
            </label>
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-slate-500">SKU</span>
              <input name="sku" placeholder="optional" className={`${inputCls} w-28`} />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-slate-500">Cost each</span>
              <input
                name="cost" type="number" min="0" step="0.01" placeholder="optional"
                className={`${inputCls} w-24 tabular-nums`}
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-slate-500">Deal</span>
              <select name="deal_id" defaultValue="" className={`${inputCls} max-w-[10rem]`}>
                <option value="">same as invoice</option>
                {deals.map((d) => (
                  <option key={d.id} value={d.id}>{d.name}</option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-slate-500">Type</span>
              <select name="kind" defaultValue="placed" className={`${inputCls} max-w-[9rem]`}>
                <option value="placed">Placed</option>
                <option value="return">Return (deducts)</option>
              </select>
            </label>
            <SubmitButton pendingLabel="Adding…">Add a line</SubmitButton>
          </div>
        </form>
      )}
    </div>
  );
}

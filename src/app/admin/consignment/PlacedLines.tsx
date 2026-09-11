import { inputCls, tdCls, thCls } from "@/components/ui";
import { SubmitButton } from "@/components/SubmitButton";
import type { PlacementLine } from "@/lib/consignment";
import type { SkuOption } from "@/lib/consignment-skus";
import {
  addPlacementLineAction, deletePlacementLineAction, setPlacementLineDealAction,
} from "./actions";

/**
 * What an invoice covers, and the controls to change it.
 *
 * **It lives in a component because it appears on three pages.** Owner,
 * 6 Sep 2026: *"Am I retarded? I'm looking at the pseudo deal and I don't see
 * a line item I can add."* He was not: the editor was on the invoice page and
 * he was on the deal page, where the invoice is a small blue link labelled by
 * its order number. Three rounds of "it's shipped" and "it still isn't there"
 * were that gap, and both earlier fixes — writing the form, then moving it
 * above the document — were on the page he was not looking at.
 *
 * His rule for this whole area, given weeks ago and still right: *"A deal is a
 * deal. You open the deal page and everything should be there."* So the same
 * editor renders under each invoice on the deal — and, above all, on the
 * linking screen, which is where the Invoices column's own link actually goes.
 *
 * **An item is chosen from the model list and never typed**, so adding a line
 * links and confirms it in the same action. **There are no returns here:** an
 * invoice records what left the building, and money coming back is a refund
 * line on the settlement.
 */
export function PlacedLines({
  placementId,
  lines,
  deals,
  skus,
  canEdit,
}: {
  placementId: number;
  lines: PlacementLine[];
  deals: { id: number; name: string }[];
  /** The master model list. An item is chosen from it, never typed. */
  skus: SkuOption[];
  canEdit: boolean;
}) {
  const covered = lines.reduce((a, l) => a + Number(l.qty), 0);

  return (
    <div>
      {/* **No heading.** Owner, 6 Sep 2026: *"There's a box on the top that
          says what this invoice covers — that box is bullshit, remove it. My
          eyes are already on the right side of the PDF."* The table is beside
          the document it belongs to; a caption saying so is the page narrating
          itself. */}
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
                <div className="font-medium">{l.name}</div>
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
                      <option value="" disabled>Choose a deal</option>
                      {deals.map((d) => (
                        <option key={d.id} value={d.id}>{d.name}</option>
                      ))}
                    </select>
                    <button className="press text-[11px] font-medium text-sky-700 hover:underline">
                      Set
                    </button>
                  </form>
                ) : (
                  <span className="text-xs text-slate-500">{l.deal_name ?? "no deal"}</span>
                )}
              </td>
              <td className={`${tdCls} tabular-nums`}>{l.qty}</td>
              <td className={tdCls}>
                {/* Only while nothing points at it. A matched line is
                    load-bearing: removing it would orphan the match and change
                    what a deal is owed without saying so. */}
                {canEdit && Number(l.sold_qty) === 0 && (
                  <form action={deletePlacementLineAction}>
                    <input type="hidden" name="line_id" value={l.id} />
                    <input type="hidden" name="placement_id" value={placementId} />
                    <button className="press text-xs font-medium text-slate-400 hover:text-rose-700 hover:underline">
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

      {/* **The item comes from the model list.** Owner, 6 Sep 2026: *"The item
          placed is not a random number — it should be the drop-down of my model
          list."* A typed name is a string somebody then has to link to a model
          by hand, which is the job this page exists to finish rather than
          start. Choosing the model writes the line and confirms the link in one
          go, so a line is never sitting unlinked beside the model it plainly is.

          **And there is no return here.** *"There is no reason for a deduction
          to appear on the placement page — deductions only appear on the side of
          the settlements. These are things that we sent them."* An invoice
          records what left the building, and nothing that leaves un-leaves.
          Money coming back is a refund line on the settlement. */}
      {canEdit && (
        skus.length === 0 ? (
          <p className="mt-3 border-t border-slate-100 pt-3 text-xs text-slate-500">
            The model list is empty, so there is nothing to add yet.
          </p>
        ) : (
          /* **A button, not a permanent square.** Owner, 6 Sep 2026: *"You
             should be able to add via a button on the top... we have to
             standardize how things work."* A form that is always open is a form
             that is always in the way of the list it is adding to. `details`
             does this without shipping a client component for one toggle. */
          <details className="mt-3 border-t border-slate-100 pt-3">
            <summary className="press inline-flex cursor-pointer list-none items-center rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50">
              + Add a line
            </summary>
            <form
              action={addPlacementLineAction}
              className="mt-3 flex flex-wrap items-end gap-2"
            >
            <input type="hidden" name="placement_id" value={placementId} />
            <label className="flex min-w-0 flex-1 flex-col gap-1">
              <span className="text-xs font-medium text-slate-500">Item</span>
              <select name="sku_id" required defaultValue="" className={`${inputCls} min-w-0`}>
                <option value="" disabled>Choose a model</option>
                {skus.map((sk) => (
                  <option key={sk.id} value={sk.id}>
                    {sk.sku} · {sk.product}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-slate-500">Qty</span>
              <input
                name="qty" type="number" min="1" step="1" required
                className={`${inputCls} w-20 tabular-nums`}
              />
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
                <option value="" disabled>Choose a deal</option>
                {deals.map((d) => (
                  <option key={d.id} value={d.id}>{d.name}</option>
                ))}
              </select>
            </label>
              <SubmitButton pendingLabel="Adding…">Add</SubmitButton>
            </form>
          </details>
        )
      )}
    </div>
  );
}

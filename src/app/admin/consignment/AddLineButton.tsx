import { inputCls } from "@/components/ui";
import { SubmitButton } from "@/components/SubmitButton";
import type { SkuOption } from "@/lib/consignment-skus";
import { addPlacementLineAction } from "./actions";

/**
 * Put another line on an invoice, from a button.
 *
 * **The table that used to sit above the lines is gone.** Owner, 6 Sep 2026:
 * *"The box at the top that shows the item and the deal and the quantity is
 * already in the box on the right — the line items. So we can remove the box on
 * the top for all invoices."*
 *
 * He is right: it listed the same lines the linking pane lists, three feet
 * apart, each with its own controls. Only the one thing that pane could not do
 * survives — adding a line that is not on the document yet — and it lives
 * behind a button rather than a permanent form.
 *
 * `details` rather than a client component: one disclosure toggle is not worth
 * shipping JavaScript for, and a form that is always open is always in the way
 * of the list it adds to.
 */
export function AddLineButton({
  placementId,
  deals,
  skus,
}: {
  placementId: number;
  deals: { id: number; name: string }[];
  skus: SkuOption[];
}) {
  if (skus.length === 0) return null;

  return (
    <details className="mb-2">
      <summary className="inline-flex cursor-pointer list-none items-center rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50">
        + Add a line
      </summary>
      <form
        action={addPlacementLineAction}
        className="mt-2 flex flex-wrap items-end gap-2 rounded-xl border border-slate-200 bg-white p-3 shadow-sm"
      >
        <input type="hidden" name="placement_id" value={placementId} />
        <label className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
            Item
          </span>
          {/* Chosen from the model list, never typed: picking it writes the line
              and confirms the link in one action. */}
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
          <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
            Units
          </span>
          <input
            name="qty" type="number" min="1" step="1" required
            className={`${inputCls} w-20 tabular-nums`}
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
            Cost each
          </span>
          <input
            name="cost" type="number" min="0" step="0.01" placeholder="optional"
            className={`${inputCls} w-24 tabular-nums`}
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
            Deal
          </span>
          <select name="deal_id" required defaultValue="" className={`${inputCls} max-w-[10rem]`}>
            <option value="" disabled>Choose a deal</option>
            {deals.map((d) => (
              <option key={d.id} value={d.id}>{d.name}</option>
            ))}
          </select>
        </label>
        <SubmitButton pendingLabel="Adding…">Add</SubmitButton>
      </form>
    </details>
  );
}

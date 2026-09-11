import Link from "next/link";
import { canWrite, requireFinanceView } from "@/lib/auth";
import { Card, btnSecondary, inputCls, tdCls } from "@/components/ui";
import { PageHead } from "@/components/PageHead";
import { SubmitButton } from "@/components/SubmitButton";
import {
  isPodCategory, listSkusWithModels, skuLinkCounts, type SkuWithModel,
} from "@/lib/consignment-skus";
import { SkuImport } from "./SkuImport";
import {
  createSkuAction,
  deleteSkuAction,
  moveSkuAction,
  setSkuActiveAction,
  updateSkuAction,
} from "./actions";

export const dynamic = "force-dynamic";

/* `inputCls` carries `w-full`, and Tailwind sorts `w-full` after `w-28`, so a
   width utility appended to it never wins. These rows need real column widths,
   so they take the same box without the stretch.

   **It needs its own fill, too.** `inputCls` carries `bg-white` and this did
   not, so on the blue-white pane these rows sit on, every box here was the pane
   showing through: forty-four editable rows that read as forty-four lines of
   plain text. Same box as `inputCls` now, minus the stretch. */
const fieldCls =
  "rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm transition-colors " +
  "focus:border-sky-500 focus:outline-none focus:ring-2 focus:ring-sky-500/25";

const ERRORS: Record<string, string> = {
  required: "A code and a product name are both required.",
  exists: "That code is already on the list.",
  linked: "Lines are linked to that model. Retire it instead.",
};

/**
 * The master model list — **the spine both sides link to**.
 *
 * We write "DeLonghi Dedica Deluxe". VIP writes "De'Longhi Dedica DeLuxe
 * Espresso Machine", and has used eleven different titles for one Vertuo Pop.
 * The two sides will never share a vocabulary, so this is a third one that a
 * person writes, and both sides point at it. Neither ever points at the other.
 *
 * It lives under Consignment rather than beside the catalog because it is the
 * vocabulary of one reconciliation, not a list of what we stock. It has rows
 * for pods and for RANDOM, which are not products with a model number.
 *
 * **Retire, never delete.** A model we have stopped carrying is still what a
 * settlement from June was linked to. Deleting the row would turn a decision
 * somebody made into a number nothing explains.
 */
export default async function SkusPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const me = await requireFinanceView();
  const writable = canWrite(me);
  const { error } = await searchParams;
  /* No warehouse scope here on purpose. The model list is one vocabulary for
     the company, and a link count is about whether a row is safe to delete
     anywhere at all. */
  const skus = await listSkusWithModels();
  /* Shown per row so retiring is never a guess about what it would break, and
     the same count the delete action refuses on. Confirmed or not: a parked
     pick is still somebody having pointed a line at this model. */
  const used = await skuLinkCounts();

  const live = skus.filter((s) => s.active === 1);
  const retired = skus.filter((s) => s.active !== 1);

  /* **Grouped the way the owner's own sheet is grouped.** Forty-four rows in
     one flat list is a list nobody scans; VERTUO, PODS and braun drip are how
     he already thinks about them, and the order inside each heading is his sort
     order, so the screen and the sheet read the same way down the page. */
  const groups: [string, SkuWithModel[]][] = [];
  for (const s of live) {
    const key = s.category?.trim() || "Uncategorised";
    const last = groups[groups.length - 1];
    if (last && last[0] === key) last[1].push(s);
    else groups.push([key, [s]]);
  }
  /* A code that is one of our model numbers is the join that makes our own
     manifests link themselves, so the count is worth stating plainly. */
  const known = live.filter((s) => s.model_name).length;

  return (
    <div className="flex flex-col gap-5">
      <PageHead
        back={{ href: "/admin/consignment", label: "Consignment" }}
        title="Model list"
        meta={
          <>
  <p className="mt-1 max-w-2xl text-sm text-slate-500">
            The list both sides link to. Our invoices link a line to a model here, their settlements
            link a line to the same model, and neither side ever points at the other. Retire a model
            you have stopped carrying. Retiring keeps every link that already points at it.
          </p>
          <p className="mt-2 text-sm">
            <Link href="/admin/consignment/by-sku" className="press inline-block font-semibold text-sky-700 hover:underline">
              See what each model has provided and sold →
            </Link>
          </p>
          </>
        }
      />

      {error && ERRORS[error] && (
        <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm font-medium text-rose-700">
          {ERRORS[error]}
        </p>
      )}

      {writable && (
        <Card title="Add a model">
          <form action={createSkuAction} className="flex flex-wrap items-end gap-2">
            <label className="flex flex-col gap-1">
              <span className="text-[11px] font-semibold text-slate-500">Code</span>
              <input name="sku" required placeholder="VERTPOD" className={`${fieldCls} w-32 font-mono uppercase`} />
            </label>
            <label className="flex min-w-0 flex-1 flex-col gap-1">
              <span className="text-[11px] font-semibold text-slate-500">Product</span>
              <input name="product" required placeholder="Vertuo pods" className={inputCls} />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-[11px] font-semibold text-slate-500">Category</span>
              <input name="category" placeholder="PODS" className={`${fieldCls} w-40`} />
            </label>
            <label className="flex min-w-0 flex-1 flex-col gap-1">
              <span className="text-[11px] font-semibold text-slate-500">Notes</span>
              <input name="notes" className={inputCls} />
            </label>
            <SubmitButton pendingLabel="Adding…">Add</SubmitButton>
          </form>
        </Card>
      )}

      {writable && (
        <Card title="Import a list">
          <SkuImport />
        </Card>
      )}

      <Card title={`In use (${live.length})`}>
        {live.length === 0 ? (
          <p className="text-sm text-slate-500">No models yet. Add one above, or import the list.</p>
        ) : (
          <>
            {/* A caption rather than a header row. The row carries a Save
                button and its own action buttons, so column headings would sit
                over the wrong boxes at every width except one. */}
            <p className="-mt-1 mb-3 text-[11px] text-slate-500">
              Each row is code, product, category, notes and sort order. Save keeps the row. Change
              the category on a row to move it under a different heading. {known} of {live.length}{" "}
              codes are model numbers we carry, which is what lets our own deals link themselves.
            </p>
            {groups.map(([category, rows]) => (
            <section key={category} className="mb-4">
              {/* **A rule, not a colour of its own.** The heading was
                  `violet-700` and it was the only violet anywhere in
                  consignment, so a page of them read as forty-four warnings.
                  The weight and the accent bar do the same job in the section's
                  own blue, and the heading itself is ordinary ink. */}
              <h3 className="mb-1 border-l-2 border-sky-400 pl-2 text-[11px] font-bold uppercase tracking-wide text-slate-800">
                {category}
                <span className="ml-2 font-medium normal-case tracking-normal text-slate-400">
                  {rows.length} {rows.length === 1 ? "model" : "models"}
                </span>
                {/* **The heading is what decides it**, so it says so on the
                    screen where the heading gets typed. Consignment counts
                    these models in capsules and keeps them out of every unit
                    total. Move a row to another heading and its quantity joins
                    the unit total on every screen, which is a real decision and
                    should not be a surprise. */}
                {isPodCategory(category) && (
                  <span className="ml-2 font-medium normal-case tracking-normal text-slate-400">
                    counted in pods, not in the unit total
                  </span>
                )}
              </h3>
            <ul className="divide-y divide-slate-100 border-t border-slate-100">
              {rows.map((s) => (
                <li key={s.id} className="flex flex-wrap items-center gap-2 rounded-lg px-1 py-2 transition-colors hover:bg-app">
                  {/* One row, one form. Reorder, retire and delete are their own
                      forms beside it, because a form cannot sit inside a form. */}
                  <form
                    action={updateSkuAction}
                    className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5"
                  >
                    <input type="hidden" name="id" value={s.id} />
                    <input
                      name="sku"
                      defaultValue={s.sku}
                      required
                      readOnly={!writable}
                      aria-label="Code"
                      className={`${fieldCls} w-28 font-mono text-xs uppercase`}
                    />
                    <input
                      name="product"
                      defaultValue={s.product}
                      required
                      readOnly={!writable}
                      aria-label="Product"
                      className={`${fieldCls} min-w-0 flex-[2]`}
                    />
                    <input
                      name="category"
                      defaultValue={s.category ?? ""}
                      readOnly={!writable}
                      placeholder="Category"
                      aria-label="Category"
                      className={`${fieldCls} min-w-0 flex-1`}
                    />
                    <input
                      name="notes"
                      defaultValue={s.notes ?? ""}
                      readOnly={!writable}
                      placeholder="Notes"
                      aria-label="Notes"
                      className={`${fieldCls} min-w-0 flex-1`}
                    />
                    {/* An unlabelled number box beside a Save button reads as a
                        quantity, which is the one thing it is not. The owner
                        asked what it was, which is the bug. */}
                    <label className="flex shrink-0 items-center gap-1 text-[10px] uppercase tracking-wide text-slate-400">
                      Order
                      <input
                        name="sort_order"
                        type="number"
                        defaultValue={s.sort_order}
                        readOnly={!writable}
                        aria-label="Position in this list"
                        title="Where this row sits in the list. Not a quantity."
                        className={`${fieldCls} w-14 text-xs tabular-nums`}
                      />
                    </label>
                    {writable && (
                      <SubmitButton
                        className="press rounded-lg bg-sky-600 px-3 py-2 text-xs font-semibold text-white hover:bg-sky-700 disabled:opacity-50 disabled:active:scale-100"
                        pendingLabel="…"
                      >
                        Save
                      </SubmitButton>
                    )}
                  </form>
                  <span className="w-40 shrink-0 text-right text-[11px] text-slate-500">
                    <span className="tabular-nums" title="Lines linked to this model">
                      {used.get(s.id) ?? 0} {(used.get(s.id) ?? 0) === 1 ? "link" : "links"}
                    </span>
                    {/* Whether this code is one of the model numbers we carry.
                        Our manifests print that number on every line, so a code
                        that matches is a deal that links itself. A code that
                        does not is either a consumable with no model of its own,
                        which pods and oddments legitimately are, or a shorthand
                        whose real model number is something else. */}
                    <span
                      className={`ml-2 ${s.model_name ? "text-emerald-700" : "text-slate-400"}`}
                      title={s.model_name ?? "No model carries this number"}
                    >
                      {s.model_name ? "a model we carry" : "no model"}
                    </span>
                  </span>
                  {writable && (
                    <div className="flex shrink-0 flex-wrap items-center gap-1">
                      <form action={moveSkuAction}>
                        <input type="hidden" name="id" value={s.id} />
                        <input type="hidden" name="dir" value="up" />
                        <SubmitButton
                          className={`${btnSecondary} px-2 py-1.5 text-xs`}
                          pendingLabel="…"
                        >
                          ↑
                        </SubmitButton>
                      </form>
                      <form action={moveSkuAction}>
                        <input type="hidden" name="id" value={s.id} />
                        <input type="hidden" name="dir" value="down" />
                        <SubmitButton
                          className={`${btnSecondary} px-2 py-1.5 text-xs`}
                          pendingLabel="…"
                        >
                          ↓
                        </SubmitButton>
                      </form>
                      <form action={setSkuActiveAction}>
                        <input type="hidden" name="id" value={s.id} />
                        <input type="hidden" name="active" value="0" />
                        <SubmitButton
                          className="press rounded-lg border border-amber-300 bg-amber-50 px-2 py-1.5 text-xs font-semibold text-amber-800 hover:bg-amber-100 disabled:opacity-50 disabled:active:scale-100"
                          pendingLabel="…"
                        >
                          Retire
                        </SubmitButton>
                      </form>
                      {/* Only while nothing points at it. Anything a person has
                          linked is retired instead, so a June settlement never
                          loses what it was said to be. */}
                      {(used.get(s.id) ?? 0) === 0 && (
                        <form action={deleteSkuAction}>
                          <input type="hidden" name="id" value={s.id} />
                          <SubmitButton
                            className="press rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs font-semibold text-slate-500 hover:border-rose-300 hover:bg-rose-50 hover:text-rose-600 disabled:opacity-50 disabled:active:scale-100"
                            pendingLabel="…"
                          >
                            Delete
                          </SubmitButton>
                        </form>
                      )}
                    </div>
                  )}
                </li>
              ))}
            </ul>
            </section>
            ))}
          </>
        )}
      </Card>
      {retired.length > 0 && (
        <Card title={`Retired (${retired.length})`}>
          <p className="-mt-1 mb-3 text-xs text-slate-500">
            Out of every dropdown and still in every figure. Links that already point at these keep
            resolving.
          </p>
          <table className="w-full">
            <tbody>
              {retired.map((s) => (
                <tr key={s.id} className="border-t border-slate-100">
                  <td className={`${tdCls} font-mono text-xs`}>{s.sku}</td>
                  <td className={tdCls}>{s.product}</td>
                  <td className={`${tdCls} text-xs text-slate-500`}>{s.category || "—"}</td>
                  <td className={`${tdCls} text-center text-xs tabular-nums text-slate-500`}>
                    {used.get(s.id) ?? 0} {(used.get(s.id) ?? 0) === 1 ? "link" : "links"}
                  </td>
                  <td className="px-2 py-2 text-right">
                    {writable && (
                      <form action={setSkuActiveAction}>
                        <input type="hidden" name="id" value={s.id} />
                        <input type="hidden" name="active" value="1" />
                        <SubmitButton className={`${btnSecondary} px-2 py-1 text-xs`} pendingLabel="…">
                          Bring back
                        </SubmitButton>
                      </form>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </div>
  );
}

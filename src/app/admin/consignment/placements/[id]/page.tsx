import Link from "next/link";
import { notFound } from "next/navigation";
import { requireFinanceView, canWrite } from "@/lib/auth";
import { money, money2 } from "@/lib/format";
import { Card, backCls, inputCls, tdCls, thCls } from "@/components/ui";
import { SubmitButton } from "@/components/SubmitButton";
import {
  addPlacementLineAction, assignInvoiceAction, deletePlacementLineAction,
  setPlacementLineDealAction,
} from "../../actions";
import { DOC_LABEL, consignmentSeller, filesFor, getPlacement, importedLotFor, placementLines } from "@/lib/consignment";
import { DocumentViewer, type ViewerFile } from "@/components/DocumentViewer";
import { db } from "@/lib/db";
import { dealBook } from "@/lib/consignment-owners";
import { listProviders } from "@/lib/consignment";
import { docProgress } from "@/lib/consignment-skus";
import { DeletePlacementButton } from "../../DeletePlacementButton";

export const dynamic = "force-dynamic";

export default async function PlacementPage({ params }: { params: Promise<{ id: string }> }) {
  const me = await requireFinanceView();
  const { id } = await params;
  const placement = await getPlacement(Number(id));
  if (!placement) notFound();
  const lines = await placementLines(placement.id);
  const files = await filesFor("placement", placement.id);
  /* An imported lot's paperwork is the Clients agreement, read where it lies.
     Copying it into a second table would be two rows for one document, and
     they would disagree the day one is regenerated. */
  const lot = await importedLotFor(placement);
  const providers = await listProviders();
  /* Whose money funds the unnamed part of a deal: ours. One well-known row. */
  const house = providers.find((p) => p.is_us) ?? null;
  /* **This deal's own reckoning.** Owner, 3 Sep 2026: *"Each deal will get its
     own page — X amount placed in this deal, X amount sold in this deal, X
     wired, X owed."* Read from the same function the tab and every partner page
     read, so a figure here cannot disagree with the same figure there. */
  const seller = await consignmentSeller();
  /* This invoice's figures are its deal's figures, so the scoreboard follows
     the agreement it belongs to rather than pretending an invoice has owners. */
  const row = seller && placement.deal_id
    ? (await dealBook(placement.warehouse_id ?? 0, seller.id)).find(
        (d) => d.placementId === placement.deal_id
      ) ?? null
    : null;
  const conn = await db();
  const allDeals = await conn.all<{ id: number; name: string }>(
    `SELECT id, name FROM consignment_deals
      WHERE warehouse_id = COALESCE(NULLIF(?,0), warehouse_id)
      ORDER BY name`,
    [placement.warehouse_id ?? 0]
  );

  /* The signed agreement first when the deal came out of a Clients sale: that
     is the document, and the manifest and any shipping invoice sit behind it.
     Named by what each one IS rather than by its filename, which is how the
     list above labels them too. */
  const docs: ViewerFile[] = [
    ...(lot
      ? [{
          id: `lot-${lot.anchor_id}`,
          label: "Agreement",
          href: `/api/sale-document/${lot.anchor_id}`,
        }]
      : []),
    ...files.map((f) => ({
      id: `file-${f.id}`,
      label: DOC_LABEL[f.doc_type] ?? DOC_LABEL.other,
      href: `/api/consignment-files/${f.id}`,
    })),
  ];
  /* How many of this deal's lines have been said to be a model on the master
     list. Confirmed only: a suggestion is not a decision. */
  const linked = (await docProgress("placed", placement.id)).confirmed;
  const usPct = ((100 - placement.seller_split_pct) * (100 - placement.provider_of_remainder_pct)) / 100;
  const themPct = ((100 - placement.seller_split_pct) * placement.provider_of_remainder_pct) / 100;
  /* **A waterfall deal must not print as a flat 50/50.**
     Those percentages are only the last step of it. On the older agreements a
     platform fee comes off the gross and our base cost is recovered before
     anything is divided, so "seller 50% · us 50%" would describe a split of
     the whole gross that nobody agreed to, and the page would be stating a
     term the money does not follow. */
  const waterfall = placement.terms === "waterfall";
  const deletable = canWrite(me) && lines.every((l) => Number(l.sold_qty) === 0);
  const deleteLabel = placement.order_number?.trim() || placement.seller_name;

  return (
    <div className="flex flex-col gap-6">
      <div>
        {/* Back goes where you came from. It used to go to the PROVIDER page,
            which is a company nobody was looking at: you click a deal on the
            Consignment tab and land on "Unlimited Appliances Corp" with no way
            back. The provider is still named below, where it is information
            rather than an exit. */}
        <Link href="/admin/consignment" className={backCls}>
          ← Consignment
        </Link>
        {/* Named by its order number. It used to carry the seller's name, so
            every deal was headed "VIPLiquidations" and pressing back from the
            linking screen looked like it had gone somewhere else entirely. The
            seller is one line down, where it is a fact rather than a title. */}
        <h1 className="text-xl font-bold">
          {placement.order_number?.trim() || `Deal ${placement.id}`}
        </h1>
        <p className="text-sm text-slate-500">{placement.seller_name}</p>
        <p className="mt-1 text-sm text-slate-500">
          {placement.placed_on}
          {waterfall ? (
            <>
              {" · "}
              {placement.platform_fee_pct}% fee, cost back, then split
            </>
          ) : null}
          {" · "}
          {waterfall ? "of what is left, " : ""}
          seller {placement.seller_split_pct}%
          {placement.provider_is_us
            ? ` · us ${100 - placement.seller_split_pct}%`
            : ` · us ${usPct}% · ${placement.provider_name} ${themPct}%`}
          {placement.freight ? ` · freight ${money2(Number(placement.freight))}` : ""}
        </p>
        {waterfall && (
          <p className="mt-0.5 text-xs text-slate-500">
            The platform fee comes off the gross and the base cost of each line is recovered before
            anything is split. A line with no base cost is split whole.
          </p>
        )}
        {placement.freight ? (
          /* Recorded against the lot, not netted off anybody's share. Whose
             cost the pickup is has not been settled, and a figure that quietly
             moved the split would be the wrong way to ask. */
          <p className="mt-0.5 text-xs text-slate-500">
            Freight is recorded on this placement. It is not taken off any share.
          </p>
        ) : null}
        {(files.length > 0 || lot) && (
          <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm">
            {lot && (
              <li>
                <span className="mr-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                  Agreement
                </span>
                <a
                  href={`/api/sale-document/${lot.anchor_id}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-semibold text-sky-700 hover:underline"
                >
                  {lot.doc_filename ?? "Sale & Profit-Share Agreement"}
                </a>
              </li>
            )}
            {files.map((f) => (
              <li key={f.id}>
                <span className="mr-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                  {DOC_LABEL[f.doc_type] ?? DOC_LABEL.other}
                </span>
                <a
                  href={`/api/consignment-files/${f.id}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-semibold text-sky-700 hover:underline"
                >
                  {f.filename}
                </a>
              </li>
            ))}
          </ul>
        )}
        {lot && (
          <p className="mt-1 text-xs text-slate-500">
            Imported from a Clients order. The machines left through that sale.{" "}
            <Link href="/admin/clients" className="text-sky-700 hover:underline">Clients</Link>
          </p>
        )}
        {/* **Every deal is linkable, however old.** The link screen puts this
            document's PDF beside its lines so each one can be said to be a
            model on the master list. It is the only thing that makes placed and
            sold comparable, because the two sides never share wording. */}
        {/* **"0 of 0 confirmed" was a lie by omission.** It reads as a linking
            job nobody has started, and the pseudo deal showed what it really
            means: that invoice has no manifest at all. Nothing was ever booked
            in for it, because it was raised to hold shoes that only appear on a
            settlement. There is no linking to do and there never was, so the
            page now says which of the two situations it is in. */}
        {lines.length === 0 ? (
          <p className="mt-2 text-sm text-amber-700">
            Nothing has been booked in against this invoice yet. Add what it covers under{" "}
            <b>Placed</b> below, then link those lines to models.
          </p>
        ) : (
          <p className="mt-2 text-sm">
            <Link
              href={`/admin/consignment/link/placed/${placement.id}`}
              className="font-semibold text-sky-700 hover:underline"
            >
              Link these lines to models ({linked} of {lines.length} confirmed) →
            </Link>
          </p>
        )}
      </div>

      {/* **Which agreement this invoice belongs to.**
          Ownership used to sit here, and that was the modelling mistake: a deal
          is *"more of like a lifetime deal with that person"* and one agreement
          can carry twenty shipments. Typing the split on every invoice was
          twenty chances to type it differently. So the split lives on the deal
          and an invoice simply says which deal it is part of. */}
      <Card title="Part of which deal">
        <form action={assignInvoiceAction} className="flex flex-wrap items-end gap-2">
          <input type="hidden" name="placement_id" value={placement.id} />
          <label className="flex min-w-0 flex-1 flex-col gap-1">
            <span className="text-xs font-medium text-slate-500">Deal</span>
            <select name="deal_id" defaultValue={String(placement.deal_id ?? "")} className={inputCls}>
              <option value="">Not in a deal yet</option>
              {allDeals.map((d) => (
                <option key={d.id} value={d.id}>{d.name}</option>
              ))}
            </select>
          </label>
          {canWrite(me) && <SubmitButton pendingLabel="Saving…">Save</SubmitButton>}
        </form>
        {placement.deal_id ? (
          <p className="mt-2 text-xs text-slate-500">
            Who owns it, and what each partner put in, is set on{" "}
            <Link
              href={`/admin/consignment/deals/${placement.deal_id}`}
              className="font-semibold text-sky-700 hover:underline"
            >
              the deal
            </Link>
            , and applies to every invoice in it.
          </p>
        ) : (
          <p className="mt-2 text-xs text-slate-500">
            Until this is in a deal, what it sells is not attributed to anybody.{" "}
            <Link href="/admin/consignment/deals" className="font-semibold text-sky-700 hover:underline">
              Deals
            </Link>
          </p>
        )}
      </Card>

      {/* **Shown, not linked to.** A deal's manifest is the thing somebody
          opened this page to read, and it used to be a filename in blue. Same
          viewer as the linking screen. */}
      {/* **The lines come before the document.** They were under a viewer
          seventy per cent of the screen tall, so on the invoice that had none
          the owner scrolled past a PDF to reach an empty table and reported
          twice that there was nowhere to add a line. The thing you act on goes
          above the thing you consult. */}
      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="Placed">
          <table className="w-full">
            <thead>
              <tr className="border-b border-slate-200">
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
                    {/* **One truck can carry two agreements.** The column has
                        been here since v77 and attribution has always read
                        `COALESCE(l.deal_id, p.deal_id)`; nothing on screen ever
                        let anybody set it. Blank means "whatever the invoice
                        says", which is not the same as belonging to no deal. */}
                    {canWrite(me) ? (
                      <form action={setPlacementLineDealAction} className="flex items-center gap-1">
                        <input type="hidden" name="line_id" value={l.id} />
                        <input type="hidden" name="placement_id" value={placement.id} />
                        <select
                          name="deal_id"
                          defaultValue={String(l.deal_id ?? "")}
                          className="min-w-0 max-w-[9rem] rounded border border-slate-300 px-1 py-0.5 text-xs"
                        >
                          <option value="">same as invoice</option>
                          {allDeals.map((d) => (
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
                  <td className={`${tdCls} tabular-nums ${Number(l.qty) < 0 ? "font-semibold text-rose-700" : ""}`}>
                    {l.qty}
                  </td>
                  <td className={tdCls}>
                    {/* Only while nothing points at it. A matched line is
                        load-bearing: removing it would orphan the match and
                        change what a deal is owed without saying so. */}
                    {canWrite(me) && Number(l.sold_qty) === 0 && (
                      <form action={deletePlacementLineAction}>
                        <input type="hidden" name="line_id" value={l.id} />
                        <input type="hidden" name="placement_id" value={placement.id} />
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
                  <td className={`${tdCls} font-semibold tabular-nums`}>
                    {lines.reduce((a, l) => a + Number(l.qty), 0)}
                  </td>
                  <td />
                </tr>
              </tfoot>
            )}
          </table>

          {/* **An invoice with no manifest used to be a dead end.** Owner,
              6 Sep 2026: *"There's still no line where I can add the shoes."*
              A manifest arrived whole, at creation, from a parsed document or
              not at all, so the pseudo deal — raised to hold shoes that appear
              only on a settlement — could never be given its line.

              **A return is a negative quantity, not a second kind of row.**
              *"Add a line item that is a return, which would deduct from items
              placed."* Every count of what an invoice covers is `SUM(l.qty)`,
              so one negative line deducts everywhere at once and cannot fall
              out of step. A `kind` column would need the subtraction repeated
              in the thirty-five places that read this table, and the first one
              missed would quietly count a return as stock. */}
          {canWrite(me) && (
            <form action={addPlacementLineAction} className="mt-3 flex flex-col gap-2 border-t border-slate-100 pt-3">
              <input type="hidden" name="placement_id" value={placement.id} />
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
                    {allDeals.map((d) => (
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
        </Card>
        <Card title="Sold">
          <table className="w-full">
            <thead>
              <tr className="border-b border-slate-200">
                <th className={thCls}>Item</th>
                <th className={thCls}>Qty</th>
              </tr>
            </thead>
            <tbody>
              {lines.every((l) => Number(l.sold_qty) === 0) && (
                <tr><td colSpan={2} className={tdCls}>None matched yet.</td></tr>
              )}
              {lines.filter((l) => Number(l.sold_qty) > 0).map((l) => (
                <tr key={l.id} className="border-b border-slate-100">
                  <td className={tdCls}>{l.name}</td>
                  <td className={`${tdCls} tabular-nums`}>{l.sold_qty}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
        <Card title="Remaining">
          <table className="w-full">
            <thead>
              <tr className="border-b border-slate-200">
                <th className={thCls}>Item</th>
                <th className={thCls}>Qty</th>
              </tr>
            </thead>
            <tbody>
              {lines.map((l) => {
                const left = Number(l.qty) - Number(l.sold_qty);
                return (
                  <tr key={l.id} className="border-b border-slate-100">
                    <td className={tdCls}>{l.name}</td>
                    <td className={`${tdCls} font-bold tabular-nums`}>{left}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Card>
      </div>

      <Card title="The document">
        <DocumentViewer
          files={docs}
          heightClass="h-[70vh]"
          empty="No document is filed against this deal."
        />
      </Card>


      {deletable ? (
        <DeletePlacementButton
          placementId={placement.id}
          label={deleteLabel}
          providerId={placement.provider_id}
        />
      ) : null}
    </div>
  );
}

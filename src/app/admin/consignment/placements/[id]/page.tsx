import Link from "next/link";
import { notFound } from "next/navigation";
import { requireFinanceView, canWrite } from "@/lib/auth";
import { money, money2 } from "@/lib/format";
import { Card, backCls, tdCls, thCls } from "@/components/ui";
import { DOC_LABEL, consignmentSeller, filesFor, getPlacement, importedLotFor, placementLines } from "@/lib/consignment";
import { DocumentViewer, type ViewerFile } from "@/components/DocumentViewer";
import { OwnersEditor } from "./OwnersEditor";
import { dealBook, ownersFor } from "@/lib/consignment-owners";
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
  const owners = await ownersFor(placement.id);
  const providers = await listProviders();
  /* Whose money funds the unnamed part of a deal: ours. One well-known row. */
  const house = providers.find((p) => p.is_us) ?? null;
  /* **This deal's own reckoning.** Owner, 3 Sep 2026: *"Each deal will get its
     own page — X amount placed in this deal, X amount sold in this deal, X
     wired, X owed."* Read from the same function the tab and every partner page
     read, so a figure here cannot disagree with the same figure there. */
  const seller = await consignmentSeller();
  const row = seller
    ? (await dealBook(placement.warehouse_id ?? 0, seller.id)).find(
        (d) => d.placementId === placement.id
      ) ?? null
    : null;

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
        <p className="mt-2 text-sm">
          <Link
            href={`/admin/consignment/link/placed/${placement.id}`}
            className="font-semibold text-sky-700 hover:underline"
          >
            Link these lines to models ({linked} of {lines.length} confirmed) →
          </Link>
        </p>
      </div>

      {/* **Who owns this deal.** A deal stopped being ours — other people's
          product goes to VIP through us and each truck has its own funding — so
          the pie sits above the document, ahead of what was placed. It is the
          thing that decides where this deal's money goes. */}
      {/* ---- what this deal has done ----
          Four figures across the top, in the order the deal moves: what went
          out, what sold, what the seller kept, what is left for the owners. The
          per-owner split sits underneath, because "how much of this is mine"
          is the question the page exists to answer. */}
      {row && (
        <section className="rounded-xl border border-slate-200 bg-white shadow-sm">
          <div className="flex flex-wrap items-baseline gap-x-10 gap-y-4 px-4 py-4 tabular-nums">
            {[
              {
                label: "Sent",
                value: `${row.placedUnits.toLocaleString("en-US")}${
                  row.placedPods > 0 ? ` + ${row.placedPods.toLocaleString("en-US")} pods` : ""
                }`,
              },
              {
                label: "Sold",
                value: `${row.soldUnits.toLocaleString("en-US")}${
                  row.soldPods > 0 ? ` + ${row.soldPods.toLocaleString("en-US")} pods` : ""
                }`,
              },
              { label: "Gross", value: money(row.gross) },
              { label: `${placement.seller_name ?? "Seller"} kept`, value: money(row.sellerCut) },
            ].map((f) => (
              <div key={f.label}>
                <div className="text-[11px] uppercase tracking-wide text-slate-400">{f.label}</div>
                <div className="text-xl font-semibold text-slate-900">{f.value}</div>
              </div>
            ))}
            <div className="ml-auto">
              <div className="text-[11px] uppercase tracking-wide text-slate-400">
                Left to divide
              </div>
              <div className="text-[2rem] font-bold leading-none text-slate-900">
                {money(row.pool)}
              </div>
            </div>
          </div>
          {row.earned.length > 0 && (
            <ul className="divide-y divide-slate-100 border-t border-slate-100">
              {row.earned.map((e) => (
                <li key={e.providerId} className="flex flex-wrap items-baseline gap-x-3 px-4 py-2 text-sm">
                  <span className="font-medium text-slate-800">{e.name}</span>
                  {e.isUs ? <span className="text-[11px] text-slate-400">us</span> : null}
                  <span className="text-xs tabular-nums text-slate-500">
                    {(row.slices.find((sl) => sl.providerId === e.providerId)?.pct ?? 0).toFixed(2)}%
                  </span>
                  <span className="ml-auto font-semibold tabular-nums text-slate-900">
                    {money(e.amount)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      <Card title="Who owns this deal">
        <OwnersEditor
          placementId={placement.id}
          providers={providers.map((p) => ({ id: p.id, name: p.name, is_us: p.is_us }))}
          initial={owners.map((o) => ({
            providerId: o.provider_id,
            pct: Number(o.pct),
            invested: o.invested === null ? null : Number(o.invested),
            note: o.note,
          }))}
          /* The denominator for every derived percentage: what this deal cost,
             from its own lines. Read here rather than in the client so the
             screen and the ledger divide by the same number. */
          dealCost={lines.reduce((a, l) => a + Number(l.qty) * Number(l.cost ?? 0), 0)}
          sellerSplitPct={Number(placement.seller_split_pct ?? 50)}
          sellerName={placement.seller_name ?? "The seller"}
          houseId={house?.id ?? 0}
          houseName={house?.name ?? "us"}
          canEdit={canWrite(me)}
        />
      </Card>

      {/* **Shown, not linked to.** A deal's manifest is the thing somebody
          opened this page to read, and it used to be a filename in blue. Same
          viewer as the linking screen. */}
      <Card title="The document">
        <DocumentViewer
          files={docs}
          heightClass="h-[70vh]"
          empty="No document is filed against this deal."
        />
      </Card>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="Placed">
          <table className="w-full">
            <thead>
              <tr className="border-b border-slate-200">
                <th className={thCls}>Item</th>
                <th className={thCls}>Qty</th>
              </tr>
            </thead>
            <tbody>
              {lines.map((l) => (
                <tr key={l.id} className="border-b border-slate-100">
                  <td className={tdCls}>
                    <div className="font-medium">{l.name}</div>
                    {l.sku && <div className="font-mono text-[11px] text-slate-400">{l.sku}</div>}
                  </td>
                  <td className={`${tdCls} tabular-nums`}>{l.qty}</td>
                </tr>
              ))}
            </tbody>
          </table>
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

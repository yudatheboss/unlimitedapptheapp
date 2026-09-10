import Link from "next/link";
import { notFound } from "next/navigation";
import { requireFinanceView, canWrite } from "@/lib/auth";
import { money, money2 } from "@/lib/format";
import { Card, backCls, inputCls, tdCls, thCls } from "@/components/ui";
import { SubmitButton } from "@/components/SubmitButton";
import { assignInvoiceAction } from "../../actions";
import { PlacedLines } from "../../PlacedLines";
import { DOC_LABEL, consignmentSeller, dealByModel, filesFor, getPlacement, importedLotFor, placementLines } from "@/lib/consignment";
import { DocumentViewer, type ViewerFile } from "@/components/DocumentViewer";
import { db } from "@/lib/db";
import { dealBook } from "@/lib/consignment-owners";
import { listProviders } from "@/lib/consignment";
import { docProgress, listSkus, type SkuOption } from "@/lib/consignment-skus";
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

  /* Active models only: an item is chosen from this list, and a retired model
     is not something anybody should be able to send more of. */
  const skus: SkuOption[] = (await listSkus(false)).map((sk) => ({
    id: sk.id, sku: sk.sku, product: sk.product, category: sk.category, active: sk.active,
  }));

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
  const byModel = await dealByModel(placement.id);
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

      {/* **No invoice-level deal.** Owner, 6 Sep 2026: *"There should be no
          option that says the invoice's deal. It's bullshit — each line item is
          assigned to a different deal."*

          He is right, and the data already agreed: attribution reads
          COALESCE(l.deal_id, p.deal_id), so a line naming its own deal has
          always outranked the invoice's. Two places to say one thing meant the
          invoice-level answer quietly stood in for lines nobody had set, which
          is how a mixed truck ends up entirely on one agreement. The line is
          the only place it is said now. */}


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
          <PlacedLines
            placementId={placement.id}
            lines={lines}
            deals={allDeals}
            skus={skus}
            canEdit={canWrite(me)}
          />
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

      {/* What this deal put out and what came back, per model.

          Sold belongs to a model, never to a line: a settlement says a model
          sold and never which of four identical lines it came off. Where a
          model sits on more than one deal the figure is about all of them, so
          it is not shown rather than shown wrong. */}
      {byModel.length > 0 && (
        <Card title="By model">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-left">
                <th className={thCls}>Model</th>
                <th className={`${thCls} text-right`}>Placed</th>
                <th className={`${thCls} text-right`}>Sold</th>
                <th className={`${thCls} text-right`}>Avg price</th>
                <th className={`${thCls} text-right`}>Still out</th>
              </tr>
            </thead>
            <tbody>
              {byModel.map((m) => (
                <tr key={m.sku} className="border-b border-slate-100">
                  <td className={tdCls}>
                    <span className="font-mono text-xs text-slate-500">{m.sku}</span>{" "}
                    <span className="text-slate-800">{m.product}</span>
                  </td>
                  <td className={`${tdCls} text-right tabular-nums`}>{m.placed}</td>
                  <td className={`${tdCls} text-right tabular-nums`}>
                    {m.sold == null ? (
                      <span className="text-xs text-slate-400">also on other deals</span>
                    ) : (
                      m.sold
                    )}
                  </td>
                  <td className={`${tdCls} text-right tabular-nums`}>
                    {m.sold == null || m.avgPrice <= 0 ? "—" : money2(m.avgPrice)}
                  </td>
                  <td className={`${tdCls} text-right font-semibold tabular-nums`}>
                    {m.sold == null ? "—" : m.placed - m.sold}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      <Card title="The document">
        <DocumentViewer
          files={docs}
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

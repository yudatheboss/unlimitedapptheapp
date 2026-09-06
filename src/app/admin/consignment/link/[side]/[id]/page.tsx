import Link from "next/link";
import { backCls } from "@/components/ui";
import { notFound } from "next/navigation";
import { canWrite, requireFinanceView } from "@/lib/auth";
import { currentWarehouse, currentView } from "@/lib/warehouse";
import {
  droppedLines,
  linkDoc,
  linkRows,
  listSkus,
  type LinkSide,
  type SkuOption,
} from "@/lib/consignment-skus";
import { LinkPanes } from "../../LinkPanes";
import { PlacedLines } from "../../../PlacedLines";
import { SubmitButton } from "@/components/SubmitButton";
import { inputCls } from "@/components/ui";
import { assignWholeSettlementAction } from "../../actions";
import { attribute } from "@/lib/consignment-owners";
import { consignmentSeller, placementLines } from "@/lib/consignment";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

/**
 * Link one document's lines to the model list.
 *
 * **One page per document, reachable from every invoice and every settlement,
 * old and new alike.** Nothing about it depends on when the document arrived,
 * so a settlement from June opens today and is linked line by line exactly like
 * one that came in this morning. There is no import step and no cutoff.
 *
 * The two sides are one page on purpose. A deal and a settlement are different
 * documents about the same goods, and reading one against its PDF is the same
 * job either way. Two pages would be two places to fix the day the job changes.
 *
 * **No link is ever applied without a person.** History pre-selects a model
 * where this exact product name has been confirmed before, and the row says
 * Suggested until somebody confirms it. Nothing counts a suggestion.
 */
export default async function LinkPage({
  params,
}: {
  params: Promise<{ side: string; id: string }>;
}) {
  const me = await requireFinanceView();
  const { side: rawSide, id: rawId } = await params;
  if (rawSide !== "placed" && rawSide !== "sold") notFound();
  const side: LinkSide = rawSide;
  const id = Number(rawId);
  if (!id) notFound();

  const here = await currentWarehouse(me);
  const whView = await currentView(me);
  const scope = whView.all ? 0 : here.id;

  const seller = await consignmentSeller();
  const doc = await linkDoc(side, id, scope);
  if (!doc) notFound();
  const rows = await linkRows(side, id, scope);
  const dropped = await droppedLines(side, id);

  /* **This is the page the Invoices column actually opens.** On the consignment
     home the row's link is `linkHref ?? recordHref`, and the invoice column
     supplies both — so clicking an invoice lands here, on the linking screen,
     not on the invoice's own page. The badge beside it reads `0/0`.

     Owner, 6 Sep 2026: *"When you click on the pseudo deal on the invoice
     column, which is the first column, it says zero out of zero linked... we
     need a way to add line items and remove items from the invoices."* The
     editor was built twice for the invoice page and once for the deal page, and
     this is the page he was on every time. An invoice with no manifest has
     nothing to link and, until now, no way to be given anything. */
  const placed = side === "placed" ? await placementLines(id) : [];
  const dealsForLines =
    side === "placed"
      ? await (await db()).all<{ id: number; name: string }>(
          `SELECT id, name FROM consignment_deals
            WHERE warehouse_id = COALESCE(NULLIF(?,0), warehouse_id)
            ORDER BY name`,
          [scope]
        )
      : [];

  /* Active models, plus any retired one a line on THIS document already points
     at. A retired model has to keep resolving where it was already chosen, and
     it must not be offered anywhere else. */
  const all = await listSkus(true);
  const referenced = new Set(rows.map((r) => r.skuId).filter((x): x is number => x != null));
  const skus: SkuOption[] = all
    .filter((s) => s.active === 1 || referenced.has(s.id))
    .map((s) => ({ id: s.id, sku: s.sku, product: s.product, category: s.category, active: s.active }));

  /* Straight back to the tab. It used to return to the deal page, which is
     titled with the seller, so pressing back on "VIP ORDER #010" landed on
     "VIPLiquidations" and read as a different place entirely. The deal page is
     no longer part of this walk: the linking screen replaced it. */
  /* **Whose line is this**, and what may be chosen.
     On a settlement the choice is a deal; on a deal it is a partner. Loaded
     here rather than in the client so a stale tab cannot offer a deal from
     another building — the action checks it again on the way in. */
  const conn = await db();
  /* **Both sides name a deal.** Owner, 3 Sep 2026: *"Every line item on an
     invoice, every line item on a settlement belongs to a deal, and that deal
     is owned in percentages by different people. That's how simple it is."*

     The invoice side used to ask whose goods a line was, which was a second
     way of saying the same thing and a worse one: whose goods it is follows
     from the deal, because the deal is where the parties are. A mixed truck is
     lines pointing at different deals. */
  const targets = (
    await conn.all<{ id: number; label: string }>(
      `SELECT d.id, d.name AS label
         FROM consignment_deals d
        WHERE d.warehouse_id = COALESCE(NULLIF(?,0), d.warehouse_id)
        ORDER BY d.name`,
      [scope]
    )
  ).map((r) => ({ id: Number(r.id), label: r.label }));

  const supplier: Record<number, number | null> = {};
  const attributed: Record<number, number | null> = {};
  if (rows.length > 0) {
    const holes = rows.map(() => "?").join(",");
    /* scope-ok: the ids come from `linkRows`, which resolved them through the
       document and its building. */
    const got =
      side === "sold"
        ? await conn.all<{ id: number; target: number | null }>(
            `SELECT id, deal_id AS target FROM consignment_report_lines WHERE id IN (${holes})`,
            rows.map((r) => r.id)
          )
        : await conn.all<{ id: number; target: number | null }>(
            `SELECT id, deal_id AS target FROM consignment_placement_lines WHERE id IN (${holes})`,
            rows.map((r) => r.id)
          );
    for (const g of got) attributed[Number(g.id)] = g.target === null ? null : Number(g.target);
    if (side === "sold") {
      /* scope-ok: the ids came from `linkRows`, resolved through the document. */
      for (const r of await conn.all<{ id: number; amt: number | null }>(
        `SELECT id, supplier_amount AS amt FROM consignment_report_lines WHERE id IN (${holes})`,
        rows.map((r) => r.id)
      )) {
        supplier[Number(r.id)] = r.amt === null ? null : Number(r.amt);
      }
    }
  }

  /* What the app would work out for each line if nobody stated a deal, so the
     control can name it rather than shrug. Computed once for the document. */
  const inferred: Record<number, string | null> = {};
  if (side === "sold" && seller) {
    const dealNames = new Map(targets.map((t) => [t.id, t.label]));
    for (const a of (await attribute(scope, seller.id)).rows) {
      if (a.dealId != null && attributed[a.reportLineId] == null) {
        inferred[a.reportLineId] = dealNames.get(a.dealId) ?? null;
      }
    }
  }

  const back = "/admin/consignment";
  const confirmed = rows.filter((r) => r.confirmedAt).length;

  return (
    <div className="flex flex-col gap-4">
      <div>
        <Link href={back} className={backCls}>
          ← Consignment
        </Link>
        <h1 className="text-xl font-bold">{doc.title}</h1>
        <p className="mt-1 text-sm text-slate-500">
          {doc.sellerName} · {doc.subtitle} · {side === "placed" ? "what we placed" : "what they sold"}
        </p>
        <p className="mt-1 text-sm text-slate-500">
          Read each line against the document and say which model it is. A line counts once somebody
          confirms it.{" "}
          <Link href="/admin/consignment/skus" className="font-semibold text-sky-700 hover:underline">
            Edit the model list
          </Link>
        </p>
      </div>

      {skus.length === 0 ? (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
          The model list is empty. Add the models first and these lines can be linked to them.{" "}
          <Link href="/admin/consignment/skus" className="font-semibold underline">
            Model list
          </Link>
        </div>
      ) : null}

      {/* **One control for the whole document.** A settlement can run to two
          hundred lines and almost all of them belong to the same agreement;
          asking for that one row at a time is asking for it not to be done.
          Lines that already name a deal are left alone, because a settlement can
          carry two deals' goods — the shoes and the coffee arrived together. */}
      {side === "sold" && targets.length > 0 && canWrite(me) && (
        <form
          action={assignWholeSettlementAction}
          className="flex flex-wrap items-end gap-2 rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-sm"
        >
          <input type="hidden" name="report_id" value={id} />
          <label className="flex min-w-0 flex-1 flex-col gap-1">
            <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              Put every unassigned line on one deal
            </span>
            <select name="deal_id" className={inputCls}>
              {targets.map((tg) => (
                <option key={tg.id} value={tg.id}>{tg.label}</option>
              ))}
            </select>
          </label>
          <SubmitButton pendingLabel="Assigning…">Assign them</SubmitButton>
        </form>
      )}

      {/* The lines, and the way to change them, above the linking panes —
          because with an empty manifest the panes have nothing to show and the
          only useful action on the page is adding the first line. */}
      {side === "placed" && (
        <div className="rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-sm">
          <PlacedLines
            placementId={id}
            lines={placed}
            deals={dealsForLines}
            skus={skus}
            canEdit={canWrite(me)}
            heading="What this invoice covers"
          />
        </div>
      )}

      <LinkPanes
        doc={doc}
        rows={rows}
        dropped={dropped}
        skus={skus}
        targets={targets}
        attributed={attributed}
        supplier={supplier}
        inferred={inferred}
        canEdit={canWrite(me) && skus.length > 0}
      />

      <p className="text-xs text-slate-400">
        {confirmed} of {rows.length} {rows.length === 1 ? "line was" : "lines were"} confirmed when
        this page loaded. Confirming a row saves it on its own and never touches the others.
      </p>
    </div>
  );
}

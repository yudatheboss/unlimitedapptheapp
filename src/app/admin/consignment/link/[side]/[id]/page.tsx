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
import { db } from "@/lib/db";
import { listProviders } from "@/lib/consignment";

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

  const doc = await linkDoc(side, id, scope);
  if (!doc) notFound();
  const rows = await linkRows(side, id, scope);
  const dropped = await droppedLines(side, id);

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
  const targets =
    side === "sold"
      ? (
          await conn.all<{ id: number; label: string }>(
            `SELECT d.id, d.name AS label
               FROM consignment_deals d
              WHERE d.warehouse_id = COALESCE(NULLIF(?,0), d.warehouse_id)
              ORDER BY d.name`,
            [scope]
          )
        ).map((r) => ({ id: Number(r.id), label: r.label }))
      /* **Never the seller.** Owner, 3 Sep 2026: *"VIP Liquidations is
         impossible because they are the seller. They are not a provider."*
         Right: this box asks whose goods went out, and the seller is who they
         went to. They hold a stake in the deal, which is a different question
         asked on a different screen. */
      : (await listProviders())
          .filter((p) => !p.is_seller)
          .map((p) => ({ id: p.id, label: p.is_us ? `${p.name} (us)` : p.name }));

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
            `SELECT id, provider_id AS target FROM consignment_placement_lines WHERE id IN (${holes})`,
            rows.map((r) => r.id)
          );
    for (const g of got) attributed[Number(g.id)] = g.target === null ? null : Number(g.target);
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

      <LinkPanes
        doc={doc}
        rows={rows}
        dropped={dropped}
        skus={skus}
        targets={targets}
        attributed={attributed}
        canEdit={canWrite(me) && skus.length > 0}
      />

      <p className="text-xs text-slate-400">
        {confirmed} of {rows.length} {rows.length === 1 ? "line was" : "lines were"} confirmed when
        this page loaded. Confirming a row saves it on its own and never touches the others.
      </p>
    </div>
  );
}

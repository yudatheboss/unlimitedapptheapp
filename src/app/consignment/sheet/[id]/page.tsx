import { Fragment } from "react";
import { notFound } from "next/navigation";
import { requireFinanceView } from "@/lib/auth";
import { currentWarehouse, currentView } from "@/lib/warehouse";
import { money } from "@/lib/format";
import { db } from "@/lib/db";
import { consignmentSeller, dealSales } from "@/lib/consignment";
import { dealBook } from "@/lib/consignment-owners";

export const dynamic = "force-dynamic";

/**
 * One deal's sales, as a sheet of paper.
 *
 * **It is a document, so it looks like one.** Owner, 8 Sep 2026: *"I still want
 * the feature that pulls all the line items for a certain deal, but I don't like
 * the way it's laid out... it should be an image sort of format, the same way the
 * manifest is viewed. It shouldn't be line items like that, it's kinda goofy. It
 * should be in the same part of the page as the manifest."*
 *
 * The first version was a list stapled to the side of the deal page. This is the
 * same figures shaped like the manifest and the shipping invoice that sit beside
 * it — a page you can flick to in the same viewer, open full screen, or print.
 *
 * **Deliberately outside `/admin`.** Everything under that path wears the
 * navigation chrome, and a nav bar inside the document frame would be the frame
 * showing the app rather than the paper. `/kiosk` already escapes the same way.
 * The login still applies: it is `requireFinanceView()`, the same gate the deal
 * page itself uses.
 *
 * scope-ok: the deal is fetched under the building filter in the COALESCE form,
 * and `dealSales` filters its settlements the same way.
 */
export default async function DealSheetPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const me = await requireFinanceView();
  const here = await currentWarehouse(me);
  const whView = await currentView(me);
  const scope = whView.all ? 0 : here.id;

  const { id } = await params;
  const dealId = Number(id);
  if (!Number.isFinite(dealId)) notFound();

  const conn = await db();
  const deal = await conn.get<{ id: number; name: string }>(
    `SELECT id, name FROM consignment_deals
      WHERE id = ? AND warehouse_id = COALESCE(NULLIF(?,0), warehouse_id)`,
    [dealId, scope]
  );
  if (!deal) notFound();

  const seller = await consignmentSeller();
  const book = seller ? await dealBook(scope, seller.id) : [];
  const row = book.find((d) => d.placementId === deal.id);
  const sales = await dealSales(deal.id, scope);

  const th = "px-2 py-1.5 text-left text-[9px] font-semibold uppercase tracking-wide text-slate-500";
  const td = "px-2 py-1 align-top text-[11px]";

  return (
    /* The sheet is white on grey and holds its own margins, so it reads as paper
       whether it is inside the viewer's frame or filling a tab on its own. */
    <div className="min-h-screen bg-slate-100 p-4 print:bg-white print:p-0">
      <div className="mx-auto max-w-3xl bg-white p-8 shadow-sm print:shadow-none">
        <div className="flex items-start justify-between gap-6 border-b-2 border-slate-900 pb-3">
          <div>
            <h1 className="text-lg font-bold tracking-tight text-slate-900">{deal.name}</h1>
            <p className="mt-0.5 text-[11px] text-slate-500">
              Sales breakdown{seller ? ` · sold by ${seller.name}` : ""}
            </p>
          </div>
          <div className="text-right">
            <div className="text-[9px] font-semibold uppercase tracking-wide text-slate-500">
              Gross sold
            </div>
            <div className="text-xl font-bold tabular-nums text-slate-900">{money(sales.gross)}</div>
            <div className="text-[10px] text-slate-500">
              {sales.qty.toLocaleString("en-US")} units ·{" "}
              {sales.documents === 1 ? "1 settlement" : `${sales.documents} settlements`}
            </div>
          </div>
        </div>

        {sales.days.length === 0 ? (
          <p className="py-10 text-center text-sm text-slate-500">
            Nothing has sold on this deal yet.
          </p>
        ) : (
          <table className="mt-4 w-full">
            <thead>
              <tr className="border-b border-slate-300">
                <th className={th}>Date</th>
                <th className={th}>Item</th>
                <th className={`${th} text-right`}>Qty</th>
                <th className={`${th} text-right`}>Price</th>
                <th className={`${th} text-right`}>Gross</th>
              </tr>
            </thead>
            <tbody>
              {/* Keyed on the settlement, not the day: one date can carry two
                  documents, and an unkeyed fragment leaves React unable to tell
                  them apart when the list changes. */}
              {sales.days.map((d) => (
                <Fragment key={`${d.day}-${d.reportId}`}>
                  {d.lines.map((l, i) => (
                    <tr key={`${d.day}-${d.reportId}-${i}`} className="border-b border-slate-100">
                      {/* The date is written once per settlement, the way a
                          statement groups its days rather than repeating one. */}
                      <td className={`${td} whitespace-nowrap tabular-nums text-slate-500`}>
                        {i === 0 ? d.day : ""}
                      </td>
                      <td className={`${td} text-slate-800`}>
                        {l.sku ? `${l.sku} · ${l.product}` : l.name}
                      </td>
                      <td className={`${td} text-right tabular-nums`}>{l.qty}</td>
                      <td className={`${td} text-right tabular-nums text-slate-500`}>
                        {money(l.price)}
                      </td>
                      <td className={`${td} text-right font-semibold tabular-nums`}>
                        {money(l.gross)}
                      </td>
                    </tr>
                  ))}
                  <tr key={`${d.day}-${d.reportId}-sub`} className="border-b border-slate-200">
                    <td className={td} />
                    <td className={`${td} text-[10px] text-slate-400`} colSpan={2}>
                      {d.day} subtotal
                    </td>
                    <td className={td} />
                    <td className={`${td} text-right text-[10px] tabular-nums text-slate-500`}>
                      {money(d.gross)}
                    </td>
                  </tr>
                </Fragment>
              ))}
              <tr className="border-t-2 border-slate-900 text-sm font-bold text-slate-900">
                <td className={`${td} py-2`} colSpan={2}>
                  Total
                </td>
                <td className={`${td} py-2 text-right tabular-nums`}>{sales.qty}</td>
                <td className={td} />
                <td className={`${td} py-2 text-right tabular-nums`}>{money(sales.gross)}</td>
              </tr>
            </tbody>
          </table>
        )}

        {/* What came off the top and who divides the rest — the same figures the
            deal page shows, so the sheet and the screen cannot disagree. */}
        {row && sales.days.length > 0 && (
          <div className="mt-6 border-t border-slate-200 pt-3 text-[11px] text-slate-600">
            <div className="flex flex-wrap gap-x-5 gap-y-1 tabular-nums">
              {row.refunds > 0.005 && <span>less {money(row.refunds)} refunds</span>}
              {row.platformFee > 0.005 && <span>less {money(row.platformFee)} platform fee</span>}
              {row.freight > 0.005 && <span>less {money(row.freight)} freight</span>}
              <span className="font-semibold text-slate-900">
                {money(row.pool + row.recoveredCost)} to divide
              </span>
            </div>
            {row.slices.filter((s) => s.pct > 0).length > 0 && (
              <p className="mt-1 text-slate-500">
                {row.slices
                  .filter((s) => s.pct > 0)
                  .map((s) => `${s.name} ${s.pct % 1 === 0 ? s.pct : s.pct.toFixed(1)}%`)
                  .join(" · ")}
              </p>
            )}
          </div>
        )}

        <p className="mt-6 border-t border-slate-100 pt-3 text-[9px] text-slate-400">
          {deal.name} · read from the settlements filed against this deal, as at{" "}
          {new Date().toISOString().slice(0, 10)}.
        </p>
      </div>
    </div>
  );
}

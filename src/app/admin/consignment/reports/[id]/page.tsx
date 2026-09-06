import Link from "next/link";
import { notFound } from "next/navigation";
import { canWrite, requireFinanceView } from "@/lib/auth";
import { db } from "@/lib/db";
import { currentWarehouse, currentView } from "@/lib/warehouse";
import { money2 } from "@/lib/format";
import { Card, backCls, inputCls, tdCls, thCls } from "@/components/ui";
import { SubmitButton } from "@/components/SubmitButton";
import {
  filesFor, getReport, refundLines, reportLines, returnableLines, settlementReturns,
} from "@/lib/consignment";
import { DocumentViewer } from "@/components/DocumentViewer";
import { docProgress } from "@/lib/consignment-skus";
import {
  addRefundLineAction, addSettlementReturnAction,
  deleteRefundLineAction, deleteSettlementReturnAction,
} from "../../actions";

export const dynamic = "force-dynamic";

export default async function ReportPage({ params }: { params: Promise<{ id: string }> }) {
  const me = await requireFinanceView();
  const writable = canWrite(me);
  const { id } = await params;
  const report = await getReport(Number(id));
  if (!report) notFound();
  const lines = await reportLines(report.id);
  const files = await filesFor("report", report.id);
  /* How many of this settlement's lines have been said to be a model on the
     master list. Confirmed only: a suggestion is not a decision. */
  const linked = (await docProgress("sold", report.id)).confirmed;
  const refunds = await refundLines(report.id);
  const returns = await settlementReturns(report.id);
  const refundTotal = refunds.reduce((a, r) => a + Number(r.amount), 0);
  /* The deals this building can put a refund against. The combined view is
     warehouse 0, which the COALESCE compares to itself and so matches all. */
  const here = await currentWarehouse(me);
  const whView = await currentView(me);
  const conn = await db();
  const allDeals = await conn.all<{ id: number; name: string }>(
    `SELECT id, name FROM consignment_deals
      WHERE warehouse_id = COALESCE(NULLIF(?,0), warehouse_id)
      ORDER BY name`,
    [whView.all ? 0 : here.id]
  );
  const returnable = await returnableLines(whView.all ? 0 : here.id);

  return (
    <div className="flex flex-col gap-6">
      <div>
        <Link href="/admin/consignment" className={backCls}>← Consignment</Link>
        <h1 className="text-xl font-bold">{report.seller_name}</h1>
        <p className="mt-1 text-sm text-slate-500">
          {report.reported_on}
          {report.period_start ? ` · ${report.period_start}` : ""}
          {report.period_end ? `–${report.period_end}` : ""}
        </p>
        {/* The filenames used to be links and nothing else, which made a
            settlement a thing you opened a tab to read. It is shown here now,
            the same viewer the linking screen uses. */}
        {/* **Every settlement is linkable, however old.** One from June opens
            today and is linked line by line, because the link is a row beside
            the document rather than something the upload had to do. */}
        <p className="mt-2 text-sm">
          <Link
            href={`/admin/consignment/link/sold/${report.id}`}
            className="font-semibold text-sky-700 hover:underline"
          >
            Link these lines to models ({linked} of {lines.length} confirmed) →
          </Link>
        </p>
      </div>

      <Card title="The document">
        <DocumentViewer
          files={files.map((f) => ({
            id: f.id,
            label: f.filename,
            href: `/api/consignment-files/${f.id}`,
          }))}
          heightClass="h-[70vh]"
          empty="No PDF is filed against this settlement. Its lines are below and can still be linked."
        />
      </Card>

      <Card>
        <table className="w-full">
          <thead>
            <tr className="border-b border-slate-200">
              <th className={thCls}>SKU</th>
              <th className={thCls}>Name</th>
              <th className={thCls}>Qty</th>
              <th className={thCls}>Avg price</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((l) => (
              <tr key={l.id} className="border-b border-slate-100">
                <td className={`${tdCls} font-mono text-xs`}>{l.sku || "—"}</td>
                <td className={tdCls}>{l.name || "—"}</td>
                <td className={`${tdCls} tabular-nums`}>{l.qty_sold}</td>
                <td className={`${tdCls} tabular-nums`}>{l.avg_price != null ? money2(Number(l.avg_price)) : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>

      {/* **Goods that came back come off the invoice they went out on.**
          Owner, 6 Sep 2026: *"We place 1000 Nespresso, and then in a settlement
          we have to deduct 400 for refunds — that has to deduct from one of the
          invoice line items."*

          Entered here because the settlement is the document that says so, and
          written as a negative line on that invoice against the same model.
          Placed quantity is summed in eight places and all eight are a SUM, so
          one negative row deducts in every one of them at once — which is why
          there is no returns table to keep in step. */}
      <Card title="Goods returned against an invoice">
        {returns.length === 0 ? (
          <p className="-mt-1 text-sm text-slate-500">
            Nothing on this settlement has been taken back off an invoice.
          </p>
        ) : (
          <table className="w-full">
            <thead>
              <tr className="border-b border-slate-200">
                <th className={thCls}>Invoice</th>
                <th className={thCls}>Item</th>
                <th className={thCls}>Units back</th>
                <th className={thCls} />
              </tr>
            </thead>
            <tbody>
              {returns.map((r) => (
                <tr key={r.id} className="border-b border-slate-100">
                  <td className={tdCls}>
                    <Link
                      href={`/admin/consignment/link/placed/${r.placement_id}`}
                      className="text-sky-700 hover:underline"
                    >
                      {r.order_number ?? `#${r.placement_id}`}
                    </Link>
                  </td>
                  <td className={tdCls}>{r.name}</td>
                  <td className={`${tdCls} tabular-nums font-semibold text-rose-700`}>{r.qty}</td>
                  <td className={tdCls}>
                    {writable && (
                      <form action={deleteSettlementReturnAction}>
                        <input type="hidden" name="line_id" value={r.id} />
                        <input type="hidden" name="report_id" value={report.id} />
                        <button className="text-xs font-medium text-slate-500 hover:text-rose-700 hover:underline">
                          Undo
                        </button>
                      </form>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        {writable && returnable.length > 0 && (
          <form action={addSettlementReturnAction} className="mt-4 flex flex-wrap items-end gap-2">
            <input type="hidden" name="report_id" value={report.id} />
            <label className="flex min-w-0 flex-1 flex-col gap-1">
              <span className="text-xs font-medium text-slate-500">Which invoice line came back</span>
              <select name="placement_line_id" required defaultValue="" className={`${inputCls} min-w-0`}>
                <option value="" disabled>Choose the line</option>
                {returnable.map((l) => (
                  <option key={l.id} value={l.id}>
                    {(l.order_number ?? `#${l.placement_id}`) + " · " + l.name + " · " + l.net + " out"}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-slate-500">Units back</span>
              <input
                name="qty" type="number" min="1" step="1" required
                className={`${inputCls} w-24 tabular-nums`}
              />
            </label>
            <SubmitButton pendingLabel="Recording…">Deduct from the invoice</SubmitButton>
          </form>
        )}
      </Card>

      {/* **A refund is a line here, not a rate applied to the document.**
          Owner, 6 Sep 2026: *"I should be able to add a line item that says
          refund in the settlement, and then link the amount of refunds and the
          product, to understand that that would deduct."*

          A settlement used to carry one refund total spread across its lines in
          proportion to gross, and that guess had already moved money between
          deals — a shoe line belonging to one deal absorbing part of a refund
          raised against another. Naming the product, the money and the deal
          removes the guess. While a settlement has any of these lines, its
          document-level total is no longer apportioned, because two sources for
          one fact subtract it twice. */}
      <Card title="Refunds on this settlement">
        {refunds.length === 0 ? (
          <p className="-mt-1 text-sm text-slate-500">
            Nothing has been refunded against this settlement.
          </p>
        ) : (
          <>
            <table className="w-full">
              <thead>
                <tr className="border-b border-slate-200">
                  <th className={thCls}>SKU</th>
                  <th className={thCls}>Product</th>
                  <th className={thCls}>Deal</th>
                  <th className={thCls}>Qty</th>
                  <th className={thCls}>Refunded</th>
                  <th className={thCls} />
                </tr>
              </thead>
              <tbody>
                {refunds.map((r) => (
                  <tr key={r.id} className="border-b border-slate-100">
                    <td className={`${tdCls} font-mono text-xs`}>{r.sku || "—"}</td>
                    <td className={tdCls}>
                      {r.name}
                      {r.note && <span className="ml-2 text-xs text-slate-500">{r.note}</span>}
                    </td>
                    <td className={tdCls}>
                      {r.deal_name ? (
                        <Link
                          href={`/admin/consignment/deals/${r.deal_id}`}
                          className="text-sky-700 hover:underline"
                        >
                          {r.deal_name}
                        </Link>
                      ) : (
                        /* Said out loud. A refund on no deal comes off nobody's
                           share, and silently ignoring it is how a settlement
                           and the deals under it stop adding up. */
                        <span className="text-amber-700">no deal — deducts from nothing</span>
                      )}
                    </td>
                    <td className={`${tdCls} tabular-nums`}>{r.qty || "—"}</td>
                    <td className={`${tdCls} tabular-nums font-semibold text-rose-700`}>
                      −{money2(Number(r.amount))}
                    </td>
                    <td className={tdCls}>
                      {writable && (
                        <form action={deleteRefundLineAction}>
                          <input type="hidden" name="line_id" value={r.id} />
                          <input type="hidden" name="report_id" value={report.id} />
                          <button className="text-xs font-medium text-slate-500 hover:text-rose-700 hover:underline">
                            Remove
                          </button>
                        </form>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-2 text-sm font-semibold text-slate-900">
              −{money2(refundTotal)} off this settlement
            </p>
          </>
        )}

        {writable && (
          <form action={addRefundLineAction} className="mt-4 flex flex-wrap items-end gap-2">
            <input type="hidden" name="report_id" value={report.id} />
            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-slate-500">SKU</span>
              <input name="sku" placeholder="optional" className={`${inputCls} w-28`} />
            </label>
            <label className="flex min-w-0 flex-1 flex-col gap-1">
              <span className="text-xs font-medium text-slate-500">Product</span>
              <input name="name" required placeholder="what came back" className={inputCls} />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-slate-500">Deal</span>
              <select name="deal_id" className={inputCls} defaultValue="">
                <option value="">Not on a deal</option>
                {allDeals.map((d) => (
                  <option key={d.id} value={d.id}>{d.name}</option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-slate-500">Qty</span>
              <input
                name="qty" type="number" min="0" step="1" defaultValue="0"
                className={`${inputCls} w-20 tabular-nums`}
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-slate-500">Amount</span>
              <input
                name="amount" type="number" min="0" step="0.01" required placeholder="0.00"
                className={`${inputCls} w-28 tabular-nums`}
              />
            </label>
            <SubmitButton pendingLabel="Adding…">Add refund</SubmitButton>
          </form>
        )}
      </Card>
    </div>
  );
}

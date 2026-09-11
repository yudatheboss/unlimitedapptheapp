import Link from "next/link";
import { notFound } from "next/navigation";
import { canWrite, requireFinanceView } from "@/lib/auth";
import { db } from "@/lib/db";
import { currentWarehouse, currentView } from "@/lib/warehouse";
import { money2 } from "@/lib/format";
import { Card, inputCls, tdCls, thCls } from "@/components/ui";
import { PageHead } from "@/components/PageHead";
import { SubmitButton } from "@/components/SubmitButton";
import {
  filesFor, getReport, refundableModels, refundLines, reportLines, settlementRefunds,
} from "@/lib/consignment";
import { DocumentViewer } from "@/components/DocumentViewer";
import { docProgress } from "@/lib/consignment-skus";
import {
  addRefundLineAction, addSettlementRefundAction,
  deleteRefundLineAction, deleteSettlementRefundAction,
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
  const returns = await settlementRefunds(report.id);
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
  const refundable = await refundableModels(report.id);

  return (
    <div className="flex flex-col gap-6">
      <PageHead
        back={{ href: "/admin/consignment", label: "Consignment" }}
        title={report.seller_name}
        meta={
          <>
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
              className="press font-semibold text-sky-700 hover:underline"
            >
              Link these lines to models ({linked} of {lines.length} confirmed) →
            </Link>
          </p>
          </>
        }
      />

      <Card title="The document">
        <DocumentViewer
          files={files.map((f) => ({
            id: f.id,
            label: f.filename,
            href: `/api/consignment-files/${f.id}`,
          }))}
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

      {/* **A refund is units, not money.** Owner, 7 Sep 2026: *"I'm not trying
          to deduct the money from the refund, because that money was never sent
          in a wire — it was deducted before we received it, so the money is not
          a variable."*

          What it fixes is the count: *"how did 50% of my items disappear? They
          did not disappear."* A machine that came back defective is not stock
          sitting with the seller, so it stops being counted as provided.

          Written as a negative line on the invoice that supplied the model.
          Placed quantity is summed in eight places and all eight are a SUM, so
          one negative row deducts in every one of them at once — which is why
          there is no returns table to keep in step. Add as many as there are
          refunds to record; each remembers the settlement that raised it. */}
      <Card title="Refunded units">
        <p className="-mt-1 text-sm text-slate-500">
          Units that came back off this settlement. They stop counting as goods
          provided. No money moves: the settlement already states its net payout.
        </p>

        {returns.length > 0 && (
          <table className="mt-3 w-full">
            <thead>
              <tr className="border-b border-slate-200">
                <th className={thCls}>Model</th>
                <th className={thCls}>Units refunded</th>
                <th className={thCls}>Off which invoice</th>
                <th className={thCls} />
              </tr>
            </thead>
            <tbody>
              {returns.map((r) => (
                <tr key={r.id} className="border-b border-slate-100">
                  <td className={tdCls}>
                    {r.sku ? `${r.sku} · ${r.product}` : r.name}
                  </td>
                  <td className={`${tdCls} tabular-nums font-semibold text-rose-700`}>−{r.qty}</td>
                  <td className={tdCls}>
                    <Link
                      href={`/admin/consignment/link/placed/${r.placement_id}`}
                      className="press text-sky-700 hover:underline"
                    >
                      {r.order_number ?? `#${r.placement_id}`}
                    </Link>
                  </td>
                  <td className={tdCls}>
                    {writable && (
                      <form action={deleteSettlementRefundAction}>
                        <input type="hidden" name="line_id" value={r.id} />
                        <input type="hidden" name="report_id" value={report.id} />
                        <button className="press text-xs font-medium text-slate-500 hover:text-rose-700 hover:underline">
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

        {writable && refundable.length > 0 && (
          /* Grouped by model, not by line: a settlement can price the same model
             on two lines, and "how many came back" has one answer. Each option
             says what is left to refund, so the same units cannot be taken
             twice. */
          <form action={addSettlementRefundAction} className="mt-4 flex flex-wrap items-end gap-2">
            <input type="hidden" name="report_id" value={report.id} />
            <label className="flex min-w-0 flex-1 flex-col gap-1">
              <span className="text-xs font-medium text-slate-500">Which model came back</span>
              <select name="sku_id" required defaultValue="" className={`${inputCls} min-w-0`}>
                <option value="" disabled>Choose a model</option>
                {refundable.map((m) => (
                  <option key={m.skuId} value={m.skuId} disabled={m.remaining <= 0}>
                    {`${m.sku} · ${m.product} · ${m.remaining} of ${m.sold} left`}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-slate-500">Units refunded</span>
              <input
                name="qty" type="number" min="1" step="1" required
                className={`${inputCls} w-28 tabular-nums`}
              />
            </label>
            <SubmitButton pendingLabel="Deducting…">Take off provided</SubmitButton>
          </form>
        )}

        {writable && refundable.length === 0 && (
          <p className="mt-3 text-sm text-slate-500">
            Nothing on this settlement is linked to a model yet, so there is
            nothing to take back.
          </p>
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
                          className="press text-sky-700 hover:underline"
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
                          <button className="press text-xs font-medium text-slate-500 hover:text-rose-700 hover:underline">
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

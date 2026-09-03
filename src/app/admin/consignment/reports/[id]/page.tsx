import Link from "next/link";
import { notFound } from "next/navigation";
import { requireFinanceView } from "@/lib/auth";
import { money2 } from "@/lib/format";
import { Card, backCls, tdCls, thCls } from "@/components/ui";
import { filesFor, getReport, reportLines } from "@/lib/consignment";
import { DocumentViewer } from "@/components/DocumentViewer";
import { docProgress } from "@/lib/consignment-skus";

export const dynamic = "force-dynamic";

export default async function ReportPage({ params }: { params: Promise<{ id: string }> }) {
  await requireFinanceView();
  const { id } = await params;
  const report = await getReport(Number(id));
  if (!report) notFound();
  const lines = await reportLines(report.id);
  const files = await filesFor("report", report.id);
  /* How many of this settlement's lines have been said to be a model on the
     master list. Confirmed only: a suggestion is not a decision. */
  const linked = (await docProgress("sold", report.id)).confirmed;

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
    </div>
  );
}

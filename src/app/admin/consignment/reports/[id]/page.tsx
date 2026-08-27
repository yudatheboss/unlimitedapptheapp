import Link from "next/link";
import { notFound } from "next/navigation";
import { requireFinanceView } from "@/lib/auth";
import { money2 } from "@/lib/format";
import { Card, tdCls, thCls } from "@/components/ui";
import { filesFor, getReport, reportLines } from "@/lib/consignment";

export const dynamic = "force-dynamic";

export default async function ReportPage({ params }: { params: Promise<{ id: string }> }) {
  await requireFinanceView();
  const { id } = await params;
  const report = await getReport(Number(id));
  if (!report) notFound();
  const lines = await reportLines(report.id);
  const files = await filesFor("report", report.id);
  const unmatched = lines.filter((l) => !l.placement_line_id).length;

  return (
    <div className="flex flex-col gap-6">
      <div>
        <Link href="/admin/consignment" className="text-xs text-sky-700 hover:underline">← Consignment</Link>
        <h1 className="text-xl font-bold">{report.seller_name}</h1>
        <p className="mt-1 text-sm text-slate-500">
          {report.reported_on}
          {report.period_start ? ` · ${report.period_start}` : ""}
          {report.period_end ? `–${report.period_end}` : ""}
          {unmatched > 0 ? ` · ${unmatched} unmatched` : ""}
        </p>
        {files.length > 0 && (
          <p className="mt-1 text-sm">
            {files.map((f) => (
              <a
                key={f.id}
                href={`/api/consignment-files/${f.id}`}
                target="_blank"
                rel="noopener noreferrer"
                className="mr-3 font-semibold text-sky-700 hover:underline"
              >
                {f.filename}
              </a>
            ))}
          </p>
        )}
      </div>

      <Card>
        <table className="w-full">
          <thead>
            <tr className="border-b border-slate-200">
              <th className={thCls}>SKU</th>
              <th className={thCls}>Name</th>
              <th className={thCls}>Qty</th>
              <th className={thCls}>Avg price</th>
              <th className={thCls}>Matched to</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((l) => (
              <tr key={l.id} className={`border-b border-slate-100 ${l.placement_line_id ? "" : "bg-amber-50/80"}`}>
                <td className={`${tdCls} font-mono text-xs`}>{l.sku || "—"}</td>
                <td className={tdCls}>{l.name || "—"}</td>
                <td className={`${tdCls} tabular-nums`}>{l.qty_sold}</td>
                <td className={`${tdCls} tabular-nums`}>{l.avg_price != null ? money2(Number(l.avg_price)) : "—"}</td>
                <td className={tdCls}>
                  {l.match_name ?? <span className="font-medium text-amber-800">Unmatched</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </div>
  );
}

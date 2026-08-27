import Link from "next/link";
import { canWrite, requireFinanceView } from "@/lib/auth";
import { currentWarehouse, currentView } from "@/lib/warehouse";
import { money2 } from "@/lib/format";
import { Card, inputCls, tdCls, thCls } from "@/components/ui";
import { SubmitButton } from "@/components/SubmitButton";
import { figuresByProvider } from "@/lib/consignment";
import { createProviderAction } from "./actions";

export const dynamic = "force-dynamic";

export default async function ConsignmentHome({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const me = await requireFinanceView();
  const writable = canWrite(me);
  const { error } = await searchParams;
  const here = await currentWarehouse(me);
  const whView = await currentView(me);
  const scope = whView.all ? 0 : here.id;
  const rows = await figuresByProvider(scope);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h1 className="text-xl font-bold">Consignment</h1>
        {writable && (
          <div className="flex flex-wrap gap-2">
            <Link href="/admin/consignment/placements/new" className="rounded-lg bg-sky-600 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-700">
              New placement
            </Link>
            <Link href="/admin/consignment/reports/new" className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50">
              Upload report
            </Link>
            <Link href="/admin/consignment/wires/new" className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50">
              Record wire
            </Link>
          </div>
        )}
      </div>

      {error === "provider" && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          Provider name is required.
        </div>
      )}

      <Card title="By provider">
        <table className="w-full">
          <thead>
            <tr className="border-b border-slate-200">
              <th className={thCls}>Provider</th>
              <th className={thCls}>Still out</th>
              <th className={thCls}>Sold</th>
              <th className={thCls}>Paid</th>
              <th className={thCls}>Owed to us</th>
              <th className={thCls}>We owe them</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={6} className={tdCls}>No providers yet.</td>
              </tr>
            )}
            {rows.map((r) => (
              <tr key={r.provider.id} className="border-b border-slate-100">
                <td className={`${tdCls} font-medium`}>
                  <Link href={`/admin/consignment/providers/${r.provider.id}`} className="text-sky-700 hover:underline">
                    {r.provider.name}
                  </Link>
                  {r.provider.is_us ? (
                    <span className="ml-2 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-600">US</span>
                  ) : null}
                </td>
                <td className={`${tdCls} font-bold tabular-nums`}>{r.stillOut}</td>
                <td className={`${tdCls} tabular-nums`}>{r.soldQty}</td>
                <td className={`${tdCls} tabular-nums`}>{money2(r.paidIn)}</td>
                <td className={`${tdCls} font-semibold tabular-nums text-emerald-700`}>{money2(r.owedToUs)}</td>
                <td className={`${tdCls} tabular-nums ${r.owedToThem > 0 ? "text-amber-800" : "text-slate-400"}`}>
                  {r.provider.is_us ? "—" : money2(r.owedToThem)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {writable && (
          <form action={createProviderAction} className="mt-4 flex gap-2 border-t border-slate-100 pt-4">
            <input name="name" placeholder="New provider" required className={inputCls} />
            <SubmitButton pendingLabel="Adding…">Add</SubmitButton>
          </form>
        )}
      </Card>
    </div>
  );
}

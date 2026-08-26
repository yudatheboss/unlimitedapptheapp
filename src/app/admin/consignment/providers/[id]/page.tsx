import Link from "next/link";
import { notFound } from "next/navigation";
import { canWrite, requireFinanceView } from "@/lib/auth";
import { currentWarehouse, currentView } from "@/lib/warehouse";
import { money2 } from "@/lib/format";
import { Card, tdCls, thCls } from "@/components/ui";
import {
  figuresByProvider,
  getProvider,
  placementsForProvider,
  reportsForProvider,
  wiresForProvider,
} from "@/lib/consignment";

export const dynamic = "force-dynamic";

export default async function ProviderPage({ params }: { params: Promise<{ id: string }> }) {
  const me = await requireFinanceView();
  const writable = canWrite(me);
  const { id } = await params;
  const provider = await getProvider(Number(id));
  if (!provider) notFound();
  const here = await currentWarehouse(me);
  const whView = await currentView(me);
  const scope = whView.all ? 0 : here.id;
  const figs = (await figuresByProvider(scope)).find((f) => f.provider.id === provider.id);
  const placements = await placementsForProvider(provider.id, scope);
  const reports = await reportsForProvider(provider.id, scope);
  const wires = await wiresForProvider(provider.id, scope);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Link href="/admin/consignment" className="text-xs text-sky-700 hover:underline">← Consignment</Link>
          <h1 className="text-xl font-bold">
            {provider.name}
            {provider.is_us ? (
              <span className="ml-2 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-600">US</span>
            ) : null}
          </h1>
        </div>
        {writable && (
          <div className="flex flex-wrap gap-2">
            <Link href={`/admin/consignment/placements/new?provider=${provider.id}`} className="rounded-lg bg-sky-600 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-700">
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

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        {[
          { label: "Still out", value: String(figs?.stillOut ?? 0) },
          { label: "Sold", value: String(figs?.soldQty ?? 0) },
          { label: "Paid", value: money2(figs?.paidIn ?? 0) },
          { label: "Owed to us", value: money2(figs?.owedToUs ?? 0) },
          { label: "We owe them", value: provider.is_us ? "—" : money2(figs?.owedToThem ?? 0) },
        ].map((s) => (
          <div key={s.label} className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">{s.label}</div>
            <div className="mt-1 text-xl font-bold tabular-nums text-slate-900">{s.value}</div>
          </div>
        ))}
      </div>

      <Card title="Placements">
        <table className="w-full">
          <thead>
            <tr className="border-b border-slate-200">
              <th className={thCls}>Date</th>
              <th className={thCls}>Seller</th>
              <th className={thCls}>Placed</th>
              <th className={thCls}>Sold</th>
              <th className={thCls}>Left</th>
              <th className={thCls}>Owed to us</th>
            </tr>
          </thead>
          <tbody>
            {placements.length === 0 && (
              <tr><td colSpan={6} className={tdCls}>No placements.</td></tr>
            )}
            {placements.map((p) => {
              const left = Number(p.placed_qty) - Number(p.sold_qty);
              const owed = Math.max(0, Number(p.our_share) - Number(p.paid_in));
              return (
                <tr key={p.id} className="border-b border-slate-100">
                  <td className={`${tdCls} text-xs`}>{p.placed_on}</td>
                  <td className={`${tdCls} font-medium`}>
                    <Link href={`/admin/consignment/placements/${p.id}`} className="text-sky-700 hover:underline">
                      {p.seller_name}
                    </Link>
                  </td>
                  <td className={`${tdCls} tabular-nums`}>{p.placed_qty}</td>
                  <td className={`${tdCls} tabular-nums`}>{p.sold_qty}</td>
                  <td className={`${tdCls} font-bold tabular-nums`}>{left}</td>
                  <td className={`${tdCls} tabular-nums`}>{money2(owed)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Reports">
          <table className="w-full">
            <thead>
              <tr className="border-b border-slate-200">
                <th className={thCls}>Date</th>
                <th className={thCls}>Seller</th>
                <th className={thCls}>Lines</th>
                <th className={thCls}>Unmatched</th>
              </tr>
            </thead>
            <tbody>
              {reports.length === 0 && <tr><td colSpan={4} className={tdCls}>None.</td></tr>}
              {reports.map((r) => (
                <tr key={r.id} className="border-b border-slate-100">
                  <td className={`${tdCls} text-xs`}>
                    <Link href={`/admin/consignment/reports/${r.id}`} className="text-sky-700 hover:underline">
                      {r.reported_on}
                    </Link>
                  </td>
                  <td className={tdCls}>{r.seller_name}</td>
                  <td className={`${tdCls} tabular-nums`}>{r.lines}</td>
                  <td className={`${tdCls} tabular-nums ${Number(r.unmatched) > 0 ? "font-semibold text-amber-800" : ""}`}>
                    {r.unmatched}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>

        <Card title="Wires">
          <table className="w-full">
            <thead>
              <tr className="border-b border-slate-200">
                <th className={thCls}>Date</th>
                <th className={thCls}>From</th>
                <th className={thCls}>Amount</th>
                <th className={thCls}>Unallocated</th>
              </tr>
            </thead>
            <tbody>
              {wires.length === 0 && <tr><td colSpan={4} className={tdCls}>None.</td></tr>}
              {wires.map((w) => {
                const left = Number(w.amount) - Number(w.allocated);
                return (
                  <tr key={w.id} className="border-b border-slate-100">
                    <td className={`${tdCls} text-xs`}>{w.wired_on}</td>
                    <td className={tdCls}>{w.seller_name ?? "—"}</td>
                    <td className={`${tdCls} tabular-nums`}>{money2(Number(w.amount))}</td>
                    <td className={`${tdCls} tabular-nums ${left > 0.009 ? "font-semibold text-amber-800" : "text-slate-400"}`}>
                      {left > 0.009 ? money2(left) : "—"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Card>
      </div>
    </div>
  );
}

import Link from "next/link";
import { currentWarehouse, currentView } from "@/lib/warehouse";
import { canSeeFinance, requireView } from "@/lib/auth";
import { money } from "@/lib/format";
import { lossPerSource } from "@/lib/metrics";
import { Card, Stat, tdCls, thCls } from "@/components/ui";

export const dynamic = "force-dynamic";

/** Loss per truck — the supplier negotiation number, with the reasons behind it. */
export default async function LossesPage() {
  const me = await requireView();
  const here = await currentWarehouse(me);
  /* **`scope` is the building this page is READING, and 0 means all of them.**
     `here` stays the real building for anything that has to name one. */
  const whView = await currentView(me);
  const scope = whView.all ? 0 : here.id;
  const showMoney = canSeeFinance(me); // managers see units trashed + reasons, not the $ lost
  const losses = await lossPerSource(scope);
  const totalLoss = [...losses.values()].reduce((a, l) => a + l.loss, 0);
  const totalUnits = [...losses.values()].reduce((a, l) => a + l.units, 0);

  const allReasons = new Map<string, number>();
  for (const l of losses.values()) {
    for (const [r, n] of l.reasons) allReasons.set(r, (allReasons.get(r) ?? 0) + n);
  }

  return (
    <div className="flex flex-col gap-6">
      <div>
        <Link href="/admin" className="text-xs text-sky-700 hover:underline">← Dashboard</Link>
        <h1 className="text-xl font-bold">Losses</h1>
        <p className="mt-1 text-sm text-slate-500">
          Thrown-out units × model value, by source. Machines kept for parts, set aside to sell for
          parts, or held for a warranty claim aren&apos;t losses — they&apos;re on the Inventory page.
        </p>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {showMoney && <Stat label="Total money lost" value={money(totalLoss)} sub="all time, all sources" />}
        <Stat label="Units thrown out" value={String(totalUnits)} sub="every one has a reason" />
        <Stat
          label="Top reason"
          value={[...allReasons.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "—"}
          sub={
            allReasons.size
              ? `${[...allReasons.entries()].sort((a, b) => b[1] - a[1])[0][1]} units`
              : undefined
          }
        />
      </div>

      <Card title="By source">
        <table className="w-full">
          <thead>
            <tr className="border-b border-slate-200">
              <th className={thCls}>Source</th>
              <th className={thCls}>Thrown out</th>
              {showMoney && <th className={thCls}>Money lost</th>}
              <th className={thCls}>Reasons</th>
            </tr>
          </thead>
          <tbody>
            {losses.size === 0 && (
              <tr><td colSpan={showMoney ? 4 : 3} className={tdCls}>Nothing thrown out yet.</td></tr>
            )}
            {[...losses.entries()]
              .sort((a, b) => b[1].loss - a[1].loss)
              .map(([id, l]) => (
                <tr key={id} className="border-b border-slate-100">
                  <td className={`${tdCls} font-medium`}>{l.name}</td>
                  <td className={tdCls}>{l.units}</td>
                  {showMoney && <td className={`${tdCls} font-bold text-red-700`}>{money(l.loss)}</td>}
                  <td className={`${tdCls} text-xs`}>
                    {[...l.reasons.entries()].map(([r, n]) => `${r}: ${n}`).join(" · ")}
                  </td>
                </tr>
              ))}
          </tbody>
        </table>
      </Card>

      <div className="text-right text-sm">
        <Link href="/admin/scans?stage=TRASH&disp=trash" className="text-sky-700 hover:underline">
          See every thrown-out scan — who, when, and why →
        </Link>
      </div>
    </div>
  );
}

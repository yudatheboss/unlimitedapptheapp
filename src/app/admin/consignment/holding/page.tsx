import Link from "next/link";
import { requireFinanceView } from "@/lib/auth";
import { currentWarehouse, currentView } from "@/lib/warehouse";
import { money2 } from "@/lib/format";
import { Card } from "@/components/ui";
import { consignmentSeller } from "@/lib/consignment";
import { holdingByBucket } from "@/lib/consignment-buckets";

export const dynamic = "force-dynamic";

/**
 * Placed against sold, per bucket. What the seller is still holding.
 *
 * **This is a drill-down, not a front page.** A product table was put on the
 * consignment home once and rejected the same hour: *"why am I seeing these
 * microstages on the main page they must be within their respective stage."*
 * So the tab keeps its three stages and the number on it opens this.
 *
 * Two things are stated rather than smoothed over, because both were hiding in
 * a single figure before:
 *
 * **Pods are not counted.** A consumable bucket prints its revenue and no
 * holding. Pods left as boxes nobody counted and came back as 10 packs, so the
 * subtraction has no answer. Adding them to machines is what made the tab say
 * 561 units when the machines alone came to about 1,148.
 *
 * **A negative is left showing.** It means more was sold than was ever recorded
 * as placed, which is either a name in the wrong bucket or paperwork that never
 * happened. Both are worth seeing. This is the only self-check the
 * reconciliation has, and hiding it would remove the one thing that catches a
 * bad mapping.
 */
export default async function HoldingPage() {
  const me = await requireFinanceView();
  const here = await currentWarehouse(me);
  const whView = await currentView(me);
  const scope = whView.all ? 0 : here.id;

  const seller = await consignmentSeller();
  if (!seller) {
    return (
      <Card title="No deals yet">
        <p className="text-sm text-slate-500">Place goods with a client and this fills in.</p>
      </Card>
    );
  }

  const { buckets, unmappedPlaced, unmappedSold } = await holdingByBucket(seller.id, scope);
  const machines = buckets.filter((b) => b.kind === "machine");
  const pods = buckets.filter((b) => b.kind === "consumable");
  const held = machines.reduce((a, b) => a + (b.holding ?? 0), 0);
  const placed = machines.reduce((a, b) => a + b.placed, 0);
  const sold = machines.reduce((a, b) => a + b.sold, 0);
  const negatives = machines.filter((b) => (b.holding ?? 0) < 0);

  return (
    <div className="flex flex-col gap-5">
      <div>
        <Link href="/admin/consignment" className="text-xs text-sky-700 hover:underline">← Consignment</Link>
        <h1 className="text-xl font-bold">What {seller.name} is holding</h1>
        <p className="mt-1 max-w-2xl text-sm text-slate-500">
          Placed against sold, per bucket. Machines subtract because one goes out and one comes
          back sold. Pods do not, so they show money.
        </p>
      </div>

      <div className="rounded-xl border border-violet-200 bg-violet-50 px-5 py-4">
        <div className="flex flex-wrap items-end gap-x-10 gap-y-3">
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-wide text-violet-700">
              Machines still held
            </div>
            <div className="text-4xl font-bold tabular-nums text-violet-900">{held}</div>
            <div className="text-[11px] text-violet-700">
              across {machines.length} bucket{machines.length === 1 ? "" : "s"}
            </div>
          </div>
          <div className="text-sm tabular-nums text-violet-900">
            <div><b>{placed}</b> placed</div>
            <div className="text-violet-700">less <b>{sold}</b> sold</div>
          </div>
          {pods.length > 0 && (
            <div className="text-sm tabular-nums text-violet-900">
              <div><b>{money2(pods.reduce((a, b) => a + b.gross, 0))}</b> of pods sold</div>
              <div className="text-[11px] text-violet-700">not counted in units</div>
            </div>
          )}
        </div>
      </div>

      {(unmappedPlaced > 0 || unmappedSold > 0) && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
          {unmappedPlaced} placed units and {unmappedSold} sold units are in no bucket, so they are
          missing from everything below.{" "}
          <Link href="/admin/consignment/buckets" className="font-semibold underline">Put them in one</Link>.
        </div>
      )}

      {negatives.length > 0 && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          {negatives.length} bucket{negatives.length === 1 ? " sold" : "s sold"} more than was placed:{" "}
          {negatives.map((b) => b.name).join(", ")}. Either a name is in the wrong bucket, or goods
          went out without paperwork.
        </div>
      )}

      <Card title="Machines">
        {machines.length === 0 ? (
          <p className="text-sm text-slate-500">
            No machine buckets yet.{" "}
            <Link href="/admin/consignment/buckets" className="font-semibold text-sky-700 hover:underline">
              Make one
            </Link>.
          </p>
        ) : (
          <table className="w-full text-[12px]">
            <thead>
              <tr className="border-b border-slate-200 text-left text-[10px] uppercase tracking-wide text-slate-400">
                <th className="py-1.5 pr-2 font-semibold">Bucket</th>
                <th className="py-1.5 px-2 text-right font-semibold">Placed</th>
                <th className="py-1.5 px-2 text-right font-semibold">Sold</th>
                <th className="py-1.5 px-2 text-right font-semibold">Still holding</th>
                <th className="py-1.5 pl-2 text-right font-semibold">Sold for</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {machines.map((b) => (
                <tr key={b.id}>
                  <td className="py-1.5 pr-2 text-slate-700">{b.name}</td>
                  <td className="py-1.5 px-2 text-right tabular-nums text-slate-500">{b.placed}</td>
                  <td className="py-1.5 px-2 text-right tabular-nums text-slate-500">{b.sold}</td>
                  <td
                    className={`py-1.5 px-2 text-right font-bold tabular-nums ${
                      (b.holding ?? 0) < 0 ? "text-red-700" : "text-slate-900"
                    }`}
                  >
                    {b.holding}
                  </td>
                  <td className="py-1.5 pl-2 text-right tabular-nums text-slate-500">{money2(b.gross)}</td>
                </tr>
              ))}
              <tr className="border-t-2 border-slate-200 font-bold">
                <td className="py-2 pr-2 text-slate-900">Total</td>
                <td className="py-2 px-2 text-right tabular-nums text-slate-900">{placed}</td>
                <td className="py-2 px-2 text-right tabular-nums text-slate-900">{sold}</td>
                <td className="py-2 px-2 text-right tabular-nums text-slate-900">{held}</td>
                <td className="py-2 pl-2 text-right tabular-nums text-slate-900">
                  {money2(machines.reduce((a, b) => a + b.gross, 0))}
                </td>
              </tr>
            </tbody>
          </table>
        )}
      </Card>

      {pods.length > 0 && (
        <Card title="Pods and other consumables">
          <p className="-mt-1 mb-3 text-xs text-slate-500">
            No holding figure on purpose. These went out as boxes and sleeves nobody counted and
            came back as 10 packs and 30 packs, so there is no conversion to apply. The money is
            real and the unit counts are not comparable.
          </p>
          <table className="w-full text-[12px]">
            <thead>
              <tr className="border-b border-slate-200 text-left text-[10px] uppercase tracking-wide text-slate-400">
                <th className="py-1.5 pr-2 font-semibold">Bucket</th>
                <th className="py-1.5 px-2 text-right font-semibold">Placed as</th>
                <th className="py-1.5 px-2 text-right font-semibold">Sold as</th>
                <th className="py-1.5 pl-2 text-right font-semibold">Sold for</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {pods.map((b) => (
                <tr key={b.id}>
                  <td className="py-1.5 pr-2 text-slate-700">{b.name}</td>
                  <td className="py-1.5 px-2 text-right tabular-nums text-slate-500">{b.placed}</td>
                  <td className="py-1.5 px-2 text-right tabular-nums text-slate-500">{b.sold}</td>
                  <td className="py-1.5 pl-2 text-right font-semibold tabular-nums text-slate-900">{money2(b.gross)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </div>
  );
}

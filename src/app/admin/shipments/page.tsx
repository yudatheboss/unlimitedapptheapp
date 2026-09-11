import Link from "next/link";
import { requireShipmentView, canSeeShipments } from "@/lib/auth";
import { money2, fmtDate } from "@/lib/format";
import { shipmentStandings } from "@/lib/shipments";
import { btnCls, thCls, tdCls } from "@/components/ui";
import { InventoryTabs } from "@/components/InventoryTabs";
import { createTruckAction } from "./actions";

export const dynamic = "force-dynamic";

/**
 * Every truck, and whether it paid for itself.
 *
 * The owner's reason for the whole feature: *"that's how we're gonna determine
 * if this business makes sense at all."* A load is bought in one go, so it has
 * to be judged in one go — not spread across an inventory page that cannot tell
 * you which machines arrived together.
 *
 * **Standing = earned + still here − paid.** Two of those three are real money:
 * earned comes from the orders the machines were actually sold against, paid
 * from the invoices. Only "still here" is a projection, and it is projected from
 * that model's real recent Amazon sales rather than a typed guess — labelled as
 * such, because a truck that only looks profitable while its stock is unsold is
 * exactly the thing this page must not hide.
 *
 * Admin only. A load's tag decides whether it made money, so it is logged and
 * read by the person who paid for it.
 */
export default async function ShipmentsPage() {
  const me = await requireShipmentView();
  const writable = me.role === "admin";
  const trucks = await shipmentStandings();

  const totals = trucks.reduce(
    (a, t) => ({
      cost: a.cost + t.cost,
      earned: a.earned + t.earned,
      projected: a.projected + t.projected,
      machines: a.machines + t.machines,
    }),
    { cost: 0, earned: 0, projected: 0, machines: 0 }
  );
  const standing = totals.earned + totals.projected - totals.cost;

  return (
    <div className="flex flex-col gap-6">
      <InventoryTabs active="shipments" isAdmin={canSeeShipments(me)} />
      <div className="flex flex-wrap items-end justify-between gap-3">
        <p className="text-sm text-slate-500">
          Every truck, and whether it paid for itself. What came in on it, and what left.
        </p>
        {/* A truck exists before its machines do — it is booked and paid for
            long before anyone stands at a bench logging what came off it. */}
        {writable && (
          <form action={createTruckAction}>
            <button className={`${btnCls} press`}>＋ Start a truck</button>
          </form>
        )}
      </div>

      {trucks.length === 0 ? (
        <section className="pane p-8 text-center">
          <h2 className="text-base font-semibold text-slate-900">No trucks yet</h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-slate-500">
            Press <span className="font-semibold text-slate-700">Start a truck</span> when one is
            booked. You can record what it cost straight away, then log the machines from{" "}
            <Link href="/admin/intake" className="press font-medium text-sky-700 hover:underline">
              Intake
            </Link>{" "}
            as they come off it.
          </p>
        </section>
      ) : (
        <>
          <div className="pane-ink p-6">
            <div className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              Across {trucks.length} truck{trucks.length === 1 ? "" : "s"}
            </div>
            <div
              className={`mt-1 text-4xl font-bold tabular-nums ${
                standing < 0 ? "text-red-400" : "text-emerald-400"
              }`}
            >
              {money2(standing)}
            </div>
            <div className="mt-2 text-sm text-slate-400">
              {money2(totals.earned)} earned + {money2(totals.projected)} still on the floor −{" "}
              {money2(totals.cost)} paid. {totals.machines.toLocaleString()} machines.
            </div>
          </div>

          <section className="pane p-4">
            <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-slate-500">
              Truck by truck
            </h2>
            <div className="overflow-x-auto">
              <table className="w-full">
                <thead>
                  <tr className="border-b border-pane-edge bg-app/70">
                    <th className={thCls}>Truck</th>
                    <th className={`${thCls} text-right`}>Paid</th>
                    <th className={`${thCls} text-right`}>Machines</th>
                    <th className={`${thCls} text-right`}>Earned</th>
                    <th className={`${thCls} text-right`}>Still here</th>
                    <th className={`${thCls} text-right`}>Standing</th>
                  </tr>
                </thead>
                <tbody>
                  {trucks.map((t) => {
                    const s = t.earned + t.projected - t.cost;
                    return (
                      <tr key={t.id} className="border-b border-slate-100 hover:bg-sky-50/60">
                        <td className={tdCls}>
                          <Link
                            href={`/admin/shipments/${t.id}`}
                            className="press font-semibold text-sky-700 hover:underline"
                          >
                            {t.name}
                          </Link>
                          <div className="text-[11px] text-slate-400">
                            {fmtDate(t.createdAt)}
                            {t.invoices > 0 && ` · ${t.invoices} invoice${t.invoices === 1 ? "" : "s"}`}
                          </div>
                        </td>
                        <td className={`${tdCls} text-right tabular-nums`}>
                          {t.cost > 0 ? (
                            money2(t.cost)
                          ) : (
                            <span className="text-amber-700">not entered</span>
                          )}
                        </td>
                        <td className={`${tdCls} text-right tabular-nums text-slate-500`}>
                          {t.machines}
                          {t.scrapped > 0 && (
                            <span className="text-[11px] text-slate-400"> · {t.scrapped} scrapped</span>
                          )}
                        </td>
                        <td className={`${tdCls} text-right font-semibold tabular-nums text-emerald-700`}>
                          {money2(t.earned)}
                          <div className="text-[11px] font-normal text-slate-400">{t.sold} sold</div>
                        </td>
                        <td className={`${tdCls} text-right tabular-nums text-slate-600`}>
                          {money2(t.projected)}
                          <div className="text-[11px] text-slate-400">{t.onFloor} unsold</div>
                        </td>
                        <td
                          className={`${tdCls} text-right text-lg font-bold tabular-nums ${
                            s < 0 ? "text-red-600" : "text-emerald-700"
                          }`}
                        >
                          {money2(s)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p className="mt-3 text-xs text-slate-400">
              <strong>Standing</strong> is earned + still here − paid. Earned and paid are real
              money; <strong>still here</strong> is a projection, at what each unsold model has
              actually fetched on Amazon in the last 90 days. A truck with no cost entered will
              look better than it is.
            </p>
          </section>
        </>
      )}
    </div>
  );
}

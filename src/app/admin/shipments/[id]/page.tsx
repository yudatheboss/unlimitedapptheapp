import Link from "next/link";
import { notFound } from "next/navigation";
import { requireAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import { money2, fmtDate, todayKey } from "@/lib/format";
import type { CatalogModel } from "@/lib/types";
import { shipmentStandings, shipmentModels } from "@/lib/shipments";
import { Card, thCls, tdCls } from "@/components/ui";
import { AddMachines } from "./AddMachines";
import { InventoryTabs } from "@/components/InventoryTabs";
import {
  addShipmentCostAction, detachShipmentCostAction, addMachinesToTruckAction, addInvoicePagesAction,
  setTruckClosedAction,
} from "./actions";

export const dynamic = "force-dynamic";

/**
 * One truck, argued from the top down: where it stands, what it cost, where the
 * machines are, what they earned.
 *
 * Nothing here writes to `units`. A shipment is a lens over stock that already
 * exists — the only thing this page can change is which expenses belong to the
 * load.
 */
export default async function ShipmentPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string }>;
}) {
  await requireAdmin();
  const { id } = await params;
  const { error } = await searchParams;
  const shipmentId = Number(id);
  if (!Number.isFinite(shipmentId)) notFound();

  const truck = (await shipmentStandings()).find((t) => t.id === shipmentId);
  if (!truck) notFound();

  const models = await shipmentModels(shipmentId);
  const conn = await db();
  const catalog = await conn.all<CatalogModel>(
    "SELECT * FROM catalog ORDER BY item_name, model_number"
  );
  const costs = await conn.all<{
    id: number; description: string; amount: number; date: string; category: string; invoices: number;
  }>(
    `SELECT e.id, e.description, e.amount, e.date, e.category,
            (SELECT COUNT(*) FROM invoice_files f
              WHERE f.expense_id = e.id AND f.archived_at IS NULL) AS invoices
       FROM expenses e WHERE e.shipment_id = ? ORDER BY e.date DESC, e.id DESC`,
    [shipmentId]
  );

  const standing = truck.earned + truck.projected - truck.cost;
  const closed = Boolean(truck.closedAt);

  return (
    <div className="flex flex-col gap-6">
      <InventoryTabs active="shipments" isAdmin />
      <div>
        <Link href="/admin/shipments" className="text-xs text-sky-700 hover:underline">
          ← All shipments
        </Link>
        <h1 className="mt-1 flex items-center gap-2 text-xl font-bold">
          {truck.name}
          {closed && (
            <span className="rounded bg-slate-200 px-2 py-0.5 text-[11px] font-bold uppercase tracking-wider text-slate-700">
              Closed
            </span>
          )}
        </h1>
        <p className="text-sm text-slate-500">
          Logged {fmtDate(truck.createdAt)}
          {closed && ` · counted in ${fmtDate(truck.closedAt!)}`}
        </p>
      </div>

      {/* 1 — where it stands, with what it cost tucked into the corner.
             The cost was a full expense sheet with categories — equipment,
             shipping, payroll, supplies — which asked the owner to do accounting
             on the warehouse floor for a distinction nothing downstream reads. A
             truck is bought for a number. One number, one invoice. */}
      <div className="relative rounded-2xl bg-slate-900 p-6 text-white shadow-lg">
        <div className="absolute right-5 top-5 w-56 rounded-xl bg-slate-800/80 p-3">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
            What it cost
          </div>
          {truck.cost > 0 ? (
            <>
              <div className="mt-0.5 text-2xl font-bold tabular-nums">{money2(truck.cost)}</div>
              <div className="mt-1 flex items-center justify-between gap-2 text-[11px]">
                {truck.invoices > 0 ? (
                  <Link href="/admin/finance/invoices" className="text-sky-300 underline hover:text-sky-200">
                    View {truck.invoices} page{truck.invoices === 1 ? "" : "s"}
                  </Link>
                ) : (
                  <span className="text-slate-500">no paperwork yet</span>
                )}
                {costs[0] && !closed && (
                  <form action={detachShipmentCostAction}>
                    <input type="hidden" name="expense_id" value={costs[0].id} />
                    <input type="hidden" name="shipment_id" value={shipmentId} />
                    <button className="text-slate-500 hover:text-red-400">clear</button>
                  </form>
                )}
              </div>
              {/* Paperwork does not all arrive at once — the bill first, the
                  customs form a week later. Adding pages must not mean
                  re-entering the price, so this touches no money. */}
              {!closed && (
              <form action={addInvoicePagesAction} encType="multipart/form-data" className="mt-2 flex flex-col gap-1.5">
                <input type="hidden" name="shipment_id" value={shipmentId} />
                <input
                  name="file" type="file" multiple
                  accept="application/pdf,image/jpeg,image/png,image/heic"
                  className="text-[10px] text-slate-400 file:mr-2 file:rounded file:border-0 file:bg-slate-700 file:px-2 file:py-1 file:text-[10px] file:text-slate-200"
                />
                <button className="rounded-lg border border-slate-600 px-2 py-1 text-[11px] font-semibold text-slate-200 hover:border-slate-400">
                  Add pages
                </button>
              </form>
              )}
            </>
          ) : (
            closed ? (
              <p className="mt-1 text-[11px] text-slate-500">No cost was recorded before this truck closed.</p>
            ) : (
            <form action={addShipmentCostAction} encType="multipart/form-data" className="mt-1 flex flex-col gap-1.5">
              <input type="hidden" name="shipment_id" value={shipmentId} />
              <input type="hidden" name="description" value={`${truck.name} — what the truck cost`} />
              <input type="hidden" name="date" value={todayKey()} />
              <input
                name="amount" type="number" step="0.01" min="0.01" required placeholder="$"
                className="w-full rounded-lg border border-slate-600 bg-slate-900 px-2 py-1.5 text-right text-sm text-white focus:border-sky-400 focus:outline-none"
              />
              <input
                name="file" type="file" multiple accept="application/pdf,image/jpeg,image/png,image/heic"
                className="text-[10px] text-slate-400 file:mr-2 file:rounded file:border-0 file:bg-slate-700 file:px-2 file:py-1 file:text-[10px] file:text-slate-200"
              />
              <button className="rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-sky-500">
                Save
              </button>
            </form>
            )
          )}
        </div>
        <div className="text-xs font-semibold uppercase tracking-wider text-slate-400">
          Where this truck stands
        </div>
        <div
          className={`mt-1 text-5xl font-bold tabular-nums ${
            standing < 0 ? "text-red-400" : "text-emerald-400"
          }`}
        >
          {money2(standing)}
        </div>
        <div className="mt-3 flex flex-wrap gap-x-8 gap-y-2 text-sm">
          <span className="text-slate-400">
            Earned <span className="font-bold text-emerald-400">{money2(truck.earned)}</span>{" "}
            <span className="text-slate-500">· {truck.sold} sold</span>
          </span>
          <span className="text-slate-400">
            Still here <span className="font-bold text-white">{money2(truck.projected)}</span>{" "}
            <span className="text-slate-500">· {truck.onFloor} unsold, projected</span>
          </span>
          <span className="text-slate-400">
            Paid <span className="font-bold text-red-400">{money2(truck.cost)}</span>
          </span>
          {truck.scrapped > 0 && (
            <span className="text-slate-400">
              Scrapped <span className="font-bold text-white">{truck.scrapped}</span>
            </span>
          )}
        </div>
        {truck.cost === 0 && (
          <p className="mt-3 max-w-md rounded-lg bg-amber-500/20 px-3 py-2 text-xs font-semibold text-amber-200">
            No cost entered yet, so this truck looks better than it is.
          </p>
        )}
        {truck.scrapped > 0 && (
          <p className="mt-2 text-[11px] text-slate-500">
            Scrapped machines are not charged against the load a second time — it already paid
            for them once, in the cost.
          </p>
        )}
      </div>

      {/* Where the unsold machines are stuck: the work this load still owes.
          A truck can look poor purely because nobody has cleaned it yet, and
          that is a different problem from a truck that was a bad buy. */}
      {truck.onFloor > 0 && (
        <Card title={`Still to sell · ${truck.onFloor} machines`}>
          <div className="flex flex-wrap gap-8">
            {[
              ["Unprocessed", truck.unprocessed, "nothing done yet"],
              ["Tested", truck.tested, "waiting on cleaning"],
              ["Cleaned", truck.cleaned, "ready to ship"],
              ["New in box", truck.newInBox, "ready to ship"],
            ].map(([label, n, hint]) => (
              <div key={String(label)}>
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  {label}
                </div>
                <div className="mt-0.5 text-2xl font-bold tabular-nums text-slate-900">{Number(n)}</div>
                <div className="text-[11px] text-slate-400">{hint}</div>
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* What came off the truck. This page *is* the intake for this load —
          Intake no longer carries a Shipment card, because describing a truck in
          one place and judging it in another meant neither page was the truck. */}
      {!closed && (
        <Card title="Add machines to this truck">
          <form action={addMachinesToTruckAction} className="flex flex-col gap-4">
            <AddMachines catalog={catalog} shipmentId={shipmentId} />
          </form>
        </Card>
      )}

      {/* 3 and 4 — where the machines are, and what they earned */}
      <Card title={`What came off it · ${truck.machines} machines`}>
        {models.length === 0 ? (
          <p className="text-sm text-slate-500">Nothing logged against this truck yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="border-b border-slate-200">
                  <th className={thCls}>Model</th>
                  <th className={`${thCls} text-right`}>In</th>
                  <th className={`${thCls} text-right`}>Sold</th>
                  <th className={`${thCls} text-right`}>Earned</th>
                  <th className={`${thCls} text-right`}>Still here</th>
                </tr>
              </thead>
              <tbody>
                {models.map((m) => (
                  <tr key={m.model} className="border-b border-slate-100">
                    <td className={tdCls}>
                      <div className="font-medium">{m.itemName ?? m.model}</div>
                      <div className="font-mono text-[11px] text-slate-400">{m.model}</div>
                    </td>
                    <td className={`${tdCls} text-right tabular-nums`}>{Number(m.machines)}</td>
                    <td className={`${tdCls} text-right tabular-nums text-slate-500`}>
                      {Number(m.sold)}
                      {Number(m.scrapped) > 0 && (
                        <div className="text-[11px] text-slate-400">{Number(m.scrapped)} scrapped</div>
                      )}
                    </td>
                    <td className={`${tdCls} text-right font-semibold tabular-nums text-emerald-700`}>
                      {money2(Number(m.earned))}
                    </td>
                    <td className={`${tdCls} text-right tabular-nums text-slate-600`}>
                      {money2(Number(m.projected))}
                      <div className="text-[11px] text-slate-400">{Number(m.onFloor)} unsold</div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      {/* Closing means the load is fully QR-coded — not sold, not cleaned. From
          here it is a view: the standing keeps moving because the machines keep
          selling, which is the point. Reopening is offered because closing early
          is an ordinary mistake, and being stuck with a truck missing half its
          machines would be worse than the risk. */}
      <div className="flex justify-end">
        <form action={setTruckClosedAction}>
          <input type="hidden" name="shipment_id" value={shipmentId} />
          <input type="hidden" name="closed" value={closed ? "0" : "1"} />
          <button
            className={`rounded-lg border px-3 py-2 text-xs font-semibold transition ${
              closed
                ? "border-slate-300 text-slate-600 hover:border-slate-500"
                : "border-slate-900 bg-slate-900 text-white hover:bg-slate-700"
            }`}
          >
            {closed ? "Reopen this truck" : "Close this truck — everything is QR-coded"}
          </button>
        </form>
      </div>
    </div>
  );
}

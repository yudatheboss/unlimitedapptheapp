import Link from "next/link";
import { notFound } from "next/navigation";
import { requireAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import { money2, fmtDate, todayKey } from "@/lib/format";
import { EXPENSE_CATEGORIES } from "@/lib/types";
import { shipmentStandings, shipmentModels } from "@/lib/shipments";
import { Card, inputCls, btnCls, thCls, tdCls } from "@/components/ui";
import { InventoryTabs } from "@/components/InventoryTabs";
import { addShipmentCostAction, detachShipmentCostAction } from "./actions";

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

  return (
    <div className="flex flex-col gap-6">
      <InventoryTabs active="shipments" isAdmin />
      <div>
        <Link href="/admin/shipments" className="text-xs text-sky-700 hover:underline">
          ← All shipments
        </Link>
        <h1 className="mt-1 text-xl font-bold">{truck.name}</h1>
        <p className="text-sm text-slate-500">Logged {fmtDate(truck.createdAt)}</p>
      </div>

      {/* 1 — where it stands */}
      <div className="rounded-2xl bg-slate-900 p-6 text-white shadow-lg">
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
          <p className="mt-3 rounded-lg bg-amber-500/20 px-3 py-2 text-xs font-semibold text-amber-200">
            No cost entered yet, so this truck looks better than it is. Add what it cost below.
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

      {/* 2 — what it cost */}
      <Card title={`What it cost · ${money2(truck.cost)}`}>
        {error && (
          <div className="mb-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
            {error}
          </div>
        )}
        <form
          action={addShipmentCostAction}
          encType="multipart/form-data"
          className="mb-4 grid grid-cols-1 items-end gap-3 sm:grid-cols-2 lg:grid-cols-[2fr_1fr_1fr_1fr_auto]"
        >
          <input type="hidden" name="shipment_id" value={shipmentId} />
          <label className="flex flex-col gap-1">
            <span className="text-xs font-medium text-slate-500">What was it for?</span>
            <input name="description" placeholder="e.g. the machines, freight, duty" required className={inputCls} />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-xs font-medium text-slate-500">Category</span>
            <select name="category" className={inputCls} defaultValue="Other">
              {EXPENSE_CATEGORIES.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-xs font-medium text-slate-500">Amount</span>
            <input name="amount" type="number" step="0.01" min="0.01" placeholder="$" required className={inputCls} />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-xs font-medium text-slate-500">Date</span>
            <input name="date" type="date" defaultValue={todayKey()} required className={inputCls} />
          </label>
          <button className={btnCls}>Add</button>
          <label className="flex flex-col gap-1 sm:col-span-2 lg:col-span-5">
            <span className="text-xs font-medium text-slate-500">
              Invoice <span className="font-normal text-slate-400">— optional, PDF or photo</span>
            </span>
            <input
              name="file"
              type="file"
              accept="application/pdf,image/jpeg,image/png,image/heic"
              className="text-sm file:mr-3 file:rounded-lg file:border-0 file:bg-slate-100 file:px-3 file:py-1.5 file:text-sm file:font-semibold file:text-slate-700 hover:file:bg-slate-200"
            />
          </label>
        </form>

        {costs.length === 0 ? (
          <p className="text-sm text-slate-500">
            Nothing recorded. Several lines is normal — the machines, the freight and the duty are
            separate money.
          </p>
        ) : (
          <table className="w-full">
            <tbody>
              {costs.map((c) => (
                <tr key={c.id} className="border-b border-slate-100 last:border-0">
                  <td className={tdCls}>
                    <div className="font-medium">{c.description}</div>
                    <div className="text-[11px] text-slate-400">
                      {c.category} · {fmtDate(`${c.date}T12:00:00Z`)}
                      {c.invoices > 0 && ` · ${c.invoices} invoice${c.invoices === 1 ? "" : "s"}`}
                    </div>
                  </td>
                  <td className={`${tdCls} text-right font-bold tabular-nums`}>{money2(Number(c.amount))}</td>
                  <td className={`${tdCls} text-right`}>
                    <form action={detachShipmentCostAction}>
                      <input type="hidden" name="expense_id" value={c.id} />
                      <input type="hidden" name="shipment_id" value={shipmentId} />
                      <button className="text-xs text-slate-400 hover:text-red-600 hover:underline">
                        Not this truck
                      </button>
                    </form>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p className="mt-3 text-xs text-slate-400">
          These are ordinary expenses tagged to this truck, so they already count on the Finance
          page — attach the invoice there and it shows here. Removing one only untags it; the
          expense stays on the books.
        </p>
      </Card>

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
    </div>
  );
}

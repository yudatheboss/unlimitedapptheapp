/* scope-ok: one truck, found by id, and the batches and machines that came in
   on it. A shipment belongs to one building. */
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireShipmentView, canSeeShipments } from "@/lib/auth";
import { db } from "@/lib/db";
import { money2, fmtDate } from "@/lib/format";
import type { CatalogModel } from "@/lib/types";
import { shipmentStandings, shipmentModels } from "@/lib/shipments";
import { backCls, thCls, tdCls, inputCls } from "@/components/ui";
import { AddMachines } from "./AddMachines";
import { InventoryTabs } from "@/components/InventoryTabs";
import {
  addMachinesToTruckAction, setTruckClosedAction, addShipmentNoteAction,
  detachShipmentCostAction, setShipmentPricesAction,
} from "./actions";
import { SubmitButton } from "@/components/SubmitButton";
import { CostBox } from "./CostBox";

export const dynamic = "force-dynamic";

/* `pane`, not `Card`. `Card` still paints `bg-white` and the ground under it is
   blue now — owner, 10 Sep 2026: *"I want all white panes on white background to
   be the colour blue, for contrast."* */
function Pane({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="pane p-4">
      <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-slate-500">{title}</h2>
      {children}
    </section>
  );
}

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
  searchParams: Promise<{ error?: string; view?: string }>;
}) {
  const me = await requireShipmentView();
  const writable = me.role === "admin";
  const { id } = await params;
  const { error, view } = await searchParams;
  /* Two ways to read one truck. Overview is where it stands and what it cost;
     Shipped is everything that has left it, with a price box beside each model.
     Owner, 6 Oct 2026: *"there should be an option to click shipped, then I
     should be able to see all items that we shipped and set the prices right
     there."* A tab on this page rather than a page of its own, because it is
     the same machines read a different way. */
  const shippedView = view === "shipped";
  const shipmentId = Number(id);
  if (!Number.isFinite(shipmentId)) notFound();

  const truck = (await shipmentStandings()).find((t) => t.id === shipmentId);
  if (!truck) notFound();

  const models = await shipmentModels(shipmentId);
  const conn = await db();
  const catalog = await conn.all<CatalogModel>(
    "SELECT * FROM catalog ORDER BY item_name, model_number"
  );
  const notes = await conn.all<{
    id: number; body: string; created_at: string; author: string | null;
  }>(
    `SELECT n.id, n.body, n.created_at, e.name AS author
       FROM shipment_notes n
       LEFT JOIN employees e ON e.id = n.created_by
      WHERE n.shipment_id = ?
      ORDER BY n.created_at DESC, n.id DESC`,
    [shipmentId]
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
  const shipped = models.filter((m) => m.sold > 0);
  const tabCls = (on: boolean) =>
    `press rounded-md px-3 py-1.5 text-sm font-medium ${on ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-100"}`;

  return (
    <div className="flex flex-col gap-6">
      <InventoryTabs active="shipments" isAdmin={canSeeShipments(me)} />
      {/* The exit is a button. Owner, 2 Sep 2026, of this exact 12px link
          pattern: *"it's a small little word. It should be a bigger button."* */}
      <div>
        <Link href="/admin/shipments" className={`${backCls} press mb-3`}>
          ← All shipments
        </Link>
        <h1 className="flex flex-wrap items-center gap-2 text-xl font-bold text-slate-900">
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
        <div className="mt-3 inline-flex items-center rounded-lg border border-slate-300 bg-white p-0.5">
          <Link href={`/admin/shipments/${shipmentId}`} className={tabCls(!shippedView)}>
            Overview
          </Link>
          <Link href={`/admin/shipments/${shipmentId}?view=shipped`} className={tabCls(shippedView)}>
            Shipped · {truck.sold}
          </Link>
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>
      )}

      {shippedView ? (
        <>
          {/* What the truck made: everything that left it at the price beside
              it, less what it cost. Unsold stock is shown but not counted, so
              this number only moves when something actually leaves. */}
          <div className="pane-ink p-6">
            <div className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              What this truck has made
            </div>
            <div
              className={`mt-1 text-5xl font-bold tabular-nums ${
                truck.earned - truck.cost < 0 ? "text-red-400" : "text-emerald-400"
              }`}
            >
              {money2(truck.earned - truck.cost)}
            </div>
            <div className="mt-3 flex flex-wrap gap-x-8 gap-y-2 text-sm">
              <span className="text-slate-400">
                Sold <span className="font-bold text-emerald-400">{money2(truck.earned)}</span>{" "}
                <span className="text-slate-400">· {truck.sold} machines</span>
              </span>
              <span className="text-slate-400">
                Paid <span className="font-bold text-red-400">{money2(truck.cost)}</span>
              </span>
              <span className="text-slate-400">
                Still here <span className="font-bold text-white">{truck.onFloor}</span>{" "}
                <span className="text-slate-400">· not counted until they leave</span>
              </span>
            </div>
          </div>

          <Pane title={`Shipped · ${truck.sold} machines`}>
            {shipped.length === 0 ? (
              <p className="py-8 text-center text-sm text-slate-500">Nothing has left this truck yet.</p>
            ) : (
              <form action={setShipmentPricesAction}>
                <input type="hidden" name="shipment_id" value={shipmentId} />
                <div className="overflow-x-auto">
                  <table className="w-full">
                    <thead>
                      <tr className="border-b border-pane-edge bg-app/70">
                        <th className={thCls}>Model</th>
                        <th className={`${thCls} text-right`}>Shipped</th>
                        <th className={`${thCls} text-right`}>Price each</th>
                        <th className={`${thCls} text-right`}>Total</th>
                      </tr>
                    </thead>
                    <tbody>
                      {shipped.map((m) => {
                        /* What the app already knows one fetched: Amazon's
                           price on the linked order, or the client's sale
                           price. Shown under the box, and used when the box is
                           empty. */
                        const knownEach = m.sold > 0 ? m.known / m.sold : 0;
                        return (
                          <tr key={m.model} className="border-b border-slate-100 hover:bg-sky-50/60">
                            <td className={tdCls}>
                              <div className="font-medium">{m.itemName ?? m.model}</div>
                              <div className="font-mono text-[11px] text-slate-400">{m.model}</div>
                            </td>
                            <td className={`${tdCls} text-right tabular-nums`}>{m.sold}</td>
                            <td className={`${tdCls} text-right`}>
                              {writable ? (
                                <input
                                  id={`price-${m.model}`}
                                  name={`price_${m.model}`}
                                  inputMode="decimal"
                                  defaultValue={m.price !== null ? String(m.price) : ""}
                                  placeholder={knownEach > 0 ? knownEach.toFixed(2) : "$"}
                                  className={`${inputCls} ml-auto w-28 text-right tabular-nums`}
                                />
                              ) : (
                                <span className="tabular-nums">
                                  {m.price !== null ? money2(m.price) : knownEach > 0 ? money2(knownEach) : "—"}
                                </span>
                              )}
                              <div className="mt-0.5 text-[11px] text-slate-400">
                                {m.price !== null
                                  ? knownEach > 0 ? `app knows ${money2(knownEach)}` : "your price"
                                  : knownEach > 0 ? "from sales" : "no price yet"}
                              </div>
                            </td>
                            <td className={`${tdCls} text-right font-semibold tabular-nums text-emerald-700`}>
                              {money2(m.earned)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                    <tfoot>
                      <tr className="border-t-2 border-slate-300">
                        <td className={`${tdCls} font-semibold`}>All shipped</td>
                        <td className={`${tdCls} text-right font-semibold tabular-nums`}>{truck.sold}</td>
                        <td className={tdCls} />
                        <td className={`${tdCls} text-right font-bold tabular-nums text-emerald-700`}>
                          {money2(truck.earned)}
                        </td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
                {writable && (
                  <div className="mt-4 flex items-center justify-end gap-3">
                    <span className="text-xs text-slate-400">An empty box uses what the app knows.</span>
                    <SubmitButton pendingLabel="Saving…">Save prices</SubmitButton>
                  </div>
                )}
              </form>
            )}
          </Pane>
        </>
      ) : (
        <>

      {/* 1 — where it stands. What it cost used to sit boxed in this pane's
          corner as a single price; it is its own section below now, line by
          line, because a truck has freight and duty as well as the load. */}
      <div className="pane-ink p-6">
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
            <span className="text-slate-400">· {truck.sold} sold</span>
          </span>
          <span className="text-slate-400">
            Still here <span className="font-bold text-white">{money2(truck.projected)}</span>{" "}
            <span className="text-slate-400">· {truck.onFloor} unsold, projected</span>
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
            No cost entered yet, so this truck looks better than it is. Add it under What it cost.
          </p>
        )}
        {truck.scrapped > 0 && (
          <p className="mt-2 text-[11px] text-slate-400">
            Scrapped machines are not charged against the load a second time — it already paid
            for them once, in the cost.
          </p>
        )}
      </div>

      {/* What it cost, line by line: the load, the shipping, the duty. Each is
          an ordinary expense tagged to this truck, so Finance counts it too. */}
      <Pane title={`What it cost · ${money2(truck.cost)}`}>
        {costs.length > 0 && (
          <div className="mb-4 overflow-x-auto">
            <table className="w-full">
              <tbody>
                {costs.map((c) => (
                  <tr key={c.id} className="border-b border-slate-100 last:border-0">
                    <td className={tdCls}>
                      <div className="font-medium">{c.description}</div>
                      <div className="text-[11px] text-slate-400">
                        {fmtDate(`${c.date}T12:00:00Z`)}
                        {Number(c.invoices) > 0 && (
                          <>
                            {" · "}
                            <Link href="/admin/finance/invoices" className="text-sky-700 underline">
                              {Number(c.invoices)} page{Number(c.invoices) === 1 ? "" : "s"}
                            </Link>
                          </>
                        )}
                      </div>
                    </td>
                    <td className={`${tdCls} text-right font-bold tabular-nums`}>{money2(Number(c.amount))}</td>
                    {writable && !closed && (
                      <td className={`${tdCls} w-0 text-right`}>
                        <form action={detachShipmentCostAction}>
                          <input type="hidden" name="expense_id" value={c.id} />
                          <input type="hidden" name="shipment_id" value={shipmentId} />
                          <button className="press text-xs text-slate-400 hover:text-red-600 hover:underline">
                            Remove
                          </button>
                        </form>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {writable && !closed ? (
          <CostBox shipmentId={shipmentId} truckName={truck.name} />
        ) : closed ? (
          <p className="text-sm text-slate-500">
            {costs.length === 0 ? "No cost was recorded before this truck closed. " : ""}
            Reopen the truck at the bottom of this page to change what it cost.
          </p>
        ) : (
          costs.length === 0 && <p className="text-sm text-slate-500">No cost recorded yet.</p>
        )}
      </Pane>

      {/* Where the unsold machines are stuck: the work this load still owes.
          A truck can look poor purely because nobody has cleaned it yet, and
          that is a different problem from a truck that was a bad buy. */}
      {truck.onFloor > 0 && (
        <Pane title={`Still to sell · ${truck.onFloor} machines`}>
          <div className="flex flex-wrap gap-x-10 gap-y-4">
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
        </Pane>
      )}

      {/* What came off the truck. This page *is* the intake for this load —
          Intake no longer carries a Shipment card, because describing a truck in
          one place and judging it in another meant neither page was the truck. */}
      {!closed && writable && (
        <Pane title="Add machines to this truck">
          <form action={addMachinesToTruckAction} className="flex flex-col gap-4">
            <AddMachines catalog={catalog} shipmentId={shipmentId} />
          </form>
        </Pane>
      )}

      {/* What somebody noticed. Appended, never edited — see the action. */}
      <Pane title={`Notes${notes.length ? ` · ${notes.length}` : ""}`}>
        {writable && (
          <form action={addShipmentNoteAction} className="flex flex-col gap-2 sm:flex-row">
            <input type="hidden" name="shipment_id" value={shipmentId} />
            <input
              name="body"
              placeholder="Condition it arrived in, a short count, a credit promised…"
              className={`${inputCls} min-w-0`}
              maxLength={2000}
            />
            <SubmitButton pendingLabel="Adding…">Add note</SubmitButton>
          </form>
        )}
        {notes.length === 0 ? (
          <p className={`text-center text-sm text-slate-500 ${writable ? "mt-4 py-2" : "py-4"}`}>
            Nothing noted about this truck yet. Anything typed above is kept for good.
          </p>
        ) : (
          <ul className="mt-4 flex flex-col gap-3">
            {notes.map((n) => (
              <li key={n.id} className="border-l-2 border-sky-300 pl-3">
                <p className="whitespace-pre-wrap text-sm text-slate-800">{n.body}</p>
                <p className="mt-0.5 text-[11px] text-slate-400">
                  {n.author ?? "someone"} · {fmtDate(n.created_at)}
                </p>
              </li>
            ))}
          </ul>
        )}
      </Pane>

      {/* 3 and 4 — where the machines are, and what they earned */}
      <Pane title={`What came off it · ${truck.machines} machines`}>
        {models.length === 0 ? (
          <p className="py-8 text-center text-sm text-slate-500">
            Nothing logged against this truck yet. Add machines above and they land here.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="border-b border-pane-edge bg-app/70">
                  <th className={thCls}>Model</th>
                  <th className={`${thCls} text-right`}>In</th>
                  <th className={`${thCls} text-right`}>Sold</th>
                  <th className={`${thCls} text-right`}>Earned</th>
                  <th className={`${thCls} text-right`}>Still here</th>
                </tr>
              </thead>
              <tbody>
                {models.map((m) => (
                  <tr key={m.model} className="border-b border-slate-100 hover:bg-sky-50/60">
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
      </Pane>
        </>
      )}
      {/* Closing means the load is fully QR-coded — not sold, not cleaned. From
          here it is a view: the standing keeps moving because the machines keep
          selling, which is the point. Reopening is offered because closing early
          is an ordinary mistake, and being stuck with a truck missing half its
          machines would be worse than the risk. */}
      {writable && (
      <div className="flex justify-end">
        <form action={setTruckClosedAction}>
          <input type="hidden" name="shipment_id" value={shipmentId} />
          <input type="hidden" name="closed" value={closed ? "0" : "1"} />
          <button
            className={`press rounded-lg border px-3 py-2 text-xs font-semibold ${
              closed
                ? "border-slate-300 bg-pane text-slate-600 hover:border-slate-500"
                : "border-slate-900 bg-slate-900 text-white hover:bg-slate-700"
            }`}
          >
            {closed ? "Reopen this truck" : "Close this truck — everything is QR-coded"}
          </button>
        </form>
      </div>
      )}
    </div>
  );
}

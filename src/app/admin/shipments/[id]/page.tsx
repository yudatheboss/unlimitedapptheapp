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
import { addMachinesToTruckAction, setTruckClosedAction, addShipmentNoteAction } from "./actions";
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
  searchParams: Promise<{ error?: string }>;
}) {
  const me = await requireShipmentView();
  const writable = me.role === "admin";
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
      </div>

      {/* 1 — where it stands, with what it cost tucked into the corner.
             The cost was a full expense sheet with categories — equipment,
             shipping, payroll, supplies — which asked the owner to do accounting
             on the warehouse floor for a distinction nothing downstream reads. A
             truck is bought for a number. One number, one invoice. */}
      {/* **The cost box is only pinned to the corner once there is a corner.**
          It was absolutely positioned at every width, so on a phone a 224px box
          sat on top of the standing figure it is meant to sit beside. Below
          `sm:` it is an ordinary block above the headline; from `sm:` up it
          returns to the corner, which is where it belongs on a desk. */}
      <div className="pane-ink relative p-6">
        <div className="mb-4 rounded-xl border border-ink-edge bg-ink-soft p-3 sm:absolute sm:right-5 sm:top-5 sm:mb-0 sm:w-56">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
            What it cost
          </div>
          {truck.cost > 0 ? (
            /* Saved, so it is settled. No edit controls at all — a truck is
               bought for a number and its paperwork is the proof of that number;
               once both are in there is nothing honest left to change. Getting
               it wrong is rare enough to be worth a reopen rather than leaving
               an edit box on screen forever. */
            <>
              <div className="mt-0.5 text-2xl font-bold tabular-nums">{money2(truck.cost)}</div>
              {truck.invoices > 0 ? (
                <Link
                  href="/admin/finance/invoices"
                  className="press mt-1 block text-[11px] text-sky-300 underline hover:text-sky-200"
                >
                  View {truck.invoices} page{truck.invoices === 1 ? "" : "s"}
                </Link>
              ) : (
                <span className="mt-1 block text-[11px] text-slate-400">no paperwork attached</span>
              )}
            </>
          ) : closed ? (
            <p className="mt-1 text-[11px] text-slate-400">No cost was recorded before this truck closed.</p>
          ) : (
            writable ? (
              <CostBox shipmentId={shipmentId} truckName={truck.name} />
            ) : (
              <p className="mt-1 text-[11px] text-slate-400">No cost recorded yet.</p>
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
            No cost entered yet, so this truck looks better than it is.
          </p>
        )}
        {truck.scrapped > 0 && (
          <p className="mt-2 text-[11px] text-slate-400">
            Scrapped machines are not charged against the load a second time — it already paid
            for them once, in the cost.
          </p>
        )}
      </div>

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

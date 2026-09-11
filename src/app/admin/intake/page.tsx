import Link from "next/link";
import { currentWarehouse } from "@/lib/warehouse";
import { canManageInventory, canSeeShipments, requireView } from "@/lib/auth";
import { db } from "@/lib/db";
import type { CatalogModel } from "@/lib/types";
import { btnCls, thCls, tdCls } from "@/components/ui";
import { InventoryTabs } from "@/components/InventoryTabs";
import { IntakeComposer } from "@/components/IntakeComposer";
import { createShipmentAction } from "./actions";
import { fmtDateTime } from "@/lib/format";

export const dynamic = "force-dynamic";

export default async function IntakePage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const me = await requireView();
  const here = await currentWarehouse(me);
  const writable = canManageInventory(me); // admins and managers log batches
  const { error } = await searchParams;
  const conn = await db();
  const catalog = await conn.all<CatalogModel>("SELECT * FROM catalog ORDER BY item_name");
  const shipmentOptions = await conn.all<{ id: number; name: string }>(
    /* This building's trucks only. A New York intake offered Shipment 1 —
       Florida's — which is how stock would have been filed into a building it
       never arrived at. */
    "SELECT id, name FROM shipments WHERE warehouse_id = ? ORDER BY id",
    [here.id]
  );
  /* Trucks are numbered, never named, so the next one is derived rather than
     typed — "Shipment 3" and "shipment 3 " must never become two trucks. Reads
     the highest number already used, so a gap or a rename cannot make the next
     one collide. */
  const highest = shipmentOptions.reduce((n, s) => {
    const m = /(\d+)\s*$/.exec(s.name);
    return m ? Math.max(n, Number(m[1])) : n;
  }, 0);
  const nextShipment = `Shipment ${highest + 1}`;
  /* Every batch, once, with its kind and its truck — then split in code rather
     than run as four near-identical queries. `linked` only ever means anything
     for a return, and counts machines whose reference Amazon actually
     recognised: a typo is never stored, so it says what can be priced, not what
     somebody typed. */
  const allBatches = await conn.all<{
    id: number; name: string; kind: string; created_at: string;
    total: number; linked: number; creator: string | null; byKiosk: boolean; shipment: string | null;
  }>(
    `SELECT src.id, src.name, src.kind, src.created_at,
            COUNT(DISTINCT u.serial) AS total,
            COUNT(DISTINCT r.serial) AS linked,
            /* Who made it — a person, or the station that did. A kiosk is used
               by whoever walks up to it, so naming the station is the honest
               answer where naming a person would not be. */
            COALESCE(e.name, ki.name) AS creator,
            (ki.id IS NOT NULL) AS "byKiosk",
            sh.name AS shipment
     FROM sources src
     LEFT JOIN units u ON u.source_id = src.id
     LEFT JOIN unit_return_ref r ON r.serial = u.serial AND r.superseded_at IS NULL
     LEFT JOIN employees e ON e.id = src.created_by
     LEFT JOIN kiosks ki ON ki.id = src.kiosk_id
     LEFT JOIN shipments sh ON sh.id = src.shipment_id
     WHERE src.warehouse_id = ?
     GROUP BY src.id, src.name, src.kind, src.created_at, e.name, ki.id, ki.name, sh.name
     ORDER BY src.id DESC`,
    [here.id]
  );
  const byKind = {
    shipment: allBatches.filter((b) => b.kind === "shipment"),
    delivery: allBatches.filter((b) => b.kind === "delivery"),
    existing: allBatches.filter((b) => b.kind === "existing"),
    returns: allBatches.filter((b) => b.kind === "returns"),
  };
  /* Shipments nest under their truck: a load can arrive as several batches, and
     the truck is the thing being judged, so a flat list would have to be
     reassembled by eye. Newest truck first. */
  const shipmentGroups = (() => {
    const m = new Map<string, { name: string; total: number; rows: typeof byKind.shipment }>();
    for (const b of byKind.shipment) {
      /* A shipment batch carrying no truck is not a truck, and grouping it under
         a placeholder made the drawer count it as one — "1 truck" when the
         shipments table was empty. Picking a truck is required now, so this can
         only be a legacy row, and it is named as what it is rather than being
         allowed to look like a load. */
      const key = b.shipment ?? "Logged before trucks were required";
      if (!m.has(key)) m.set(key, { name: key, total: 0, rows: [] });
      const g = m.get(key)!;
      g.total += Number(b.total);
      g.rows.push(b);
    }
    return [...m.values()];
  })();
  /* The drawer counts real trucks, so an unassigned batch cannot inflate it. */
  const truckCount = shipmentGroups.filter((g) => g.name !== "Logged before trucks were required").length;
  return (
    <div className="flex flex-col gap-6">
      <InventoryTabs active="intake" isAdmin={canSeeShipments(me)} />

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          {error}
        </div>
      )}

      {writable && (
        <section className="pane p-4">
          <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-slate-500">New batch</h2>
          {catalog.length === 0 ? (
            <p className="text-sm text-slate-500">
              Your catalog is empty, so there&apos;s nothing to count yet.{" "}
              <Link href="/admin/catalog" className="press font-medium text-sky-700 hover:underline">
                Add your models
              </Link>{" "}
              — upload the sheet once and it&apos;s here for every batch after that.
            </p>
          ) : (
            <form action={createShipmentAction} className="flex flex-col gap-5">
              {/* Kind, truck and contents in one place: each answer decides what
                  the next question means, so they belong together rather than
                  scattered across a switch, a dropdown and a wall of boxes. */}
              <IntakeComposer catalog={catalog} />
              <div>
                <button className={`${btnCls} press`}>Create batch &amp; print stickers</button>
              </div>
            </form>
          )}
        </section>
      )}

      {/* Two lists, not one with a Type column. A returns batch and a shipment
          are different things that happen to share a table, and the whole point
          of the switch above is that the two are never confused. Splitting them
          here means a returns batch can be found without reading every row. */}
      {/* Both lists fold away. They are reference — you look one up when you
          need it — and open they pushed the form that people actually use off
          the top of the screen. */}
      {/* One list per kind, each folded away. They were two lists with a Type
          column, which meant finding a delivery involved reading every row of
          everything. Four separate drawers means you open the one you meant.
          Shipments are grouped by truck rather than by batch, because a truck is
          the thing being judged — several batches can come off one load. */}
      <BatchDrawer
        title="Shipments"
        accent="sky"
        empty="No shipments logged yet. Start one with New batch above."
        groups={shipmentGroups}
        count={truckCount}
      />
      <BatchDrawer title="Deliveries" accent="violet" empty="No deliveries logged yet. Start one with New batch above." rows={byKind.delivery} />
      <BatchDrawer title="Existing stock" accent="slate" empty="No existing stock logged yet. Start one with New batch above." rows={byKind.existing} />
      <BatchDrawer title="Return batches" accent="amber" empty="No returns logged yet. Start one with New batch above." rows={byKind.returns} linked />
    </div>
  );
}

type BatchRow = {
  id: number; name: string; created_at: string; total: number;
  creator: string | null; byKiosk?: boolean; linked?: number;
};

/**
 * The four kinds, each with a colour of its own.
 *
 * `dot` is the thing to read first: a drawer is shut most of the time, so the
 * one glance it gets is its closed summary line, and four identically bordered
 * white boxes made that glance useless. A filled dot beside the title carries
 * the kind at a distance the way the border never did.
 *
 * `border` still tints the drawer once it is open, so opening one does not lose
 * which one you opened.
 */
const ACCENT: Record<string, { border: string; text: string; hover: string; dot: string }> = {
  sky: { border: "border-sky-200", text: "text-sky-900", hover: "hover:bg-sky-50/60", dot: "bg-sky-500" },
  violet: { border: "border-violet-200", text: "text-violet-900", hover: "hover:bg-violet-50/60", dot: "bg-violet-500" },
  slate: { border: "border-slate-200", text: "text-slate-700", hover: "hover:bg-slate-100/70", dot: "bg-slate-400" },
  amber: { border: "border-amber-200", text: "text-amber-900", hover: "hover:bg-amber-50/60", dot: "bg-amber-500" },
};

/**
 * One kind of intake, folded away until asked for.
 *
 * `groups` is for shipments only: a truck holds several batches, and the truck
 * is what gets judged, so the rows nest under it rather than sitting in one flat
 * list where a load has to be reassembled by eye.
 */
function BatchDrawer({
  title, accent, empty, rows, groups, count, linked = false,
}: {
  title: string; accent: string; empty: string;
  rows?: BatchRow[];
  groups?: { name: string; total: number; rows: BatchRow[] }[];
  /** Overrides the headline count where the groups are not all real trucks. */
  count?: number;
  linked?: boolean;
}) {
  const a = ACCENT[accent] ?? ACCENT.slate;
  const shown = count ?? (groups ? groups.length : (rows?.length ?? 0));
  const noun = groups ? (shown === 1 ? "truck" : "trucks") : shown === 1 ? "batch" : "batches";
  return (
    <details className={`pane ${a.border}`}>
      <summary
        className={`press flex cursor-pointer select-none items-center gap-2 rounded-xl px-4 py-3 text-sm font-semibold ${a.text} ${a.hover}`}
      >
        <span className={`h-2 w-2 shrink-0 rounded-full ${a.dot}`} aria-hidden />
        {title}
        <span className="ml-auto text-xs font-medium tabular-nums text-slate-500">
          {shown} {noun}
        </span>
      </summary>
      <div className={`border-t ${a.border} p-4`}>
        {(groups?.length ?? rows?.length ?? 0) === 0 ? (
          <p className="py-4 text-center text-sm text-slate-500">{empty}</p>
        ) : groups ? (
          <div className="flex flex-col gap-4">
            {groups.map((g) => (
              <div key={g.name}>
                <div className="mb-1 flex items-baseline gap-2">
                  <span className="text-sm font-bold text-slate-900">{g.name}</span>
                  <span className="text-xs tabular-nums text-slate-500">
                    {g.total} machine{g.total === 1 ? "" : "s"} · {g.rows.length} batch
                    {g.rows.length === 1 ? "" : "es"}
                  </span>
                </div>
                <BatchTable rows={g.rows} hover={a.hover} />
              </div>
            ))}
          </div>
        ) : (
          <BatchTable rows={rows ?? []} hover={a.hover} linked={linked} />
        )}
      </div>
    </details>
  );
}

function BatchTable({
  rows, hover, linked = false,
}: { rows: BatchRow[]; hover: string; linked?: boolean }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full">
        <thead>
          <tr className="border-b border-pane-edge bg-app/70">
            <th className={thCls}>Batch</th>
            <th className={`${thCls} text-right`}>Machines</th>
            {linked && <th className={`${thCls} text-right`}>Linked</th>}
            <th className={thCls}>Logged by</th>
            <th className={thCls}>When</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} className={`border-b border-slate-100 ${hover}`}>
              <td className={tdCls}>
                <Link href={`/admin/intake/${r.id}`} className="press font-medium text-sky-700 hover:underline">
                  {r.name}
                </Link>
              </td>
              <td className={`${tdCls} text-right tabular-nums`}>{r.total}</td>
              {linked && (
                <td className={`${tdCls} text-right tabular-nums`}>
                  {Number(r.linked ?? 0) > 0 ? (
                    <span className="font-semibold text-emerald-700">
                      {r.linked} of {r.total}
                    </span>
                  ) : (
                    <span className="text-slate-400">none</span>
                  )}
                </td>
              )}
              <td className={`${tdCls} text-xs`}>
                {r.creator ? (
                  <>
                    {r.creator}
                    {r.byKiosk && (
                      <span className="ml-1 rounded bg-slate-200 px-1 py-0.5 text-[9px] font-bold uppercase tracking-wider text-slate-600">
                        station
                      </span>
                    )}
                  </>
                ) : (
                  <span className="text-slate-300">—</span>
                )}
              </td>
              <td className={`${tdCls} text-xs tabular-nums text-slate-500`}>{fmtDateTime(r.created_at)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
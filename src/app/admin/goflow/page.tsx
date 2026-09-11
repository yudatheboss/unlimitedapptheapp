import { canManageInventory, requireView } from "@/lib/auth";
import { InventoryTabs } from "@/components/InventoryTabs";
import { goflowConfigured } from "@/lib/goflow";
import { planAll } from "@/lib/goflow-sync";
import { togglePushAction } from "./actions";
import WarehouseCard, { type WarehouseView } from "./WarehouseCard";

export const dynamic = "force-dynamic";

/**
 * Goflow — the status page.
 *
 * Goflow lists and delists on twenty channels; this app knows what is physically
 * on the shelf. The whole integration is one sentence: **we report a count,
 * Goflow does the commerce.**
 *
 * This page exists because that sentence hides a question nobody can answer by
 * looking at either system alone — *is it actually connected, and what would it
 * say right now?* One card per building, and each one says which of the three
 * gates is closed rather than just showing a red light.
 *
 * **Nothing is being sent today.** Both switches are off, deliberately: the
 * channel listing mappings are being reviewed by hand first, and an absolute
 * push moves live listings on twenty channels the moment it runs.
 */
export default async function GoflowPage() {
  const me = await requireView();
  const writable = canManageInventory(me);
  const plans = await planAll(false); // read-only. This page never sends.
  const tokenSet = goflowConfigured();

  const views: WarehouseView[] = plans.map((p) => ({
    id: p.warehouseId,
    code: p.code,
    name: p.name,
    goflowWarehouseId: p.goflowWarehouseId,
    enabled: p.enabled,
    skuCount: p.lines.length,
    onHand: p.lines.reduce((a, l) => a + l.onHand, 0),
    held: p.lines.reduce((a, l) => a + l.held, 0),
    available: p.totalAvailable,
    lastRun: p.lastRun,
    notice: p.notice,
    unresolved: p.unresolved,
    tokenSet,
    fromCache: p.fromCache,
    heldLines: p.lines
      .filter((l) => l.held > 0)
      .map((l) => ({ sku: l.sku, onHand: l.onHand, available: l.available })),
    topLines: p.lines.map((l) => ({
      sku: l.sku,
      itemName: l.itemName,
      available: l.available,
      resolved: l.productId !== null,
    })),
    writable,
  }));

  const anyLive = views.some((v) => v.goflowWarehouseId && v.enabled && tokenSet);

  return (
    <div className="flex flex-col gap-6">
      <InventoryTabs active="goflow" isAdmin={me.role === "admin"} />

      {/* The state of the whole thing, in one sentence, before any detail. */}
      <div
        className={`rounded-xl border p-4 shadow-sm ${
          anyLive ? "border-emerald-300 bg-emerald-50" : "border-amber-300 bg-amber-50"
        }`}
      >
        <p className="text-sm font-semibold text-slate-900">
          {anyLive
            ? "Stock is being sent to Goflow."
            : "Everything is wired up. Nothing is being sent to Goflow."}
        </p>
        <p className="mt-1 text-xs text-slate-600">
          {anyLive
            ? "Goflow turns these numbers into listings across every connected channel, roughly every 15 minutes."
            : "The switches are off on purpose, until the channel listing mappings have been gone through by hand. Turning a building on is one switch below — after that, Goflow starts moving live listings on every connected channel."}
        </p>
        {!tokenSet && (
          <p className="mt-2 rounded-lg bg-white/70 px-3 py-2 text-xs text-slate-700">
            <b className="text-red-700">No API token yet.</b> The app cannot reach Goflow until{" "}
            <span className="font-mono text-[11px]">GOFLOW_API_TOKEN</span> is set in Vercel (and in{" "}
            <span className="font-mono text-[11px]">.env.local</span> for local runs). Generate it in Goflow under
            Settings › API Tokens. Until then this page shows what we <i>would</i> send, worked out from the shelf.
          </p>
        )}
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        {views.map((v) => (
          <WarehouseCard key={v.id} w={v} toggle={togglePushAction} />
        ))}
      </div>

      <section className="pane p-4">
        <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-slate-500">How this works</h2>
        <ul className="flex flex-col gap-2 text-xs text-slate-600">
          <li>
            <b className="text-slate-800">Cleaned sells as {"“"}UVG{"”"}, new-in-box sells as {"“"}NEW{"”"}.</b> Nothing
            else is offered. A machine{"’"}s SKU is worked out from its state every time it is asked for, never
            stored — a stored SKU is wrong the first time somebody re-grades a machine.
          </li>
          <li>
            <b className="text-slate-800">We send what is available, not what is on the shelf.</b> Goflow subtracts
            what its own orders have reserved. It cannot see our eBay auctions, so machines on auction are
            subtracted here before the number is sent.
          </li>
          <li>
            <b className="text-slate-800">Each building sends to its own Goflow warehouse.</b> Goflow counts stock
            per warehouse, so the two never mix. A building with no Goflow warehouse cannot send at all, whatever
            its switch says.
          </li>
          <li>
            <b className="text-slate-800">A big jump is reported, not blocked.</b> A swing of more than 20% in a
            building{"’"}s total shows up here so it can be looked at — it does not hold the push back. Blocking would
            have fired on an ordinary pallet sale, and a bad push is undone by the next good one fifteen minutes
            later.
          </li>
          <li>
            <b className="text-slate-800">Nothing here touches the scanner.</b> The floor scans exactly as it does
            today, and a packer{"’"}s scan is still the only thing that takes a machine out of stock.
          </li>
        </ul>
      </section>
    </div>
  );
}

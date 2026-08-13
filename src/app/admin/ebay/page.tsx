import { requireAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import { InventoryTabs } from "@/components/InventoryTabs";
import { inputCls, btnCls } from "@/components/ui";
import { saveSlotAction, toggleSlotAction, relistNowAction } from "./actions";

export const dynamic = "force-dynamic";

/**
 * eBay relisting — the playbook as a screen.
 *
 * One row per slot. Every number the owner argued about is editable here rather
 * than living in a document nobody updates: start price, how long the auction
 * runs, how many should be live, what time it finishes, how often it repeats,
 * and **the minimum stock for that slot specifically** — a blanket five starves
 * the Maestro, which sells six and holds four.
 *
 * Stock is counted as **in the building**, not merely cleaned. A machine two
 * days from the bench still sells; waiting for it to be cleaned left 147 Dedica
 * Duos unlisted while the slot sat idle.
 */

type Slot = {
  id: number;
  model_number: string;
  label: string;
  ebay_item_id: string;
  start_price: number | null;
  duration_days: number;
  running: number;
  finish_time: string;
  every_days: number;
  min_stock: number;
  active: number;
};

export default async function EbayRelistingPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; msg?: string; edit?: string }>;
}) {
  await requireAdmin();
  const { error, msg, edit } = await searchParams;
  const conn = await db();

  const slots = await conn.all<Slot>("SELECT * FROM auction_slots ORDER BY active DESC, label");

  /* In the building, not just cleaned — see the note above. */
  const stockRows = await conn.all<{ model_number: string; building: number }>(
    `SELECT model_number, COUNT(*) AS building FROM units
      WHERE track = 'main' AND state IN ('UNPROCESSED','REPAIRED','CLEANED','NEW')
      GROUP BY model_number`
  );
  const stock = new Map(stockRows.map((r) => [r.model_number.toUpperCase(), Number(r.building)]));

  const liveRows = await conn.all<{ model_number: string; n: number }>(
    `SELECT model_number, COUNT(*) AS n FROM auction_listings
      WHERE status = 'live' GROUP BY model_number`
  );
  const live = new Map(liveRows.map((r) => [r.model_number.toUpperCase(), Number(r.n)]));

  const editing = edit ? slots.find((s) => String(s.id) === edit) : undefined;
  const blank: Partial<Slot> = { duration_days: 1, running: 1, finish_time: "19:15", every_days: 1, min_stock: 5, active: 1 };
  const f = editing ?? blank;

  return (
    <div className="flex flex-col gap-6">
      <InventoryTabs active="ebay" isAdmin />

      {msg && <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{msg}</div>}
      {error && <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>}

      <p className="-mt-2 max-w-2xl text-sm text-slate-500">
        A <strong>slot</strong> is a standing instruction — one line of the listing playbook. It
        points at an eBay listing and relists it on a schedule. Stock is counted as{" "}
        <strong>in the building</strong>, not only cleaned, because a machine two days from the
        bench still sells.
      </p>

      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-slate-200 text-left">
              {["Slot", "Listing", "Start", "Days", "Live / want", "Finishes", "Every", "Min stock", "Stock", ""].map((h) => (
                <th key={h} className="px-3 py-2 text-xs font-semibold uppercase tracking-wide text-slate-500">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {slots.length === 0 && (
              <tr><td colSpan={10} className="px-3 py-6 text-slate-500">
                No slots yet. Add the first one below — you need its eBay item id.
              </td></tr>
            )}
            {slots.map((s) => {
              const have = stock.get(s.model_number.toUpperCase()) ?? 0;
              const nowLive = live.get(s.model_number.toUpperCase()) ?? 0;
              /* Blocked is a fact about stock, not a failure. It is shown rather
                 than hidden so the manual relist is an informed choice. */
              const blocked = have < s.min_stock;
              return (
                <tr key={s.id} className={`border-b border-slate-100 ${s.active ? "" : "opacity-45"}`}>
                  <td className="px-3 py-2">
                    <div className="font-medium text-slate-900">{s.label}</div>
                    <div className="font-mono text-[11px] text-slate-400">{s.model_number}</div>
                  </td>
                  <td className="px-3 py-2">
                    <a
                      className="font-mono text-xs text-sky-700 underline"
                      href={`https://www.ebay.com/itm/${s.ebay_item_id}`}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      {s.ebay_item_id}
                    </a>
                  </td>
                  <td className="px-3 py-2 tabular-nums">{s.start_price != null ? `$${s.start_price}` : "—"}</td>
                  <td className="px-3 py-2 tabular-nums">{s.duration_days}d</td>
                  <td className="px-3 py-2 tabular-nums">
                    <span className={nowLive >= s.running ? "text-emerald-700" : "text-amber-700"}>
                      {nowLive} / {s.running}
                    </span>
                  </td>
                  <td className="px-3 py-2 tabular-nums">{s.finish_time}</td>
                  <td className="px-3 py-2 tabular-nums">{s.every_days === 1 ? "daily" : `${s.every_days}d`}</td>
                  <td className="px-3 py-2 tabular-nums">{s.min_stock}</td>
                  <td className={`px-3 py-2 tabular-nums font-semibold ${blocked ? "text-red-700" : "text-slate-700"}`}>
                    {have}
                    {blocked && <div className="text-[11px] font-normal text-red-600">under minimum</div>}
                  </td>
                  <td className="px-3 py-2">
                    <div className="flex flex-col items-end gap-1">
                      {/* Ignores the target and the minimum on purpose — the
                          owner deciding to list one tonight is a decision, not
                          a rule to enforce. */}
                      <form action={relistNowAction}>
                        <input type="hidden" name="id" value={s.id} />
                        <button className="whitespace-nowrap rounded-lg border border-sky-600 px-2 py-1 text-xs font-semibold text-sky-700 hover:bg-sky-50">
                          Relist now
                        </button>
                      </form>
                      <a className="text-xs text-sky-700 underline" href={`/admin/ebay?edit=${s.id}`}>Edit</a>
                      <form action={toggleSlotAction}>
                        <input type="hidden" name="id" value={s.id} />
                        <button className="text-xs text-slate-500 underline">{s.active ? "Turn off" : "Turn on"}</button>
                      </form>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <details open={Boolean(editing)} className="rounded-xl border border-slate-200 bg-white shadow-sm">
        <summary className="cursor-pointer select-none px-4 py-3 text-sm font-semibold text-sky-700">
          {editing ? `Edit — ${editing.label}` : "+ Add a slot"}
        </summary>
        <form action={saveSlotAction} className="flex flex-col gap-4 border-t border-slate-100 p-4">
          {editing && <input type="hidden" name="id" value={editing.id} />}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-slate-500">Name it</span>
              <input name="label" defaultValue={f.label ?? ""} placeholder="Opera (with box)" required className={inputCls} />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-slate-500">Model number</span>
              <input name="model_number" defaultValue={f.model_number ?? ""} placeholder="EC9555M" required className={inputCls} />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-slate-500">eBay item id</span>
              <input name="ebay_item_id" defaultValue={f.ebay_item_id ?? ""} placeholder="278269134219" required className={inputCls} />
            </label>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-6">
            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-slate-500">Start price</span>
              <input name="start_price" type="number" step="0.01" min="0.01" defaultValue={f.start_price ?? ""} required className={inputCls} />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-slate-500">Auction days</span>
              <input name="duration_days" type="number" min="1" max="10" defaultValue={f.duration_days ?? 1} className={inputCls} />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-slate-500">How many live</span>
              <input name="running" type="number" min="1" max="20" defaultValue={f.running ?? 1} className={inputCls} />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-slate-500">Finishes (NY)</span>
              <input name="finish_time" defaultValue={f.finish_time ?? "19:15"} placeholder="19:15" className={inputCls} />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-slate-500">Every N days</span>
              <input name="every_days" type="number" min="1" max="30" defaultValue={f.every_days ?? 1} className={inputCls} />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-slate-500">Min stock</span>
              <input name="min_stock" type="number" min="0" max="500" defaultValue={f.min_stock ?? 5} className={inputCls} />
            </label>
          </div>

          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="active" defaultChecked={(f.active ?? 1) === 1} className="h-4 w-4" />
            <span>Active — the runner may relist this slot</span>
          </label>

          <div className="flex items-center gap-3">
            <button className={btnCls}>{editing ? "Save changes" : "Add slot"}</button>
            {editing && <a className="text-xs text-slate-500 underline" href="/admin/ebay">Cancel</a>}
          </div>
        </form>
      </details>
    </div>
  );
}

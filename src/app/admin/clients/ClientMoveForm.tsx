"use client";

import { useState } from "react";
import { bulkMoveAction } from "./actions";
import { inputCls, btnCls, tdCls, thCls } from "@/components/ui";
import { todayKey, money2 } from "@/lib/format";
import { STOCK_POOLS, type StockPool } from "@/lib/types";

interface Client {
  id: number;
  name: string;
}
interface ModelOption {
  model_number: string;
  item_name: string | null;
  avg_price: number;
  /** How many of this model sit on each shelf. */
  counts: Record<StockPool, number>;
}

/**
 * One shipment to a client, any number of models. Every model with stock on the
 * chosen shelf gets a row — put a quantity against as many as the pallet holds
 * and they all go out together on one date.
 *
 * A table rather than a dropdown, because a dropdown could only ever sell one
 * model at a time and hid the model number, which is how these machines are
 * actually told apart — four different Magnifica Evos read identically by name.
 *
 * The catalog price pre-fills for working stock only. A broken machine is worth
 * a fraction of retail, so pre-filling retail there would be a trap: it would
 * quietly book a wildly wrong number if nobody noticed to change it.
 */
export default function ClientMoveForm({
  clients,
  models,
}: {
  clients: Client[];
  models: ModelOption[];
}) {
  const [pool, setPool] = useState<StockPool>("stock");
  const [qty, setQty] = useState<Record<string, string>>({});
  const [price, setPrice] = useState<Record<string, string>>({});

  const poolInfo = STOCK_POOLS.find((p) => p.value === pool)!;
  const available = models.filter((m) => m.counts[pool] > 0);

  // Switching shelves clears the sheet: the same model can sit on both, at very
  // different prices, so carrying numbers across would be a quiet mispricing.
  const switchPool = (next: StockPool) => {
    setPool(next);
    setQty({});
    setPrice({});
  };

  const lineOf = (m: ModelOption) => {
    const n = Math.floor(Number(qty[m.model_number] ?? ""));
    const p = Number(price[m.model_number] ?? "");
    const units = Number.isFinite(n) && n > 0 ? Math.min(n, m.counts[pool]) : 0;
    const each = Number.isFinite(p) && p > 0 ? p : 0;
    return { units, each, total: units * each, over: Number.isFinite(n) && n > m.counts[pool] };
  };

  const lines = available.map(lineOf);
  const totalUnits = lines.reduce((a, l) => a + l.units, 0);
  const totalMoney = lines.reduce((a, l) => a + l.total, 0);
  const modelCount = lines.filter((l) => l.units > 0).length;
  const anyOver = lines.some((l) => l.over);

  return (
    <form action={bulkMoveAction} className="flex flex-col gap-3">
      <select name="client_id" required className={inputCls} defaultValue="">
        <option value="" disabled>Client…</option>
        {clients.map((c) => (
          <option key={c.id} value={c.id}>{c.name}</option>
        ))}
      </select>

      {/* Which shelf. Chosen first, because it decides what can be sold. */}
      <div>
        <span className="mb-1.5 block text-xs font-medium text-slate-500">Sell from</span>
        <div className="grid grid-cols-2 gap-2">
          {STOCK_POOLS.map((o) => {
            const on = pool === o.value;
            const n = models.reduce((a, m) => a + m.counts[o.value], 0);
            return (
              <button
                key={o.value}
                type="button"
                onClick={() => switchPool(o.value)}
                aria-pressed={on}
                className={`rounded-xl border px-3 py-2 text-left transition ${
                  on
                    ? "border-slate-900 bg-slate-900/[0.04] ring-1 ring-slate-900"
                    : "border-slate-200 hover:border-slate-400 hover:bg-slate-50"
                }`}
              >
                <div className="text-xs font-semibold text-slate-700">{o.label}</div>
                <div className="text-lg font-bold tabular-nums">{n}</div>
              </button>
            );
          })}
        </div>
        <p className="mt-1 text-[11px] text-slate-400">{poolInfo.hint}</p>
      </div>
      <input type="hidden" name="pool" value={pool} />

      {available.length === 0 ? (
        <p className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-500">
          Nothing on the {poolInfo.label} shelf.
        </p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-200">
          <table className="w-full">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50">
                <th className={thCls}>Model</th>
                <th className={`${thCls} text-right`}>Have</th>
                <th className={`${thCls} text-right`}>Selling</th>
                <th className={`${thCls} text-right`}>$ each</th>
                <th className={`${thCls} text-right`}>Line</th>
              </tr>
            </thead>
            <tbody>
              {available.map((m) => {
                const line = lineOf(m);
                const on = line.units > 0;
                return (
                  <tr
                    key={m.model_number}
                    className={`border-b border-slate-100 last:border-0 ${on ? "bg-sky-50/60" : ""}`}
                  >
                    <td className={tdCls}>
                      <div className="font-medium leading-tight">{m.item_name ?? m.model_number}</div>
                      {/* The model number is how these are actually told apart. */}
                      <div className="font-mono text-[11px] text-slate-400">{m.model_number}</div>
                    </td>
                    <td className={`${tdCls} text-right tabular-nums text-slate-500`}>{m.counts[pool]}</td>
                    <td className={`${tdCls} text-right`}>
                      <input
                        name={`qty__${m.model_number}`}
                        type="number"
                        min="0"
                        max={m.counts[pool]}
                        inputMode="numeric"
                        placeholder="0"
                        value={qty[m.model_number] ?? ""}
                        onChange={(e) => {
                          const v = e.target.value;
                          setQty((q) => ({ ...q, [m.model_number]: v }));
                          // Filling a line for the first time offers the catalog
                          // price, but only where it means something.
                          if (v && pool === "stock" && !price[m.model_number] && m.avg_price > 0) {
                            setPrice((p) => ({ ...p, [m.model_number]: String(m.avg_price) }));
                          }
                        }}
                        className={`${inputCls} w-20 text-right`}
                      />
                    </td>
                    <td className={`${tdCls} text-right`}>
                      <input
                        name={`price__${m.model_number}`}
                        type="number"
                        step="0.01"
                        min="0"
                        placeholder="0.00"
                        value={price[m.model_number] ?? ""}
                        onChange={(e) => setPrice((p) => ({ ...p, [m.model_number]: e.target.value }))}
                        className={`${inputCls} w-24 text-right`}
                      />
                    </td>
                    <td className={`${tdCls} text-right tabular-nums font-semibold ${on ? "" : "text-slate-300"}`}>
                      {line.total > 0 ? money2(line.total) : "—"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr className="border-t-2 border-slate-300 bg-slate-50">
                <td className={`${tdCls} font-semibold`}>
                  {modelCount > 0
                    ? `${modelCount} model${modelCount === 1 ? "" : "s"} on this shipment`
                    : "Nothing selected yet"}
                </td>
                <td className={tdCls}></td>
                <td className={`${tdCls} text-right text-lg font-bold tabular-nums`}>{totalUnits}</td>
                <td className={tdCls}></td>
                <td className={`${tdCls} text-right text-lg font-bold tabular-nums`}>
                  {totalMoney > 0 ? money2(totalMoney) : "—"}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}

      {anyOver && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          One line asks for more than is on the shelf — only what&apos;s there will move.
        </div>
      )}

      <label className="flex flex-col gap-1">
        <span className="text-xs font-medium text-slate-500">Date of the shipment</span>
        <input
          type="date"
          name="moved_on"
          defaultValue={todayKey()}
          max={todayKey()}
          className={inputCls}
        />
      </label>
      <p className="text-xs text-slate-400">
        Put a quantity against as many models as the shipment holds — they all go out together on
        this date. Prices are <span className="font-semibold text-slate-500">per unit</span>: working
        stock fills in from the catalog, a broken machine is priced by hand. Backdate to log a
        purchase that already happened.
      </p>

      <div>
        <button className={btnCls} disabled={totalUnits === 0}>
          {totalUnits === 0
            ? "Nothing selected"
            : `Ship ${totalUnits} unit${totalUnits === 1 ? "" : "s"}${
                modelCount > 1 ? ` · ${modelCount} models` : ""
              }`}
        </button>
      </div>
    </form>
  );
}

"use client";

import { useState } from "react";
import { bulkMoveAction } from "./actions";
import { inputCls, btnCls } from "@/components/ui";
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
 * Sell stock to a client. The pool picked first decides everything below it:
 * only models with something on that shelf are offered, and the sale deducts
 * from that shelf. Broken machines are sold from the scrap pools — that is the
 * whole point of setting one aside instead of throwing it out.
 *
 * The catalog price only pre-fills for working stock. A broken machine is worth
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
  const [model, setModel] = useState("");
  const [price, setPrice] = useState("");
  const [qty, setQty] = useState("");

  const poolInfo = STOCK_POOLS.find((p) => p.value === pool)!;
  const available = models.filter((m) => m.counts[pool] > 0);
  const picked = available.find((m) => m.model_number === model);
  const onHand = picked?.counts[pool] ?? 0;

  const n = Number(qty);
  const p = Number(price);
  const total =
    qty !== "" && price !== "" && Number.isFinite(n) && Number.isFinite(p) && n > 0 ? n * p : null;
  const tooMany = picked !== undefined && Number.isFinite(n) && n > onHand;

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
        <div className="grid grid-cols-3 gap-2">
          {STOCK_POOLS.map((o) => {
            const on = pool === o.value;
            const total = models.reduce((a, m) => a + m.counts[o.value], 0);
            return (
              <button
                key={o.value}
                type="button"
                onClick={() => {
                  setPool(o.value);
                  setModel("");
                  setPrice("");
                }}
                aria-pressed={on}
                className={`rounded-xl border px-3 py-2 text-left transition ${
                  on
                    ? "border-slate-900 bg-slate-900/[0.04] ring-1 ring-slate-900"
                    : "border-slate-200 hover:border-slate-400 hover:bg-slate-50"
                }`}
              >
                <div className="text-xs font-semibold text-slate-700">{o.label}</div>
                <div className="text-lg font-bold tabular-nums">{total}</div>
              </button>
            );
          })}
        </div>
        <p className="mt-1 text-[11px] text-slate-400">{poolInfo.hint}</p>
      </div>
      <input type="hidden" name="pool" value={pool} />

      <select
        name="model"
        required
        className={inputCls}
        value={model}
        onChange={(e) => {
          setModel(e.target.value);
          const m = models.find((x) => x.model_number === e.target.value);
          // Only working stock is worth its catalog price.
          if (m && pool === "stock") setPrice(m.avg_price > 0 ? String(m.avg_price) : "");
          else setPrice("");
        }}
      >
        <option value="" disabled>
          {available.length === 0 ? `Nothing on the ${poolInfo.label} shelf` : "Model…"}
        </option>
        {available.map((m) => (
          <option key={m.model_number} value={m.model_number}>
            {m.item_name ?? m.model_number} — {m.counts[pool]} available
          </option>
        ))}
      </select>

      <div className="flex gap-3">
        <label className="flex flex-1 flex-col gap-1">
          <span className="text-xs font-medium text-slate-500">
            How many units{picked && <span className="text-slate-400"> · {onHand} on hand</span>}
          </span>
          <input
            name="quantity"
            type="number"
            min="1"
            max={onHand || undefined}
            value={qty}
            onChange={(e) => setQty(e.target.value)}
            required
            className={inputCls}
          />
        </label>
        <label className="flex flex-1 flex-col gap-1">
          <span className="text-xs font-medium text-slate-500">Price per unit</span>
          <span className="relative block">
            <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-slate-400">$</span>
            <input
              name="sale_price"
              type="number"
              step="0.01"
              min="0"
              value={price}
              onChange={(e) => setPrice(e.target.value)}
              placeholder="0.00"
              className={`${inputCls} pl-6`}
            />
          </span>
        </label>
      </div>

      {tooMany && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          Only {onHand} on the {poolInfo.label} shelf — that&apos;s all that will move.
        </div>
      )}

      {/* Spell the arithmetic out — the price is per unit, and this proves it. */}
      {total !== null && (
        <div className="rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-sm text-sky-900">
          {qty} × {money2(Number(price))} each ={" "}
          <span className="font-semibold">{money2(total)}</span> total
        </div>
      )}
      <label className="flex flex-col gap-1">
        <span className="text-xs font-medium text-slate-500">Date of the move</span>
        <input
          type="date"
          name="moved_on"
          defaultValue={todayKey()}
          max={todayKey()}
          className={inputCls}
        />
      </label>
      <p className="text-xs text-slate-400">
        The price is <span className="font-semibold text-slate-500">per unit</span>. Working stock
        fills in from the catalog; a broken machine is priced by hand, since it isn&apos;t worth
        retail. Backdate the move to log a purchase that already happened.
      </p>

      <div>
        <button className={btnCls} disabled={available.length === 0}>
          {pool === "stock" ? "Move units" : "Sell these units"}
        </button>
      </div>
    </form>
  );
}

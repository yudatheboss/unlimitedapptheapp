"use client";

import { useState } from "react";
import { bulkMoveAction } from "./actions";
import { inputCls, btnCls } from "@/components/ui";
import { todayKey, money2 } from "@/lib/format";

interface Client {
  id: number;
  name: string;
}
interface ModelOption {
  model_number: string;
  item_name: string | null;
  avg_price: number;
  cleaned: number;
}

/**
 * Bulk move Cleaned → Client. Picking a model pre-fills the sale price with
 * that model's catalog average — but it stays editable, so each client can be
 * sold at a different price.
 */
export default function ClientMoveForm({
  clients,
  models,
}: {
  clients: Client[];
  models: ModelOption[];
}) {
  const [price, setPrice] = useState("");
  const [qty, setQty] = useState("");

  const n = Number(qty);
  const p = Number(price);
  const total =
    qty !== "" && price !== "" && Number.isFinite(n) && Number.isFinite(p) && n > 0 ? n * p : null;

  return (
    <form action={bulkMoveAction} className="flex flex-col gap-3">
      <select name="client_id" required className={inputCls} defaultValue="">
        <option value="" disabled>Client…</option>
        {clients.map((c) => (
          <option key={c.id} value={c.id}>{c.name}</option>
        ))}
      </select>

      <select
        name="model"
        required
        className={inputCls}
        defaultValue=""
        onChange={(e) => {
          const m = models.find((x) => x.model_number === e.target.value);
          if (m) setPrice(m.avg_price > 0 ? String(m.avg_price) : "");
        }}
      >
        <option value="" disabled>Model (cleaned available)…</option>
        {models.map((m) => (
          <option key={m.model_number} value={m.model_number}>
            {m.item_name ?? m.model_number} — {m.cleaned} cleaned
          </option>
        ))}
      </select>

      <div className="flex gap-3">
        <label className="flex flex-1 flex-col gap-1">
          <span className="text-xs font-medium text-slate-500">How many units</span>
          <input
            name="quantity"
            type="number"
            min="1"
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
        The price is <span className="font-semibold text-slate-500">per unit</span>. It fills in
        from the catalog when you pick a model — change it for this client. Backdate the move to
        log a purchase that already happened.
      </p>

      <div>
        <button className={btnCls}>Move units</button>
      </div>
    </form>
  );
}

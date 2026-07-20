"use client";

import { useState } from "react";
import { bulkMoveAction } from "./actions";
import { inputCls, btnCls } from "@/components/ui";
import { todayKey } from "@/lib/format";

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
        <input
          name="quantity"
          type="number"
          min="1"
          placeholder="Quantity"
          required
          className={inputCls}
        />
        <div className="relative flex-1">
          <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-slate-400">$</span>
          <input
            name="sale_price"
            type="number"
            step="0.01"
            min="0"
            value={price}
            onChange={(e) => setPrice(e.target.value)}
            placeholder="Sale price / unit"
            className={`${inputCls} pl-6`}
          />
        </div>
      </div>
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
        Price fills in from the catalog average when you pick a model — change it for this client.
        Backdate the move to log a purchase that already happened.
      </p>

      <div>
        <button className={btnCls}>Move units</button>
      </div>
    </form>
  );
}

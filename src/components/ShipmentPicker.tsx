"use client";

import { useState } from "react";
import { inputCls } from "@/components/ui";

/**
 * Optional grouping on the New-batch form: leave it "None", pick an existing
 * shipment, or type a new one. The text box only appears for "New", so a normal
 * batch submits nothing extra and the current flow is unchanged.
 */
export default function ShipmentPicker({
  shipments,
}: {
  shipments: { id: number; name: string }[];
}) {
  const [val, setVal] = useState("");

  return (
    <label className="flex flex-col gap-1">
      <span className="text-xs font-medium text-slate-500">Shipment (optional)</span>
      <select
        name="shipment_id"
        value={val}
        onChange={(e) => setVal(e.target.value)}
        className={inputCls}
      >
        <option value="">— None —</option>
        {shipments.map((s) => (
          <option key={s.id} value={s.id}>{s.name}</option>
        ))}
        <option value="new">＋ New shipment…</option>
      </select>
      {val === "new" && (
        <input
          name="new_shipment"
          placeholder='New shipment name (e.g. "Shipment 1")'
          className={inputCls}
          autoFocus
        />
      )}
      <span className="text-xs text-slate-400">
        Group several batches under one shipment to track the whole shipment together.
      </span>
    </label>
  );
}

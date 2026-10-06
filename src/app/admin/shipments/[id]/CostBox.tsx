"use client";

import { useState } from "react";
import { signInvoiceUploadAction, saveShipmentCostAction } from "./actions";
import { inputCls } from "@/components/ui";

/**
 * One cost line on a truck, with its paperwork: the load, the freight, the duty.
 *
 * It was a single price boxed into the corner of the headline. Owner, 6 Oct
 * 2026: *"the whole what it cost bullshit on the side of the truck doesn't make
 * any sense... there was an option before to add shipping."* So it is a line
 * with a name again, as many as the truck needs, in its own section.
 *
 * **The files never touch the server.** Vercel caps a serverless request body
 * at 4.5MB and a phone photo of an invoice is routinely 3 to 8MB, so the browser
 * asks for a one-shot signed URL per file, uploads straight to storage, and the
 * server receives only the resulting paths.
 */
export function CostBox({ shipmentId, truckName }: { shipmentId: number; truckName: string }) {
  const [description, setDescription] = useState("");
  const [amount, setAmount] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    setError(null);
    const value = Number(amount.replace(/[$,\s]/g, ""));
    if (!Number.isFinite(value) || value <= 0) return setError("Enter an amount.");

    try {
      const uploaded: { path: string; name: string; type: string; size: number }[] = [];
      for (let i = 0; i < files.length; i++) {
        const f = files[i];
        setBusy(`Uploading ${i + 1} of ${files.length}…`);
        const signed = await signInvoiceUploadAction(f.name);
        if ("error" in signed) throw new Error(signed.error);
        const put = await fetch(signed.url, {
          method: "PUT",
          headers: { "Content-Type": f.type || "application/octet-stream" },
          body: f,
        });
        if (!put.ok) throw new Error(`Page ${i + 1} would not upload.`);
        uploaded.push({ path: signed.path, name: f.name, type: f.type, size: f.size });
      }
      setBusy("Saving…");
      const res = await saveShipmentCostAction(shipmentId, value, uploaded, truckName, description);
      if (res && "error" in res) throw new Error(res.error);
      window.location.reload();
    } catch (e) {
      setBusy(null);
      setError(e instanceof Error ? e.message : "That did not save.");
    }
  }

  return (
    <div className="grid grid-cols-1 items-end gap-3 sm:grid-cols-[2fr_1fr_auto]">
      <label className="flex flex-col gap-1">
        <span className="text-xs font-medium text-slate-500">What was it for?</span>
        <input
          id="cost-description"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="The load, shipping, duty"
          className={inputCls}
        />
      </label>
      <label className="flex flex-col gap-1">
        <span className="text-xs font-medium text-slate-500">Amount</span>
        <input
          id="cost-amount"
          inputMode="decimal" value={amount}
          onChange={(e) => setAmount(e.target.value)}
          placeholder="$"
          className={`${inputCls} text-right tabular-nums`}
        />
      </label>
      <button
        type="button" onClick={save} disabled={Boolean(busy)}
        className="press rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-700 disabled:opacity-60"
      >
        {busy ?? "Add cost"}
      </button>
      <label className="flex flex-col gap-1 sm:col-span-3">
        <span className="text-xs font-medium text-slate-500">Invoice or bill of lading, PDF or photo</span>
        <input
          id="cost-files"
          type="file" multiple accept="application/pdf,image/jpeg,image/png,image/heic"
          onChange={(e) => setFiles(Array.from(e.target.files ?? []))}
          className="text-sm file:mr-3 file:rounded-lg file:border-0 file:bg-slate-100 file:px-3 file:py-1.5 file:text-sm file:font-semibold file:text-slate-700 hover:file:bg-slate-200"
        />
        {files.length > 0 && (
          <span className="text-xs text-slate-500">
            {files.length} page{files.length === 1 ? "" : "s"} ready
          </span>
        )}
      </label>
      {error && <span className="text-sm font-semibold text-red-600 sm:col-span-3">{error}</span>}
    </div>
  );
}

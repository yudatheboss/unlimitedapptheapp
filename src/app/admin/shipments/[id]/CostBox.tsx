"use client";

import { useState } from "react";
import { signInvoiceUploadAction, saveShipmentCostAction } from "./actions";

/**
 * What the truck cost, with its paperwork.
 *
 * **The files never touch the server.** They used to be posted through a server
 * action, which cannot work for invoices: Vercel caps a serverless request body
 * at 4.5MB, that ceiling is the platform's rather than the framework's, and a
 * phone photo of an invoice is routinely 3–8MB. Two pages were over the limit
 * before any of our code ran, which is why saving "just crashed" with no message
 * — the request never arrived.
 *
 * Now the browser asks the server for a one-shot signed URL per file, uploads
 * straight to Supabase, and sends the server only the resulting paths. The
 * server handles a few short strings whatever the invoice weighs.
 */
export function CostBox({ shipmentId, truckName }: { shipmentId: number; truckName: string }) {
  const [amount, setAmount] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    setError(null);
    const value = Number(amount);
    if (!Number.isFinite(value) || value <= 0) return setError("Enter what the truck cost.");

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
      const res = await saveShipmentCostAction(shipmentId, value, uploaded, truckName);
      if (res && "error" in res) throw new Error(res.error);
      // The action revalidates; a reload shows the settled box.
      window.location.reload();
    } catch (e) {
      setBusy(null);
      setError(e instanceof Error ? e.message : "That did not save.");
    }
  }

  return (
    <div className="mt-1 flex flex-col gap-1.5">
      <input
        type="number" step="0.01" min="0.01" value={amount}
        onChange={(e) => setAmount(e.target.value)}
        placeholder="$"
        className="w-full rounded-lg border border-ink-edge bg-ink px-2 py-1.5 text-right text-sm tabular-nums text-white focus:border-sky-400 focus:outline-none"
      />
      <input
        type="file" multiple accept="application/pdf,image/jpeg,image/png,image/heic"
        onChange={(e) => setFiles(Array.from(e.target.files ?? []))}
        className="text-[10px] text-slate-400 file:mr-2 file:rounded file:border-0 file:bg-slate-700 file:px-2 file:py-1 file:text-[10px] file:text-slate-200"
      />
      {files.length > 0 && (
        <span className="text-[10px] text-slate-400">
          {files.length} page{files.length === 1 ? "" : "s"} ready
        </span>
      )}
      <button
        type="button" onClick={save} disabled={Boolean(busy)}
        className="press rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-sky-500 disabled:opacity-60"
      >
        {busy ?? "Save"}
      </button>
      {error && <span className="text-[10px] font-semibold text-red-300">{error}</span>}
    </div>
  );
}

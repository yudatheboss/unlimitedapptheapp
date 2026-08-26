"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { money2, todayKey } from "@/lib/format";
import { btnCls, inputCls } from "@/components/ui";
import { allocateFifo } from "@/lib/consignment-match";
import { createWireAction, owedAction, signConsignmentUploadAction } from "./actions";

async function uploadFile(file: File | null) {
  if (!file) return null;
  const signed = await signConsignmentUploadAction(file.name);
  if ("error" in signed) throw new Error(signed.error);
  const put = await fetch(signed.url, {
    method: "PUT",
    headers: { "Content-Type": file.type || "application/octet-stream" },
    body: file,
  });
  if (!put.ok) throw new Error("The file would not upload.");
  return { path: signed.path, name: file.name, type: file.type, size: file.size };
}

export function WireForm({
  sellers,
  defaultSellerId,
  canUpload,
}: {
  sellers: { id: number; name: string }[];
  defaultSellerId: number | null;
  canUpload: boolean;
}) {
  const router = useRouter();
  const [sellerId, setSellerId] = useState(String(defaultSellerId ?? sellers[0]?.id ?? ""));
  const [amount, setAmount] = useState("");
  const [wiredOn, setWiredOn] = useState(todayKey());
  const [file, setFile] = useState<File | null>(null);
  const [owed, setOwed] = useState<{ placement_id: number; placed_on: string; owed: number }[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let gone = false;
    if (!sellerId) return;
    owedAction(Number(sellerId)).then((rows) => {
      if (!gone) setOwed(rows);
    });
    return () => {
      gone = true;
    };
  }, [sellerId]);

  const n = Number(amount);
  const plan = Number.isFinite(n) && n > 0 ? allocateFifo(n, owed) : [];
  const allocated = plan.reduce((a, p) => a + p.amount, 0);
  const leftover = Number.isFinite(n) && n > 0 ? Math.max(0, n - allocated) : 0;

  async function save() {
    setError(null);
    if (!sellerId || !Number.isFinite(n) || n <= 0) {
      return setError("A seller and a positive amount are required.");
    }
    try {
      setBusy("Saving…");
      let uploaded = null;
      if (file && canUpload) {
        setBusy("Uploading…");
        uploaded = await uploadFile(file);
      }
      setBusy("Saving…");
      const res = await createWireAction({
        sellerId: Number(sellerId),
        amount: n,
        wiredOn,
        note: null,
        file: uploaded,
      });
      if ("error" in res) throw new Error(res.error);
      router.push("/admin/consignment");
    } catch (e) {
      setBusy(null);
      setError(e instanceof Error ? e.message : "The wire was not saved.");
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="flex flex-col gap-1">
          <span className="text-xs font-medium text-slate-500">From seller</span>
          <select value={sellerId} onChange={(e) => setSellerId(e.target.value)} className={inputCls}>
            {sellers.length === 0 && <option value="">Add a client first</option>}
            {sellers.map((s) => (
              <option key={s.id} value={s.id}>{s.name}</option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-xs font-medium text-slate-500">Amount</span>
          <input type="number" min="0.01" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} className={inputCls} />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-xs font-medium text-slate-500">Date</span>
          <input type="date" value={wiredOn} onChange={(e) => setWiredOn(e.target.value)} className={inputCls} />
        </label>
      </div>
      <label className="flex flex-col gap-1">
        <span className="text-xs font-medium text-slate-500">Proof</span>
        <input
          type="file"
          accept="application/pdf,image/jpeg,image/png,image/heic"
          onChange={(e) => setFile(e.target.files?.[0] ?? null)}
          className="text-sm file:mr-3 file:rounded-lg file:border-0 file:bg-slate-100 file:px-3 file:py-1.5 file:text-sm file:font-semibold file:text-slate-700"
        />
      </label>
      {plan.length > 0 && (
        <p className="text-sm text-slate-600">
          Allocates {money2(allocated)} onto {plan.length} placement{plan.length === 1 ? "" : "s"}
          {leftover > 0 ? `. ${money2(leftover)} left unallocated.` : "."}
        </p>
      )}
      {Number.isFinite(n) && n > 0 && owed.length === 0 && (
        <p className="text-sm text-slate-600">Nothing owed on sold yet. The whole amount stays unallocated.</p>
      )}
      <div className="flex items-center gap-3">
        <button type="button" className={btnCls} disabled={Boolean(busy)} onClick={save}>
          {busy ?? "Record wire"}
        </button>
        {error && <span className="text-sm font-semibold text-red-600">{error}</span>}
      </div>
    </div>
  );
}

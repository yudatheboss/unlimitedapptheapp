"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { money2, todayKey } from "@/lib/format";
import { btnCls, inputCls } from "@/components/ui";
import { allocateFifo } from "@/lib/consignment-match";
import { METHOD_LABEL, WIRE_METHODS } from "@/lib/wire-method";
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
  accounts,
  defaultSellerId,
  canUpload,
}: {
  sellers: { id: number; name: string }[];
  /* Where the money landed. Asked for here so a new payment starts able to
     produce a receipt, rather than being filled in afterwards the way the first
     thirteen had to be. */
  accounts: { id: number; label: string }[];
  defaultSellerId: number | null;
  canUpload: boolean;
}) {
  const router = useRouter();
  const [sellerId, setSellerId] = useState(String(defaultSellerId ?? sellers[0]?.id ?? ""));
  const [amount, setAmount] = useState("");
  const [wiredOn, setWiredOn] = useState(todayKey());
  const [confirmationNo, setConfirmationNo] = useState("");
  const [memo, setMemo] = useState("");
  const [method, setMethod] = useState("");
  const [depositAccountId, setDepositAccountId] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [owed, setOwed] = useState<
    { report_id: number; reported_on: string; period_start: string | null; period_end: string | null; owed: number }[]
  >([]);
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
        note: memo.trim() || null,
        confirmationNo: confirmationNo.trim() || null,
        method: method || null,
        depositAccountId: depositAccountId ? Number(depositAccountId) : null,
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
          <span className="text-xs font-medium text-slate-500">Amount received</span>
          <input type="number" min="0.01" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} className={`${inputCls} tabular-nums`} />
          <span className="text-[11px] text-slate-400">What arrived. Their send fee is not our money.</span>
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-xs font-medium text-slate-500">Date</span>
          <input type="date" value={wiredOn} onChange={(e) => setWiredOn(e.target.value)} className={inputCls} />
        </label>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="flex flex-col gap-1">
          <span className="text-xs font-medium text-slate-500">How it arrived</span>
          <select value={method} onChange={(e) => setMethod(e.target.value)} className={inputCls}>
            <option value="">Not recorded</option>
            {WIRE_METHODS.map((m) => (
              <option key={m} value={m}>{METHOD_LABEL[m]}</option>
            ))}
          </select>
          <span className="text-[11px] text-slate-400">
            The receipt names the method only when this says one.
          </span>
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-xs font-medium text-slate-500">Where it went</span>
          <select
            value={depositAccountId}
            onChange={(e) => setDepositAccountId(e.target.value)}
            className={inputCls}
          >
            <option value="">Not recorded</option>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>{a.label}</option>
            ))}
          </select>
          <span className="text-[11px] text-slate-400">
            The account it landed in, or who holds the cash. Blank means no receipt.
          </span>
        </label>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="flex flex-col gap-1">
          <span className="text-xs font-medium text-slate-500">Confirmation #</span>
          <input value={confirmationNo} onChange={(e) => setConfirmationNo(e.target.value)} placeholder="off the receipt" className={inputCls} />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-xs font-medium text-slate-500">Memo</span>
          <input value={memo} onChange={(e) => setMemo(e.target.value)} placeholder="e.g. payment sales july 06 to 10" className={inputCls} />
          <span className="text-[11px] text-slate-400">Their memo is a date range. Kept as written.</span>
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
        <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-700">
          <p className="font-semibold">
            Pays {plan.length} settlement{plan.length === 1 ? "" : "s"}
            {leftover > 0.009 ? `. ${money2(leftover)} stays unallocated.` : "."}
          </p>
          <ul className="mt-1 space-y-0.5 text-xs">
            {plan.map((p) => {
              const r = owed.find((o) => o.report_id === p.reportId);
              const period = r?.period_start
                ? `${r.period_start}${r.period_end ? ` to ${r.period_end}` : ""}`
                : r?.reported_on;
              return (
                <li key={p.reportId}>
                  {period} · {money2(p.amount)}
                  {r && p.amount >= r.owed - 0.009 ? " · settled in full" : ""}
                </li>
              );
            })}
          </ul>
        </div>
      )}
      {Number.isFinite(n) && n > 0 && owed.length === 0 && (
        <p className="text-sm text-slate-600">
          No settlement is owed yet. The whole amount stays unallocated until one is confirmed.
        </p>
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

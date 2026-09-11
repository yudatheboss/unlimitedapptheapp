"use client";

import { useState } from "react";
import { EXPENSE_CATEGORIES } from "@/lib/types";
import { todayKey } from "@/lib/format";
import { inputCls, btnCls } from "@/components/ui";
import { signExpenseUploadAction, saveExpenseAction } from "./actions";

/**
 * An expense and its paperwork, with the files going straight to storage.
 *
 * They used to be posted through a server action, which cannot work: Vercel caps
 * a serverless request body at 4.5MB — the platform's ceiling, not the
 * framework's — and a scanned invoice is routinely larger. The page died with a
 * 413 and no message, because the request never reached any of our code.
 *
 * The same fix as the truck's invoice: the browser asks for a one-shot signed
 * URL per page, uploads to Supabase itself, and sends the server only the paths.
 * The request stays a few hundred bytes whatever the invoice weighs.
 */
export function ExpenseFiler() {
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function save(form: HTMLFormElement) {
    setError(null);
    const fd = new FormData(form);
    const description = String(fd.get("description") ?? "").trim();
    const amount = Number(fd.get("amount"));
    const date = String(fd.get("date") ?? "");
    const category = String(fd.get("category") ?? "Other");
    if (!description || !Number.isFinite(amount) || amount <= 0 || !date) {
      return setError("A description, a positive amount and a date are required.");
    }
    try {
      const pages: { path: string; name: string; type: string; size: number }[] = [];
      for (let i = 0; i < files.length; i++) {
        const f = files[i];
        setBusy(`Uploading ${i + 1} of ${files.length}…`);
        const signed = await signExpenseUploadAction(f.name);
        if ("error" in signed) throw new Error(signed.error);
        const put = await fetch(signed.url, {
          method: "PUT",
          headers: { "Content-Type": f.type || "application/octet-stream" },
          body: f,
        });
        if (!put.ok) throw new Error(`Page ${i + 1} would not upload.`);
        pages.push({ path: signed.path, name: f.name, type: f.type, size: f.size });
      }
      setBusy("Saving…");
      const res = await saveExpenseAction({ description, amount, date, category }, pages);
      if (res && "error" in res) throw new Error(res.error);
      window.location.reload();
    } catch (e) {
      setBusy(null);
      setError(e instanceof Error ? e.message : "That did not save.");
    }
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!busy) save(e.currentTarget);
      }}
      className="mb-4 grid grid-cols-1 items-end gap-3 sm:grid-cols-2 lg:grid-cols-[2fr_1fr_1fr_1fr_auto]"
    >
      <label className="flex flex-col gap-1">
        <span className="text-xs font-medium text-slate-500">Description</span>
        <input name="description" placeholder="What was it for?" required className={inputCls} />
      </label>
      <label className="flex flex-col gap-1">
        <span className="text-xs font-medium text-slate-500">Category</span>
        <select name="category" className={inputCls} defaultValue="Other">
          {EXPENSE_CATEGORIES.map((c) => (
            <option key={c} value={c}>{c}</option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1">
        <span className="text-xs font-medium text-slate-500">Amount</span>
        <input name="amount" type="number" step="0.01" min="0.01" placeholder="$" required className={inputCls} />
      </label>
      <label className="flex flex-col gap-1">
        <span className="text-xs font-medium text-slate-500">Date</span>
        <input name="date" type="date" defaultValue={todayKey()} required className={inputCls} />
      </label>
      <button className={`${btnCls} press`} disabled={Boolean(busy)}>{busy ?? "Add"}</button>
      <label className="flex flex-col gap-1 sm:col-span-2 lg:col-span-5">
        <span className="text-xs font-medium text-slate-500">
          Invoice or receipt <span className="font-normal text-slate-400">— optional, several pages allowed</span>
        </span>
        <input
          type="file"
          multiple
          accept="application/pdf,image/jpeg,image/png,image/heic"
          onChange={(e) => setFiles(Array.from(e.target.files ?? []))}
          className="text-sm text-slate-600 file:mr-3 file:rounded-lg file:border-0 file:bg-slate-200/70 file:px-3 file:py-1.5 file:text-sm file:font-semibold file:text-slate-700 hover:file:bg-slate-300/70"
        />
        {files.length > 0 && (
          <span className="text-[11px] text-slate-400">{files.length} page{files.length === 1 ? "" : "s"} ready</span>
        )}
        {error && <span className="text-xs font-semibold text-red-600">{error}</span>}
      </label>
    </form>
  );
}

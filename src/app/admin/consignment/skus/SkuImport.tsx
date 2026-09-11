"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import * as XLSX from "@e965/xlsx";
import { btnCls, btnSecondary, tdCls, thCls } from "@/components/ui";
import { importSkusAction, type ImportRow } from "./actions";

/**
 * Bring the owner's model list in from the spreadsheet he already keeps.
 *
 * The list is his, not ours. Retyping 47 rows into a form is how a list gets
 * one letter different from the one he works off, so the file itself is the
 * input and the preview is there to be checked before anything is written.
 *
 * Headers are found rather than demanded. Every export of this list has come
 * out with different column names, and refusing a file over a header is a
 * refusal nobody can act on.
 */
const findKey = (keys: string[], ...needles: string[]) =>
  keys.find((k) => needles.some((n) => k.toLowerCase().replace(/[^a-z]/g, "").includes(n)));

function parse(buf: ArrayBuffer): { rows: ImportRow[]; problem: string | null } {
  const wb = XLSX.read(buf, { type: "array", cellFormula: false });
  const sheet = wb.Sheets[wb.SheetNames[0]];
  if (!sheet) return { rows: [], problem: "That file has no sheet in it." };
  const raw = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: "" });
  if (!raw.length) return { rows: [], problem: "That file has no data rows." };
  const keys = Object.keys(raw[0]);
  const skuKey = findKey(keys, "sku", "code", "modelnumber", "model");
  const productKey = findKey(keys, "product", "name", "item", "description", "model");
  const catKey = findKey(keys, "category", "group", "type", "family");
  const noteKey = findKey(keys, "note", "comment", "remark");
  const rows: ImportRow[] = [];
  for (const r of raw) {
    const sku = String((skuKey && r[skuKey]) ?? "").trim();
    const product = String((productKey && r[productKey]) ?? "").trim();
    if (!sku && !product) continue;
    rows.push({
      sku: sku || product,
      product: product || sku,
      category: String((catKey && r[catKey]) ?? "").trim(),
      notes: String((noteKey && r[noteKey]) ?? "").trim(),
    });
  }
  if (!rows.length) {
    return { rows: [], problem: `No rows with a code or a product name. Headers: ${keys.join(", ")}` };
  }
  return { rows, problem: null };
}

export function SkuImport() {
  const router = useRouter();
  const [rows, setRows] = useState<ImportRow[] | null>(null);
  const [fileName, setFileName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onPick(file: File) {
    setError(null);
    setDone(null);
    setFileName(file.name);
    try {
      const { rows: parsed, problem } = parse(await file.arrayBuffer());
      if (problem) {
        setRows(null);
        setError(problem);
        return;
      }
      setRows(parsed);
    } catch {
      setRows(null);
      setError("That file could not be read. A CSV or an Excel sheet works.");
    }
  }

  async function save() {
    if (!rows?.length) return;
    setBusy(true);
    setError(null);
    const res = await importSkusAction(rows);
    setBusy(false);
    if ("error" in res) {
      setError(res.error);
      return;
    }
    setRows(null);
    setFileName("");
    setDone(
      `${res.added} added, ${res.updated} updated${res.skipped ? `, ${res.skipped} skipped` : ""}.`
    );
    router.refresh();
  }

  return (
    <div className="flex flex-col gap-3">
      <p className="text-xs text-slate-500">
        A CSV or Excel sheet with a code column and a product column. A code that is already on the
        list has its product and category updated. Nothing is ever retired or deleted by an import.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <label className={`${btnSecondary} cursor-pointer`}>
          Choose a file
          <input
            type="file"
            accept=".csv,.xlsx,.xls,text/csv"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void onPick(f);
              e.target.value = "";
            }}
          />
        </label>
        {fileName && <span className="min-w-0 truncate text-xs text-slate-500">{fileName}</span>}
      </div>

      {error && (
        <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm font-medium text-rose-700">
          {error}
        </div>
      )}
      {done && (
        <div role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm font-medium text-emerald-700">
          {done}
        </div>
      )}

      {rows && (
        <>
          <div className="text-xs font-semibold text-slate-600">
            {rows.length} row{rows.length === 1 ? "" : "s"} read. Check them before saving.
          </div>
          {/* Its own scrolling box so a long list never grows the page. */}
          <div className="max-h-72 overflow-auto rounded-lg border border-pane-edge bg-white">
            <table className="w-full">
              <thead className="sticky top-0 bg-app">
                <tr>
                  <th className={thCls}>Code</th>
                  <th className={thCls}>Product</th>
                  <th className={thCls}>Category</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={i} className="border-t border-slate-100">
                    <td className={`${tdCls} font-mono text-xs`}>{r.sku}</td>
                    <td className={tdCls}>{r.product}</td>
                    <td className={`${tdCls} text-xs text-slate-500`}>{r.category || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex gap-2">
            <button type="button" className={btnCls} disabled={busy} onClick={() => void save()}>
              {busy ? "Saving…" : `Save ${rows.length} rows`}
            </button>
            <button
              type="button"
              className={btnSecondary}
              disabled={busy}
              onClick={() => {
                setRows(null);
                setFileName("");
              }}
            >
              Cancel
            </button>
          </div>
        </>
      )}
    </div>
  );
}

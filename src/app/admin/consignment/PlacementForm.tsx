"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import * as XLSX from "@e965/xlsx";
import { todayKey } from "@/lib/format";
import { btnCls, btnSecondary, inputCls, tdCls, thCls } from "@/components/ui";
import {
  bulkMoveLinesAction,
  createPlacementAction,
  signConsignmentUploadAction,
} from "./actions";

type Line = { sku: string; name: string; qty: string; cost: string };

const empty = (): Line => ({ sku: "", name: "", qty: "", cost: "" });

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

function parseManifest(buf: ArrayBuffer): { lines: Line[]; problem: string | null } {
  const wb = XLSX.read(buf, { type: "array", cellFormula: false });
  const raw = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets[wb.SheetNames[0]], { defval: "" });
  if (!raw.length) return { lines: [], problem: "The file has no data rows." };
  const keys = Object.keys(raw[0]);
  const findKey = (...needles: string[]) =>
    keys.find((k) => needles.some((n) => k.toLowerCase().replace(/[^a-z]/g, "").includes(n)));
  const skuKey = findKey("sku", "model");
  const nameKey = findKey("itemname", "name", "item", "product", "description");
  const qtyKey = findKey("qty", "quantity", "placed", "count", "units");
  const costKey = findKey("cost", "unitcost");
  const lines: Line[] = [];
  for (const r of raw) {
    const sku = String((skuKey && r[skuKey]) ?? "").trim();
    const name = String((nameKey && r[nameKey]) ?? "").trim() || sku;
    const qty = Number(String((qtyKey && r[qtyKey]) ?? "").replace(/[, ]/g, ""));
    if (!name || !Number.isFinite(qty) || qty <= 0) continue;
    const costRaw = costKey ? String(r[costKey]).replace(/[$,\s]/g, "") : "";
    lines.push({ sku, name, qty: String(qty), cost: costRaw });
  }
  if (!lines.length) return { lines: [], problem: `No quantity lines found. Headers: ${keys.join(", ")}` };
  return { lines, problem: null };
}

export function PlacementForm({
  sellers,
  providers,
  existingMoves,
  defaultProviderId,
  canUpload,
}: {
  sellers: { id: number; name: string }[];
  providers: { id: number; name: string; is_us: number }[];
  existingMoves: { buyer_id: number; buyer_name: string; performed_at: string; qty: number; models: number }[];
  defaultProviderId: number | null;
  canUpload: boolean;
}) {
  const router = useRouter();
  const us = providers.find((p) => p.is_us);
  const [providerId, setProviderId] = useState(String(defaultProviderId ?? us?.id ?? providers[0]?.id ?? ""));
  const [sellerId, setSellerId] = useState(String(sellers[0]?.id ?? ""));
  const [placedOn, setPlacedOn] = useState(todayKey());
  const [freight, setFreight] = useState("");
  const [sellerSplit, setSellerSplit] = useState("50");
  const [providerSplit, setProviderSplit] = useState("0");
  const [link, setLink] = useState("");
  const [lines, setLines] = useState<Line[]>([empty()]);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const provider = providers.find((p) => String(p.id) === providerId);
  const brokered = provider && !provider.is_us;

  function setLine(i: number, patch: Partial<Line>) {
    setLines((rows) => rows.map((r, n) => (n === i ? { ...r, ...patch } : r)));
  }

  async function onLink(value: string) {
    setLink(value);
    if (!value) return;
    const [buyerId, performedAt] = value.split("|");
    setBusy("Loading…");
    try {
      const rows = await bulkMoveLinesAction(Number(buyerId), performedAt);
      if (rows.length) {
        setSellerId(buyerId);
        setLines(rows.map((r) => ({ sku: r.sku, name: r.name, qty: String(r.qty), cost: "" })));
      }
    } finally {
      setBusy(null);
    }
  }

  async function onSheet(f: File) {
    setFile(f);
    if (!/\.(xlsx|xls|csv)$/i.test(f.name)) return;
    setBusy("Reading…");
    try {
      const res = parseManifest(await f.arrayBuffer());
      if (res.problem) setError(res.problem);
      else {
        setError(null);
        setLines(res.lines);
      }
    } catch {
      setError("That file could not be read. Enter the lines below.");
    } finally {
      setBusy(null);
    }
  }

  async function save() {
    setError(null);
    const draft = lines
      .map((l) => ({
        sku: l.sku.trim(),
        name: l.name.trim() || l.sku.trim(),
        qty: Number(l.qty),
        cost: l.cost.trim() ? Number(l.cost) : null,
      }))
      .filter((l) => l.name && Number.isFinite(l.qty) && l.qty > 0);
    if (!sellerId || !providerId || !draft.length) {
      return setError("A seller, a provider and at least one line are required.");
    }
    try {
      setBusy("Saving…");
      let uploaded = null;
      if (file && canUpload) {
        setBusy("Uploading…");
        uploaded = await uploadFile(file);
      }
      setBusy("Saving…");
      const [buyerId, performedAt] = link ? link.split("|") : [null, null];
      const res = await createPlacementAction({
        sellerId: Number(sellerId),
        providerId: Number(providerId),
        placedOn,
        freight: freight ? Number(freight) : null,
        bulkMoveBuyerId: buyerId ? Number(buyerId) : null,
        bulkMoveAt: performedAt ?? null,
        sellerSplitPct: Number(sellerSplit),
        providerOfRemainderPct: brokered ? Number(providerSplit || "50") : 0,
        note: null,
        lines: draft,
        file: uploaded,
      });
      if ("error" in res) throw new Error(res.error);
      router.push(`/admin/consignment/placements/${res.id}`);
    } catch (e) {
      setBusy(null);
      setError(e instanceof Error ? e.message : "The placement was not saved.");
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label className="flex flex-col gap-1">
          <span className="text-xs font-medium text-slate-500">Seller</span>
          <select value={sellerId} onChange={(e) => setSellerId(e.target.value)} className={inputCls}>
            {sellers.length === 0 && <option value="">Add a client first</option>}
            {sellers.map((s) => (
              <option key={s.id} value={s.id}>{s.name}</option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-xs font-medium text-slate-500">Provider</span>
          <select
            value={providerId}
            onChange={(e) => {
              setProviderId(e.target.value);
              const next = providers.find((p) => String(p.id) === e.target.value);
              setProviderSplit(next && !next.is_us ? "50" : "0");
            }}
            className={inputCls}
          >
            {providers.map((p) => (
              <option key={p.id} value={p.id}>{p.name}{p.is_us ? " (us)" : ""}</option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-xs font-medium text-slate-500">Date</span>
          <input type="date" value={placedOn} onChange={(e) => setPlacedOn(e.target.value)} className={inputCls} />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-xs font-medium text-slate-500">Freight</span>
          <input type="number" min="0" step="0.01" value={freight} onChange={(e) => setFreight(e.target.value)} placeholder="optional" className={inputCls} />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-xs font-medium text-slate-500">Seller split %</span>
          <input type="number" min="0" max="100" step="1" value={sellerSplit} onChange={(e) => setSellerSplit(e.target.value)} className={inputCls} />
        </label>
        {brokered && (
          <label className="flex flex-col gap-1">
            <span className="text-xs font-medium text-slate-500">Provider share of our remainder %</span>
            <input type="number" min="0" max="100" step="1" value={providerSplit} onChange={(e) => setProviderSplit(e.target.value)} className={inputCls} />
          </label>
        )}
        {existingMoves.length > 0 && (
          <label className="flex flex-col gap-1 sm:col-span-2">
            <span className="text-xs font-medium text-slate-500">Link a Clients consignment</span>
            <select value={link} onChange={(e) => onLink(e.target.value)} className={inputCls}>
              <option value="">None. Type the lines.</option>
              {existingMoves.map((m) => (
                <option key={`${m.buyer_id}|${m.performed_at}`} value={`${m.buyer_id}|${m.performed_at}`}>
                  {m.buyer_name} · {m.performed_at.slice(0, 10)} · {m.qty} units
                </option>
              ))}
            </select>
          </label>
        )}
      </div>

      <label className="flex flex-col gap-1">
        <span className="text-xs font-medium text-slate-500">Manifest PDF or sheet</span>
        <input
          type="file"
          accept=".pdf,.xlsx,.xls,.csv,application/pdf"
          onChange={(e) => {
            const f = e.target.files?.[0] ?? null;
            if (f) onSheet(f);
            else setFile(null);
          }}
          className="text-sm file:mr-3 file:rounded-lg file:border-0 file:bg-slate-100 file:px-3 file:py-1.5 file:text-sm file:font-semibold file:text-slate-700"
        />
      </label>

      <table className="w-full">
        <thead>
          <tr className="border-b border-slate-200">
            <th className={thCls}>SKU</th>
            <th className={thCls}>Name</th>
            <th className={thCls}>Qty</th>
            <th className={thCls}>Cost</th>
            <th className={thCls} />
          </tr>
        </thead>
        <tbody>
          {lines.map((l, i) => (
            <tr key={i} className="border-b border-slate-100">
              <td className={tdCls}>
                <input value={l.sku} onChange={(e) => setLine(i, { sku: e.target.value })} className={inputCls} />
              </td>
              <td className={tdCls}>
                <input value={l.name} onChange={(e) => setLine(i, { name: e.target.value })} className={inputCls} />
              </td>
              <td className={`${tdCls} w-24`}>
                <input type="number" min="1" value={l.qty} onChange={(e) => setLine(i, { qty: e.target.value })} className={inputCls} />
              </td>
              <td className={`${tdCls} w-28`}>
                <input type="number" min="0" step="0.01" value={l.cost} onChange={(e) => setLine(i, { cost: e.target.value })} className={inputCls} />
              </td>
              <td className={tdCls}>
                <button type="button" className="text-xs text-slate-400 hover:text-red-600" onClick={() => setLines((rows) => rows.filter((_, n) => n !== i))}>
                  Remove
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={btnSecondary} onClick={() => setLines((rows) => [...rows, empty()])}>
          Add line
        </button>
        <button type="button" className={btnCls} disabled={Boolean(busy)} onClick={save}>
          {busy ?? "Save placement"}
        </button>
        {error && <span className="text-sm font-semibold text-red-600">{error}</span>}
      </div>
    </div>
  );
}

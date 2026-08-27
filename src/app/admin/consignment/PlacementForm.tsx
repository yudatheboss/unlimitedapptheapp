"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import * as XLSX from "@e965/xlsx";
import { todayKey } from "@/lib/format";
import { btnCls, btnSecondary, inputCls, tdCls, thCls } from "@/components/ui";
import {
  bulkMoveLinesAction,
  createPlacementAction,
  recognizeSheetAction,
  signConsignmentUploadAction,
} from "./actions";

type Line = { sku: string; name: string; qty: string; cost: string };

type ClientsLot = {
  buyer_id: number;
  buyer_name: string;
  performed_at: string;
  qty: number;
  models: number;
  anchor_id: number;
  order_number: string | null;
  split_pct: number | null;
  doc_filename: string | null;
};

/**
 * Two ways a placement comes into being, kept apart on purpose.
 *
 * **From Clients** is the happy path for anything that came out of our own
 * warehouse. The lot already shipped through the Clients tab, so the machines
 * have already left, the quantities are already recorded and the Sale &
 * Profit-Share Agreement already exists. Importing reads all three. It never
 * re-keys a quantity and never moves stock again.
 *
 * **A manifest** is for the other two cases: lots that left before this
 * software existed, and goods somebody else owns. Those have no Clients order
 * behind them and must never be pushed through one, so they are typed or
 * uploaded here and nothing about them touches the warehouse.
 */
type Mode = "clients" | "manifest";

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
  sellers: { id: number; name: string; deals: number }[];
  providers: { id: number; name: string; is_us: number }[];
  existingMoves: ClientsLot[];
  defaultProviderId: number | null;
  canUpload: boolean;
}) {
  const router = useRouter();
  const us = providers.find((p) => p.is_us);
  const [mode, setMode] = useState<Mode>(existingMoves.length > 0 ? "clients" : "manifest");
  const [lot, setLot] = useState<ClientsLot | null>(null);
  const [providerId, setProviderId] = useState(String(defaultProviderId ?? us?.id ?? providers[0]?.id ?? ""));
  /* **Nobody is pre-selected.** This used to default to `sellers[0]`, which is
     the first client alphabetically — Dan Heisler, a bulk buyer who has never
     taken a consignment. A form that opens with the wrong answer already filled
     in is worse than one that opens empty: the wrong answer looks like a
     decision somebody made. Empty asks the question. */
  const [sellerId, setSellerId] = useState("");
  const [placedOn, setPlacedOn] = useState(todayKey());
  const [freight, setFreight] = useState("");
  const [sellerSplit, setSellerSplit] = useState("50");
  const [providerSplit, setProviderSplit] = useState("0");
  /* Both regimes are live. The older deals recover our base cost and take a
     platform fee before splitting; the newer ones split the net outright. */
  const [terms, setTerms] = useState<"straight" | "waterfall">("straight");
  const [platformFee, setPlatformFee] = useState("20");
  const [orderNumber, setOrderNumber] = useState("");
  const [lines, setLines] = useState<Line[]>([empty()]);
  const [file, setFile] = useState<File | null>(null);
  /* Offered in both modes. A brokered pickup produces a shipping invoice
     whether the lot came from Clients or from a manifest, and it is proof and
     a cost rather than something to reconcile. */
  const [shippingFile, setShippingFile] = useState<File | null>(null);
  const [recognized, setRecognized] = useState<{ buyer_id: number; performed_at: string; buyer_name: string; qty: number; order_number: string | null } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const provider = providers.find((p) => String(p.id) === providerId);
  const brokered = mode === "manifest" && provider && !provider.is_us;

  function setLine(i: number, patch: Partial<Line>) {
    setLines((rows) => rows.map((r, n) => (n === i ? { ...r, ...patch } : r)));
  }

  /** Pull a Clients order across: its lines, its date, its split, its sheet. */
  async function pickLot(value: string) {
    setError(null);
    const hit = existingMoves.find((m) => `${m.buyer_id}|${m.performed_at}` === value) ?? null;
    setLot(hit);
    if (!hit) return setLines([empty()]);
    setBusy("Reading the order…");
    try {
      const rows = await bulkMoveLinesAction(hit.buyer_id, hit.performed_at);
      setSellerId(String(hit.buyer_id));
      setPlacedOn(hit.performed_at.slice(0, 10));
      if (hit.split_pct != null) setSellerSplit(String(hit.split_pct));
      if (hit.order_number) setOrderNumber(hit.order_number);
      /* Anything the app generated is a straight split. The waterfall deals
         predate it and arrive as manifests. */
      setTerms("straight");
      setLines(rows.map((r) => ({ sku: r.sku, name: r.name, qty: String(r.qty), cost: "" })));
    } catch {
      setError("That order could not be read.");
    } finally {
      setBusy(null);
    }
  }

  async function onSheet(f: File) {
    setFile(f);
    setError(null);
    setRecognized(null);
    /* Our own agreement, uploaded rather than imported. The lot it describes is
       already in the database with exact quantities and the file itself, so the
       useful answer is which lot it is. */
    const known = await recognizeSheetAction(f.name).catch(() => null);
    if (known) {
      setRecognized(known);
      return;
    }
    if (!/\.(xlsx|xls|csv)$/i.test(f.name)) return;
    setBusy("Reading…");
    try {
      const res = parseManifest(await f.arrayBuffer());
      if (res.problem) setError(res.problem);
      else setLines(res.lines);
    } catch {
      setError("That file could not be read. Enter the lines below.");
    } finally {
      setBusy(null);
    }
  }

  /** Jump from a recognised upload into the import that should have been used. */
  function importRecognized() {
    if (!recognized) return;
    setMode("clients");
    setFile(null);
    setRecognized(null);
    pickLot(`${recognized.buyer_id}|${recognized.performed_at}`);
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
    if (mode === "clients" && !lot) return setError("Pick the Clients order to import.");
    if (!sellerId || !draft.length) {
      return setError("A seller and at least one line are required.");
    }
    try {
      setBusy("Saving…");
      /* An imported lot already has its sheet on the sale. Uploading a second
         copy would be two rows for one document, and they would disagree the
         day one is replaced. */
      let uploaded = null;
      if (mode === "manifest" && file && canUpload) {
        setBusy("Uploading…");
        uploaded = await uploadFile(file);
      }
      let shipping = null;
      if (shippingFile && canUpload) {
        setBusy("Uploading the shipping invoice…");
        shipping = await uploadFile(shippingFile);
      }
      setBusy("Saving…");
      const res = await createPlacementAction({
        sellerId: Number(sellerId),
        providerId: mode === "clients" ? Number(us?.id ?? providerId) : Number(providerId),
        placedOn,
        terms,
        platformFeePct: Number(platformFee || "0"),
        orderNumber: orderNumber.trim() || null,
        freight: freight ? Number(freight) : null,
        bulkMoveBuyerId: mode === "clients" && lot ? lot.buyer_id : null,
        bulkMoveAt: mode === "clients" && lot ? lot.performed_at : null,
        sellerSplitPct: Number(sellerSplit),
        providerOfRemainderPct: brokered ? Number(providerSplit || "50") : 0,
        note: null,
        lines: draft,
        file: uploaded,
        shippingFile: shipping,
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
      {/* Never disabled, even with nothing left to import. A dead button cannot
          say why it is dead, and the reason is the useful part: switching here
          answers "is anything from Clients waiting?" with a sentence, where a
          control that ignores the click answers nothing. */}
      <div className="inline-flex w-full rounded-lg border border-slate-300 bg-white p-0.5 text-sm sm:w-auto">
        {([
          ["clients", "From Clients"],
          ["manifest", "Manifest"],
        ] as [Mode, string][]).map(([m, label]) => (
          <button
            key={m}
            type="button"
            onClick={() => { setMode(m); setError(null); setRecognized(null); }}
            className={`flex-1 rounded-md px-3 py-1.5 font-medium ${
              mode === m ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-100"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      <p className="-mt-2 text-xs text-slate-500">
        {mode === "clients"
          ? "A lot already shipped from our warehouse through Clients. Quantities and the signed sheet come across. No machine moves."
          : "A lot that left before this software, or goods somebody else owns. Nothing here touches the warehouse."}
      </p>

      {mode === "clients" && (
        <label className="flex flex-col gap-1">
          <span className="text-xs font-medium text-slate-500">Clients order</span>
          {existingMoves.length === 0 ? (
            <span className="text-sm text-slate-600">
              Every Clients consignment has been imported. A lot with no Clients order behind it goes
              under Manifest.
            </span>
          ) : (
            <select
              value={lot ? `${lot.buyer_id}|${lot.performed_at}` : ""}
              onChange={(e) => pickLot(e.target.value)}
              className={inputCls}
            >
              <option value="">Pick an order</option>
              {existingMoves.map((m) => (
                <option key={`${m.buyer_id}|${m.performed_at}`} value={`${m.buyer_id}|${m.performed_at}`}>
                  {m.buyer_name} · {m.performed_at.slice(0, 10)} · {m.qty} units
                  {m.order_number ? ` · ${m.order_number}` : ""}
                </option>
              ))}
            </select>
          )}
          {lot && (
            <span className="text-[11px] text-slate-500">
              Provider is us. {lot.models} model{lot.models === 1 ? "" : "s"}, {lot.qty} units.{" "}
              {lot.doc_filename ? (
                <>
                  Sheet on file:{" "}
                  <a
                    href={`/api/sale-document/${lot.anchor_id}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-semibold text-sky-700 hover:underline"
                  >
                    {lot.doc_filename}
                  </a>
                </>
              ) : (
                "The sheet is generated from Clients on first open."
              )}
            </span>
          )}
        </label>
      )}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label className="flex flex-col gap-1">
          <span className="text-xs font-medium text-slate-500">Seller</span>
          <select
            value={sellerId}
            onChange={(e) => setSellerId(e.target.value)}
            disabled={mode === "clients"}
            className={`${inputCls} disabled:bg-slate-100 disabled:text-slate-500`}
          >
            {sellers.length === 0 ? (
              <option value="">Add a client first</option>
            ) : (
              <option value="">Who is selling these?</option>
            )}
            {sellers.map((s) => (
              <option key={s.id} value={s.id}>
                {/* Says who has done this before, so the list reads as more than
                    an alphabetical dump of every client on file. */}
                {s.deals > 0 ? `${s.name} — ${s.deals} deal${s.deals === 1 ? "" : "s"}` : s.name}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-xs font-medium text-slate-500">Provider</span>
          {mode === "clients" ? (
            <input value={us?.name ?? "Us"} disabled className={`${inputCls} bg-slate-100 text-slate-500`} />
          ) : (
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
          )}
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
          <span className="text-xs font-medium text-slate-500">Order #</span>
          <input value={orderNumber} onChange={(e) => setOrderNumber(e.target.value)} placeholder="e.g. Consignment Order #6" className={inputCls} />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-xs font-medium text-slate-500">Terms</span>
          <select
            value={terms}
            onChange={(e) => setTerms(e.target.value as "straight" | "waterfall")}
            className={inputCls}
          >
            <option value="straight">Straight split of net</option>
            <option value="waterfall">Cost back first, then split</option>
          </select>
        </label>
        {terms === "waterfall" && (
          <label className="flex flex-col gap-1">
            <span className="text-xs font-medium text-slate-500">Platform fee %</span>
            <input type="number" min="0" max="100" step="1" value={platformFee} onChange={(e) => setPlatformFee(e.target.value)} className={inputCls} />
          </label>
        )}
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
      </div>

      {mode === "manifest" && (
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
      )}

      <label className="flex flex-col gap-1">
        <span className="text-xs font-medium text-slate-500">
          Shipping invoice <span className="font-normal text-slate-400">optional</span>
        </span>
        <input
          type="file"
          accept="application/pdf,image/jpeg,image/png,image/heic"
          onChange={(e) => setShippingFile(e.target.files?.[0] ?? null)}
          className="text-sm file:mr-3 file:rounded-lg file:border-0 file:bg-slate-100 file:px-3 file:py-1.5 file:text-sm file:font-semibold file:text-slate-700"
        />
        <span className="text-[11px] text-slate-400">
          Proof of what the pickup cost. It is filed against this placement and changes no count.
        </span>
      </label>

      {recognized && (
        <div className="rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-sm text-sky-900">
          <p className="font-semibold">This is our own sheet for a Clients order.</p>
          <p className="mt-0.5">
            {recognized.buyer_name}, {recognized.performed_at.slice(0, 10)}, {recognized.qty} units
            {recognized.order_number ? `, ${recognized.order_number}` : ""}. Import it instead and the
            quantities and the sheet come from the order itself.
          </p>
          <button type="button" onClick={importRecognized} className="mt-2 font-semibold text-sky-700 hover:underline">
            Import that order
          </button>
        </div>
      )}

      {terms === "waterfall" && (
        <p className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
          We take the platform fee off the gross, recover the base cost of each line, and split what
          is left. A line with no base cost, which is how loose pods are written, simply splits.
        </p>
      )}

      <table className="w-full">
        <thead>
          <tr className="border-b border-slate-200">
            <th className={thCls}>SKU</th>
            <th className={thCls}>Name</th>
            <th className={thCls}>Qty</th>
            <th className={thCls}>{terms === "waterfall" ? "Base cost" : "Cost"}</th>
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
          {busy ?? (mode === "clients" ? "Import placement" : "Save placement")}
        </button>
        {error && <span className="text-sm font-semibold text-red-600">{error}</span>}
      </div>
    </div>
  );
}

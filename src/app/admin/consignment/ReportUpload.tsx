"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import * as XLSX from "@e965/xlsx";
import { money2, todayKey } from "@/lib/format";
import { btnCls, btnSecondary, inputCls, tdCls, thCls } from "@/components/ui";
import { parseMoney, parseQty, suggestMatch } from "@/lib/consignment-match";
import { createReportAction, openLinesAction, signConsignmentUploadAction } from "./actions";

type OpenLine = {
  id: number;
  placement_id: number;
  sku: string | null;
  name: string;
  model_number: string | null;
  remaining: number;
};

type PreviewLine = {
  sku: string;
  name: string;
  qty_sold: number;
  avg_price: number | null;
  placement_line_id: number | null;
  match_confidence: string | null;
};

const blankLine = (): PreviewLine => ({
  sku: "",
  name: "",
  qty_sold: 0,
  avg_price: null,
  placement_line_id: null,
  match_confidence: null,
});

function parseReport(buf: ArrayBuffer): { lines: PreviewLine[]; problem: string | null } {
  const wb = XLSX.read(buf, { type: "array", cellFormula: false });
  const raw = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets[wb.SheetNames[0]], { defval: "" });
  if (!raw.length) return { lines: [], problem: "The file has no data rows." };
  const keys = Object.keys(raw[0]);
  const findKey = (...needles: string[]) =>
    keys.find((k) => needles.some((n) => k.toLowerCase().replace(/[^a-z]/g, "").includes(n)));
  const skuKey = findKey("sku", "model");
  const nameKey = findKey("itemname", "name", "item", "product", "description");
  const qtyKey = findKey("qtysold", "sold", "qty", "quantity", "units");
  const priceKey = findKey("avgprice", "average", "price", "unitprice", "amount");
  const lines: PreviewLine[] = [];
  for (const r of raw) {
    const sku = String((skuKey && r[skuKey]) ?? "").trim();
    const name = String((nameKey && r[nameKey]) ?? "").trim() || sku;
    const qty = parseQty(qtyKey ? r[qtyKey] : "");
    if (!name || qty == null) continue;
    lines.push({
      sku,
      name,
      qty_sold: qty,
      avg_price: parseMoney(priceKey ? r[priceKey] : ""),
      placement_line_id: null,
      match_confidence: null,
    });
  }
  if (!lines.length) return { lines: [], problem: `No sold-quantity lines found. Headers: ${keys.join(", ")}` };
  return { lines, problem: null };
}

function applyMatches(lines: PreviewLine[], open: OpenLine[]): PreviewLine[] {
  const remaining = new Map(open.map((o) => [o.id, o.remaining]));
  return lines.map((line) => {
    const usable = open.filter((o) => (remaining.get(o.id) ?? 0) > 0);
    const sug = suggestMatch(line, usable);
    if (sug.targetId) {
      remaining.set(sug.targetId, (remaining.get(sug.targetId) ?? 0) - line.qty_sold);
    }
    return {
      ...line,
      placement_line_id: sug.targetId,
      match_confidence: sug.confidence === "none" ? null : sug.confidence,
    };
  });
}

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

export function ReportUpload({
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
  const [reportedOn, setReportedOn] = useState(todayKey());
  const [periodStart, setPeriodStart] = useState("");
  const [periodEnd, setPeriodEnd] = useState("");
  /* Off the gross before anybody's split, which is how the settlements read:
     8,766 less 2,676 is 6,090, and the supplier's half is 3,045. */
  const [refunds, setRefunds] = useState("");
  const [eventIds, setEventIds] = useState("");
  const [channel, setChannel] = useState("");
  const [partial, setPartial] = useState(false);
  const [open, setOpen] = useState<OpenLine[]>([]);
  /* What the sheet said, before anything was matched. The suggested matches are
     DERIVED from this and the open lines, so a report parsed while the open
     lines were still loading picks them up when they arrive, with no effect
     writing state back into itself. */
  const [parsed, setParsed] = useState<PreviewLine[] | null>(null);
  /* A person's own choice for a row, which always beats the suggestion. Absent
     means "no opinion yet"; present-and-null means "they said unmatched". */
  const [chosen, setChosen] = useState<Record<number, number | null>>({});
  const [file, setFile] = useState<File | null>(null);
  const [fileName, setFileName] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [manual, setManual] = useState(false);

  useEffect(() => {
    let gone = false;
    if (!sellerId) return;
    openLinesAction(Number(sellerId)).then((rows) => {
      if (!gone) setOpen(rows);
    });
    return () => {
      gone = true;
    };
  }, [sellerId]);

  const lines: PreviewLine[] | null = useMemo(() => {
    if (!parsed) return null;
    const suggested = manual ? parsed : applyMatches(parsed, open);
    return suggested.map((l, i) =>
      i in chosen
        ? { ...l, placement_line_id: chosen[i], match_confidence: chosen[i] == null ? null : "manual" }
        : l
    );
  }, [parsed, open, chosen, manual]);

  function startManual() {
    setManual(true);
    setChosen({});
    setParsed([blankLine()]);
  }

  async function onPick(f: File) {
    setFile(f);
    setFileName(f.name);
    setError(null);
    setChosen({});
    if (!/\.(xlsx|xls|csv)$/i.test(f.name)) {
      startManual();
      return;
    }
    setBusy("Reading…");
    try {
      const res = parseReport(await f.arrayBuffer());
      if (res.problem) {
        setError(res.problem);
        startManual();
      } else {
        setManual(false);
        setParsed(res.lines);
      }
    } catch {
      setError("That file could not be read. Enter the lines below.");
      startManual();
    } finally {
      setBusy(null);
    }
  }

  function setLine(i: number, patch: Partial<PreviewLine>) {
    setParsed((rows) => (rows ?? []).map((r, n) => (n === i ? { ...r, ...patch } : r)));
  }

  function chooseMatch(i: number, placementLineId: number | null) {
    setChosen((prev) => ({ ...prev, [i]: placementLineId }));
  }

  async function confirm() {
    if (!sellerId || !lines) return setError("A seller and at least one line are required.");
    const ready = lines.filter((l) => l.name.trim() && l.qty_sold > 0);
    if (!ready.length) return setError("A seller and at least one line are required.");
    try {
      setBusy("Saving…");
      let uploaded = null;
      if (file && canUpload) {
        setBusy("Uploading…");
        uploaded = await uploadFile(file);
      }
      setBusy("Saving…");
      const res = await createReportAction({
        sellerId: Number(sellerId),
        periodStart: periodStart || null,
        periodEnd: periodEnd || null,
        reportedOn,
        refunds: Number(refunds || "0"),
        eventIds: eventIds.trim() || null,
        channel: channel.trim() || null,
        partial,
        lines: ready,
        file: uploaded,
      });
      if ("error" in res) throw new Error(res.error);
      router.push(`/admin/consignment/reports/${res.id}`);
    } catch (e) {
      setBusy(null);
      setError(e instanceof Error ? e.message : "The report was not saved.");
    }
  }

  const unmatched = lines?.filter((l) => !l.placement_line_id).length ?? 0;

  /* The same sum the server refuses on, shown before the click rather than
     after it. The server is still the guard; this only saves a round trip. */
  const overmatched = useMemo(() => {
    if (!lines) return [];
    const byId = new Map(open.map((o) => [o.id, o]));
    const wanted = new Map<number, number>();
    for (const l of lines) {
      if (l.placement_line_id) {
        wanted.set(l.placement_line_id, (wanted.get(l.placement_line_id) ?? 0) + l.qty_sold);
      }
    }
    return [...wanted.entries()]
      .filter(([id, qty]) => qty > (byId.get(id)?.remaining ?? 0))
      .map(([id, qty]) => `${byId.get(id)?.name ?? "That product"} has ${byId.get(id)?.remaining ?? 0} still out, not ${qty}`);
  }, [lines, open]);

  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label className="flex flex-col gap-1">
          <span className="text-xs font-medium text-slate-500">Seller</span>
          <select value={sellerId} onChange={(e) => { setSellerId(e.target.value); setParsed(null); setChosen({}); }} className={inputCls}>
            {sellers.length === 0 && <option value="">Add a client first</option>}
            {sellers.map((s) => (
              <option key={s.id} value={s.id}>{s.name}</option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-xs font-medium text-slate-500">Show date</span>
          <input type="date" value={reportedOn} onChange={(e) => setReportedOn(e.target.value)} className={inputCls} />
          <span className="text-[11px] text-slate-400">The date on the filename, not the generated date.</span>
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-xs font-medium text-slate-500">Period from</span>
          <input type="date" value={periodStart} onChange={(e) => setPeriodStart(e.target.value)} className={inputCls} />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-xs font-medium text-slate-500">Period to</span>
          <input type="date" value={periodEnd} onChange={(e) => setPeriodEnd(e.target.value)} className={inputCls} />
        </label>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label className="flex flex-col gap-1">
          <span className="text-xs font-medium text-slate-500">Refunds</span>
          <input type="number" min="0" step="0.01" value={refunds} onChange={(e) => setRefunds(e.target.value)} placeholder="0.00" className={inputCls} />
          <span className="text-[11px] text-slate-400">Taken off before the split.</span>
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-xs font-medium text-slate-500">Sold by</span>
          <input value={channel} onChange={(e) => setChannel(e.target.value)} placeholder="VIP, KEMAZ, Whatnot" className={inputCls} />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-xs font-medium text-slate-500">Event</span>
          <input value={eventIds} onChange={(e) => setEventIds(e.target.value)} placeholder="live-xxxxxxxx" className={inputCls} />
          <span className="text-[11px] text-slate-400">One, several, or blank for a date range.</span>
        </label>
        <label className="flex items-start gap-2 pt-5">
          <input type="checkbox" checked={partial} onChange={(e) => setPartial(e.target.checked)} className="mt-0.5" />
          <span className="text-xs text-slate-600">
            Covers only some SKUs
            <span className="block text-[11px] text-slate-400">The rest stays out with the seller.</span>
          </span>
        </label>
      </div>

      <label className="flex flex-col gap-1">
        <span className="text-xs font-medium text-slate-500">Sales report</span>
        <input
          type="file"
          accept=".xlsx,.xls,.csv,.pdf,application/pdf"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) onPick(f);
          }}
          className="text-sm file:mr-3 file:rounded-lg file:border-0 file:bg-slate-100 file:px-3 file:py-1.5 file:text-sm file:font-semibold file:text-slate-700"
        />
      </label>

      {busy && !lines && <p className="text-sm text-slate-500">{busy}</p>}
      {error && <p className="text-sm font-semibold text-red-600">{error}</p>}

      {lines && (
        <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
          <p className="mb-3 text-sm font-semibold text-slate-700">
            {fileName || "Manual lines"} · {lines.length} line{lines.length === 1 ? "" : "s"}
            {unmatched > 0 && (
              <span className="ml-2 font-medium text-amber-800">{unmatched} unmatched</span>
            )}
          </p>
          <div className="mb-3 max-h-80 overflow-y-auto rounded-lg border border-slate-200 bg-white">
            <table className="w-full">
              <thead>
                <tr className="border-b border-slate-200">
                  <th className={thCls}>SKU</th>
                  <th className={thCls}>Name</th>
                  <th className={thCls}>Qty</th>
                  <th className={thCls}>Avg price</th>
                  <th className={thCls}>Match</th>
                </tr>
              </thead>
              <tbody>
                {lines.map((l, i) => (
                  <tr key={i} className={`border-b border-slate-100 ${l.placement_line_id ? "" : "bg-amber-50/80"}`}>
                    <td className={tdCls}>
                      {manual ? (
                        <input value={l.sku} onChange={(e) => setLine(i, { sku: e.target.value })} className={inputCls} />
                      ) : (
                        <span className="font-mono text-xs">{l.sku || "—"}</span>
                      )}
                    </td>
                    <td className={tdCls}>
                      {manual ? (
                        <input value={l.name} onChange={(e) => setLine(i, { name: e.target.value })} className={inputCls} />
                      ) : (
                        l.name
                      )}
                    </td>
                    <td className={`${tdCls} w-24`}>
                      {manual ? (
                        <input
                          type="number"
                          min="1"
                          value={l.qty_sold || ""}
                          onChange={(e) => setLine(i, { qty_sold: Number(e.target.value) || 0 })}
                          className={inputCls}
                        />
                      ) : (
                        l.qty_sold
                      )}
                    </td>
                    <td className={`${tdCls} w-28`}>
                      {manual ? (
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={l.avg_price ?? ""}
                          onChange={(e) => setLine(i, { avg_price: e.target.value ? Number(e.target.value) : null })}
                          className={inputCls}
                        />
                      ) : (
                        l.avg_price != null ? money2(l.avg_price) : "—"
                      )}
                    </td>
                    <td className={tdCls}>
                      <select
                        value={l.placement_line_id ?? ""}
                        onChange={(e) => chooseMatch(i, e.target.value ? Number(e.target.value) : null)}
                        className={inputCls}
                      >
                        <option value="">Unmatched</option>
                        {open.map((o) => (
                          <option key={o.id} value={o.id}>
                            {o.name} {o.sku ? `(${o.sku})` : ""} · {o.remaining} left
                          </option>
                        ))}
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {overmatched.length > 0 && (
            <p className="mb-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
              {overmatched.join(". ")}. Leave the extra unmatched.
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            {manual && (
              <button
                type="button"
                className={btnSecondary}
                onClick={() => setParsed((rows) => [...(rows ?? []), blankLine()])}
              >
                Add line
              </button>
            )}
            <button type="button" className={btnCls} disabled={Boolean(busy)} onClick={confirm}>
              {busy ?? "Confirm matches"}
            </button>
            <button type="button" className={btnSecondary} onClick={() => { setParsed(null); setChosen({}); setFile(null); setError(null); }}>
              Cancel
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

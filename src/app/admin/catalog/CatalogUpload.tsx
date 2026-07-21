"use client";

import { useState } from "react";
import * as XLSX from "@e965/xlsx";
import { money2 } from "@/lib/format";
import { btnCls, btnSecondary } from "@/components/ui";
import { importCatalogAction } from "./actions";

type Existing = { model_number: string; item_name: string; avg_price: number; upc: string | null };

/** One parsed sheet row, already matched against what is in the catalog now. */
type Change = {
  model: string;
  name: string;
  /** null means the sheet left the price blank or 0 — the stored price is kept. */
  price: number | null;
  /** Reference only. Blank in the sheet keeps whatever is stored. */
  upc: string | null;
  kind: "new" | "price" | "name" | "same" | "noprice";
  oldPrice: number | null;
  oldName: string | null;
  oldUpc: string | null;
  /** A row can be otherwise identical and still be worth writing, for the UPC. */
  upcChanged: boolean;
};

const MODEL_NUMBER = /^[A-Z0-9][A-Z0-9._/-]{0,79}$/;
const MAX_ROWS = 2000;

function normalizeModel(v: unknown): string {
  return String(v ?? "").trim().toUpperCase().replace(/\s+/g, "");
}

/**
 * Old sheets carry one product per condition — "Aeroccino 3 — NEW" as AERO3NEW
 * alongside "— USED" as AERO3USED. Condition belongs on the machine, chosen per
 * batch at intake, never in the catalog: split like that, one product becomes
 * two, each with its own price and its own QR code.
 *
 * Both signals must agree before anything is touched — the *name* has to end in
 * a condition word and the *model number* has to end in the same word — so a
 * model that merely happens to end in "NEW" is left alone.
 */
const NAME_CONDITION = /[\s—–-]+\(?(NEW|USED|REFURB(?:ISHED)?)\)?\s*$/i;

function stripCondition(model: string, name: string): { model: string; name: string; merged: boolean } {
  const m = name.match(NAME_CONDITION);
  if (!m) return { model, name, merged: false };
  const word = m[1].toUpperCase();
  const bare = name.replace(NAME_CONDITION, "").trim();
  const modelEnds = new RegExp(`${word}$`).test(model) || /^(NEW|USED|REFURB(ISHED)?)$/.test(word) && model.endsWith(word);
  if (!bare || !modelEnds) return { model, name, merged: false };
  const bareModel = model.slice(0, model.length - word.length).replace(/[-_.]+$/, "");
  if (!bareModel) return { model, name, merged: false };
  return { model: bareModel, name: bare, merged: true };
}

/**
 * The sheet is parsed here in the browser so the changes can be shown before
 * anything is written. The server re-validates every row it is handed — this
 * preview is a courtesy, not a security boundary.
 */
function parseSheet(buf: ArrayBuffer, existing: Existing[]): { changes: Change[]; problems: string[]; merged: string[] } {
  const wb = XLSX.read(buf, { type: "array", cellFormula: false });
  const raw = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets[wb.SheetNames[0]], { defval: "" });
  const problems: string[] = [];
  if (raw.length === 0) return { changes: [], problems: ["The file has no data rows."], merged: [] };
  if (raw.length > MAX_ROWS) return { changes: [], problems: [`The file has more than ${MAX_ROWS} rows.`], merged: [] };

  const keys = Object.keys(raw[0]);
  const findKey = (...needles: string[]) =>
    keys.find((k) => needles.some((n) => k.toLowerCase().replace(/[^a-z]/g, "").includes(n)));
  const modelKey = findKey("model", "sku");
  const nameKey = findKey("itemname", "name", "item", "product");
  const priceKey = findKey("price", "sale", "value");
  const upcKey = findKey("upc", "barcode", "ean", "gtin");
  if (!modelKey) return { changes: [], problems: [`No model number column found. Headers: ${keys.join(", ")}`], merged: [] };

  const byModel = new Map(existing.map((m) => [m.model_number, m]));
  const seen = new Map<string, number>(); // model -> index in changes
  const changes: Change[] = [];
  const merged = new Set<string>();

  for (let i = 0; i < raw.length; i++) {
    const r = raw[i];
    let model = normalizeModel(r[modelKey]);
    if (!model) continue; // blank row
    let rawName = String((nameKey && r[nameKey]) ?? "").trim();

    // Fold condition-split products back into one before anything else.
    const folded = stripCondition(model, rawName || model);
    if (folded.merged) {
      merged.add(`${model} → ${folded.model}`);
      model = folded.model;
      rawName = folded.name;
    }

    if (!MODEL_NUMBER.test(model)) {
      problems.push(`Row ${i + 2}: "${model}" is not a valid model number.`);
      continue;
    }

    const prev = byModel.get(model);
    const name = rawName || prev?.item_name || model;
    if (name.length > 160) {
      problems.push(`Row ${i + 2}: item name for ${model} is longer than 160 characters.`);
      continue;
    }

    // A blank or zero price means "I don't know it yet" — never overwrite a
    // real price with nothing.
    const rawPrice = priceKey ? r[priceKey] : "";
    const n = Number(String(rawPrice).replace(/[$,\s]/g, ""));
    const price = String(rawPrice).trim() === "" || !Number.isFinite(n) || n <= 0 ? null : n;
    if (priceKey && String(rawPrice).trim() !== "" && !Number.isFinite(n)) {
      problems.push(`Row ${i + 2}: "${String(rawPrice)}" is not a price for ${model}.`);
      continue;
    }

    // Two folded rows land on the same product: keep the better price.
    const already = seen.get(model);
    if (already !== undefined) {
      const row = changes[already];
      if (price !== null && (row.price === null || price > row.price)) row.price = price;
      continue;
    }
    seen.set(model, changes.length);

    // UPC is reference data: a blank never wipes one already stored, exactly
    // like price. Kept as text — leading zeros matter on a barcode.
    const rawUpc = upcKey ? String(r[upcKey] ?? "").trim() : "";
    const upc = rawUpc ? rawUpc.replace(/\s+/g, "") : null;
    const oldUpc = prev ? prev.upc ?? null : null;
    const upcChanged = upc !== null && upc !== oldUpc;

    const oldPrice = prev ? prev.avg_price : null;
    const oldName = prev ? prev.item_name : null;
    let kind: Change["kind"];
    if (!prev) kind = "new";
    else if (price !== null && price !== prev.avg_price) kind = "price";
    else if (price === null && prev.avg_price === 0) kind = "noprice";
    else if (name !== prev.item_name) kind = "name";
    else kind = "same";

    changes.push({ model, name, price, upc, kind, oldPrice, oldName, oldUpc, upcChanged });
  }
  return { changes, problems, merged: [...merged] };
}

export function CatalogUpload({ existing }: { existing: Existing[] }) {
  const [changes, setChanges] = useState<Change[] | null>(null);
  const [problems, setProblems] = useState<string[]>([]);
  const [merged, setMerged] = useState<string[]>([]);
  const [fileName, setFileName] = useState("");
  const [busy, setBusy] = useState(false);

  async function onPick(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setBusy(true);
    setProblems([]);
    setMerged([]);
    setChanges(null);
    try {
      const res = parseSheet(await file.arrayBuffer(), existing);
      setFileName(file.name);
      setProblems(res.problems);
      setMerged(res.merged);
      setChanges(res.changes);
    } catch {
      setProblems(["That file could not be read. Use .xlsx, .xls, or .csv."]);
    } finally {
      setBusy(false);
    }
  }

  const created = changes?.filter((c) => c.kind === "new") ?? [];
  const priced = changes?.filter((c) => c.kind === "price") ?? [];
  const renamed = changes?.filter((c) => c.kind === "name") ?? [];
  // A row can be identical apart from a newly-supplied UPC. Without this it
  // would be filed as "already in your catalog" and the UPC never imported.
  const upcOnly =
    changes?.filter((c) => c.upcChanged && c.kind !== "new" && c.kind !== "price" && c.kind !== "name") ?? [];
  const willWrite = [...created, ...priced, ...renamed, ...upcOnly];

  // Rows this file does not change at all: already in the catalog, same name,
  // and no new price to apply. Counting these together with the ones that need
  // a price put the same model in two buckets and explained neither.
  const unchanged =
    changes?.filter((c) => (c.kind === "same" || c.kind === "noprice") && !c.upcChanged) ?? [];

  /**
   * Which models will have no price once this import is applied — a property of
   * the *result*, not a kind of change. A brand-new model with a blank price and
   * an existing model still sitting at $0 are the same problem, and both belong
   * in this list. Previously only the second kind was named, so the warning
   * under-reported every time.
   */
  const unpriced =
    changes?.filter((c) => c.price === null && (c.oldPrice === null || c.oldPrice === 0)) ?? [];

  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-slate-500">
        Only the <span className="font-mono">model number</span> column is required.{" "}
        <span className="font-mono">item name</span>, <span className="font-mono">avg sale price</span> and{" "}
        <span className="font-mono">UPC</span> are optional — upload the whole list with no prices at all and fill them in later. .xlsx, .xls or .csv, up to
        5 MB / 2,000 rows.{" "}
        <strong className="text-slate-700">
          Safe to re-upload the same master list any time — a blank or $0 price never overwrites a price you already
          have.
        </strong>{" "}
        You see every change before anything is saved. Refurbished or new is <em>not</em> part of this list — you
        choose that per batch when you take machines in and print their stickers.
      </p>

      <input
        type="file"
        accept=".xlsx,.xls,.csv"
        onChange={onPick}
        className="text-sm"
      />

      {busy && <p className="text-sm text-slate-500">Reading…</p>}

      {problems.length > 0 && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          <p className="font-semibold">
            {problems.length} row{problems.length === 1 ? "" : "s"} skipped:
          </p>
          <ul className="mt-1 list-disc pl-5">
            {problems.slice(0, 12).map((p) => <li key={p}>{p}</li>)}
          </ul>
        </div>
      )}

      {changes && (
        <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
          <p className="mb-3 text-sm font-semibold text-slate-700">
            {fileName} — what this will do
          </p>
          <div className="mb-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[
              { n: created.length, label: "new models", tone: "text-emerald-700" },
              { n: priced.length, label: "price changes", tone: "text-sky-700" },
              { n: renamed.length, label: "name changes", tone: "text-slate-700" },
              { n: changes?.filter((c) => c.upcChanged).length ?? 0, label: "UPCs added", tone: "text-slate-700" },
              {
                n: unchanged.length,
                label: "already in your catalog",
                tone: "text-slate-400",
              },
            ].map((s) => (
              <div key={s.label} className="rounded-lg border border-slate-200 bg-white px-3 py-2">
                <div className={`text-xl font-bold ${s.tone}`}>{s.n}</div>
                <div className="text-xs text-slate-500">{s.label}</div>
              </div>
            ))}
          </div>

          {merged.length > 0 && (
            <p className="mb-3 rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-xs text-sky-900">
              <span className="font-semibold">
                Folded {merged.length} condition-split row{merged.length === 1 ? "" : "s"} back into one product:
              </span>{" "}
              {merged.join(", ")}. Refurbished or new is chosen per batch at intake, so a product should
              only ever appear once here.
            </p>
          )}

          {unpriced.length > 0 && (
            <p className="mb-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
              <span className="font-semibold">
                {unpriced.length} model{unpriced.length === 1 ? "" : "s"} will still have no price
              </span>{" "}
              — they import and you can take them in and print stickers, they just count as $0 when
              sold until you price them:{" "}
              {unpriced.slice(0, 20).map((c) => c.model).join(", ")}
              {unpriced.length > 20 ? ` +${unpriced.length - 20} more` : ""}.
            </p>
          )}

          {willWrite.length > 0 ? (
            <div className="mb-3 max-h-72 overflow-y-auto rounded-lg border border-slate-200 bg-white">
              <table className="w-full text-sm">
                <tbody>
                  {willWrite.map((c) => (
                    <tr key={c.model} className="border-b border-slate-100 last:border-0">
                      <td className="px-3 py-1.5">
                        <span className="font-medium">{c.name}</span>{" "}
                        <span className="font-mono text-xs text-slate-400">{c.model}</span>
                        {c.upc && (
                          <span className="ml-1.5 font-mono text-[10px] text-slate-400">UPC {c.upc}</span>
                        )}
                      </td>
                      <td className="px-3 py-1.5 text-right whitespace-nowrap">
                        {c.kind === "new" && (
                          <span className="text-emerald-700">
                            new · {c.price === null ? "no price yet" : money2(c.price)}
                          </span>
                        )}
                        {c.kind === "price" && (
                          <span className="text-sky-700">
                            {money2(c.oldPrice ?? 0)} → <strong>{money2(c.price ?? 0)}</strong>
                          </span>
                        )}
                        {c.kind === "name" && (
                          <span className="text-slate-500">renamed from &ldquo;{c.oldName}&rdquo;</span>
                        )}
                        {c.kind !== "new" && c.kind !== "price" && c.kind !== "name" && c.upcChanged && (
                          <span className="text-slate-500">
                            UPC {c.oldUpc ? "changed to " : "added: "}
                            <span className="font-mono text-xs">{c.upc}</span>
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="mb-3 text-sm text-slate-500">
              Nothing to change — the catalog already matches this sheet.
            </p>
          )}

          {unchanged.length > 0 && willWrite.length > 0 && (
            <p className="mb-3 text-xs text-slate-400">
              {unchanged.length} row{unchanged.length === 1 ? " is" : "s are"} already in your
              catalog with the same name and nothing new to apply, so {unchanged.length === 1 ? "it is" : "they are"}{" "}
              not listed above: {unchanged.slice(0, 20).map((c) => c.model).join(", ")}
              {unchanged.length > 20 ? ` +${unchanged.length - 20} more` : ""}.
            </p>
          )}

          <div className="flex items-center gap-3">
            <form action={importCatalogAction}>
              <input
                type="hidden"
                name="payload"
                value={JSON.stringify(willWrite.map((c) => ({ m: c.model, n: c.name, p: c.price, u: c.upc })))}
              />
              <button className={btnCls} disabled={willWrite.length === 0}>
                Apply {willWrite.length} change{willWrite.length === 1 ? "" : "s"}
              </button>
            </form>
            <button type="button" className={btnSecondary} onClick={() => { setChanges(null); setProblems([]); setMerged([]); }}>
              Cancel
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

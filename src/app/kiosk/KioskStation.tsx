"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { CatalogModel, UnitCondition } from "@/lib/types";
import {
  kioskReturnAction, kioskStockAction, kioskShipmentAction, kioskSignOutAction,
  type KioskResult, type ReturnGrade,
} from "./actions";
import type { Capability } from "@/lib/kiosk";

/**
 * The labelling station. Six thousand machines, so every click is six thousand
 * clicks and every page load is six thousand page loads.
 *
 * Both flows finish in **one** round trip and open the sticker sheet themselves.
 * Nothing asks a second question, nothing needs a mouse: the USB scanner is a
 * keyboard that types a barcode and presses Enter, so the barcode box keeps
 * focus and Enter is always the action.
 *
 * Two modes, one at a time, because a station doing two jobs at once is a
 * station where the wrong one is running. The admin will be able to switch a
 * kiosk to returns-only later; the shape is here for that.
 */
type Mode = Capability;

export function KioskStation({
  kioskName,
  capabilities,
  catalog,
  trucks,
}: {
  kioskName: string;
  capabilities: Capability[];
  catalog: CatalogModel[];
  trucks: { id: number; name: string }[];
}) {
  /* Only what this station was granted. An admin narrowing a kiosk to
     returns-only means it now, not at the next restart — and every action
     re-checks server side, because a hidden button is not a rule. */
  const modes = capabilities;
  const [mode, setMode] = useState<Mode>(modes[0] ?? "returns");
  const [query, setQuery] = useState("");
  const [model, setModel] = useState<CatalogModel | null>(null);
  const [reference, setReference] = useState("");
  const [qty, setQty] = useState("");
  const [condition, setCondition] = useState<UnitCondition>("REFURBISHED");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<KioskResult | null>(null);
  const [truckId, setTruckId] = useState<string>(trucks[0] ? String(trucks[0].id) : "");

  const scanRef = useRef<HTMLInputElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const qtyRef = useRef<HTMLInputElement>(null);

  /* The scanner types into whatever has focus, so the barcode box takes it back
     the moment there is nothing else to do. */
  useEffect(() => {
    if (mode === "returns" && model) scanRef.current?.focus();
    else searchRef.current?.focus();
  }, [mode, model]);

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    return catalog
      .filter(
        (m) =>
          (m.item_name ?? "").toLowerCase().includes(q) ||
          m.model_number.toLowerCase().includes(q)
      )
      .slice(0, 8);
  }, [query, catalog]);

  function reset(keepModel: boolean) {
    setReference("");
    setQty("");
    if (!keepModel) {
      setModel(null);
      setQuery("");
    }
  }

  async function go(grade?: ReturnGrade) {
    if (busy || !model) return;
    setBusy(true);
    setResult(null);
    try {
      const res =
        mode === "returns"
          ? await kioskReturnAction(model.model_number, grade ?? "unprocessed", reference)
          : mode === "shipment"
            ? await kioskShipmentAction(Number(truckId), model.model_number, Number(qty || 0), condition)
            : await kioskStockAction(model.model_number, Number(qty || 0), condition);
      setResult(res);
      if (res.ok && res.printUrl) {
        /* Straight to the stickers. A new tab so the kiosk keeps its state and
           the next machine can be scanned while the sheet prints. */
        window.open(res.printUrl, "_blank", "noopener");
        reset(mode === "returns");
      }
    } catch {
      setResult({ ok: false, message: "That did not go through. Try again." });
    } finally {
      setBusy(false);
    }
  }

  const pick = (m: CatalogModel) => {
    setModel(m);
    setQuery("");
    setResult(null);
    setTimeout(() => (mode === "returns" ? scanRef.current : qtyRef.current)?.focus(), 30);
  };

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-5">
      <div className="flex items-center justify-between">
        <span className="text-sm font-bold text-slate-500">{kioskName}</span>
        <form action={kioskSignOutAction}>
          <button className="text-xs text-slate-400 underline">sign this station out</button>
        </form>
      </div>

      {/* Mode. Big, because getting this wrong mislabels a whole run. Only the
          modes this station holds are shown at all. */}
      <div className={`grid gap-3 ${modes.length > 2 ? "grid-cols-3" : "grid-cols-2"}`}>
        {(
          [
            ["returns", "Returns", "Scan the label, pick the condition"],
            ["existing", "Existing stock", "Type the model and how many"],
            ["shipment", "Truck stock", "Label against a shipment"],
          ] as [Mode, string, string][]
        ).filter(([m]) => modes.includes(m)).map(([m, label, hint]) => (
          <button
            key={m}
            type="button"
            onClick={() => {
              setMode(m);
              reset(false);
              setResult(null);
            }}
            className={`rounded-2xl border-2 p-4 text-left transition ${
              mode === m
                ? m === "returns"
                  ? "border-amber-500 bg-amber-50"
                  : m === "shipment"
                    ? "border-violet-500 bg-violet-50"
                    : "border-sky-500 bg-sky-50"
                : "border-slate-200 bg-white opacity-60 hover:opacity-100"
            }`}
          >
            <div className="text-lg font-bold text-slate-900">{label}</div>
            <div className="text-xs text-slate-500">{hint}</div>
          </button>
        ))}
      </div>

      {/* Which machine. */}
      <div>
        <div className="mb-1 text-sm font-semibold text-slate-600">
          {model ? "Machine" : "Which machine?"}
        </div>
        {model ? (
          <button
            type="button"
            onClick={() => reset(false)}
            className="flex w-full items-center justify-between rounded-xl border-2 border-slate-900 bg-white px-4 py-3 text-left"
          >
            <span>
              <span className="block text-lg font-bold">{model.item_name ?? model.model_number}</span>
              <span className="block font-mono text-xs text-slate-400">{model.model_number}</span>
            </span>
            <span className="text-xs font-semibold text-slate-400">change</span>
          </button>
        ) : (
          <div className="relative">
            <input
              ref={searchRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && matches[0]) {
                  e.preventDefault();
                  pick(matches[0]);
                }
              }}
              placeholder="Type a model or a name…"
              className="w-full rounded-xl border-2 border-slate-300 px-4 py-3 text-lg focus:border-sky-500 focus:outline-none"
            />
            {matches.length > 0 && (
              <div className="absolute z-20 mt-1 w-full overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl">
                {matches.map((m) => (
                  <button
                    key={m.model_number}
                    type="button"
                    onClick={() => pick(m)}
                    className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left hover:bg-sky-50"
                  >
                    <span className="truncate font-medium">{m.item_name}</span>
                    <span className="shrink-0 font-mono text-xs text-slate-400">{m.model_number}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {model && mode === "returns" && (
        <>
          <div>
            <div className="mb-1 text-sm font-semibold text-slate-600">
              Scan the return label <span className="font-normal text-slate-400">— optional</span>
            </div>
            <input
              ref={scanRef}
              value={reference}
              onChange={(e) => setReference(e.target.value)}
              onKeyDown={(e) => {
                /* The USB scanner ends every read with Enter, which is why Enter
                   means "unprocessed and print" — the common case, hands free. */
                if (e.key === "Enter") {
                  e.preventDefault();
                  go("unprocessed");
                }
              }}
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              placeholder="Scan, or type — tracking, order ID or RMA"
              className="w-full rounded-xl border-2 border-amber-300 px-4 py-3 font-mono text-lg focus:border-amber-500 focus:outline-none"
            />
          </div>
          {/* Two buttons, no dropdown: the condition *is* the action, so picking
              it and printing are one press rather than two. */}
          {/* Three, because those are the three states a box is actually in
              when it is opened. **Used** is the one that saves the work: a
              machine that came back working and clean needs neither testing nor
              cleaning, and without this button it walks the whole cycle again
              for nothing. Unprocessed stays on Enter because it is the common
              case and the scanner presses Enter by itself. */}
          <div className="grid grid-cols-3 gap-3">
            <button
              type="button"
              disabled={busy}
              onClick={() => go("unprocessed")}
              className="rounded-2xl bg-slate-900 px-3 py-6 text-lg font-bold text-white disabled:opacity-60"
            >
              Unprocessed
              <span className="mt-0.5 block text-xs font-normal text-slate-400">Enter</span>
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => go("used")}
              className="rounded-2xl bg-sky-600 px-3 py-6 text-lg font-bold text-white disabled:opacity-60"
            >
              Used
              <span className="mt-0.5 block text-xs font-normal text-sky-100">ready to sell</span>
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => go("new")}
              className="rounded-2xl bg-emerald-600 px-3 py-6 text-lg font-bold text-white disabled:opacity-60"
            >
              New in box
            </button>
          </div>
        </>
      )}

      {model && mode === "shipment" && trucks.length > 0 && (
        <div>
          <div className="mb-1 text-sm font-semibold text-slate-600">Which truck?</div>
          <div className="flex flex-wrap gap-2">
            {trucks.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTruckId(String(t.id))}
                className={`rounded-lg border-2 px-3 py-2 text-sm font-semibold ${
                  truckId === String(t.id)
                    ? "border-sky-600 bg-sky-600 text-white"
                    : "border-slate-200 text-slate-600"
                }`}
              >
                {t.name}
              </button>
            ))}
          </div>
        </div>
      )}

      {model && (mode === "existing" || mode === "shipment") && (
        <>
          <div>
            <div className="mb-1 text-sm font-semibold text-slate-600">How many?</div>
            <input
              ref={qtyRef}
              type="number"
              min="1"
              value={qty}
              onChange={(e) => setQty(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  go();
                }
              }}
              placeholder="0"
              className="w-full rounded-xl border-2 border-slate-300 px-4 py-3 text-2xl font-bold focus:border-sky-500 focus:outline-none"
            />
          </div>
          <div className="flex gap-2">
            {(["REFURBISHED", "NEW"] as UnitCondition[]).map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setCondition(c)}
                className={`flex-1 rounded-xl border-2 px-3 py-2 text-sm font-semibold ${
                  condition === c ? "border-slate-900 bg-slate-900 text-white" : "border-slate-200 text-slate-600"
                }`}
              >
                {c === "NEW" ? "New in box" : "Refurbished"}
              </button>
            ))}
          </div>
          <button
            type="button"
            disabled={busy || !qty}
            onClick={() => go()}
            className="rounded-2xl bg-sky-600 px-4 py-6 text-xl font-bold text-white disabled:opacity-60"
          >
            {busy ? "Working…" : "Generate & print"}
          </button>
        </>
      )}

      {result && (
        <div
          className={`rounded-xl border-2 px-4 py-3 ${
            result.ok ? "border-emerald-500 bg-emerald-50" : "border-red-500 bg-red-50"
          }`}
        >
          <div className={`font-bold ${result.ok ? "text-emerald-900" : "text-red-900"}`}>
            {result.ok ? "✓ " : ""}
            {result.message}
          </div>
          {result.detail && <div className="mt-0.5 text-xs text-slate-600">{result.detail}</div>}
          {result.ok && result.printUrl && (
            <a
              href={result.printUrl}
              target="_blank"
              rel="noreferrer"
              className="mt-1 inline-block text-xs font-semibold text-sky-700 underline"
            >
              Open the sticker sheet again
            </a>
          )}
        </div>
      )}
    </div>
  );
}

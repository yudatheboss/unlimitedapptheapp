"use client";

import { useMemo, useRef, useState } from "react";
import type { CatalogModel } from "@/lib/types";
import { inputCls, btnCls } from "@/components/ui";
import BatchOptions from "@/components/BatchOptions";

/**
 * Logging what came off this truck, on the truck's own page.
 *
 * Intake used to carry a "Shipment" card and a truck picker, which meant the
 * load was described in one place and judged in another. A truck is one thing:
 * what it cost, what came off it, what that earned. So the intake for it lives
 * here, and the Shipment card is gone from Intake entirely.
 *
 * Same search-and-add as everywhere else, and the same condition and start-stage
 * picker — a truck's stock is stock. It posts to a batch already tagged with this
 * shipment, so nothing has to be remembered or picked.
 */
export function AddMachines({ catalog, shipmentId }: { catalog: CatalogModel[]; shipmentId: number }) {
  const [rows, setRows] = useState<{ model: string; name: string; qty: string }[]>([]);
  const [query, setQuery] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    const taken = new Set(rows.map((r) => r.model));
    return catalog
      .filter(
        (m) =>
          !taken.has(m.model_number) &&
          ((m.item_name ?? "").toLowerCase().includes(q) || m.model_number.toLowerCase().includes(q))
      )
      .slice(0, 10);
  }, [query, catalog, rows]);

  return (
    <div className="flex flex-col gap-4">
      <input type="hidden" name="shipment_id" value={shipmentId} />

      <div className="relative max-w-md">
        <input
          ref={searchRef}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              const m = matches[0];
              if (m) {
                setRows((r) => [...r, { model: m.model_number, name: m.item_name ?? m.model_number, qty: "" }]);
                setQuery("");
              }
            }
          }}
          placeholder="Type a model or a name…"
          className={inputCls}
        />
        {matches.length > 0 && (
          <div className="absolute z-20 mt-1 w-full overflow-hidden rounded-xl border border-pane-edge bg-white shadow-lg">
            {matches.map((m) => (
              <button
                key={m.model_number}
                type="button"
                onClick={() => {
                  setRows((r) => [...r, { model: m.model_number, name: m.item_name ?? m.model_number, qty: "" }]);
                  setQuery("");
                  searchRef.current?.focus();
                }}
                className="press flex w-full items-center justify-between gap-3 px-3 py-2 text-left hover:bg-sky-50"
              >
                <span className="min-w-0 truncate text-sm font-medium">{m.item_name}</span>
                <span className="shrink-0 font-mono text-[11px] text-slate-400">{m.model_number}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {rows.length === 0 ? (
        <p className="rounded-lg border border-dashed border-slate-300 bg-white/50 px-3 py-6 text-center text-sm text-slate-500">
          Search above and pick what came off the truck.
        </p>
      ) : (
        <div className="flex flex-col gap-2">
          {rows.map((r) => (
            <div key={r.model} className="flex items-center gap-3 rounded-xl border border-pane-edge bg-white p-3 shadow-sm">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold">{r.name}</span>
                <span className="block font-mono text-[11px] text-slate-400">{r.model}</span>
              </span>
              <input
                type="number"
                name={`qty_${r.model}`}
                min="1"
                value={r.qty}
                onChange={(e) =>
                  setRows((x) => x.map((y) => (y.model === r.model ? { ...y, qty: e.target.value } : y)))
                }
                placeholder="0"
                className="w-20 rounded-lg border border-slate-300 px-2 py-1.5 text-right text-sm tabular-nums focus:border-sky-500 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setRows((x) => x.filter((y) => y.model !== r.model))}
                aria-label={`Remove ${r.name}`}
                className="press shrink-0 rounded-lg px-2 py-1 text-slate-400 hover:bg-red-50 hover:text-red-600"
              >
                ✕
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Straight off a truck, so nothing has been tested or cleaned — the
          picker narrows itself to that, exactly as it did on Intake. */}
      <BatchOptions kind="shipment" />

      <div>
        <button className={`${btnCls} press`} disabled={rows.length === 0}>
          Add to this truck &amp; print stickers
        </button>
      </div>
    </div>
  );
}

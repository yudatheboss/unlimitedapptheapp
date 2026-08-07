"use client";

import { useState } from "react";
import { bulkMoveAction } from "./actions";
import { inputCls, btnCls, tdCls, thCls } from "@/components/ui";
import { todayKey, money2 } from "@/lib/format";
import { STOCK_POOLS, type StockPool } from "@/lib/types";

/**
 * What a line is actually selling. Refurbished and new-in-box are different
 * products at different prices, so they never share a row — "5 available" that
 * silently mixed a sealed box with a reconditioned machine is exactly the kind
 * of thing that gets the wrong item on a pallet.
 */
type Kind = "refurb" | "new" | "salvage";

const KIND: Record<Kind, { label: string; cls: string }> = {
  refurb: { label: "Refurbished", cls: "bg-emerald-100 text-emerald-800" },
  new: { label: "New in box", cls: "bg-sky-100 text-sky-800" },
  salvage: { label: "Broken", cls: "bg-violet-100 text-violet-800" },
};

interface Client {
  id: number;
  name: string;
}
interface ModelOption {
  model_number: string;
  item_name: string | null;
  counts: Record<Kind, number>;
  /** Catalog price per condition. Broken machines are priced by hand. */
  prices: { refurb: number; new: number };
}

/**
 * One shipment to a client, any number of models. Every model with stock on the
 * chosen shelf gets a row per condition — put a quantity against as many as the
 * pallet holds and they all go out together on one date.
 *
 * A table rather than a dropdown, because a dropdown could only ever sell one
 * line at a time and hid both the model number and the condition, which is how
 * these machines are actually told apart — four different Magnifica Evos read
 * identically by name.
 */
export default function ClientMoveForm({
  clients,
  models,
}: {
  clients: Client[];
  models: ModelOption[];
}) {
  const [pool, setPool] = useState<StockPool>("stock");
  // Narrows the table rather than replacing it. A dropdown would hide the model
  // number and the condition — the two things four near-identical Magnifica Evos
  // are actually told apart by — and could only ever sell one line at a time.
  // Empty means everything, so the shelf is still browsable at a glance.
  const [filter, setFilter] = useState("");
  const [qty, setQty] = useState<Record<string, string>>({});
  const [price, setPrice] = useState<Record<string, string>>({});

  const poolInfo = STOCK_POOLS.find((p) => p.value === pool)!;

  // A line's key carries both the condition and the model. ":" is not a legal
  // character in a model number, so splitting on the first one is unambiguous.
  const rows = models.flatMap((m) => {
    const kinds: Kind[] = pool === "stock" ? ["refurb", "new"] : ["salvage"];
    return kinds
      .filter((k) => m.counts[k] > 0)
      .map((k) => ({
        key: `${k}:${m.model_number}`,
        kind: k,
        model: m,
        have: m.counts[k],
        suggested: k === "salvage" ? 0 : m.prices[k],
      }));
  });

  // Switching shelves clears the sheet: the same model can sit on both, at very
  // different prices, so carrying numbers across would be a quiet mispricing.
  const switchPool = (next: StockPool) => {
    setPool(next);
    setQty({});
    setPrice({});
  };

  const lineOf = (r: (typeof rows)[number]) => {
    const n = Math.floor(Number(qty[r.key] ?? ""));
    const p = Number(price[r.key] ?? "");
    const units = Number.isFinite(n) && n > 0 ? Math.min(n, r.have) : 0;
    const each = Number.isFinite(p) && p > 0 ? p : 0;
    return { units, total: units * each, over: Number.isFinite(n) && n > r.have };
  };

  const q = filter.trim().toLowerCase();
  const shown = q
    ? rows.filter(
        (r) =>
          r.model.model_number.toLowerCase().includes(q) ||
          (r.model.item_name ?? "").toLowerCase().includes(q)
      )
    : rows;

  const lines = rows.map(lineOf);
  const totalUnits = lines.reduce((a, l) => a + l.units, 0);
  const totalMoney = lines.reduce((a, l) => a + l.total, 0);
  const lineCount = lines.filter((l) => l.units > 0).length;
  const anyOver = lines.some((l) => l.over);

  const poolTotal = (p: StockPool) =>
    models.reduce(
      (a, m) => a + (p === "stock" ? m.counts.refurb + m.counts.new : m.counts.salvage),
      0
    );

  return (
    <form action={bulkMoveAction} className="flex flex-col gap-3">
      <select name="client_id" required className={inputCls} defaultValue="">
        <option value="" disabled>Client…</option>
        {clients.map((c) => (
          <option key={c.id} value={c.id}>{c.name}</option>
        ))}
      </select>

      {/* Which shelf. Chosen first, because it decides what can be sold. */}
      <div>
        <span className="mb-1.5 block text-xs font-medium text-slate-500">Sell from</span>
        <div className="grid grid-cols-2 gap-2">
          {STOCK_POOLS.map((o) => {
            const on = pool === o.value;
            return (
              <button
                key={o.value}
                type="button"
                onClick={() => switchPool(o.value)}
                aria-pressed={on}
                className={`rounded-xl border px-3 py-2 text-left transition ${
                  on
                    ? "border-slate-900 bg-slate-900/[0.04] ring-1 ring-slate-900"
                    : "border-slate-200 hover:border-slate-400 hover:bg-slate-50"
                }`}
              >
                <div className="text-xs font-semibold text-slate-700">{o.label}</div>
                <div className="text-lg font-bold tabular-nums">{poolTotal(o.value)}</div>
              </button>
            );
          })}
        </div>
        <p className="mt-1 text-[11px] text-slate-400">{poolInfo.hint}</p>
      </div>
      <input type="hidden" name="pool" value={pool} />

      {rows.length === 0 ? (
        <p className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-500">
          Nothing on the {poolInfo.label} shelf.
        </p>
      ) : (
        <>
        <div className="flex items-center gap-2">
          <input
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder={`Filter ${rows.length} lines — model or name…`}
            className={inputCls}
          />
          {q && (
            <button type="button" onClick={() => setFilter("")} className="shrink-0 text-xs text-sky-700 hover:underline">
              Clear
            </button>
          )}
        </div>
        <div className="overflow-x-auto rounded-xl border border-slate-200">
          <table className="w-full">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50">
                <th className={thCls}>Model</th>
                <th className={thCls}>Condition</th>
                <th className={`${thCls} text-right`}>Have</th>
                <th className={`${thCls} text-right`}>Selling</th>
                <th className={`${thCls} text-right`}>$ each</th>
                <th className={`${thCls} text-right`}>Line</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => {
                const line = lineOf(r);
                const on = line.units > 0;
                return (
                  <tr
                    key={r.key}
                    className={`border-b border-slate-100 last:border-0 ${on ? "bg-sky-50/60" : ""}`}
                  >
                    <td className={tdCls}>
                      <div className="font-medium leading-tight">
                        {r.model.item_name ?? r.model.model_number}
                      </div>
                      {/* The model number is how these are actually told apart. */}
                      <div className="font-mono text-[11px] text-slate-400">{r.model.model_number}</div>
                    </td>
                    <td className={tdCls}>
                      <span
                        className={`inline-flex whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold ${KIND[r.kind].cls}`}
                      >
                        {KIND[r.kind].label}
                      </span>
                    </td>
                    <td className={`${tdCls} text-right tabular-nums text-slate-500`}>{r.have}</td>
                    <td className={`${tdCls} text-right`}>
                      <input
                        name={`qty__${r.key}`}
                        type="number"
                        min="0"
                        max={r.have}
                        inputMode="numeric"
                        placeholder="0"
                        value={qty[r.key] ?? ""}
                        onChange={(e) => {
                          const v = e.target.value;
                          setQty((q) => ({ ...q, [r.key]: v }));
                          // Filling a line for the first time offers the catalog
                          // price for that condition, where one means something.
                          if (v && !price[r.key] && r.suggested > 0) {
                            setPrice((p) => ({ ...p, [r.key]: String(r.suggested) }));
                          }
                        }}
                        className={`${inputCls} w-20 text-right`}
                      />
                    </td>
                    <td className={`${tdCls} text-right`}>
                      <input
                        name={`price__${r.key}`}
                        type="number"
                        step="0.01"
                        min="0"
                        placeholder="0.00"
                        value={price[r.key] ?? ""}
                        onChange={(e) => setPrice((p) => ({ ...p, [r.key]: e.target.value }))}
                        className={`${inputCls} w-24 text-right`}
                      />
                    </td>
                    <td className={`${tdCls} text-right tabular-nums font-semibold ${on ? "" : "text-slate-300"}`}>
                      {line.total > 0 ? money2(line.total) : "—"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr className="border-t-2 border-slate-300 bg-slate-50">
                <td className={`${tdCls} font-semibold`} colSpan={2}>
                  {lineCount > 0
                    ? `${lineCount} line${lineCount === 1 ? "" : "s"} on this shipment`
                    : "Nothing selected yet"}
                </td>
                <td className={tdCls}></td>
                <td className={`${tdCls} text-right text-lg font-bold tabular-nums`}>{totalUnits}</td>
                <td className={tdCls}></td>
                <td className={`${tdCls} text-right text-lg font-bold tabular-nums`}>
                  {totalMoney > 0 ? money2(totalMoney) : "—"}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
        {shown.length === 0 && (
          <p className="text-sm text-slate-500">
            Nothing matches “{filter}”. The lines you already filled in are still counted.
          </p>
        )}
        </>
      )}

      {/* A row that is filtered away loses its inputs from the DOM, and with them
          whatever was typed into it. Anything already filled in is re-posted
          hidden, so narrowing the list can never quietly drop a line from the
          shipment. */}
      {rows
        .filter((r) => !shown.includes(r) && lineOf(r).units > 0)
        .map((r) => (
          <div key={`keep-${r.key}`}>
            <input type="hidden" name={`qty__${r.key}`} value={qty[r.key] ?? ""} />
            <input type="hidden" name={`price__${r.key}`} value={price[r.key] ?? ""} />
          </div>
        ))}

      {anyOver && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          One line asks for more than is on the shelf — only what&apos;s there will move.
        </div>
      )}

      {/* Some client sales come with an invoice and most do not, so it is offered
          rather than demanded. It files against this sale in the same place, and
          the same way, as a purchase invoice files against an expense. */}
      <label className="flex flex-col gap-1">
        <span className="text-xs font-medium text-slate-500">Invoice (optional)</span>
        <input
          type="file"
          name="invoice"
          accept="application/pdf,image/jpeg,image/png,image/heic"
          className="text-sm file:mr-3 file:rounded-lg file:border-0 file:bg-slate-100 file:px-3 file:py-2 file:text-sm file:font-semibold file:text-slate-700 hover:file:bg-slate-200"
        />
        <span className="text-[11px] text-slate-400">PDF or a photo, up to 25MB.</span>
      </label>

      <label className="flex flex-col gap-1">
        <span className="text-xs font-medium text-slate-500">Date of the shipment</span>
        <input
          type="date"
          name="moved_on"
          defaultValue={todayKey()}
          max={todayKey()}
          className={inputCls}
        />
      </label>
      <p className="text-xs text-slate-400">
        Refurbished and new-in-box are separate lines — they sell for different money. Prices are{" "}
        <span className="font-semibold text-slate-500">per unit</span> and fill in from the catalog;
        a broken machine is priced by hand, since it isn&apos;t worth retail. Backdate to log a
        purchase that already happened.
      </p>

      <div>
        <button className={btnCls} disabled={totalUnits === 0}>
          {totalUnits === 0
            ? "Nothing selected"
            : `Ship ${totalUnits} unit${totalUnits === 1 ? "" : "s"}${
                lineCount > 1 ? ` · ${lineCount} lines` : ""
              }`}
        </button>
      </div>
    </form>
  );
}

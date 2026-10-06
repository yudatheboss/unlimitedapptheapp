"use client";

import { useRef, useState } from "react";
import { money2 } from "@/lib/format";
import { inputCls, thCls, tdCls } from "@/components/ui";
import { setShipmentPriceAction } from "./actions";

export interface ShippedRow {
  model: string;
  itemName: string | null;
  sold: number;
  /** What the app itself knows the sold ones fetched, all of them together. */
  known: number;
  /** The owner's saved price for one, or null. */
  price: number | null;
}

/** Waits this long after the last keystroke before saving a box. */
const SAVE_AFTER_MS = 700;

const parse = (v: string): number | null => {
  const c = v.replace(/[$,\s]/g, "");
  if (c === "") return null;
  const n = Number(c);
  return Number.isFinite(n) && n >= 0 ? n : null;
};

/**
 * Everything that left a truck, as a calculator.
 *
 * Owner, 6 Oct 2026: *"instead of clicking save prices, it should just plus all
 * the items and say how many items, how much we paid, how much we got. It's just
 * a calculator and it should save the number on the truck."* Every figure moves
 * as a price is typed, and each box saves itself a moment after the typing
 * stops, or the moment it loses focus. An empty box counts what the app already
 * knows that model fetched.
 */
export function ShippedCalculator({
  shipmentId,
  cost,
  onFloor,
  rows,
  writable,
}: {
  shipmentId: number;
  cost: number;
  onFloor: number;
  rows: ShippedRow[];
  writable: boolean;
}) {
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(rows.map((r) => [r.model, r.price !== null ? String(r.price) : ""]))
  );
  const [status, setStatus] = useState<Record<string, "saving" | "saved" | string>>({});
  const saved = useRef<Record<string, string>>({ ...values });
  /* The latest text in each box. A save fired by the timer runs after renders
     it never saw, so it reads from here rather than from the closure. */
  const latest = useRef<Record<string, string>>({ ...values });
  const timers = useRef<Record<string, ReturnType<typeof setTimeout>>>({});

  const knownEach = (r: ShippedRow) => (r.sold > 0 ? r.known / r.sold : 0);
  const each = (r: ShippedRow) => parse(values[r.model] ?? "") ?? knownEach(r);
  const items = rows.reduce((a, r) => a + r.sold, 0);
  const got = rows.reduce((a, r) => a + each(r) * r.sold, 0);
  const made = got - cost;

  async function save(model: string) {
    clearTimeout(timers.current[model]);
    const v = latest.current[model] ?? "";
    if (v === saved.current[model]) return;
    if (v.trim() !== "" && parse(v) === null) {
      setStatus((s) => ({ ...s, [model]: "Not a number" }));
      return;
    }
    setStatus((s) => ({ ...s, [model]: "saving" }));
    const res = await setShipmentPriceAction(shipmentId, model, v);
    if ("error" in res) {
      setStatus((s) => ({ ...s, [model]: res.error }));
      return;
    }
    saved.current[model] = v;
    setStatus((s) => ({ ...s, [model]: latest.current[model] === v ? "saved" : "saving" }));
  }

  function type(model: string, v: string) {
    latest.current[model] = v;
    setValues((s) => ({ ...s, [model]: v }));
    clearTimeout(timers.current[model]);
    timers.current[model] = setTimeout(() => void save(model), SAVE_AFTER_MS);
  }

  return (
    <>
      <div className="pane-ink p-6">
        <div className="text-xs font-semibold uppercase tracking-wider text-slate-400">
          What this truck has made
        </div>
        <div className={`mt-1 text-5xl font-bold tabular-nums ${made < 0 ? "text-red-400" : "text-emerald-400"}`}>
          {money2(made)}
        </div>
        <div className="mt-3 flex flex-wrap gap-x-8 gap-y-2 text-sm">
          <span className="text-slate-400">
            Shipped <span className="font-bold text-white">{items}</span> items
          </span>
          <span className="text-slate-400">
            Got <span className="font-bold text-emerald-400">{money2(got)}</span>
          </span>
          <span className="text-slate-400">
            Paid <span className="font-bold text-red-400">{money2(cost)}</span>
          </span>
          {onFloor > 0 && (
            <span className="text-slate-400">
              Still here <span className="font-bold text-white">{onFloor}</span>, not counted until they leave
            </span>
          )}
        </div>
      </div>

      <section className="pane p-4">
        <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-slate-500">
          Shipped · {items} items
        </h2>
        {rows.length === 0 ? (
          <p className="py-8 text-center text-sm text-slate-500">Nothing has left this truck yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="border-b border-pane-edge bg-app/70">
                  <th className={thCls}>Model</th>
                  <th className={`${thCls} text-right`}>Shipped</th>
                  <th className={`${thCls} text-right`}>Price each</th>
                  <th className={`${thCls} text-right`}>Total</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const k = knownEach(r);
                  const st = status[r.model];
                  const typed = parse(values[r.model] ?? "") !== null;
                  return (
                    <tr key={r.model} className="border-b border-slate-100 hover:bg-sky-50/60">
                      <td className={tdCls}>
                        <div className="font-medium">{r.itemName ?? r.model}</div>
                        <div className="font-mono text-[11px] text-slate-400">{r.model}</div>
                      </td>
                      <td className={`${tdCls} text-right tabular-nums`}>{r.sold}</td>
                      <td className={`${tdCls} text-right`}>
                        {writable ? (
                          <input
                            id={`price-${r.model}`}
                            inputMode="decimal"
                            value={values[r.model] ?? ""}
                            onChange={(e) => type(r.model, e.target.value)}
                            onBlur={() => void save(r.model)}
                            placeholder={k > 0 ? k.toFixed(2) : "$"}
                            className={`${inputCls} ml-auto w-28 min-w-24 text-right tabular-nums`}
                          />
                        ) : (
                          <span className="tabular-nums">{each(r) > 0 ? money2(each(r)) : "—"}</span>
                        )}
                        <div
                          className={`mt-0.5 text-[11px] ${
                            st && st !== "saving" && st !== "saved" ? "font-semibold text-red-600" : "text-slate-400"
                          }`}
                        >
                          {st === "saving"
                            ? "Saving…"
                            : st === "saved"
                              ? "Saved"
                              : st
                                ? st
                                : typed
                                  ? "your price"
                                  : k > 0
                                    ? "from sales"
                                    : "no price yet"}
                        </div>
                      </td>
                      <td className={`${tdCls} text-right font-semibold tabular-nums text-emerald-700`}>
                        {money2(each(r) * r.sold)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-slate-300">
                  <td className={`${tdCls} font-semibold`}>All shipped</td>
                  <td className={`${tdCls} text-right font-semibold tabular-nums`}>{items}</td>
                  <td className={tdCls} />
                  <td className={`${tdCls} text-right font-bold tabular-nums text-emerald-700`}>{money2(got)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
        {writable && rows.length > 0 && (
          <p className="mt-3 text-right text-xs text-slate-400">
            Each price saves itself. An empty box uses what the app knows.
          </p>
        )}
      </section>
    </>
  );
}

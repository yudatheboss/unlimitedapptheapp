"use client";

import { useState } from "react";
import { bulkMoveAction } from "./actions";
import { inputCls, tdCls, thCls } from "@/components/ui";
import { SubmitButton } from "@/components/SubmitButton";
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
  // The sheet starts empty and grows by picking. Every model with stock used to
  // be a row on screen at once — 39 of them, most irrelevant to any one pallet.
  //
  // The picker still shows the model number, the condition and how many are on
  // the shelf, which is what four near-identical Magnifica Evos are told apart
  // by, and it still adds as many lines as a pallet needs. What went away is
  // being shown 39 rows to fill in two.
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [freight, setFreight] = useState("");
  /* How this deal is written up. A sale is priced per unit and invoiced; a
     consignment hands the machines over and splits the proceeds, so it carries
     no per-unit price — the price is not known yet, which is what consignment
     means. The price column stays visible on a sale and is ignored on a
     consignment rather than hidden, so switching back does not lose what was
     typed. */
  const [dealKind, setDealKind] = useState<"sale" | "consignment">("sale");
  /* Lines that are on the invoice and not in the building. Held here rather
     than derived from stock, because there is no stock behind them. */
  const [extras, setExtras] = useState<{ text: string; qty: string; price: string }[]>([]);
  /* Which free-text row to put the cursor in once React has drawn it. */
  const [focusExtra, setFocusExtra] = useState<number | null>(null);

  /* **Enter adds the next line, and must not submit.** Enter inside a text
     input submits the form it sits in, so pressing it after typing a line was
     either sending the whole invoice or, while the Ship button was disabled,
     appearing to do nothing at all. Owner, 10 Sep 2026: *"I click enter to add
     this line and right now I just floated through, I don't know if it actually
     enters."* */
  const addExtra = () => {
    /* The updater stays pure. Setting focus from inside it made React drop the
       append on every call after the first, so Enter looked like it did
       nothing at all. */
    setFocusExtra(extras.length);
    setExtras((x) => [...x, { text: "", qty: "1", price: "" }]);
  };
  const extraKeyDown = (e: React.KeyboardEvent) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    addExtra();
  };
  const [orderNumber, setOrderNumber] = useState("");
  const [docDate, setDocDate] = useState("");
  const [splitPct, setSplitPct] = useState("50");
  const [saleNote, setSaleNote] = useState("");
  const [freightPayer, setFreightPayer] = useState<"us" | "client">("us");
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
    setPicked([]);
    setQuery("");
  };

  const lineOf = (r: (typeof rows)[number]) => {
    const n = Math.floor(Number(qty[r.key] ?? ""));
    const p = Number(price[r.key] ?? "");
    const units = Number.isFinite(n) && n > 0 ? Math.min(n, r.have) : 0;
    const each = Number.isFinite(p) && p > 0 ? p : 0;
    return { units, total: units * each, over: Number.isFinite(n) && n > r.have };
  };

  const byKey = new Map(rows.map((r) => [r.key, r]));
  const shown = picked.map((k) => byKey.get(k)).filter((r): r is (typeof rows)[number] => !!r);

  // What the picker offers: everything on this shelf not already on the sheet,
  // narrowed by whatever has been typed. An empty box still lists the shelf, so
  // it can be browsed without knowing what to search for.
  const q = query.trim().toLowerCase();
  const options = rows
    .filter((r) => !picked.includes(r.key))
    .filter(
      (r) =>
        !q ||
        r.model.model_number.toLowerCase().includes(q) ||
        (r.model.item_name ?? "").toLowerCase().includes(q)
    )
    .slice(0, 12);

  const add = (key: string) => {
    setPicked((p) => (p.includes(key) ? p : [...p, key]));
    setQuery("");
    setOpen(false);
  };
  const drop = (key: string) => {
    setPicked((p) => p.filter((k) => k !== key));
    setQty((v) => { const n = { ...v }; delete n[key]; return n; });
    setPrice((v) => { const n = { ...v }; delete n[key]; return n; });
  };

  const lines = rows.map(lineOf);

  /* **A free-text quantity is a real quantity.** Owner, 10 Sep 2026: *"The
     quantity number is not a note, it is an actual number. The line items might
     not match, but the quantities are included."*

     So the extras are added into the same totals as the stock lines. This was
     also the reason the Ship button would not press: it disables on
     `totalUnits === 0`, and an invoice made only of free-text lines counted
     zero units however much was typed into it. */
  const extraUnits = extras.reduce((a, e) => a + (Number(e.qty) > 0 ? Math.floor(Number(e.qty)) : 0), 0);
  const extraMoney = extras.reduce(
    (a, e) => a + (Number(e.qty) > 0 && Number(e.price) > 0 ? Number(e.qty) * Number(e.price) : 0), 0);
  const extraLines = extras.filter((e) => e.text.trim().length > 0).length;

  const totalUnits = lines.reduce((a, l) => a + l.units, 0) + extraUnits;
  const totalMoney = lines.reduce((a, l) => a + l.total, 0) + extraMoney;
  const lineCount = lines.filter((l) => l.units > 0).length + extraLines;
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
                className={`press rounded-xl border px-3 py-2 text-left ${
                  on
                    ? "border-slate-900 bg-white ring-1 ring-slate-900"
                    : "border-pane-edge bg-white/60 hover:border-slate-400 hover:bg-white"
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
        <p className="rounded-lg border border-pane-edge bg-white px-3 py-4 text-center text-sm text-slate-500">
          Nothing on the {poolInfo.label} shelf. Pick another shelf above, or add a line by hand
          below.
        </p>
      ) : (
        <>
        {/* Pick what goes on the pallet. Nothing is on the sheet until it is
            chosen, so a two-line sale is two rows rather than thirty-nine. */}
        <div className="relative">
          <input
            value={query}
            onChange={(e) => { setQuery(e.target.value); setOpen(true); }}
            onFocus={() => setOpen(true)}
            onBlur={() => setTimeout(() => setOpen(false), 120)}
            onKeyDown={(e) => {
              if (e.key === "Enter") { e.preventDefault(); if (options[0]) add(options[0].key); }
              if (e.key === "Escape") setOpen(false);
            }}
            placeholder={`Add a model — ${rows.length} available on this shelf`}
            className={inputCls}
          />
          {open && options.length > 0 && (
            <ul className="absolute z-20 mt-1 max-h-72 w-full overflow-auto rounded-xl border border-pane-edge bg-white shadow-lg">
              {options.map((o) => (
                <li key={o.key}>
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => add(o.key)}
                    className="press flex w-full items-center justify-between gap-3 px-3 py-2 text-left hover:bg-sky-50"
                  >
                    <span className="min-w-0">
                      <span className="block truncate text-sm text-slate-800">
                        {o.model.item_name ?? o.model.model_number}
                      </span>
                      <span className="font-mono text-[11px] text-slate-400">{o.model.model_number}</span>
                    </span>
                    <span className="flex shrink-0 items-center gap-2">
                      <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${KIND[o.kind].cls}`}>
                        {KIND[o.kind].label}
                      </span>
                      <span className="tabular-nums text-sm font-bold text-slate-700">{o.have}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {open && options.length === 0 && (
            <div className="absolute z-20 mt-1 w-full rounded-xl border border-pane-edge bg-white px-3 py-2 text-sm text-slate-500 shadow-lg">
              {q ? `Nothing on this shelf matches “${query}”.` : "Everything on this shelf is already on the sheet."}
            </div>
          )}
        </div>

        {picked.length === 0 ? (
          <p className="rounded-lg border border-dashed border-slate-300 bg-white/50 px-3 py-6 text-center text-sm text-slate-500">
            Nothing on the pallet yet. Search above to add a model.
          </p>
        ) : (
        <div className="overflow-x-auto rounded-xl border border-pane-edge bg-white">
          <table className="w-full">
            <thead>
              <tr className="border-b border-pane-edge bg-app/70">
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
                      <div className="flex items-start gap-2">
                        {/* Taking a line back off the pallet. Clears its numbers
                            as well as the row, so nothing lingers unseen. */}
                        <button
                          type="button"
                          onClick={() => drop(r.key)}
                          aria-label={`Remove ${r.model.model_number}`}
                          className="press mt-0.5 rounded text-base leading-none text-slate-300 hover:text-red-600"
                        >
                          ×
                        </button>
                        <div className="min-w-0">
                          <div className="font-medium leading-tight">
                            {r.model.item_name ?? r.model.model_number}
                          </div>
                          {/* The model number is how these are actually told apart. */}
                          <div className="font-mono text-[11px] text-slate-400">{r.model.model_number}</div>
                        </div>
                      </div>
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
                      {/* No `max`. Asking for more than is on the shelf is
                          allowed on purpose: the banner above says "only what's
                          there will move", the total clamps with `Math.min`, and
                          the server moves what it has and reports the rest.

                          `max={r.have}` contradicted all three. The browser
                          refused to submit the form, and because the invalid
                          cell is inside a table that scrolls itself on a phone,
                          the validation bubble had nothing on screen to point
                          at — so the button simply did nothing, with no message.
                          A rule the page has already talked you out of must not
                          also be enforced silently. */}
                      <input
                        name={`qty__${r.key}`}
                        type="number"
                        min="0"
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
              <tr className="border-t border-pane-edge bg-app/70">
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
        )}
        </>
      )}

      {anyOver && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          One line asks for more than is on the shelf — only what&apos;s there will move.
        </div>
      )}

      {/* Lines that are on the invoice and not in the building.

          Owner, 10 Sep 2026: a shipment that arrives and goes straight back out
          never became stock, so there is no model to pick and nothing to drain.
          Typed here, priced here, and printed on the document like any other
          line. Nothing on this shelf moves because of one. */}
      <div className="rounded-xl border border-pane-edge bg-white p-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="font-semibold text-slate-900">Anything not in inventory</h3>
          <button
            type="button"
            onClick={addExtra}
            className="press rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:border-slate-400 hover:bg-slate-50"
          >
            + Add a line
          </button>
        </div>
        <p className="mt-1 text-xs text-slate-500">
          For goods that never went on the shelf. Type what it is, how many, and the price. No stock
          moves.
        </p>
        {extras.length > 0 && (
          <ul className="mt-3 flex flex-col gap-2">
            {extras.map((e, i) => (
              <li key={i} className="flex flex-wrap items-center gap-2">
                <input
                  name={`custom__${i}`}
                  value={e.text}
                  maxLength={200}
                  autoComplete="off"
                  onKeyDown={extraKeyDown}
                  ref={(el) => {
                    if (el && focusExtra === i) { el.focus(); setFocusExtra(null); }
                  }}
                  onChange={(ev) =>
                    setExtras((x) => x.map((v, n) => (n === i ? { ...v, text: ev.target.value } : v)))
                  }
                  placeholder="What it is"
                  className={`${inputCls} min-w-0 flex-1`}
                />
                <input
                  name={`customqty__${i}`}
                  value={e.qty}
                  inputMode="numeric"
                  onKeyDown={extraKeyDown}
                  onChange={(ev) =>
                    setExtras((x) => x.map((v, n) => (n === i ? { ...v, qty: ev.target.value } : v)))
                  }
                  placeholder="Qty"
                  className={`${inputCls} w-20 text-right`}
                />
                <input
                  name={`customprice__${i}`}
                  value={e.price}
                  inputMode="decimal"
                  onKeyDown={extraKeyDown}
                  onChange={(ev) =>
                    setExtras((x) => x.map((v, n) => (n === i ? { ...v, price: ev.target.value } : v)))
                  }
                  placeholder="0.00"
                  className={`${inputCls} w-24 text-right`}
                />
                <span className="w-24 text-right text-sm font-semibold tabular-nums text-slate-700">
                  {Number(e.qty) > 0 && Number(e.price) > 0
                    ? money2(Number(e.qty) * Number(e.price))
                    : "—"}
                </span>
                <button
                  type="button"
                  aria-label="Remove this line"
                  onClick={() => setExtras((x) => x.filter((_, n) => n !== i))}
                  className="press rounded p-1 text-slate-300 hover:bg-rose-50 hover:text-rose-600"
                >
                  <svg viewBox="0 0 14 14" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                    <path d="M3 3l8 8M11 3l-8 8" />
                  </svg>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* The paperwork. Filled in with the deal, because every one of these is a
          fact about what was agreed — and a fact recorded afterwards is one
          nobody can date to the agreement. */}
      <div className="rounded-xl border border-pane-edge bg-app/50 p-3">
        <div className="mb-3 flex flex-wrap gap-2">
          {([
            ["sale", "Sale", "priced per unit, invoiced"],
            ["consignment", "Consignment", "they sell it on, proceeds split"],
          ] as const).map(([v, label, hint]) => (
            <button
              key={v}
              type="button"
              onClick={() => setDealKind(v)}
              aria-pressed={dealKind === v}
              className={`press min-w-[9rem] flex-1 rounded-xl border-2 px-3 py-2 text-left ${
                dealKind === v
                  ? "border-sky-500 bg-sky-50"
                  : "border-pane-edge bg-white opacity-60 hover:opacity-100"
              }`}
            >
              <div className="text-sm font-bold">{label}</div>
              <div className="text-[11px] text-slate-500">{hint}</div>
            </button>
          ))}
        </div>
        <input type="hidden" name="deal_kind" value={dealKind} />

        <div className="grid gap-2 sm:grid-cols-3">
          <label className="flex flex-col gap-1">
            <span className="text-[11px] font-semibold text-slate-500">Order number</span>
            <input
              name="order_number"
              value={orderNumber}
              onChange={(e) => setOrderNumber(e.target.value)}
              placeholder="VIP Order #008"
              className={inputCls}
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-[11px] font-semibold text-slate-500">Document date</span>
            <input
              type="date"
              name="document_date"
              value={docDate}
              onChange={(e) => setDocDate(e.target.value)}
              className={inputCls}
            />
          </label>
          {dealKind === "consignment" && (
            <label className="flex flex-col gap-1">
              <span className="text-[11px] font-semibold text-slate-500">Our share %</span>
              <input
                name="split_pct"
                type="number"
                min={1}
                max={99}
                value={splitPct}
                onChange={(e) => setSplitPct(e.target.value)}
                className={inputCls}
              />
            </label>
          )}
        </div>

        <label className="mt-2 flex flex-col gap-1">
          <span className="text-[11px] font-semibold text-slate-500">
            Note on the deal <span className="font-normal text-slate-400">— printed on the document</span>
          </span>
          <input
            name="sale_note"
            value={saleNote}
            onChange={(e) => setSaleNote(e.target.value)}
            placeholder="Anything agreed that the lines do not say."
            className={inputCls}
          />
        </label>

        {dealKind === "consignment" && (
          <p className="mt-2 text-[11px] text-slate-500">
            The document will read <strong>Sale &amp; Profit-Share Agreement</strong>, list
            quantities without prices, and state the {splitPct || 50}/{100 - Number(splitPct || 50)} split.
          </p>
        )}
      </div>

      {/* Freight, and whose money it was.

          Only OUR freight becomes an expense — it is ordinary money out and
          every finance figure picks it up without knowing this field exists.
          Freight the client paid is recorded against the sale and never summed
          as a cost, because booking somebody else's payment as our expense
          would understate the profit on the deal. */}
      <div className="grid gap-2 sm:grid-cols-[1fr_auto]">
        <label className="flex flex-col gap-1">
          <span className="text-xs font-medium text-slate-500">Shipping cost (optional)</span>
          <input
            name="freight"
            type="number"
            step="0.01"
            min="0"
            placeholder="0.00"
            value={freight}
            onChange={(e) => setFreight(e.target.value)}
            className={inputCls}
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-xs font-medium text-slate-500">Paid by</span>
          <select
            name="freight_paid_by"
            value={freightPayer}
            onChange={(e) => setFreightPayer(e.target.value as "us" | "client")}
            className={inputCls}
          >
            <option value="us">Us</option>
            <option value="client">The client</option>
          </select>
        </label>
      </div>
      {Number(freight) > 0 && (
        <p className="-mt-1 text-[11px] text-slate-400">
          {freightPayer === "us"
            ? "Filed as a shipping expense against this sale, so it counts on Finance."
            : "Recorded on the sale for the record. Not your money, so it is not counted as a cost."}
        </p>
      )}

      {/* The invoice upload was removed. A client sale generates its own document
          now — invoice or consignment agreement — so a box asking for one to be
          attached was asking for the thing the page had just produced. */}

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

      {/* `SubmitButton`, not a plain button, and for the reason written on that
          component: a button that still looks clickable while a server action is
          in flight invites a second click.

          This is the form where that costs the most. Moving a pallet is hundreds
          of round trips and takes real seconds, and the page says nothing while
          it works. On 27 Aug VIP Order #010 was pressed four times: 421 units
          were meant to go and 802 went, because every press moved whatever was
          still on the shelf. The document was right; the shelf was not.

          The same mistake had already been made and fixed once on the Add Client
          form. It was never carried to the one that moves stock. */}
      <div>
        <SubmitButton pendingLabel="Shipping…" disabled={totalUnits === 0}>
          {totalUnits === 0
            ? "Nothing selected"
            : `Ship ${totalUnits} unit${totalUnits === 1 ? "" : "s"}${
                lineCount > 1 ? ` · ${lineCount} lines` : ""
              }`}
        </SubmitButton>
      </div>
    </form>
  );
}

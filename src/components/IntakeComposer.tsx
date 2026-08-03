"use client";

import { useMemo, useRef, useState, useTransition } from "react";
import type { CatalogModel } from "@/lib/types";
import { inputCls } from "@/components/ui";
import { checkReturnRefAction } from "@/app/admin/intake/actions";
import BatchOptions from "@/components/BatchOptions";

/**
 * Logging stock in, rebuilt around the four things that actually happen.
 *
 * What it replaced, and why each piece had to go:
 *
 * - **A switch labelled "New stock / Returns batch."** A switch reads as *on
 *   turns the label on*, so flipping it looked like it was selecting new stock
 *   when it was doing the opposite. There is no correct label for a two-state
 *   control over four states.
 * - **A Type dropdown** holding shipment / existing / delivery. Three of the
 *   four kinds hidden inside a control that shows one at a time, next to a
 *   switch holding the fourth. The same decision in two different widgets.
 * - **A wall of every model in the catalogue**, 260-odd number boxes, to log the
 *   two machines actually in front of you.
 * - **A Shipment dropdown marked "(optional)"** — for the tag the owner uses to
 *   judge whether a shipment made money. Optional is how that tag goes missing.
 *
 * So: the kind is **four cards, always all visible**, because it is one choice
 * between four peers and each changes what the rest of the form asks. A truck
 * then *must* be named — pick the one it came off or start a new one, no "none".
 * And models are searched, not scrolled: type, pick, it becomes a row.
 *
 * The condition and start-stage picker is untouched and rendered by the page,
 * because it already works.
 *
 * Field names are deliberately identical to the old form — `kind`,
 * `shipment_id`, `new_shipment`, `qty_<model>`, `rma_<model>` — so the server
 * action did not have to change for a visual rebuild.
 */

type Kind = "shipment" | "delivery" | "existing" | "returns";

const KINDS: {
  value: Kind;
  label: string;
  hint: string;
  icon: string;
  ring: string;
  chip: string;
  /** The wash over the whole form once this kind is chosen. */
  wash: string;
  /** The rail down the side, so the choice is visible even scrolled away. */
  rail: string;
}[] = [
  {
    value: "existing",
    wash: "bg-slate-100/70 ring-slate-300",
    rail: "bg-slate-400",
    label: "Existing stock",
    hint: "Already in the building",
    icon: "🏠",
    ring: "border-slate-700 bg-slate-100",
    chip: "bg-slate-200 text-slate-800",
  },
  {
    value: "shipment",
    wash: "bg-sky-50 ring-sky-300",
    rail: "bg-sky-500",
    label: "Shipment",
    hint: "Came off a truck",
    icon: "🚚",
    ring: "border-sky-500 bg-sky-50",
    chip: "bg-sky-100 text-sky-900",
  },
  {
    value: "delivery",
    wash: "bg-violet-50 ring-violet-300",
    rail: "bg-violet-500",
    label: "Delivery",
    hint: "Stock we ordered in",
    icon: "📦",
    ring: "border-violet-500 bg-violet-50",
    chip: "bg-violet-100 text-violet-900",
  },
  {
    value: "returns",
    wash: "bg-amber-50 ring-amber-300",
    rail: "bg-amber-500",
    label: "Returns",
    hint: "Came back from a customer",
    icon: "↩️",
    ring: "border-amber-500 bg-amber-50",
    chip: "bg-amber-100 text-amber-900",
  },
];

interface Row {
  model: string;
  name: string;
  qty: string;
  rma: string;
  check?: { state: "checking" | "ok" | "bad"; message: string };
}

export function IntakeComposer({
  catalog,
  shipments,
  nextShipment,
  isAdmin = false,
}: {
  catalog: CatalogModel[];
  shipments: { id: number; name: string }[];
  /** The number the next truck would get. Trucks are never free-named. */
  nextShipment: string;
  /** Only an admin logs a truck. The server checks this again. */
  isAdmin?: boolean;
}) {
  /* Existing stock leads and is the default: it is far and away the most
     common thing logged, so the form should already be answering the usual
     question by the time anyone looks at it. */
  const [kind, setKind] = useState<Kind>("existing");
  const [rows, setRows] = useState<Row[]>([]);
  const [query, setQuery] = useState("");
  const [shipmentId, setShipmentId] = useState<string>(
    shipments.length ? String(shipments[shipments.length - 1].id) : "new"
  );
  const [, startCheck] = useTransition();
  const searchRef = useRef<HTMLInputElement>(null);

  const isReturns = kind === "returns";
  const isShipment = kind === "shipment";
  /* Shipments are the owner's alone. A load's tag is what decides whether a
     truck made money, so it is logged by the person who paid for it — a manager
     never sees the card at all, rather than seeing one that refuses them. */
  const kinds = isAdmin ? KINDS : KINDS.filter((k) => k.value !== "shipment");
  const active = KINDS.find((k) => k.value === kind)!;

  /* Only ever ten suggestions. A search that returns two hundred rows is the
     wall this replaced, wearing a text box. */
  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    const taken = new Set(rows.map((r) => r.model));
    return catalog
      .filter(
        (m) =>
          !taken.has(m.model_number) &&
          ((m.item_name ?? "").toLowerCase().includes(q) ||
            m.model_number.toLowerCase().includes(q))
      )
      .slice(0, 10);
  }, [query, catalog, rows]);

  const add = (m: CatalogModel) => {
    setRows((r) => [
      ...r,
      { model: m.model_number, name: m.item_name ?? m.model_number, qty: "", rma: "" },
    ]);
    setQuery("");
    searchRef.current?.focus();
  };

  const patch = (model: string, p: Partial<Row>) =>
    setRows((r) => r.map((x) => (x.model === model ? { ...x, ...p } : x)));

  /* Checked when the bench moves on from the box, never on a button — a button
     is a step that can be skipped, and a skipped check is the phantom link this
     exists to prevent. */
  const check = (model: string, value: string) => {
    const typed = value.trim();
    if (!typed) return patch(model, { check: undefined });
    patch(model, { check: { state: "checking", message: "Checking…" } });
    startCheck(async () => {
      const r = await checkReturnRefAction(typed);
      patch(model, { check: { state: r.ok ? "ok" : "bad", message: r.message } });
    });
  };

  return (
    /* The chosen kind washes the entire form, not just the card that was
       clicked. Every question below means something different depending on this
       one answer, so a quiet outline on a small tile was not carrying enough —
       a batch logged as the wrong kind is wrong for good. The colour, the rail
       down the side and the card lifting off the page all say the same thing at
       once, and the transition makes the change impossible to miss even if you
       looked away as you clicked. */
    <div
      key={kind}
      className={`relative flex animate-[fadeIn_180ms_ease-out] flex-col gap-5 rounded-2xl p-4 pl-6 ring-2 transition-colors duration-300 ${active.wash}`}
    >
      <span
        aria-hidden="true"
        className={`absolute left-0 top-0 h-full w-2 rounded-l-2xl transition-colors duration-300 ${active.rail}`}
      />
      <input type="hidden" name="kind" value={kind} />

      {/* 1 — what kind of intake. Four peers, all on screen, because this
             decides what every question below means. */}
      <div>
        <div className="mb-2 text-sm font-medium text-slate-600">What are you logging?</div>
        <div className={`grid grid-cols-2 gap-2 ${kinds.length > 3 ? "lg:grid-cols-4" : "lg:grid-cols-3"}`}>
          {kinds.map((k) => {
            const on = kind === k.value;
            return (
              <button
                key={k.value}
                type="button"
                onClick={() => setKind(k.value)}
                aria-pressed={on}
                className={`rounded-xl border-2 p-3 text-left transition-all duration-200 ${
                  on
                    ? `${k.ring} scale-[1.04] shadow-lg`
                    : "border-slate-200 bg-white opacity-60 hover:opacity-100 hover:border-slate-300"
                }`}
              >
                <div className="text-2xl leading-none">{k.icon}</div>
                <div className="mt-1.5 text-sm font-bold text-slate-900">{k.label}</div>
                <div className="text-[11px] leading-snug text-slate-500">{k.hint}</div>
              </button>
            );
          })}
        </div>
      </div>

      {/* 2 — name it, before anything is added to it. You name the box, then
             you fill the box; asking what is in it before it has a name reads
             backwards. Trucks are exempt: a load is already identified by its
             number, and a second name for the same thing is a second way to
             get it wrong. The server derives one. */}
      {!isShipment && (
        <label className="flex max-w-md flex-col gap-1">
          <span className="text-xs font-medium text-slate-500">
            Name this batch <span className="font-normal text-slate-400">— optional</span>
          </span>
          <input
            name="name"
            placeholder={
              rows.length
                ? `Leave blank for "${
                    isReturns ? "Returns" : "Stock"
                  } — ${rows[0].name} ${rows.length > 1 ? `+${rows.length - 1} more` : `x${rows[0].qty || 1}`}"`
                : "Named from what is in it, if you leave this blank"
            }
            className={inputCls}
          />
        </label>
      )}

      {/* 2 — which truck. Required, and only for a shipment.

             Trucks are **numbered, never named**. A free text box invites
             "shipment 3", "Shipment 3 ", "3rd truck" and "SHIPMENT3" to be four
             different trucks, and this tag is the one the owner uses to judge
             whether a load made money — it has to be exact or it is worthless.
             So the only two moves are: add to a truck that exists, or start the
             next one. Shipment 4 cannot exist before Shipment 3. */}
      {isShipment && (
        <div className="rounded-xl border-2 border-sky-200 bg-sky-50/60 p-3">
          <div className="text-sm font-semibold text-sky-900">Which truck?</div>
          <p className="mt-0.5 text-[11px] text-sky-800">
            Every machine is tagged with it, and that tag is how a whole load gets judged
            later. Add to one that is still being unloaded, or start the next.
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            {shipments.map((sh) => (
              <button
                key={sh.id}
                type="button"
                onClick={() => setShipmentId(String(sh.id))}
                className={`rounded-lg border px-3 py-1.5 text-sm font-medium transition ${
                  shipmentId === String(sh.id)
                    ? "border-sky-600 bg-sky-600 text-white"
                    : "border-sky-300 bg-white text-sky-900 hover:border-sky-500"
                }`}
              >
                {sh.name}
              </button>
            ))}
            <button
              type="button"
              onClick={() => setShipmentId("new")}
              className={`rounded-lg border px-3 py-1.5 text-sm font-semibold transition ${
                shipmentId === "new"
                  ? "border-sky-600 bg-sky-600 text-white"
                  : "border-dashed border-sky-400 bg-white text-sky-700 hover:border-sky-600"
              }`}
            >
              ＋ Start {nextShipment}
            </button>
          </div>
          <input type="hidden" name="shipment_id" value={shipmentId} />
          {shipmentId === "new" && (
            <>
              <input type="hidden" name="new_shipment" value={nextShipment} />
              <p className="mt-2 text-xs font-semibold text-sky-900">
                This load starts {nextShipment}.
              </p>
            </>
          )}
        </div>
      )}

      {/* 3 — what is in it. Searched, not scrolled. */}
      <div>
        <div className="mb-2 text-sm font-medium text-slate-600">
          {isReturns ? "What came back?" : "What is in it?"}
        </div>

        <div className="relative max-w-md">
          <input
            ref={searchRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                if (matches[0]) add(matches[0]);
              }
            }}
            placeholder="Type a model or a name…"
            className={inputCls}
          />
          {matches.length > 0 && (
            <div className="absolute z-20 mt-1 w-full overflow-hidden rounded-xl border border-slate-200 bg-white shadow-lg">
              {matches.map((m) => (
                <button
                  key={m.model_number}
                  type="button"
                  onClick={() => add(m)}
                  className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left hover:bg-sky-50"
                >
                  <span className="min-w-0 truncate text-sm font-medium">{m.item_name}</span>
                  <span className="shrink-0 font-mono text-[11px] text-slate-400">
                    {m.model_number}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>

        {rows.length === 0 ? (
          <p className="mt-3 rounded-lg border border-dashed border-slate-300 px-3 py-6 text-center text-sm text-slate-400">
            Nothing added yet. Search above and pick a model.
          </p>
        ) : (
          <div className="mt-3 flex flex-col gap-2">
            {rows.map((r) => (
              <div
                key={r.model}
                className={`rounded-xl border p-3 ${
                  isReturns ? "border-amber-300 bg-amber-50/50" : "border-slate-200 bg-white"
                }`}
              >
                <div className="flex items-center gap-3">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold">{r.name}</span>
                    <span className="block font-mono text-[11px] text-slate-400">{r.model}</span>
                  </span>
                  <input
                    type="number"
                    name={`qty_${r.model}`}
                    min="1"
                    value={r.qty}
                    onChange={(e) => patch(r.model, { qty: e.target.value })}
                    /* On returns a blank box means one: they arrive one at a
                       time, so asking for a "1" is a keystroke with one right
                       answer. */
                    placeholder={isReturns ? "1" : "0"}
                    className="w-20 rounded-lg border border-slate-300 px-2 py-1.5 text-right text-sm focus:border-sky-500 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setRows((x) => x.filter((y) => y.model !== r.model))}
                    aria-label={`Remove ${r.name}`}
                    className="shrink-0 rounded-lg px-2 py-1 text-slate-400 hover:bg-red-50 hover:text-red-600"
                  >
                    ✕
                  </button>
                </div>

                {isReturns && (
                  <div className="mt-2 border-t border-amber-200 pt-2">
                    {Number(r.qty || 1) > 1 ? (
                      <p className="text-[11px] leading-snug text-amber-800">
                        {r.qty} machines on one row, so no single return ID applies. Add them
                        as separate rows to attach one, or link them afterwards.
                      </p>
                    ) : (
                      <>
                        <input
                          name={`rma_${r.model}`}
                          value={r.rma}
                          onChange={(e) => patch(r.model, { rma: e.target.value })}
                          onBlur={(e) => check(r.model, e.target.value)}
                          placeholder="Tracking, order ID or RMA — optional"
                          autoCapitalize="none"
                          autoCorrect="off"
                          spellCheck={false}
                          className={`w-full rounded-lg bg-white px-2 py-1.5 font-mono text-xs focus:outline-none ${
                            r.check?.state === "ok"
                              ? "border-2 border-emerald-500"
                              : r.check?.state === "bad"
                                ? "border-2 border-red-500"
                                : "border border-amber-300 focus:border-amber-500"
                          }`}
                        />
                        {r.check && (
                          <p
                            className={`mt-1 text-[11px] font-medium leading-snug ${
                              r.check.state === "ok"
                                ? "text-emerald-700"
                                : r.check.state === "bad"
                                  ? "text-red-700"
                                  : "text-slate-500"
                            }`}
                          >
                            {r.check.state === "ok" ? "✓ " : ""}
                            {r.check.message}
                          </p>
                        )}
                      </>
                    )}
                  </div>
                )}
              </div>
            ))}
            <p className="text-[11px] text-slate-400">
              {isReturns
                ? "One machine per row unless you say otherwise. The ID is optional and can be added later."
                : `${rows.length} model${rows.length === 1 ? "" : "s"} on this batch.`}
            </p>
          </div>
        )}
      </div>

      {/* 4 — condition and starting stage. Rendered here rather than by the page
             because what a batch can possibly be depends on where it came from,
             and only this component knows that. A delivery is new stock by
             definition; a shipment has just come off a truck, so nobody has
             tested or cleaned it yet. */}
      <BatchOptions kind={kind} />
      {kind === "delivery" && (
        <p className="-mt-2 text-xs text-violet-800">
          A delivery is stock we ordered in, so it is new in the box. Nothing else applies.
        </p>
      )}
      {isShipment && (
        <p className="-mt-2 text-xs text-sky-800">
          Straight off a truck, so nothing has been tested or cleaned yet — those options
          only apply to stock already in the building.
        </p>
      )}

      {/* Said once more where the eye lands before submitting. */}
      <div className="flex items-center gap-2 text-sm">
        <span className={`rounded-lg px-3 py-1.5 font-bold uppercase tracking-wider ${active.chip}`}>
          {active.icon} Logging {active.label}
        </span>
        <span className="text-slate-500">{active.hint}</span>
      </div>
    </div>
  );
}

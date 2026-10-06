"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { CatalogModel, UnitCondition } from "@/lib/types";
import {
  kioskReturnAction, kioskStockAction, kioskShipmentAction, kioskDeliveryAction,
  kioskSignOutAction, kioskReceiveReturnAction, kioskLookupReturnAction,
  type StockGrade,
  type KioskResult, type ReturnGrade, type ScannedReturn,
} from "./actions";
import type { Capability, KioskTrashReason } from "@/lib/kiosk";
import { BatchHistory } from "./BatchHistory";
import { ReturnsHistory } from "./ReturnsHistory";

/**
 * The labelling station. Six thousand machines, so every click is six thousand
 * clicks and every page load is six thousand page loads.
 *
 * Both flows finish in **one** round trip and open the sticker sheet themselves.
 * Nothing asks a second question, nothing needs a mouse: the USB scanner is a
 * keyboard that types a barcode and presses Enter, so the barcode box keeps
 * focus and Enter is always the action.
 *
 * One mode at a time, because a station doing two jobs at once is a station
 * where the wrong one is running. A kiosk shows only the modes an admin granted
 * it, which is how a station becomes returns-only — or deliveries-only —
 * without editing anybody's account.
 */
type Mode = Capability;

/** Where this station was standing: its mode and its truck. */
const STATION_KEY = "kiosk-station";

const GRADE_LABEL: Record<StockGrade, string> = {
  REFURBISHED: "Unprocessed",
  CLEANED: "Cleaned",
  NEW: "New in box",
  BROKEN: "Broken",
};

/* Cleaned is offered on **existing stock only**. A shelf of finished machines
   being labelled after the fact is an ordinary thing; a pallet arriving off a
   truck already cleaned is not, and offering it there would only invite a
   mis-tap that puts untested stock straight into the ready-to-ship pile.

   A delivery follows the truck, not the shelf, for the same reason: it arrived
   from outside this morning, so nobody here has cleaned it. New in box stays,
   because bought-in stock is very often exactly that. */
const GRADES: Record<string, StockGrade[]> = {
  existing: ["REFURBISHED", "CLEANED", "NEW", "BROKEN"],
  delivery: ["REFURBISHED", "NEW", "BROKEN"],
  shipment: ["REFURBISHED", "NEW", "BROKEN"],
};

export function KioskStation({
  kioskName,
  capabilities,
  catalog,
  trucks,
  trashReasons,
}: {
  kioskName: string;
  capabilities: Capability[];
  catalog: CatalogModel[];
  trucks: { id: number; name: string }[];
  trashReasons: KioskTrashReason[];
}) {
  /* Only what this station was granted. An admin narrowing a kiosk to
     returns-only means it now, not at the next restart — and every action
     re-checks server side, because a hidden button is not a rule. */
  const modes = capabilities;
  /* Opens on existing stock, because that is the bulk of the work — six
     thousand machines to label against a handful of returns a day. Falls back to
     whatever the station actually holds if it has not been given that one.

     It opened on Returns briefly. The reasoning was that a return is an
     interruption and interruptions deserve the default; in practice the
     labelling run is what somebody sits at this screen all day doing, and
     making it re-choose every page load cost more than it saved. Returns is
     getting its own station anyway, which settles it. */
  const [mode, setMode] = useState<Mode>(
    modes.includes("existing") ? "existing" : modes[0] ?? "returns"
  );
  const [query, setQuery] = useState("");
  const [model, setModel] = useState<CatalogModel | null>(null);
  const [reference, setReference] = useState("");
  /* The machine's own sticker, when it still has one. Optional: most returns
     arrive with our label long gone, and the carrier label alone has always
     been enough. Kept beside the reference rather than sharing one box, because
     they are two different facts and either can be present without the other. */
  const [serialRef, setSerialRef] = useState("");
  const [qty, setQty] = useState("");
  /* Not a UnitCondition: "broken" is not a state a machine is stocked in, it is
     one that never joins stock. A pallet routinely carries a few dead on
     arrival, and they still count against the load. */
  const [condition, setCondition] = useState<StockGrade>("REFURBISHED");
  /* Cycles a single line. Broken is only in the ring on truck stock, because
     that is the only place it is offered. */
  const nextGrade = (g: StockGrade): StockGrade => {
    const ring = GRADES[mode] ?? GRADES.existing;
    return ring[(ring.indexOf(g) + 1) % ring.length];
  };
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<KioskResult | null>(null);
  const [truckId, setTruckId] = useState<string>(trucks[0] ? String(trucks[0].id) : "");
  /* What the last scan turned out to be. On returns the label identifies the
     machine, so there is nothing to choose before scanning — this is filled in
     by the scan itself. */
  const [scanned, setScanned] = useState<ScannedReturn | null>(null);
  /* Trash asks one more question before it commits: why. Set while the reason
     buttons are up, cleared the moment the machine is done with. */
  const [askingWhy, setAskingWhy] = useState(false);
  /* Where this station was standing. The sticker sheet now opens in the same
     tab — a labelling run used to leave a tab behind per batch — so coming back
     is a fresh page load, and without this the worker would land on the default
     mode and the first truck every time. On a six-thousand machine run that is
     thousands of taps spent re-choosing what they had already chosen.

     **The last mode used is the mode it opens in, for good.** This comment
     used to describe the saving while nothing did it, so every sheet printed
     sent Jason back to Existing stock and a truck run carried on there unseen.
     Owner, 6 Oct 2026: *"make it that it saves the mode that you last used."*
     localStorage rather than sessionStorage, so a reload or a station reopened
     tomorrow keeps it too. A mode or truck the station no longer holds is
     ignored and the default stands. */
  const [restored, setRestored] = useState(false);
  /* Read after mount, not in the initial state: the server renders this page
     without any storage, and starting from the saved mode there would hand the
     browser markup that disagrees with the server's. One extra render on
     arrival is the price. */
  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(STATION_KEY) ?? "null") as
        { mode?: string; truckId?: string } | null;
      if (saved?.mode && modes.includes(saved.mode as Mode)) setMode(saved.mode as Mode);
      if (saved?.truckId && trucks.some((t) => String(t.id) === saved.truckId)) setTruckId(saved.truckId);
    } catch {
      // storage blocked or unreadable: the default mode stands
    }
    setRestored(true);
    // Read once, on arrival.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  /* eslint-enable react-hooks/set-state-in-effect */
  useEffect(() => {
    if (!restored) return;
    try {
      localStorage.setItem(STATION_KEY, JSON.stringify({ mode, truckId }));
    } catch {
      // storage blocked: the station still works, it just forgets
    }
  }, [restored, mode, truckId]);
  const [scanning, setScanning] = useState(false);
  /* Bumped after every print so the history below picks the new batch up
     without the operator reloading anything. */
  const [printed, setPrinted] = useState(0);
  /* A pallet is mixed, so lines are collected before anything prints. Forcing
     one model per batch meant one print run per model and a stack of sheets for
     a single pallet. */
  /* Each line carries **its own** grade. It used to be one setting for the whole
     batch, so marking a single dead machine wrote off every line on the sheet —
     five machines condemned to record one. A mixed pallet is the normal case,
     and "two of these are broken" is a thing about those two, not about the
     pallet. */
  const [lines, setLines] = useState<
    { model: string; name: string; qty: number; grade: StockGrade }[]
  >([]);

  const scanRef = useRef<HTMLInputElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const qtyRef = useRef<HTMLInputElement>(null);

  /* The scanner types into whatever has focus, so the barcode box takes it back
     the moment there is nothing else to do. */
  useEffect(() => {
    if (mode === "returns") scanRef.current?.focus();
    else searchRef.current?.focus();
  }, [mode, model, scanned]);

  /* Ranked, not merely filtered.
     A plain substring match ordered the whole catalog alphabetically and showed
     the first eight, which buried anything specific: "espresso" matches 99
     products — "Nespresso" contains "espresso" — so a travel mug sat at #55 and
     simply did not exist as far as the bench was concerned. Nothing on screen
     said results had been cut.

     So: an exact model number first, then things that *start* with what was
     typed, then a word beginning with it, then anything containing it. A
     specific word now wins over a common one, and `total` lets the list say
     when it is holding some back. */
  const MAX_MATCHES = 8;
  const { matches, total } = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return { matches: [], total: 0 };
    const scored: { m: CatalogModel; score: number }[] = [];
    for (const m of catalog) {
      const name = (m.item_name ?? "").toLowerCase();
      const code = m.model_number.toLowerCase();
      let score = -1;
      if (code === q) score = 0;
      else if (code.startsWith(q) || name.startsWith(q)) score = 1;
      else if (name.split(/[\s,()/-]+/).some((w) => w.startsWith(q))) score = 2;
      else if (name.includes(q) || code.includes(q)) score = 3;
      if (score >= 0) scored.push({ m, score });
    }
    scored.sort(
      (a, b) => a.score - b.score || (a.m.item_name ?? "").localeCompare(b.m.item_name ?? "")
    );
    return { matches: scored.slice(0, MAX_MATCHES).map((x) => x.m), total: scored.length };
  }, [query, catalog]);

  /* One lookup for both boxes. Pressing Enter in either sends whatever is in
     both, so the bench can fill them in any order and never has to think about
     which field it is standing in. */
  async function lookUp() {
    const ref = reference.trim();
    const ser = serialRef.trim();
    if ((!ref && !ser) || scanning) return;
    setScanning(true);
    setResult(null);
    setAskingWhy(false);
    try {
      const s = await kioskLookupReturnAction(ref, ser);
      setScanned(s);
      if (!s.ok) setResult({ ok: false, message: s.message });
    } finally {
      setScanning(false);
    }
  }

  function reset(keepModel: boolean) {
    setReference("");
    setSerialRef("");
    setQty("");
    if (!keepModel) {
      setModel(null);
      setQuery("");
    }
  }

  async function go(grade?: ReturnGrade, trashReasonId?: number) {
    if (busy) return;
    if (mode === "returns" ? !scanned?.model : lines.length === 0) return;
    setBusy(true);
    setResult(null);
    try {
      const res =
        mode === "returns"
          ? scanned?.serial
            ? /* Our own sticker: the machine exists, so nothing is created and
                 nothing prints. */
              await kioskReceiveReturnAction(
                scanned.serial,
                grade ?? "unprocessed",
                trashReasonId ?? null,
                reference
              )
            : await kioskReturnAction(
                scanned?.model ?? "",
                grade ?? "unprocessed",
                reference,
                trashReasonId ?? null
              )
          : mode === "shipment"
            ? await kioskShipmentAction(Number(truckId), lines, condition)
            : mode === "delivery"
              ? await kioskDeliveryAction(lines, condition)
              : await kioskStockAction(lines, condition);
      setResult(res);
      if (res.ok && !res.printUrl) {
        /* Booked back in on its own label — there is no sheet, so the station
           simply clears itself for the next box. */
        setScanned(null);
        setAskingWhy(false);
        setReference("");
        setSerialRef("");
        setPrinted((n) => n + 1);
      }
      if (res.ok && res.printUrl) {
        /* Cleared so the next box can be scanned straight away — the scan is the
           whole gesture and nothing should be left over from the last one. */
        setScanned(null);
        setAskingWhy(false);
        setLines([]);
        setPrinted((n) => n + 1);
        /* Straight to the stickers, **in this tab**. It used to open a new one
           per batch so the station kept its state; a day of labelling then
           ended with a tab for every batch printed, which on a touchscreen is
           worse than the problem it solved. The station now writes down where
           it was standing instead, so "← Back to the station" returns to the
           same mode and the same truck. */
        reset(mode === "returns");
        window.location.assign(res.printUrl);
      }
    } catch {
      setResult({ ok: false, message: "That did not go through. Try again." });
    } finally {
      setBusy(false);
    }
  }

  /** Put the chosen model on the list and clear the picker for the next one. */
  /* Tapping a condition sets it on **everything already on the sheet**, not only
     on the next thing added.

     It used to set only the default for the next line, while sitting below the
     list — so it read as "these are new" and did nothing. Three KF7170 and three
     KF5650WH were labelled and printed as used because of it, and nothing on
     screen said otherwise. A control that looks like it changes what you can see
     has to change what you can see.

     Per-line grading survives: a line's own badge still cycles it afterwards,
     which is how a mixed pallet is built. */
  const applyCondition = (c: StockGrade) => {
    setCondition(c);
    setLines((x) => {
      const merged: typeof x = [];
      for (const l of x) {
        const hit = merged.find((y) => y.model === l.model);
        if (hit) hit.qty += l.qty;
        else merged.push({ ...l, grade: c });
      }
      return merged;
    });
  };

  const addLine = () => {
    const n = Math.floor(Number(qty));
    if (!model || !Number.isFinite(n) || n < 1) return;
    setLines((x) => {
      /* Merged on model **and** grade: two good Magnificas are one line, but a
         good one and a broken one are not the same thing and must not add up. */
      const existing = x.find((y) => y.model === model.model_number && y.grade === condition);
      if (existing) {
        return x.map((y) =>
          y.model === model.model_number && y.grade === condition ? { ...y, qty: y.qty + n } : y
        );
      }
      return [
        ...x,
        {
          model: model.model_number,
          name: model.item_name ?? model.model_number,
          qty: n,
          grade: condition,
        },
      ];
    });
    setQty("");
    setModel(null);
    setQuery("");
    setTimeout(() => searchRef.current?.focus(), 30);
  };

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
          <button className="press text-xs text-slate-400 underline">sign this station out</button>
        </form>
      </div>

      {/* Mode. Big, because getting this wrong mislabels a whole run. Only the
          modes this station holds are shown at all. */}
      <div className={`grid gap-3 ${modes.length === 3 ? "grid-cols-3" : "grid-cols-2"}`}>
        {(
          [
            ["returns", "Returns", "Scan the label, pick the condition"],
            ["existing", "Existing stock", "Type the model and how many"],
            ["delivery", "Deliveries", "Bought in, arrived by courier"],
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
              setCondition((c) => ((GRADES[m] ?? GRADES.existing).includes(c) ? c : "REFURBISHED"));
            }}
            className={`press rounded-2xl border-2 p-4 text-left transition ${
              mode === m
                ? m === "returns"
                  ? "border-amber-500 bg-amber-50"
                  : m === "shipment"
                    ? "border-violet-500 bg-violet-50"
                    : "border-sky-500 bg-sky-50"
                : "border-slate-200 bg-[var(--color-pane)] opacity-60 hover:opacity-100"
            }`}
          >
            <div className="text-lg font-bold text-slate-900">{label}</div>
            <div className="text-xs text-slate-500">{hint}</div>
          </button>
        ))}
      </div>

      {/* Returns: the label says which machine it is, so nothing is chosen
          before the scan. Picking a model from a list first was backwards — it
          asked the bench for a fact the barcode already carries, six thousand
          times over. */}
      {mode === "returns" ? (
        <>
          {/* Two boxes, because they are two different facts. The carrier label
              says what the customer sent back, why, and what was refunded. The
              sticker says which machine is actually on the bench and which order
              it left on. Either alone is enough; both together can be checked
              against each other, and a mismatch caught here is a mismatch that
              never reaches the books. */}
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <div className="mb-1 text-sm font-semibold text-slate-600">Return label</div>
              <input
                ref={scanRef}
                value={reference}
                onChange={(e) => setReference(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    lookUp();
                  }
                }}
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                placeholder="Tracking, order ID or RMA"
                className="w-full rounded-xl border-2 border-amber-300 px-4 py-4 font-mono text-lg focus:border-amber-500 focus:outline-none"
              />
            </div>
            <div>
              <div className="mb-1 text-sm font-semibold text-slate-600">
                Machine serial{" "}
                <span className="font-normal text-slate-400">— if it still has our sticker</span>
              </div>
              <input
                value={serialRef}
                onChange={(e) => setSerialRef(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    lookUp();
                  }
                }}
                autoCapitalize="characters"
                autoCorrect="off"
                spellCheck={false}
                placeholder="Optional — scan our QR code"
                className="w-full rounded-xl border-2 border-sky-300 px-4 py-4 font-mono text-lg focus:border-sky-500 focus:outline-none"
              />
            </div>
          </div>

          {(reference.trim() || serialRef.trim()) && !scanned?.ok && (
            <button
              type="button"
              onClick={lookUp}
              disabled={scanning}
              className="press rounded-xl bg-slate-900 px-5 py-3 text-base font-bold text-white disabled:opacity-60"
            >
              {scanning ? "Looking it up…" : "Look it up"}
            </button>
          )}

          {scanning && <p className="text-sm font-semibold text-slate-500">Looking it up…</p>}

          {scanned?.ok && (
            <>
              <div className="relative rounded-xl border-2 border-slate-300 bg-[var(--color-pane)] px-4 py-3">
                {/* What it was sold as, in the corner. The bench decides
                    differently for a machine that went out sealed, and this is
                    the moment they decide. Read at lookup, before anything is
                    re-graded. */}
                {scanned.soldNew !== undefined && (
                  <span
                    className={`absolute right-3 top-3 rounded-full px-2.5 py-1 text-[11px] font-bold uppercase tracking-wider ${
                      scanned.soldNew
                        ? "bg-emerald-600 text-white"
                        : "bg-slate-100 text-slate-500"
                    }`}
                  >
                    {scanned.soldNew ? "Sold new" : "Sold used"}
                  </span>
                )}
                <div className="pr-24 text-xl font-bold text-slate-900">{scanned.modelName}</div>

                {/* What the label said */}
                {scanned.labelOrderId || scanned.reason || scanned.refunded ? (
                  <div className="mt-1 text-xs text-slate-600">
                    <span className="font-semibold text-amber-700">Label:</span>{" "}
                    {scanned.reason ?? "no reason given"}
                    {scanned.refunded ? ` · $${scanned.refunded.toFixed(2)} refunded` : ""}
                    {scanned.labelOrderId ? ` · order ${scanned.labelOrderId}` : ""}
                  </div>
                ) : null}

                {/* What our sticker said */}
                {scanned.serial && (
                  <div className="mt-0.5 text-xs text-slate-600">
                    <span className="font-semibold text-sky-700">Sticker:</span>{" "}
                    <span className="font-mono">{scanned.serial}</span>
                    {scanned.orderId ? ` · sold on order ${scanned.orderId}` : ""}
                    <span className="ml-1 font-semibold text-sky-700">— no new label needed</span>
                  </div>
                )}

                {/* Do they agree? Only asked when both were given. */}
                {scanned.matched === true && (
                  <div className="mt-2 rounded-lg bg-emerald-50 px-3 py-2 text-sm font-bold text-emerald-800">
                    ✓ They match. {scanned.matchNote}
                  </div>
                )}
                {scanned.matched === false && (
                  <div className="mt-2 rounded-lg bg-red-50 px-3 py-2 text-sm font-bold text-red-800">
                    ✗ These do not match. {scanned.matchNote}
                    <span className="mt-0.5 block text-xs font-normal">
                      Check you have the right box for this machine before carrying on.
                    </span>
                  </div>
                )}
                {/* Neutral, not a warning. Nothing here is wrong — it is
                    telling the bench what is about to be recorded. */}
                {scanned.matched === null && scanned.matchNote && (
                  <div className="mt-2 rounded-lg bg-sky-50 px-3 py-2 text-xs font-medium text-sky-800">
                    {scanned.matchNote}
                  </div>
                )}
                {scanned.serialNote && !scanned.serial && (
                  <div className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800">
                    Serial box: {scanned.serialNote}
                  </div>
                )}
              </div>

              {/* The only thing left for a person to decide is the condition,
                  because it is the one thing the label cannot say. */}
              {/* Four now. A machine that came back dead is still labelled and
                  still counted as a return — the refund went out either way —
                  it simply never enters the work queue. Where it then goes is
                  decided by its model, the same as at the tester's station. */}
              {askingWhy ? (
                /* Why it is being thrown out. One more tap, and only on trash —
                   every other grade still finishes in a single gesture. The
                   machine is still in their hands at this point, so this is the
                   only moment the reason can be had at all. */
                <div className="flex flex-col gap-2">
                  <div className="text-sm font-semibold text-slate-600">
                    Why is it being thrown out?
                  </div>
                  {trashReasons.map((r) => (
                    <button
                      key={r.id}
                      type="button"
                      disabled={busy}
                      onClick={() => go("trash", r.id)}
                      className="press rounded-2xl bg-red-600 px-4 py-6 text-lg font-bold text-white disabled:opacity-60"
                    >
                      {r.label}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => setAskingWhy(false)}
                    className="press rounded-xl border-2 border-slate-300 px-4 py-3 text-base font-semibold text-slate-600"
                  >
                    Back
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-4 gap-2">
                  {(
                    [
                      ["unprocessed", "Unprocessed", "bg-slate-900", ""],
                      ["used", "Used", "bg-sky-600", "ready to sell"],
                      ["new", "New in box", "bg-emerald-600", ""],
                      ["trash", "Trash", "bg-red-600", "dead on arrival"],
                    ] as [ReturnGrade, string, string, string][]
                  ).map(([g, label, colour, hint]) => (
                    <button
                      key={g}
                      type="button"
                      disabled={busy}
                      onClick={() => (g === "trash" ? setAskingWhy(true) : go(g))}
                      className={`press rounded-2xl ${colour} px-2 py-6 text-base font-bold text-white disabled:opacity-60`}
                    >
                      {label}
                      {hint && <span className="mt-0.5 block text-xs font-normal opacity-80">{hint}</span>}
                    </button>
                  ))}
                </div>
              )}
            </>
          )}
        </>
      ) : (
        <>
          {/* Which machine. Restored: replacing the returns branch took this
              search with it, so Existing stock and Truck stock rendered nothing
              at all — there was no way to choose a model, and everything below
              is gated on having one. */}
          <div>
            <div className="mb-1 text-sm font-semibold text-slate-600">
              {model ? "Machine" : "Which machine?"}
            </div>
            {model ? (
              <button
                type="button"
                onClick={() => reset(false)}
                className="press flex w-full items-center justify-between rounded-xl border-2 border-slate-900 bg-[var(--color-pane)] px-4 py-3 text-left"
              >
                <span>
                  <span className="block text-lg font-bold">
                    {model.item_name ?? model.model_number}
                  </span>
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
                {/* A list that hides results has to say so. "espresso" matches
                    99 products, because "Nespresso" contains it — showing eight
                    of them silently is how a travel mug at #55 came to look
                    like a missing product. */}
                {(matches.length > 0 || query.trim().length >= 2) && (
                  <div className="pane absolute z-20 mt-1 w-full overflow-hidden">
                    {matches.length === 0 && (
                      <div className="px-4 py-3 text-sm text-slate-500">
                        Nothing matches “{query.trim()}”.
                      </div>
                    )}
                    {matches.map((m) => (
                      <button
                        key={m.model_number}
                        type="button"
                        onClick={() => pick(m)}
                        className="press flex w-full items-center justify-between gap-3 px-4 py-3 text-left hover:bg-sky-50"
                      >
                        <span className="truncate font-medium">{m.item_name}</span>
                        <span className="shrink-0 font-mono text-xs text-slate-400">
                          {m.model_number}
                        </span>
                      </button>
                    ))}
                    {total > matches.length && (
                      <div className="border-t border-slate-100 bg-slate-50 px-4 py-2 text-xs text-slate-500">
                        Showing {matches.length} of {total} — keep typing to narrow it down.
                      </div>
                    )}
                  </div>
                )}

              </div>
            )}
          </div>

      {/* Which truck, always on screen and before anything is chosen. It was
          hidden until a model had been picked, so the operator could load a
          whole pallet without ever being told where it was going. */}
      {mode === "shipment" && trucks.length === 0 && (
        <div className="rounded-xl border-2 border-amber-300 bg-amber-50 p-3 text-sm font-semibold text-amber-900">
          No open trucks. Start one from Inventory → Shipments first.
        </div>
      )}
      {mode === "shipment" && trucks.length > 0 && (
        <div className="rounded-xl border-2 border-violet-300 bg-violet-50 p-3">
          <div className="mb-1 text-sm font-semibold text-violet-900">
            Labelling for <span className="font-bold">
              {trucks.find((t) => String(t.id) === truckId)?.name ?? "— pick a truck"}
            </span>
          </div>
          <div className="flex flex-wrap gap-2">
            {trucks.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTruckId(String(t.id))}
                className={`press rounded-lg border-2 px-3 py-2 text-sm font-semibold ${
                  truckId === String(t.id)
                    ? "border-violet-600 bg-violet-600 text-white"
                    : "border-violet-200 bg-white text-violet-800"
                }`}
              >
                {t.name}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Add a model to the batch, then another. Nothing prints until the
          pallet is on the list — a mixed pallet is one batch and one sheet. */}
      {model && (
        <div className="flex items-end gap-3">
          <label className="flex-1">
            <span className="mb-1 block text-sm font-semibold text-slate-600">How many?</span>
            <input
              ref={qtyRef}
              type="number"
              min="1"
              value={qty}
              onChange={(e) => setQty(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  addLine();
                }
              }}
              placeholder="0"
              className="w-full rounded-xl border-2 border-slate-300 px-4 py-3 text-2xl font-bold focus:border-sky-500 focus:outline-none"
            />
          </label>
          <button
            type="button"
            onClick={addLine}
            disabled={!qty || Number(qty) < 1}
            className="press rounded-xl bg-slate-900 px-5 py-4 text-base font-bold text-white disabled:opacity-40"
          >
            Add to batch
          </button>
        </div>
      )}

      {lines.length > 0 && (
        <>
          <div className="rounded-xl border-2 border-slate-200 bg-[var(--color-pane)]">
            {lines.map((l) => (
              <div
                key={`${l.model}|${l.grade}`}
                className="flex items-center gap-3 border-b border-slate-100 px-3 py-2 last:border-0"
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold">{l.name}</span>
                  <span className="block font-mono text-[11px] text-slate-400">{l.model}</span>
                </span>
                {/* Tap to change just this line — the batch buttons above only
                    decide what the next one comes in as. */}
                <button
                  type="button"
                  onClick={() =>
                    setLines((x) =>
                      x.map((y) =>
                        y.model === l.model && y.grade === l.grade
                          ? { ...y, grade: nextGrade(y.grade) }
                          : y
                      )
                    )
                  }
                  className={`press shrink-0 rounded-full px-2.5 py-1 text-[11px] font-bold uppercase tracking-wider ${
                    l.grade === "BROKEN"
                      ? "bg-red-600 text-white"
                      : l.grade === "NEW"
                        ? "bg-emerald-100 text-emerald-800"
                        : "bg-slate-100 text-slate-600"
                  }`}
                >
                  {GRADE_LABEL[l.grade]}
                </button>
                <span className="text-lg font-bold tabular-nums">{l.qty}</span>
                <button
                  type="button"
                  onClick={() =>
                    setLines((x) => x.filter((y) => !(y.model === l.model && y.grade === l.grade)))
                  }
                  aria-label={`Remove ${l.name}`}
                  className="press rounded-lg px-2 py-1 text-slate-400 hover:bg-red-50 hover:text-red-600"
                >
                  ✕
                </button>
              </div>
            ))}
          </div>

          {/* Broken on both stock modes. On a truck it counts a machine that
              turned up dead against the load; on existing stock it writes off
              something already in the building — a shelf clear-out that would
              otherwise mean labelling each machine and then scrapping it one at
              a time at the bench. */}
          {/* Labelled, because an unlabelled row of buttons under a list is read as
              "the condition of that list" — which is now exactly what it is. */}
          <span className="-mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">
            {lines.length > 0 ? "These machines are" : "Machines are"}
          </span>
          <div className="flex flex-wrap gap-2">
            {(GRADES[mode] ?? GRADES.existing).map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => applyCondition(c)}
                className={`press min-w-[6rem] flex-1 rounded-xl border-2 px-3 py-2 text-sm font-semibold ${
                  condition === c
                    ? c === "BROKEN"
                      ? "border-red-600 bg-red-600 text-white"
                      : c === "CLEANED"
                        ? "border-emerald-600 bg-emerald-600 text-white"
                        : "border-slate-900 bg-slate-900 text-white"
                    : "border-slate-200 text-slate-600"
                }`}
              >
                {GRADE_LABEL[c]}
              </button>
            ))}
          </div>

          {condition === "BROKEN" && (
            <p className="-mt-1 rounded-lg bg-red-50 px-3 py-2 text-xs font-semibold text-red-800">
              These get a label and are written off straight away — never into stock.
              {mode === "shipment" ? " They still count against the truck." : ""} Where each one
              goes is decided by its model.
            </p>
          )}

          <button
            type="button"
            disabled={busy || (mode === "shipment" && !truckId)}
            onClick={() => go()}
            className="press rounded-2xl bg-sky-600 px-4 py-6 text-xl font-bold text-white disabled:opacity-60"
          >
            {busy
              ? "Working…"
              : (() => {
                  /* Say what will actually happen. "Write off 5" when one line
                     of five is broken is the bug this button used to describe. */
                  const total = lines.reduce((n, l) => n + l.qty, 0);
                  const broken = lines
                    .filter((l) => l.grade === "BROKEN")
                    .reduce((n, l) => n + l.qty, 0);
                  const where =
                    mode === "shipment"
                      ? ` for ${trucks.find((t) => String(t.id) === truckId)?.name ?? "—"}`
                      : "";
                  if (broken === 0) return `Print ${total} labels${where}`;
                  if (broken === total) return `Write off ${total} machines${where}`;
                  return `Print ${total} labels${where} · ${broken} written off`;
                })()}
          </button>
        </>
      )}

        </>
      )}

      {/* What this station has printed for this mode. A jammed sheet or a closed
          tab used to lose the run entirely — the only link to it was the tab
          that opened when it printed. */}
      {/* Returns are listed by machine, not by batch — one that comes back on
          its own sticker never makes a batch, so the batch list could not see
          it. Stock and truck runs are still batches, because that is exactly
          what they are: a sheet of labels that may need reprinting. */}
      {mode === "returns" ? (
        <ReturnsHistory refreshKey={printed} />
      ) : (
        <BatchHistory kind={mode} refreshKey={printed} />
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
              className="press mt-1 inline-block text-xs font-semibold text-sky-700 underline"
            >
              Open the sticker sheet again
            </a>
          )}
        </div>
      )}
    </div>
  );
}

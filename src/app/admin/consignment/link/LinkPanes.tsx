"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { btnCls, btnSecondary, inputCls } from "@/components/ui";
import { DocumentViewer } from "@/components/DocumentViewer";
import { money2 } from "@/lib/format";
import type {
  DroppedLine,
  LinkDoc,
  LinkRow,
  LinkState,
  SkuOption,
} from "@/lib/consignment-skus";
import {
  confirmManyAction,
  dropLineAction,
  restoreLineAction,
  saveLinkAction,
  unlinkAction,
  attributeLineAction,
  setSupplierAmountAction,
} from "./actions";

type RowState = {
  /** What the person has in the controls right now. "" means nothing chosen. */
  skuId: string;
  qty: string;
  /** What the database holds. `null` means no link is stored for this line. */
  savedSkuId: number | null;
  savedQty: number | null;
  confirmedAt: string | null;
  confirmedBy: string | null;
  /* What history offers for this line. Held in state rather than read off the
     props, because unlinking hands a fresh one back and the row has to show it
     straight away. */
  suggested: LinkState["suggested"];
  busy: boolean;
  error: string | null;
};

function initial(row: LinkRow): RowState {
  /* A stored link wins. Failing that, history pre-selects, and the row says
     Suggested until a person confirms it. Failing both, the dropdown opens
     empty, which is the honest answer for a title nobody has seen before. */
  const skuId = row.skuId ?? row.suggested?.skuId ?? null;
  /* **The quantity is this document's, never another's.** A saved link is a
     decision somebody made about THIS line, so it wins. Otherwise the number
     comes off the document in front of you. A suggestion never contributes a
     quantity — the model repeats between invoices, the quantity never does.
     The server already enforces this; it is repeated here so that no future
     server path can leak another document's number onto the screen. */
  const qty = row.qty ?? row.docQty;
  return {
    skuId: skuId == null ? "" : String(skuId),
    qty: String(qty),
    savedSkuId: row.skuId,
    savedQty: row.qty,
    confirmedAt: row.confirmedAt,
    confirmedBy: row.confirmedBy,
    suggested: row.suggested,
    busy: false,
    error: null,
  };
}

/**
 * The link screen — **the PDF beside the lines**.
 *
 * The person doing this is checking each line against the document as they go,
 * so the document is on the screen while they do it. That is a requirement of
 * the job rather than a nicety: the settlement's own wording is the only thing
 * that says what a line means, and a title in a table with the PDF one tab away
 * is a title being guessed at.
 *
 * On a phone the document sits above the lines, because side by side at 375px
 * is two columns of nothing.
 */
export function LinkPanes({
  doc,
  rows,
  dropped,
  skus,
  targets,
  attributed,
  supplier,
  inferred,
  canEdit,
}: {
  doc: LinkDoc;
  rows: LinkRow[];
  dropped: DroppedLine[];
  skus: SkuOption[];
  /** Deals on the sold side, providers on the placed side. */
  targets: { id: number; label: string }[];
  /** What each line is currently attributed to. Absent means nobody has said. */
  attributed: Record<number, number | null>;
  /** Settlements only: what the document says comes back to us, per line. */
  supplier: Record<number, number | null>;
  /**
   * What the app would work out for each line if nobody said.
   *
   * **"Work it out" read as "nobody knows".** Owner, 4 Sep 2026: *"What is that
   * bullshit — work it out? Why do they all say work it out?"* The inference
   * had an answer the whole time and the control simply refused to show it, so
   * naming it turns a shrug into a statement somebody can agree or disagree
   * with.
   */
  inferred: Record<number, string | null>;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [state, setState] = useState<Record<number, RowState>>(() =>
    Object.fromEntries(rows.map((r) => [r.id, initial(r)]))
  );
  /* Whose line this is, held beside the model link rather than inside it: the
     two are different decisions and either can be made without the other. */
  const [whose, setWhose] = useState<Record<number, string>>(() =>
    Object.fromEntries(rows.map((r) => [r.id, String(attributed[r.id] ?? 0)]))
  );
  const [whoseBusy, setWhoseBusy] = useState<number | null>(null);
  /* What the settlement itself says comes back to us. Typed straight off the
     document's Supplier column, and where it is filled in nothing is computed. */
  const [paid, setPaid] = useState<Record<number, string>>(() =>
    Object.fromEntries(rows.map((r) => [r.id, supplier[r.id] != null ? String(supplier[r.id]) : ""]))
  );
  const [paidBusy, setPaidBusy] = useState<number | null>(null);
  const [bulk, setBulk] = useState<string | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);
  /* Which line the reason box is open for, and what has been typed into it. */
  const [dropping, setDropping] = useState<number | null>(null);
  const [reason, setReason] = useState("");
  const [dropBusy, setDropBusy] = useState(false);
  /* Beside the row, not at the top of the page. A refusal printed next to the
     bulk button is a refusal about a line nobody is looking at. */
  const [dropError, setDropError] = useState<string | null>(null);

  const byId = useMemo(() => new Map(skus.map((s) => [s.id, s])), [skus]);
  const grouped = useMemo(() => {
    const out = new Map<string, SkuOption[]>();
    for (const s of skus) {
      const key = s.active === 1 ? s.category?.trim() || "Uncategorised" : "Retired";
      const list = out.get(key);
      if (list) list.push(s);
      else out.set(key, [s]);
    }
    return [...out.entries()];
  }, [skus]);

  /* **A confirmed line closes.** Owner, 6 Sep 2026: *"Once these items are
     confirmed they should close out and just be displayed based on the data in
     it, and they should not have all the options to edit unless you click the
     edit tab. It's a waste of space and it is prone for errors."*

     Two dropdowns, a units box and a confirm button, on a row whose decision is
     already made, is four ways to undo it by accident on the way past. A
     confirmed row now prints what it says and keeps one Edit button; opening it
     puts the controls back, and confirming closes it again. */
  const [editing, setEditing] = useState<Set<number>>(new Set());
  const openEdit = (id: number) =>
    setEditing((e) => { const n = new Set(e); n.add(id); return n; });
  const closeEdit = (id: number) =>
    setEditing((e) => { const n = new Set(e); n.delete(id); return n; });

  const confirmed = rows.filter((r) => rowState(r).confirmedAt).length;
  /* Both forms written out. "1 of 1 lines confirmed" reads as a screen nobody
     finished, on the one figure this page exists to state. */
  const lineWord = rows.length === 1 ? "line" : "lines";

  /**
   * This row's editing state, falling back to what the server just said.
   *
   * `state` is seeded once, on mount. `rows` is not: it changes under it every
   * time a line is dropped or put back. A line put back therefore arrived in
   * `rows` with no entry here, and the render did `if (!st) return null`, so
   * the header counted seven lines while six were on the screen and one had
   * silently vanished from both lists.
   *
   * Falling back to the server's own view means a row can always draw itself.
   * Rows already being edited keep their unsaved state, because a key that
   * exists still wins.
   */
  function rowState(row: LinkRow): RowState {
    return state[row.id] ?? initial(row);
  }

  function patch(id: number, next: Partial<RowState>) {
    setState((s) => {
      const row = rows.find((r) => r.id === id);
      const base = s[id] ?? (row ? initial(row) : null);
      if (!base) return s;
      return { ...s, [id]: { ...base, ...next } };
    });
  }

  async function save(row: LinkRow, confirm: boolean) {
    const st = rowState(row);
    const skuId = Number(st.skuId);
    const qty = Number(st.qty);
    if (!skuId) {
      patch(row.id, { error: "Choose a model first." });
      return;
    }
    patch(row.id, { busy: true, error: null });
    const res = await saveLinkAction({
      side: doc.side,
      docId: doc.id,
      lineId: row.id,
      skuId,
      qty,
      confirm,
    });
    if ("error" in res) {
      patch(row.id, { busy: false, error: res.error });
      return;
    }
    patch(row.id, {
      busy: false,
      error: null,
      savedSkuId: res.row.skuId,
      savedQty: res.row.qty,
      confirmedAt: res.row.confirmedAt,
      confirmedBy: res.row.confirmedBy,
      /* Saved means settled: the row folds itself away. */
    });
    router.refresh();
  }

  /* Saved the moment it changes. There is no Confirm because there is nothing
     to read against the document: it is a fact the person already has. */
  async function attribute(row: LinkRow, value: string) {
    setWhose((w) => ({ ...w, [row.id]: value }));
    setWhoseBusy(row.id);
    const res = await attributeLineAction({
      side: doc.side,
      docId: doc.id,
      lineId: row.id,
      targetId: Number(value) || null,
    });
    setWhoseBusy(null);
    if ("error" in res) {
      patch(row.id, { error: res.error });
      return;
    }
    router.refresh();
  }

  async function savePaid(row: LinkRow) {
    setPaidBusy(row.id);
    const raw = (paid[row.id] ?? "").trim();
    const res = await setSupplierAmountAction({
      reportId: doc.id,
      lineId: row.id,
      amount: raw === "" ? null : Number(raw),
    });
    setPaidBusy(null);
    if ("error" in res) return patch(row.id, { error: res.error });
    router.refresh();
  }

  async function unlink(row: LinkRow) {
    patch(row.id, { busy: true, error: null });
    const res = await unlinkAction({ side: doc.side, docId: doc.id, lineId: row.id });
    if ("error" in res) {
      patch(row.id, { busy: false, error: res.error });
      return;
    }
    /* Back to whatever history suggests, which is where the row started. The
       suggestion comes from the action, because a stored link hid it while it
       existed and the props still say there was none. */
    patch(row.id, {
      busy: false,
      error: null,
      savedSkuId: null,
      savedQty: null,
      confirmedAt: null,
      confirmedBy: null,
      suggested: res.suggested,
      skuId: res.suggested ? String(res.suggested.skuId) : "",
      /* Unlinking returns the model, never a quantity. */
      qty: String(row.docQty),
    });
    router.refresh();
  }

  async function drop(row: LinkRow) {
    const text = reason.trim();
    if (!text || dropBusy) return;
    setDropBusy(true);
    setDropError(null);
    const res = await dropLineAction({ side: doc.side, docId: doc.id, lineId: row.id, reason: text });
    setDropBusy(false);
    if ("error" in res) {
      setDropError(res.error);
      return;
    }
    setDropping(null);
    setReason("");
    router.refresh();
  }

  async function restore(lineId: number) {
    if (dropBusy) return;
    setDropBusy(true);
    setDropError(null);
    const res = await restoreLineAction({ side: doc.side, docId: doc.id, lineId });
    setDropBusy(false);
    if ("error" in res) {
      setDropError(res.error);
      return;
    }
    router.refresh();
  }

  async function confirmAllSuggested() {
    /* Through `rowState` for the same reason the render is: a line put back
       has no entry yet, and reading the map directly skipped it silently,
       which on a bulk button is the worst place to lose a row. */
    const pending = rows
      .map((r) => ({ r, st: rowState(r) }))
      .filter(({ st }) => !st.confirmedAt && Number(st.skuId) > 0)
      .map(({ r, st }) => ({
        lineId: r.id,
        skuId: Number(st.skuId),
        qty: Number(st.qty),
      }));
    if (!pending.length) {
      setBulk("Every line with a model chosen is already confirmed.");
      return;
    }
    setBulkBusy(true);
    setBulk(null);
    const res = await confirmManyAction({ side: doc.side, docId: doc.id, rows: pending });
    setBulkBusy(false);
    if ("error" in res) {
      setBulk(res.error);
      return;
    }
    setState((s) => {
      const next = { ...s };
      for (const r of res.saved) {
        next[r.lineId] = {
          ...next[r.lineId],
          savedSkuId: r.skuId,
          savedQty: r.qty,
          confirmedAt: r.confirmedAt,
          confirmedBy: r.confirmedBy,
          error: null,
        };
      }
      return next;
    });
    setBulk(
      res.failed
        ? `${res.saved.length} confirmed. ${res.failed} could not be saved.`
        : `${res.saved.length} confirmed.`
    );
    router.refresh();
  }


  return (
    /* Stacked on a phone, side by side from `lg:` up. Nothing here is ever
       wider than its column, and the lines table scrolls itself. */
    <div className="flex flex-col gap-4 lg:flex-row lg:items-start">
      {/* ---------------------------------------------------------- the PDF */}
      <section className="w-full min-w-0 lg:sticky lg:top-20 lg:w-[46%]">
        <h2 className="mb-2 text-sm font-bold text-slate-900">The document</h2>
        {/* **This screen's viewer became everybody's.** The tabs, the new-tab
            escape and the empty state were written here first; they are now
            `DocumentViewer`, used by the deal, settlement and payment pages
            too. Only the height differs, because this one sits beside a table
            of lines and wants the window. */}
        <DocumentViewer
          files={doc.files}
          heightClass="h-[60vh] lg:h-[calc(100vh-8rem)]"
          empty="No PDF is filed against this document. The lines below can still be linked."
        />
      </section>

      {/* -------------------------------------------------------- the lines */}
      <section className="w-full min-w-0 lg:flex-1">
        <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-sm font-bold text-slate-900">
            {confirmed} of {rows.length} {lineWord} confirmed
          </h2>
          {canEdit && (
            <button
              type="button"
              className={`${btnSecondary} px-3 py-1.5 text-xs`}
              disabled={bulkBusy}
              onClick={() => void confirmAllSuggested()}
            >
              {bulkBusy ? "Confirming…" : "Confirm every line with a model chosen"}
            </button>
          )}
        </div>
        {bulk && (
          <div className="mb-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700">
            {bulk}
          </div>
        )}

        <ul className="flex flex-col gap-2">
          {rows.length === 0 && (
            <li className="rounded-xl border border-slate-200 bg-white px-4 py-6 text-center text-sm text-slate-500">
              This document has no lines.
            </li>
          )}
          {rows.map((row) => {
            const st = rowState(row);
            const chosen = Number(st.skuId) || 0;
            const dirty =
              st.savedSkuId == null ||
              st.savedSkuId !== chosen ||
              String(st.savedQty ?? "") !== String(Number(st.qty));
            const isConfirmed = Boolean(st.confirmedAt) && !dirty;
            const sku = byId.get(chosen);
            return (
              <li
                key={row.id}
                className={`rounded-xl border bg-white p-3 shadow-sm ${
                  isConfirmed ? "border-emerald-200" : "border-slate-200"
                }`}
              >
                {/* What the file says. Never edited here, and never edited by
                    linking: this is the record of a document. */}
                <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                  <span className="min-w-0 text-sm font-semibold text-slate-900">{row.text}</span>
                  <span className="flex shrink-0 items-center gap-2 text-[11px] tabular-nums text-slate-500">
                    the file says <b className="text-slate-700">{row.docQty}</b>
                    {row.each != null ? ` at ${money2(row.each)}` : ""}
                    {canEdit && (
                      /* **It was `text-slate-300` and nobody could find it.**
                         A bare glyph at that weight is decoration, not a
                         control: the owner dropped three lines off one invoice
                         and then reported there was no X at all. It is a
                         bordered chip now, so it reads as a button before it is
                         hovered, and it still goes red only on the way to
                         doing something. */
                      <button
                        type="button"
                        aria-label={`Remove ${row.text} from the count`}
                        title="Not consignment goods — remove from the count"
                        onClick={() => {
                          setDropping(dropping === row.id ? null : row.id);
                          setReason("");
                          setDropError(null);
                        }}
                        className="flex shrink-0 items-center gap-1 rounded-lg border border-slate-300 bg-white px-1.5 py-0.5 text-[11px] font-semibold text-slate-500 hover:border-rose-300 hover:bg-rose-50 hover:text-rose-600 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-rose-500"
                      >
                        <svg viewBox="0 0 14 14" className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
                          <path d="M3 3l8 8M11 3l-8 8" />
                        </svg>
                        Not goods
                      </button>
                    )}
                  </span>
                </div>

                {/* The reason is required. A line that vanished from every
                    total with nothing attached is one nobody can defend when
                    the figure is questioned a year later. */}
                {dropping === row.id && (
                  <div className="mt-2 rounded-lg border border-rose-200 bg-rose-50 p-2">
                    <p className="text-[11px] font-semibold text-rose-800">
                      Take this line out of every count. What is it?
                    </p>
                    <div className="mt-1.5 flex flex-wrap items-center gap-2">
                      <input
                        autoFocus
                        value={reason}
                        maxLength={200}
                        onChange={(e) => setReason(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") void drop(row);
                          if (e.key === "Escape") setDropping(null);
                        }}
                        placeholder="Replacement for damaged goods"
                        className={`${inputCls} min-w-0 flex-1`}
                      />
                      <button
                        type="button"
                        disabled={!reason.trim() || dropBusy}
                        onClick={() => void drop(row)}
                        className={`${btnCls} bg-rose-600 hover:bg-rose-700 disabled:opacity-40`}
                      >
                        Remove
                      </button>
                      <button type="button" onClick={() => setDropping(null)} className={btnSecondary}>
                        Cancel
                      </button>
                    </div>
                    <p
                      className={`mt-1.5 text-[11px] ${
                        dropError ? "font-semibold text-red-700" : "text-rose-700"
                      }`}
                    >
                      {dropError ??
                        "The invoice still lists it. It stops counting as goods and you can put it back."}
                    </p>
                  </div>
                )}
                {row.detail && (
                  <div className="mt-0.5 font-mono text-[11px] text-slate-400">{row.detail}</div>
                )}

                {/* Settled and shut: what the line says, and one way back in. */}
                {isConfirmed && !editing.has(row.id) ? (
                  <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                    <span className="font-medium text-slate-900">
                      {sku ? `${sku.sku} · ${sku.product}` : "Not linked"}
                    </span>
                    <span className="tabular-nums text-slate-500">{st.qty} units</span>
                    {doc.side === "sold" && paid[row.id] && (
                      <span className="tabular-nums text-slate-500">
                        we get {money2(Number(paid[row.id]))}
                      </span>
                    )}
                    {whose[row.id] && whose[row.id] !== "0" && (
                      <span className="text-slate-500">
                        {targets.find((t) => String(t.id) === whose[row.id])?.label}
                      </span>
                    )}
                    {canEdit && (
                      <button
                        type="button"
                        onClick={() => openEdit(row.id)}
                        className="ml-auto rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-600 hover:bg-slate-50"
                      >
                        Edit
                      </button>
                    )}
                  </div>
                ) : (
                <div className="mt-2 flex flex-wrap items-end gap-2">
                  <label className="flex min-w-0 flex-1 flex-col gap-1">
                    <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                      Model
                    </span>
                    <select
                      value={st.skuId}
                      disabled={!canEdit || st.busy}
                      onChange={(e) => patch(row.id, { skuId: e.target.value, error: null })}
                      className={`${inputCls} min-w-0`}
                    >
                      <option value="">Not linked</option>
                      {grouped.map(([category, list]) => (
                        <optgroup key={category} label={category}>
                          {list.map((s) => (
                            /* A retired model appears only because a line on
                               this document already points at it, and it stays
                               pickable only on that line. Retiring is how the
                               list stops offering something; leaving it
                               selectable everywhere would make the retirement
                               advisory, and the action refuses it anyway. */
                            <option
                              key={s.id}
                              value={s.id}
                              disabled={s.active !== 1 && st.savedSkuId !== s.id}
                            >
                              {s.sku} · {s.product}
                              {s.active === 1 ? "" : " (retired)"}
                            </option>
                          ))}
                        </optgroup>
                      ))}
                    </select>
                  </label>
                  {/* **Whose line is this.** On a settlement it is the deal the
                      sale came off; on a deal it is whose goods went out. The
                      default is the honest one either way: on a deal, ours; on
                      a settlement, "work it out", which is the inference that
                      has always run. */}
                  {/* **Only on the settlement side.** Owner, 6 Sep 2026: *"We
                      need to reduce redundancy — why are there two deal
                      dropdowns?"* On an invoice there were: this one, and the
                      one on the lines table above it, both setting the same
                      line's deal on the same screen. The table's is the one
                      that stays, because it sits with the line's own item and
                      quantity. On a settlement there is no such table, so this
                      is the only place the question is asked. */}
                  {doc.side === "sold" && targets.length > 0 && (
                    <label className="flex w-44 min-w-0 flex-col gap-1">
                      <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                        {doc.side === "sold" ? "Off which deal" : "Which deal"}
                      </span>
                      <select
                        value={whose[row.id] ?? "0"}
                        disabled={!canEdit || whoseBusy === row.id}
                        onChange={(e) => void attribute(row, e.target.value)}
                        className={`${inputCls} min-w-0`}
                      >
                        <option value="0">
                          {doc.side === "sold"
                            ? inferred[row.id]
                              ? `Worked out: ${inferred[row.id]}`
                              : "Not worked out yet"
                            : "The invoice's deal"}
                        </option>
                        {targets.map((tg) => (
                          <option key={tg.id} value={tg.id}>{tg.label}</option>
                        ))}
                      </select>
                    </label>
                  )}
                  {/* **What the document says we get for this line.** VIP
                      prints it against every SKU and it is the answer wherever
                      it is filled in — no fee, no refund, no computed split
                      applied on top. */}
                  {doc.side === "sold" && (
                    <label className="flex w-28 flex-col gap-1">
                      <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                        We get
                      </span>
                      <input
                        type="number" min="0" step="0.01" inputMode="decimal"
                        value={paid[row.id] ?? ""}
                        disabled={!canEdit || paidBusy === row.id}
                        placeholder="from doc"
                        onChange={(e) => setPaid((p) => ({ ...p, [row.id]: e.target.value }))}
                        onBlur={() => void savePaid(row)}
                        className={`${inputCls} tabular-nums`}
                      />
                    </label>
                  )}
                  <label className="flex w-24 flex-col gap-1">
                    <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                      Units
                    </span>
                    <input
                      type="number"
                      min={1}
                      step={1}
                      value={st.qty}
                      disabled={!canEdit || st.busy}
                      onChange={(e) => patch(row.id, { qty: e.target.value, error: null })}
                      className={`${inputCls} tabular-nums`}
                    />
                  </label>
                  {canEdit && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        className={`${btnCls} px-3 py-2 text-xs`}
                        disabled={st.busy || !chosen}
                        onClick={() => { closeEdit(row.id); void save(row, true); }}
                      >
                        {st.busy ? "…" : isConfirmed ? "Re-confirm" : "Confirm"}
                      </button>
                      {dirty && chosen > 0 && (
                        <button
                          type="button"
                          className={`${btnSecondary} px-2.5 py-2 text-xs`}
                          disabled={st.busy}
                          onClick={() => void save(row, false)}
                          title="Keep this pick without counting it"
                        >
                          Save
                        </button>
                      )}
                      {st.savedSkuId != null && (
                        <button
                          type="button"
                          className="rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs font-semibold text-slate-500 hover:bg-slate-50 disabled:opacity-50"
                          disabled={st.busy}
                          onClick={() => void unlink(row)}
                        >
                          Unlink
                        </button>
                      )}
                      {isConfirmed && (
                        <button
                          type="button"
                          className="rounded-lg px-2 py-2 text-xs font-medium text-slate-500 hover:underline"
                          onClick={() => closeEdit(row.id)}
                        >
                          Done
                        </button>
                      )}
                    </div>
                  )}
                </div>
                )}

                <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px]">
                  {isConfirmed ? (
                    <span className="rounded-full bg-emerald-100 px-2 py-0.5 font-semibold text-emerald-800">
                      Confirmed
                    </span>
                  ) : chosen ? (
                    <span className="rounded-full bg-amber-100 px-2 py-0.5 font-semibold text-amber-800">
                      Suggested
                    </span>
                  ) : (
                    <span className="rounded-full bg-slate-100 px-2 py-0.5 font-semibold text-slate-500">
                      Not linked
                    </span>
                  )}
                  {isConfirmed && st.confirmedBy && (
                    <span className="text-slate-400">
                      by {st.confirmedBy} on {String(st.confirmedAt).slice(0, 10)}
                    </span>
                  )}
                  {!isConfirmed && chosen > 0 && (
                    <span className="text-amber-700">
                      {st.confirmedAt
                        ? "Changed since it was confirmed. Confirm it again to count it."
                        : st.savedSkuId != null
                          ? "Saved and not counted until somebody confirms it."
                          : st.suggested?.source === "code"
                            ? `This line prints the code ${st.suggested.from}, which is that model.`
                            : st.suggested
                              ? `Model remembered from a line confirmed on ${st.suggested.from}. The units are this document's own.`
                              : "Not counted until somebody confirms it."}
                    </span>
                  )}
                  {sku && sku.active !== 1 && (
                    <span className="text-slate-400">This model is retired.</span>
                  )}
                  {st.error && <span className="font-semibold text-red-700">{st.error}</span>}
                </div>
              </li>
            );
          })}
        </ul>

        {/* Removed lines, still here.

            They are listed rather than hidden because the invoice still lists
            them, and somebody reading this screen against the PDF has to be
            able to account for every line on the paper. What they no longer do
            is count. */}
        {dropped.length > 0 && (
          <details className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-3">
            <summary className="cursor-pointer text-xs font-semibold text-slate-600">
              {dropped.length} {dropped.length === 1 ? "line is" : "lines are"} on the document and
              not counted
            </summary>
            {dropping === null && dropError && (
              <p className="mt-2 text-[11px] font-semibold text-red-700">{dropError}</p>
            )}
            <ul className="mt-2 flex flex-col gap-2">
              {dropped.map((d) => (
                <li
                  key={d.lineId}
                  className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-lg border border-slate-200 bg-white px-3 py-2"
                >
                  <span className="min-w-0">
                    <span className="text-sm font-semibold text-slate-500 line-through">
                      {d.text}
                    </span>
                    <span className="ml-2 text-[11px] tabular-nums text-slate-400">
                      the file says {d.docQty}
                    </span>
                    <span className="mt-0.5 block text-[11px] text-slate-500">
                      {d.reason}
                      <span className="text-slate-400">
                        {" · "}
                        {d.droppedBy ? `${d.droppedBy}, ` : ""}
                        {d.droppedAt.slice(0, 10)}
                      </span>
                    </span>
                  </span>
                  {canEdit && (
                    <button
                      type="button"
                      className={`${btnSecondary} shrink-0 px-2.5 py-1.5 text-xs`}
                      disabled={dropBusy}
                      onClick={() => void restore(d.lineId)}
                    >
                      Put back
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </details>
        )}
      </section>
    </div>
  );
}

"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { btnCls, btnSecondary, inputCls } from "@/components/ui";
import { money2 } from "@/lib/format";
import type { LinkDoc, LinkRow, LinkState, SkuOption } from "@/lib/consignment-skus";
import { confirmManyAction, saveLinkAction, unlinkAction } from "./actions";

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
  const qty = row.qty ?? row.suggested?.qty ?? row.docQty;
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
  skus,
  canEdit,
}: {
  doc: LinkDoc;
  rows: LinkRow[];
  skus: SkuOption[];
  canEdit: boolean;
}) {
  const router = useRouter();
  const [state, setState] = useState<Record<number, RowState>>(() =>
    Object.fromEntries(rows.map((r) => [r.id, initial(r)]))
  );
  const [fileIdx, setFileIdx] = useState(0);
  const [bulk, setBulk] = useState<string | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);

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

  const confirmed = rows.filter((r) => state[r.id]?.confirmedAt).length;
  /* Both forms written out. "1 of 1 lines confirmed" reads as a screen nobody
     finished, on the one figure this page exists to state. */
  const lineWord = rows.length === 1 ? "line" : "lines";

  function patch(id: number, next: Partial<RowState>) {
    setState((s) => ({ ...s, [id]: { ...s[id], ...next } }));
  }

  async function save(row: LinkRow, confirm: boolean) {
    const st = state[row.id];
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
    });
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
      qty: String(res.suggested?.qty ?? row.docQty),
    });
    router.refresh();
  }

  async function confirmAllSuggested() {
    const pending = rows
      .filter((r) => {
        const st = state[r.id];
        return st && !st.confirmedAt && Number(st.skuId) > 0;
      })
      .map((r) => ({
        lineId: r.id,
        skuId: Number(state[r.id].skuId),
        qty: Number(state[r.id].qty),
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

  const file = doc.files[fileIdx];

  return (
    /* Stacked on a phone, side by side from `lg:` up. Nothing here is ever
       wider than its column, and the lines table scrolls itself. */
    <div className="flex flex-col gap-4 lg:flex-row lg:items-start">
      {/* ---------------------------------------------------------- the PDF */}
      <section className="w-full min-w-0 lg:sticky lg:top-20 lg:w-[46%]">
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <h2 className="text-sm font-bold text-slate-900">The document</h2>
          {file && (
            <a
              href={file.href}
              target="_blank"
              rel="noopener noreferrer"
              className="rounded border border-sky-200 bg-sky-50 px-1.5 py-px text-[11px] font-semibold text-sky-700 hover:bg-sky-100"
            >
              Open in a new tab
            </a>
          )}
        </div>
        {doc.files.length > 1 && (
          <div className="mb-2 flex flex-wrap gap-1.5">
            {doc.files.map((f, i) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setFileIdx(i)}
                className={`max-w-full truncate rounded-lg border px-2 py-1 text-[11px] font-semibold ${
                  i === fileIdx
                    ? "border-slate-900 bg-slate-900 text-white"
                    : "border-slate-300 bg-white text-slate-600 hover:bg-slate-50"
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
        )}
        {file ? (
          <iframe
            key={file.href}
            src={file.href}
            title={file.label}
            className="h-[55vh] w-full rounded-xl border border-slate-200 bg-white lg:h-[calc(100vh-11rem)]"
          />
        ) : (
          <div className="rounded-xl border border-dashed border-slate-300 bg-white px-4 py-10 text-center text-sm text-slate-500">
            No PDF is filed against this document. The lines below can still be linked.
          </div>
        )}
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
            const st = state[row.id];
            if (!st) return null;
            const chosen = Number(st.skuId) || 0;
            const dirty =
              st.savedSkuId == null ||
              st.savedSkuId !== chosen ||
              String(st.savedQty ?? "") !== String(Number(st.qty));
            const isConfirmed = Boolean(st.confirmedAt) && !dirty;
            const sku = byId.get(chosen);
            /* The remembered quantity came from another line. When that line's
               own number differs from this one's, the carried-over quantity is
               probably not this line's quantity. Said once, beside the box. */
            /* Only for a carried-over quantity. A code match takes the line's
               own number, so it can never disagree with it. */
            const carriedMismatch =
              !st.savedSkuId &&
              st.suggested?.source === "name" &&
              st.suggested.fromDocQty !== row.docQty;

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
                  <span className="shrink-0 text-[11px] tabular-nums text-slate-500">
                    the file says <b className="text-slate-700">{row.docQty}</b>
                    {row.each != null ? ` at ${money2(row.each)}` : ""}
                  </span>
                </div>
                {row.detail && (
                  <div className="mt-0.5 font-mono text-[11px] text-slate-400">{row.detail}</div>
                )}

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
                        onClick={() => void save(row, true)}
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
                    </div>
                  )}
                </div>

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
                              ? `Carried over from a line confirmed on ${st.suggested.from}.`
                              : "Not counted until somebody confirms it."}
                    </span>
                  )}
                  {carriedMismatch && (
                    <span className="text-amber-700">
                      That line said {st.suggested?.fromDocQty} and this one says {row.docQty}. Check
                      the units.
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
      </section>
    </div>
  );
}

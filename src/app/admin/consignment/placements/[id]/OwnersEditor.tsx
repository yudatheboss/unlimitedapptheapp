"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { btnCls, btnSecondary, inputCls } from "@/components/ui";
import { money } from "@/lib/format";
import { saveOwnersAction } from "../../actions";

/**
 * Who has a stake in this deal, and how big it is.
 *
 * **A stake and a contribution are two different facts.** Owner, 3 Sep 2026:
 * *"Each one of the parties is gonna have an investment amount or whatever —
 * none of this amount is stake ownership."*
 *
 * For a day this editor derived one from the other: type what somebody paid in
 * and the percentage followed, with the unfunded rest becoming ours. It reads
 * well and it is wrong. People take a share for putting in work, for finding
 * the goods, for carrying the risk. The money on the table is one input to that
 * conversation and never the conclusion of it.
 *
 * So there are two columns and neither computes the other. The stakes must
 * total 100, because they divide everything the deal takes. What each party put
 * in is recorded beside their stake and left alone.
 *
 * **The seller is on this list.** They hold a stake in every deal — usually
 * half — and they are a party like anybody else. What makes them different is
 * only that their share never travels: it comes off before the money is sent,
 * so it is never a debt.
 *
 * ---
 *
 * **This form is rendered on two different grounds, so its colour classes are
 * load-bearing from the outside.** The placements page puts it in a light
 * `pane`; the deal page puts it inside a navy `pane-ink` and repaints it with a
 * block of scoped descendant rules keyed on the exact class names below
 * (`text-slate-500`, `text-emerald-700`, `text-rose-700`, `b`, `input`,
 * `select`). Renaming one of those here does not break this page — it silently
 * turns that line invisible on the deal page, which is the failure nobody
 * notices until a total goes unread.
 *
 * So on 10 Sep 2026 this got the press feedback the owner asked for (*"I want
 * feedback when clicking"*) and a focus ring on the two bare buttons, and
 * nothing else moved. The one colour that did change is the column-header row,
 * which was `text-slate-400`: at 11px uppercase that is about 3:1 on the light
 * pane, under the floor for a label. It is `text-slate-500` now, which reads on
 * the pane and is already one of the classes the deal page repaints, so it
 * lands on navy as `slate-300` rather than staying unhandled.
 */

type Slice = { key: string; providerId: string; pct: string; invested: string; note: string };

const COLOURS = [
  "#0f6b5c", "#4a5b74", "#8a6a1f", "#7d4a63", "#3d6b8a", "#6b6b3d", "#8a4a3a",
];

const nextKey = () =>
  typeof crypto !== "undefined" && crypto.randomUUID
    ? crypto.randomUUID()
    : `s${Math.random().toString(36).slice(2)}`;

export function OwnersEditor({
  placementId,
  providers,
  initial,
  dealCost,
  canEdit,
}: {
  placementId: number;
  providers: { id: number; name: string; is_us: number; is_seller?: number }[];
  initial: { providerId: number; pct: number; invested: number | null; note: string | null }[];
  /** What the deal cost, when somebody has said. Shown, never used to compute. */
  dealCost: number | null;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [slices, setSlices] = useState<Slice[]>(() =>
    initial.map((o) => ({
      key: nextKey(),
      providerId: String(o.providerId),
      pct: String(o.pct),
      invested: o.invested ? String(o.invested) : "",
      note: o.note ?? "",
    }))
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /* **Closed once it is set.** Owner, 4 Sep 2026: *"Once I click save it should
     close into a dropdown and shouldn't be displayed any more — it's already
     displayed visually, there's no point having text boxes there."* Right: the
     pie above says who owns what, and a row of inputs restating it is the same
     fact twice. A deal with no shares yet opens ready to type, because there is
     nothing above to read instead. */
  const [open, setOpen] = useState(initial.length === 0);

  const nameOf = (id: string) => providers.find((p) => String(p.id) === id)?.name ?? "—";

  const pie = useMemo(() => {
    const rows = slices
      .filter((s) => s.providerId && (Number(s.pct) || 0) > 0)
      .map((s, i) => ({
        key: s.key,
        name: nameOf(s.providerId),
        pct: Number(s.pct) || 0,
        invested: Number(s.invested) || 0,
        colour: COLOURS[i % COLOURS.length],
      }));
    const total = rows.reduce((a, r) => a + r.pct, 0);
    const putIn = slices.reduce((a, s) => a + (Number(s.invested) || 0), 0);
    return { rows, total, putIn, balanced: Math.abs(total - 100) < 0.005 };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slices, providers]);

  const set = (key: string, patch: Partial<Slice>) =>
    setSlices((rows) => rows.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  const addRow = () =>
    setSlices((r) => [
      ...r,
      { key: nextKey(), providerId: String(providers[0]?.id ?? ""), pct: "", invested: "", note: "" },
    ]);

  async function save() {
    setError(null);
    const seen = new Set<string>();
    for (const s of slices) {
      if (!s.providerId) return setError("Every row needs a name.");
      if (seen.has(s.providerId)) return setError(`${nameOf(s.providerId)} is on this deal twice.`);
      seen.add(s.providerId);
    }
    if (!pie.balanced) {
      return setError(`The stakes add up to ${pie.total.toFixed(2)}%. They have to make 100.`);
    }

    setBusy(true);
    const res = await saveOwnersAction({
      placementId,
      slices: slices
        .filter((s) => (Number(s.pct) || 0) > 0)
        .map((s) => ({
          providerId: Number(s.providerId),
          pct: Number(s.pct) || 0,
          invested: (Number(s.invested) || 0) > 0 ? Number(s.invested) : null,
          note: s.note.trim() || null,
        })),
    });
    setBusy(false);
    if ("error" in res) return setError(res.error);
    setOpen(false);
    router.refresh();
  }

  if (!open) {
    return canEdit ? (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={`${btnSecondary} px-3 py-1.5 text-xs`}
      >
        Change shares
      </button>
    ) : null;
  }

  return (
    <div className="flex flex-col gap-4">
      {/* **The bar that was here is gone.** It drew the same shares the page's
          own pie already draws, directly above it. Owner, 4 Sep 2026: *"The bar
          chart is just a repetitive pie chart."* */}
      {slices.length > 0 && (
        <div className="flex flex-col gap-2">
          <div className="hidden gap-2 text-[11px] font-semibold uppercase tracking-wide text-slate-500 sm:grid sm:grid-cols-[minmax(0,1fr)_6rem_7rem_minmax(0,1fr)_auto]">
            <span>Party</span>
            <span className="text-right">Stake %</span>
            <span className="text-right">Put in</span>
            <span>Why</span>
            <span />
          </div>
          {slices.map((s) => (
            <div
              key={s.key}
              className="grid items-center gap-2 sm:grid-cols-[minmax(0,1fr)_6rem_7rem_minmax(0,1fr)_auto]"
            >
              <select
                aria-label="Party"
                value={s.providerId}
                disabled={!canEdit}
                onChange={(e) => set(s.key, { providerId: e.target.value })}
                className={`${inputCls} min-w-0`}
              >
                {providers.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.is_seller ? `${p.name} (buys from us)` : p.is_us ? `${p.name} (us)` : p.name}
                  </option>
                ))}
              </select>
              <input
                aria-label="Stake"
                type="number" min="0" max="100" step="0.01"
                value={s.pct}
                disabled={!canEdit}
                onChange={(e) => set(s.key, { pct: e.target.value })}
                className={`${inputCls} tabular-nums`}
              />
              <input
                aria-label="What they put in"
                type="number" min="0" step="0.01" inputMode="decimal"
                value={s.invested}
                disabled={!canEdit}
                placeholder="—"
                onChange={(e) => set(s.key, { invested: e.target.value })}
                className={`${inputCls} tabular-nums`}
              />
              <input
                aria-label="Why"
                value={s.note}
                disabled={!canEdit}
                placeholder="wired 28 Aug"
                onChange={(e) => set(s.key, { note: e.target.value })}
                className={`${inputCls} min-w-0`}
              />
              {canEdit && (
                /* `hover:!text-rose-600`, and the bang is load-bearing. The
                   deal page repaints this form for its navy pane with
                   `[&_.text-slate-500]:text-slate-300`, and that descendant
                   rule is (0,2,0) against this hover's (0,1,1) -- so without
                   the important the label turned slate-300 on a near-white
                   `rose-50` fill, 1.35:1, and the word vanished under the
                   cursor that was about to click it. */
                <button
                  type="button"
                  onClick={() => setSlices((r) => r.filter((x) => x.key !== s.key))}
                  className="press shrink-0 rounded-lg border border-slate-300 px-2 py-1 text-xs font-semibold text-slate-500 hover:border-rose-300 hover:bg-rose-50 hover:!text-rose-600 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-500"
                >
                  Remove
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      {slices.length === 0 && (
        <p className="text-sm text-slate-500">Nobody has a stake in this deal yet.</p>
      )}

      {/* The two facts, side by side, so neither is mistaken for the other. */}
      <p className="text-xs text-slate-500">
        Stakes divide everything the deal takes, after refunds and any platform fee.
        {pie.putIn > 0 && (
          <>
            {" "}
            <b className="tabular-nums text-slate-700">{money(pie.putIn)}</b> has been put in
            {dealCost != null && dealCost > 0 && <> against a cost of {money(dealCost)}</>}. What
            somebody put in is recorded, not turned into a stake.
          </>
        )}
      </p>

      {canEdit && (
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" className={`${btnSecondary} px-3 py-1.5 text-xs`} onClick={addRow}>
            Add a party
          </button>
          <button type="button" className={btnCls} disabled={busy} onClick={save}>
            {busy ? "Saving…" : "Save"}
          </button>
          <span
            className={`text-sm font-semibold tabular-nums ${
              pie.balanced ? "text-emerald-700" : "text-rose-700"
            }`}
          >
            {pie.total.toFixed(2)}%{pie.balanced ? "" : " — has to make 100"}
          </span>
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="press rounded-lg px-1.5 py-1 text-xs font-medium text-slate-500 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-600"
          >
            Close
          </button>
          {error && <span className="text-sm font-semibold text-rose-700">{error}</span>}
        </div>
      )}
    </div>
  );
}

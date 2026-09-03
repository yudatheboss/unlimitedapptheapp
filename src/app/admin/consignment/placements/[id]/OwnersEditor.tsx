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
  const [saved, setSaved] = useState(false);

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
    setSaved(false);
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
    setSaved(true);
    router.refresh();
  }

  return (
    <div className="flex flex-col gap-4">
      {pie.rows.length > 0 && (
        <div>
          <div className="flex h-7 w-full overflow-hidden rounded-md border border-slate-200">
            {pie.rows.map((r) => (
              <div
                key={r.key}
                style={{ width: `${(r.pct / Math.max(pie.total, 100)) * 100}%`, background: r.colour }}
                className="flex items-center justify-center"
                title={`${r.name} — ${r.pct.toFixed(2)}%`}
              >
                {r.pct >= 12 && (
                  <span className="truncate px-1 text-[11px] font-semibold text-white">
                    {r.pct.toFixed(0)}%
                  </span>
                )}
              </div>
            ))}
          </div>
          <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1">
            {pie.rows.map((r) => (
              <span key={r.key} className="flex items-baseline gap-1.5 text-xs text-slate-600">
                <span aria-hidden className="mt-1 h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: r.colour }} />
                <span className="font-medium text-slate-800">{r.name}</span>
                <span className="tabular-nums">{r.pct.toFixed(2)}%</span>
                {r.invested > 0 && <span className="tabular-nums text-slate-400">{money(r.invested)} in</span>}
              </span>
            ))}
          </div>
        </div>
      )}

      {slices.length > 0 && (
        <div className="flex flex-col gap-2">
          <div className="hidden gap-2 text-[11px] uppercase tracking-wide text-slate-400 sm:grid sm:grid-cols-[minmax(0,1fr)_6rem_7rem_minmax(0,1fr)_auto]">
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
                <button
                  type="button"
                  onClick={() => setSlices((r) => r.filter((x) => x.key !== s.key))}
                  className="shrink-0 rounded-lg border border-slate-300 px-2 py-1 text-xs font-semibold text-slate-500 hover:border-rose-300 hover:bg-rose-50 hover:text-rose-600"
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
          {saved && <span className="text-sm font-semibold text-emerald-700">Saved.</span>}
          {error && <span className="text-sm font-semibold text-rose-700">{error}</span>}
        </div>
      )}
    </div>
  );
}

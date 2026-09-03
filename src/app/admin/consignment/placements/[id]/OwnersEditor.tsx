"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { btnCls, btnSecondary, inputCls } from "@/components/ui";
import { saveOwnersAction } from "../../actions";

/**
 * Who owns this deal, and in what proportion.
 *
 * **The pie is the point.** A deal stopped being ours: other people's product
 * goes to VIP through us and each truck has its own funding. The owner asked for
 * a visualisation of who holds what, and this is a set of parts summing to a
 * whole, which is the one thing a pie chart is actually for.
 *
 * **Two columns, because the percentage people negotiate is not the percentage
 * they receive.** A partner's 50 is 50% of the pool but 25% of the sale once VIP
 * has taken half. Showing only the first invites somebody to promise a share
 * they did not mean, so the of-gross figure sits beside every row and updates
 * as it is typed.
 *
 * The slices must total 100 before this will save. Anything else is a deal that
 * has not been finished being described, and a pie at 90% would quietly leave a
 * tenth of the money with no claimant.
 */

type Slice = { key: string; providerId: string; pct: string; note: string };

const COLOURS = [
  "#0f6b5c", "#4a5b74", "#8a6a1f", "#7d4a63", "#3d6b8a", "#6b6b3d", "#8a4a3a",
];

/* A key that is stable for the life of a row and never a module-level counter:
   a mutable module variable incremented during render is exactly the kind of
   thing that makes two renders disagree. */
const nextKey = () =>
  typeof crypto !== "undefined" && crypto.randomUUID
    ? crypto.randomUUID()
    : `s${Math.random().toString(36).slice(2)}`;

export function OwnersEditor({
  placementId,
  providers,
  initial,
  sellerSplitPct,
  sellerName,
  canEdit,
}: {
  placementId: number;
  providers: { id: number; name: string; is_us: number }[];
  initial: { providerId: number; pct: number; note: string | null }[];
  sellerSplitPct: number;
  sellerName: string;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [slices, setSlices] = useState<Slice[]>(() =>
    initial.length > 0
      ? initial.map((o) => ({
          key: nextKey(),
          providerId: String(o.providerId),
          pct: String(o.pct),
          note: o.note ?? "",
        }))
      : [{ key: nextKey(), providerId: String(providers[0]?.id ?? ""), pct: "100", note: "" }]
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const total = useMemo(
    () => slices.reduce((a, s) => a + (Number(s.pct) || 0), 0),
    [slices]
  );
  /* Rounded before comparing: three slices of 33.34 / 33.33 / 33.33 is a
     finished pie and must not be refused for a floating-point tail. */
  const balanced = Math.abs(total - 100) < 0.005;
  const poolPctOfGross = Math.max(0, 100 - sellerSplitPct);

  const set = (key: string, patch: Partial<Slice>) =>
    setSlices((rows) => rows.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  const nameOf = (id: string) => providers.find((p) => String(p.id) === id)?.name ?? "—";

  /* The donut. Drawn with stroke-dasharray on one circle per slice rather than
     arc paths: the maths is a running offset, which is far easier to be sure of
     than hand-built SVG arcs. */
  const donut = useMemo(() => {
    const C = 2 * Math.PI * 60;
    const live = slices.filter((s) => (Number(s.pct) || 0) > 0);
    /* Each arc's offset is the sum of everything before it. Taken from a running
       reduce rather than a mutable accumulator, so nothing is reassigned during
       render — the compiler is right to object to that, and a prefix sum says
       the same thing without it. */
    return live.map((s, i) => {
      const before = live
        .slice(0, i)
        .reduce((a, x) => a + (total > 0 ? (Number(x.pct) || 0) / total : 0), 0);
      const frac = total > 0 ? (Number(s.pct) || 0) / total : 0;
      return {
        key: s.key,
        colour: COLOURS[i % COLOURS.length],
        len: C * frac,
        off: -C * before,
      };
    });
  }, [slices, total]);

  async function save() {
    setError(null);
    setSaved(false);
    if (!balanced) return setError(`The slices add up to ${total.toFixed(2)}%. They have to make 100.`);
    const seen = new Set<string>();
    for (const s of slices) {
      if (!s.providerId) return setError("Every slice needs an owner.");
      if (seen.has(s.providerId)) return setError(`${nameOf(s.providerId)} is on this deal twice.`);
      seen.add(s.providerId);
    }
    setBusy(true);
    const res = await saveOwnersAction({
      placementId,
      slices: slices
        .filter((s) => (Number(s.pct) || 0) > 0)
        .map((s) => ({ providerId: Number(s.providerId), pct: Number(s.pct), note: s.note.trim() || null })),
    });
    setBusy(false);
    if ("error" in res) return setError(res.error);
    setSaved(true);
    router.refresh();
  }

  return (
    <div className="flex flex-col gap-4 lg:flex-row lg:items-start">
      <div className="min-w-0 flex-1">
        <div className="flex flex-col gap-2">
          {/* Named once, above the rows, rather than as placeholder text
              inside six boxes. */}
          <div className="hidden gap-2 text-[11px] uppercase tracking-wide text-slate-400 sm:grid sm:grid-cols-[0.75rem_minmax(0,1fr)_5rem_6.5rem_minmax(0,1fr)_auto]">
            <span />
            <span>Owner</span>
            <span className="text-right">% of pool</span>
            <span className="text-right">of gross</span>
            <span>Why</span>
            <span />
          </div>
          {slices.map((s, i) => {
            const pct = Number(s.pct) || 0;
            const ofGross = (pct / 100) * poolPctOfGross;
            return (
              /* A grid, not a wrapping flex row. Six controls on one line wrapped
                 wherever they ran out of room, so the percentage and its
                 of-gross reading ended up on different lines from each other —
                 which is the one pairing that has to stay together. */
              <div
                key={s.key}
                className="grid items-center gap-2 sm:grid-cols-[0.75rem_minmax(0,1fr)_5rem_6.5rem_minmax(0,1fr)_auto]"
              >
                <span
                  aria-hidden
                  className="h-3 w-3 shrink-0 rounded-sm"
                  style={{ background: COLOURS[i % COLOURS.length] }}
                />
                <select
                  aria-label="Owner"
                  value={s.providerId}
                  disabled={!canEdit}
                  onChange={(e) => set(s.key, { providerId: e.target.value })}
                  className={`${inputCls} min-w-0`}
                >
                  {providers.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.is_us ? `${p.name} (us)` : p.name}
                    </option>
                  ))}
                </select>
                <input
                  aria-label="Percent of the pool"
                  type="number"
                  min="0"
                  max="100"
                  step="0.01"
                  value={s.pct}
                  disabled={!canEdit}
                  onChange={(e) => set(s.key, { pct: e.target.value })}
                  className={`${inputCls} tabular-nums`}
                />
                <span className="text-right text-xs tabular-nums text-slate-500">
                  {ofGross.toFixed(2)}% of gross
                </span>
                <input
                  aria-label="Why they hold it"
                  value={s.note}
                  disabled={!canEdit}
                  placeholder="$15,000 of $115,000"
                  onChange={(e) => set(s.key, { note: e.target.value })}
                  className={`${inputCls} min-w-0`}
                />
                {canEdit && slices.length > 1 && (
                  <button
                    type="button"
                    onClick={() => setSlices((r) => r.filter((x) => x.key !== s.key))}
                    className="shrink-0 rounded-lg border border-slate-300 px-2 py-1 text-xs font-semibold text-slate-500 hover:border-rose-300 hover:bg-rose-50 hover:text-rose-600"
                  >
                    Remove
                  </button>
                )}
              </div>
            );
          })}
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-3">
          {canEdit && (
            <button
              type="button"
              className={`${btnSecondary} px-3 py-1.5 text-xs`}
              onClick={() =>
                setSlices((r) => [
                  ...r,
                  { key: nextKey(), providerId: String(providers[0]?.id ?? ""), pct: "", note: "" },
                ])
              }
            >
              Add an owner
            </button>
          )}
          <span
            className={`text-sm font-semibold tabular-nums ${
              balanced ? "text-emerald-700" : "text-rose-700"
            }`}
          >
            {total.toFixed(2)}% of the pool
            {balanced ? "" : " — has to make 100"}
          </span>
        </div>

        {canEdit && (
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <button type="button" className={btnCls} disabled={busy} onClick={save}>
              {busy ? "Saving…" : "Save ownership"}
            </button>
            {saved && <span className="text-sm font-semibold text-emerald-700">Saved.</span>}
            {error && <span className="text-sm font-semibold text-rose-700">{error}</span>}
          </div>
        )}
      </div>

      {/* The pie, and what sits above it in the order of the split. */}
      <div className="flex shrink-0 flex-col items-center gap-2">
        <svg viewBox="0 0 160 160" className="h-40 w-40" role="img"
             aria-label={`Ownership of the pool: ${slices.map((s) => `${nameOf(s.providerId)} ${Number(s.pct) || 0}%`).join(", ")}`}>
          <circle cx="80" cy="80" r="60" fill="none" stroke="#eef1f5" strokeWidth="20" />
          {donut.map((d) => (
            <circle
              key={d.key}
              cx="80" cy="80" r="60"
              fill="none"
              stroke={d.colour}
              strokeWidth="20"
              strokeDasharray={`${d.len} ${2 * Math.PI * 60}`}
              strokeDashoffset={d.off}
              transform="rotate(-90 80 80)"
            />
          ))}
          <text x="80" y="76" textAnchor="middle" className="fill-slate-500"
                style={{ fontSize: 9, letterSpacing: "0.08em" }}>THE POOL</text>
          <text x="80" y="92" textAnchor="middle" className="fill-slate-900"
                style={{ fontSize: 17, fontWeight: 700 }}>{poolPctOfGross}%</text>
        </svg>
        <p className="max-w-[13rem] text-center text-[11px] text-slate-500">
          {sellerName} takes {sellerSplitPct}% of the sale. The pool is the other{" "}
          {poolPctOfGross}%, and the pie divides it.
        </p>
      </div>
    </div>
  );
}

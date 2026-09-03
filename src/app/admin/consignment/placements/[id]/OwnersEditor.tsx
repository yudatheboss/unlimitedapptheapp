"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { btnCls, btnSecondary, inputCls } from "@/components/ui";
import { money } from "@/lib/format";
import { saveOwnersAction } from "../../actions";

/**
 * Who owns this deal.
 *
 * **The money is the input and the percentage is the output.** Owner, 3 Sep
 * 2026: *"When we include the total deal cost and how much each person invested
 * in a deal, you automatically get the percentages."* He is right, and storing
 * it that way round is strictly better: **$15,000 of a $115,000 truck is a fact
 * somebody can check against a bank transfer, where "13.04%" is a number that
 * goes quietly wrong the day the truck's cost is corrected.**
 *
 * **What nobody funds is ours.** *"We might have a provider that pays for 50%
 * of the product but we might pay for a little of the product."* So the
 * unfunded rest of the cost appears as our own row, computed, not typed — it
 * cannot be forgotten and it cannot be wrong.
 *
 * **Two numbers per row, because they are not the same number.** A partner's
 * 40% is 40% of the pool but 20% of the sale, once the seller has taken half.
 * Showing only the first invites promising a share nobody meant.
 *
 * A deal with no contributions recorded falls back to typed percentages, which
 * must total 100. That is every deal entered before this existed.
 */

type Slice = { key: string; providerId: string; invested: string; pct: string; note: string };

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
  sellerSplitPct,
  sellerName,
  houseId,
  houseName,
  canEdit,
}: {
  placementId: number;
  providers: { id: number; name: string; is_us: number }[];
  initial: { providerId: number; pct: number; invested: number | null; note: string | null }[];
  dealCost: number;
  sellerSplitPct: number;
  sellerName: string;
  houseId: number;
  houseName: string;
  canEdit: boolean;
}) {
  const router = useRouter();
  const startedOnMoney = initial.some((o) => (o.invested ?? 0) > 0);

  const [byMoney, setByMoney] = useState(startedOnMoney || initial.length === 0);
  const [slices, setSlices] = useState<Slice[]>(() =>
    initial.length > 0
      ? initial.map((o) => ({
          key: nextKey(),
          providerId: String(o.providerId),
          invested: o.invested ? String(o.invested) : "",
          pct: String(o.pct),
          note: o.note ?? "",
        }))
      : []
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const poolPctOfGross = Math.max(0, 100 - sellerSplitPct);
  const nameOf = (id: string) =>
    providers.find((p) => String(p.id) === id)?.name ?? "—";

  /* The pie, exactly as the server will derive it. Kept in one place so what
     the screen shows and what the ledger pays out cannot disagree. */
  const pie = useMemo(() => {
    const rows = slices
      .filter((s) => s.providerId)
      .map((s, i) => ({
        key: s.key,
        providerId: Number(s.providerId),
        name: nameOf(s.providerId),
        invested: Number(s.invested) || 0,
        typed: Number(s.pct) || 0,
        colour: COLOURS[i % COLOURS.length],
      }));

    if (!byMoney) {
      const total = rows.reduce((a, r) => a + r.typed, 0);
      return {
        rows: rows.map((r) => ({ ...r, pct: r.typed, implicit: false })),
        total,
        funded: 0,
        unfunded: 0,
        balanced: Math.abs(total - 100) < 0.005,
      };
    }

    const funded = rows.reduce((a, r) => a + r.invested, 0);
    const denominator = Math.max(funded, dealCost);
    const out = rows
      .filter((r) => r.invested > 0)
      .map((r) => ({
        ...r,
        pct: denominator > 0 ? (r.invested / denominator) * 100 : 0,
        implicit: false,
      }));
    const unfunded = denominator - funded;
    /* Our own row is computed, never typed. If we are already listed as a
       partner the remainder is added onto that row rather than shown twice. */
    if (unfunded > 0.005) {
      const ours = out.find((r) => r.providerId === houseId);
      if (ours) {
        ours.invested += unfunded;
        ours.pct += (unfunded / denominator) * 100;
      } else {
        out.push({
          key: "house",
          providerId: houseId,
          name: houseName,
          invested: unfunded,
          typed: 0,
          colour: "#c8ccd2",
          pct: (unfunded / denominator) * 100,
          implicit: true,
        });
      }
    }
    return {
      rows: out,
      total: out.reduce((a, r) => a + r.pct, 0),
      funded,
      unfunded: Math.max(0, unfunded),
      /* Money deals always balance: whatever is not funded is ours. */
      balanced: out.length > 0,
    };
  }, [slices, byMoney, dealCost, houseId, houseName, providers]);

  const set = (key: string, patch: Partial<Slice>) =>
    setSlices((rows) => rows.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  const addRow = () =>
    setSlices((r) => [
      ...r,
      {
        key: nextKey(),
        providerId: String(providers.find((p) => !p.is_us)?.id ?? providers[0]?.id ?? ""),
        invested: "",
        pct: "",
        note: "",
      },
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
    if (byMoney && pie.funded <= 0) return setError("Put in what each partner paid.");
    if (!byMoney && !pie.balanced) {
      return setError(`The percentages add up to ${pie.total.toFixed(2)}%. They have to make 100.`);
    }

    setBusy(true);
    const res = await saveOwnersAction({
      placementId,
      slices: slices
        .filter((s) => (byMoney ? (Number(s.invested) || 0) > 0 : (Number(s.pct) || 0) > 0))
        .map((s) => ({
          providerId: Number(s.providerId),
          pct: Number(s.pct) || 0,
          invested: byMoney ? Number(s.invested) || 0 : null,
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
      {/* **The bar, not a donut.** Owner asked for "a pie chart or a bar chart
          that simply explains who owns how much percentage of a deal". A
          horizontal bar wins here for one reason: the names fit beside the
          segments at any number of partners, where a donut needs a legend and a
          legend is one more thing to read. */}
      {pie.rows.length > 0 && (
        <div>
          <div className="flex h-7 w-full overflow-hidden rounded-md border border-slate-200">
            {pie.rows.map((r) => (
              <div
                key={r.key}
                style={{ width: `${Math.max(0, (r.pct / Math.max(pie.total, 100)) * 100)}%`, background: r.colour }}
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
                {byMoney && <span className="tabular-nums text-slate-400">{money(r.invested)}</span>}
                {r.implicit && <span className="text-slate-400">the rest, ours</span>}
              </span>
            ))}
          </div>
        </div>
      )}

      {/* One line of arithmetic, so the derived percentages are never magic. */}
      <p className="text-xs text-slate-500">
        {byMoney ? (
          <>
            Deal cost <b className="tabular-nums text-slate-700">{money(dealCost)}</b>
            {pie.funded > 0 && (
              <>
                {" · partners put in "}
                <b className="tabular-nums text-slate-700">{money(pie.funded)}</b>
              </>
            )}
            {pie.unfunded > 0.005 && (
              <>
                {" · the other "}
                <b className="tabular-nums text-slate-700">{money(pie.unfunded)}</b> is ours
              </>
            )}
            {". "}
            {sellerName} takes {sellerSplitPct}% of each sale, so the {poolPctOfGross}% left over is
            what these shares divide.
          </>
        ) : (
          <>
            No contributions recorded, so these are typed percentages of the pool. {sellerName} takes{" "}
            {sellerSplitPct}% of each sale; the pool is the other {poolPctOfGross}%.
          </>
        )}
      </p>

      {slices.length > 0 && (
        <div className="flex flex-col gap-2">
          <div className="hidden gap-2 text-[11px] uppercase tracking-wide text-slate-400 sm:grid sm:grid-cols-[minmax(0,1fr)_7rem_5.5rem_6rem_minmax(0,1fr)_auto]">
            <span>Partner</span>
            <span className="text-right">{byMoney ? "Put in" : "% of pool"}</span>
            <span className="text-right">Owns</span>
            <span className="text-right">of gross</span>
            <span>Why</span>
            <span />
          </div>
          {slices.map((s) => {
            const derived = pie.rows.find((r) => r.key === s.key)?.pct ?? 0;
            return (
              <div
                key={s.key}
                className="grid items-center gap-2 sm:grid-cols-[minmax(0,1fr)_7rem_5.5rem_6rem_minmax(0,1fr)_auto]"
              >
                <select
                  aria-label="Partner"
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
                {byMoney ? (
                  <input
                    aria-label="What they put in"
                    type="number" min="0" step="0.01" inputMode="decimal"
                    value={s.invested}
                    disabled={!canEdit}
                    placeholder="15000"
                    onChange={(e) => set(s.key, { invested: e.target.value })}
                    className={`${inputCls} tabular-nums`}
                  />
                ) : (
                  <input
                    aria-label="Percent of the pool"
                    type="number" min="0" max="100" step="0.01"
                    value={s.pct}
                    disabled={!canEdit}
                    onChange={(e) => set(s.key, { pct: e.target.value })}
                    className={`${inputCls} tabular-nums`}
                  />
                )}
                <span className="text-right text-xs font-semibold tabular-nums text-slate-700">
                  {derived.toFixed(2)}%
                </span>
                <span className="text-right text-xs tabular-nums text-slate-500">
                  {((derived / 100) * poolPctOfGross).toFixed(2)}%
                </span>
                <input
                  aria-label="Why they hold it"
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
            );
          })}
        </div>
      )}

      {slices.length === 0 && (
        <p className="text-sm text-slate-500">
          This deal is ours outright. Add a partner if somebody else paid for part of it.
        </p>
      )}

      {canEdit && (
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" className={`${btnSecondary} px-3 py-1.5 text-xs`} onClick={addRow}>
            Add a partner
          </button>
          <button type="button" className={btnCls} disabled={busy} onClick={save}>
            {busy ? "Saving…" : "Save"}
          </button>
          {/* The escape hatch, not the default. Money is the better record; a
              percentage is for a deal where no cash changed hands with us. */}
          <button
            type="button"
            onClick={() => { setByMoney((v) => !v); setError(null); }}
            className="text-xs font-medium text-sky-700 hover:underline"
          >
            {byMoney ? "Set percentages by hand instead" : "Work it out from what each partner paid"}
          </button>
          {saved && <span className="text-sm font-semibold text-emerald-700">Saved.</span>}
          {error && <span className="text-sm font-semibold text-rose-700">{error}</span>}
        </div>
      )}
    </div>
  );
}

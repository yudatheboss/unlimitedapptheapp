/**
 * The three pictures an investor needs, drawn in plain SVG and HTML so they
 * render on the server with no chart library:
 *
 * - `Ownership`: who holds the owners' pool. At most three slices (you, other
 *   investors, 92), which is the most the palette separates reliably, so the
 *   cap table is folded into those three rather than one colour per investor.
 * - `Funnel`: units in the deal, sent to the seller, sold. One quantity at
 *   three stages, so one hue.
 * - `Recovery`: money back against money in, with the break-even line drawn
 *   where it falls.
 *
 * Every mark carries its figure as a hover tip and every chart states its
 * numbers in text beside it, so nothing depends on colour alone.
 */

import { usd, pct } from "@/lib/money";

type Slice = { label: string; pct: number; color: string; note?: string };

export function Ownership({ slices, size = 148 }: { slices: Slice[]; size?: number }) {
  const shown = slices.filter((s) => s.pct > 0);
  const total = shown.reduce((a, s) => a + s.pct, 0) || 1;
  const r = size / 2;
  const inner = r * 0.62;
  const starts = shown.map((_, i) => shown.slice(0, i).reduce((a, s) => a + s.pct, 0));

  const arcs = shown.map((s, i) => {
    const sweep = (s.pct / total) * Math.PI * 2;
    const a0 = -Math.PI / 2 + (starts[i] / total) * Math.PI * 2;
    const a1 = a0 + sweep;
    if (sweep >= Math.PI * 2 - 1e-6) {
      // A single holder: two half circles, since one arc cannot close on itself.
      return {
        s,
        d: `M ${r} 0 A ${r} ${r} 0 1 1 ${r} ${size} A ${r} ${r} 0 1 1 ${r} 0 Z
            M ${r} ${r - inner} A ${inner} ${inner} 0 1 0 ${r} ${r + inner} A ${inner} ${inner} 0 1 0 ${r} ${r - inner} Z`,
      };
    }
    const large = sweep > Math.PI ? 1 : 0;
    const p = (rad: number, a: number) => `${r + rad * Math.cos(a)} ${r + rad * Math.sin(a)}`;
    return {
      s,
      d: `M ${p(r, a0)} A ${r} ${r} 0 ${large} 1 ${p(r, a1)} L ${p(inner, a1)} A ${inner} ${inner} 0 ${large} 0 ${p(inner, a0)} Z`,
    };
  });

  return (
    <div className="flex flex-wrap items-center gap-5">
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label="Ownership of the owners' pool">
        {arcs.map(({ s, d }) => (
          <path key={s.label} d={d} fill={s.color} stroke="var(--surface)" strokeWidth={2} fillRule="evenodd">
            <title>{`${s.label}: ${pct(s.pct, 2)}`}</title>
          </path>
        ))}
      </svg>
      <ul className="space-y-2 text-sm">
        {shown.map((s) => (
          <li key={s.label} className="flex items-start gap-2">
            <span className="mt-1 inline-block h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: s.color }} />
            <span>
              <span className="font-semibold num">{pct(s.pct, 2)}</span>{" "}
              <span className="text-ink-2">{s.label}</span>
              {s.note ? <span className="block text-xs text-ink-3">{s.note}</span> : null}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function Funnel({ units, placed, sold }: { units: number; placed: number; sold: number }) {
  const rows = [
    { label: "In the deal", value: units },
    { label: "Sent to seller", value: placed },
    { label: "Sold", value: sold },
  ];
  const max = Math.max(units, 1);
  return (
    <div className="space-y-3">
      {rows.map((r, i) => {
        const w = Math.min(100, (r.value / max) * 100);
        return (
          <div key={r.label}>
            <div className="mb-1 flex items-baseline justify-between text-sm">
              <span className="text-ink-2">{r.label}</span>
              <span className="num font-semibold">
                {r.value.toLocaleString()}
                {i > 0 ? <span className="ml-1.5 font-normal text-ink-3">{pct((r.value / max) * 100)}</span> : null}
              </span>
            </div>
            <div className="h-2.5 rounded-full" style={{ background: "var(--track)" }}>
              <div
                className="tip h-2.5 rounded-full"
                tabIndex={0}
                data-tip={`${r.label}: ${r.value.toLocaleString()} units`}
                style={{
                  width: `${w}%`,
                  minWidth: r.value > 0 ? 4 : 0,
                  background: "var(--series-1)",
                  opacity: i === 0 ? 0.45 : i === 1 ? 0.7 : 1,
                }}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}

/**
 * Money back against money in. The bar is as long as whichever is larger, so
 * the break-even line sits inside it both before and after it is crossed.
 */
export function Recovery({ inCents, backCents, label = "Returned" }: { inCents: number; backCents: number; label?: string }) {
  const span = Math.max(inCents, backCents, 1);
  const fill = (backCents / span) * 100;
  const mark = (inCents / span) * 100;
  const crossed = backCents >= inCents && inCents > 0;
  return (
    <div>
      <div className="mb-1.5 flex items-baseline justify-between text-sm">
        <span className="text-ink-2">
          {label} <span className="num font-semibold text-ink">{usd(backCents, true)}</span> of{" "}
          <span className="num">{usd(inCents, true)}</span>
        </span>
        <span className={`num text-xs font-semibold ${crossed ? "text-good" : "text-ink-3"}`}>
          {inCents > 0 ? pct((backCents / inCents) * 100) : "n/a"}
        </span>
      </div>
      <div className="relative h-3 rounded-full" style={{ background: "var(--track)" }}>
        <div
          className="tip h-3 rounded-full"
          tabIndex={0}
          data-tip={`${label}: ${usd(backCents)}`}
          style={{ width: `${fill}%`, minWidth: backCents > 0 ? 4 : 0, background: "var(--series-3)" }}
        />
        {inCents > 0 ? (
          <div className="absolute -top-1 h-5 w-0.5 rounded bg-ink" style={{ left: `calc(${mark}% - 1px)` }} title="Break-even" />
        ) : null}
      </div>
      <div className="mt-1 text-xs text-ink-3">{crossed ? "Past break-even." : "The dark line is break-even."}</div>
    </div>
  );
}

export const SERIES = {
  you: "var(--series-1)",
  others: "var(--series-2)",
  sponsor: "var(--series-3)",
};

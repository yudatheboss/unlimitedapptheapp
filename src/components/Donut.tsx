import Link from "next/link";

/**
 * A small pie, and the names beside it.
 *
 * **Asked for by name, repeatedly.** Owner, 3 Sep 2026: *"Maybe you can make a
 * pie chart under each column that shows what each thing is attributed to."*
 * The tab's four columns each answer "how much", and the pie answers "whose",
 * which is the question the whole consignment book now turns on.
 *
 * **Server-rendered SVG, no client JavaScript.** These sit on pages that are
 * otherwise entirely server components, and a chart library would ship a
 * runtime to draw six arcs. Arcs are drawn with `stroke-dasharray` on one
 * circle per slice rather than hand-built path data: the maths is a running
 * offset, which is far easier to be sure of than an arc flag.
 *
 * **A single slice draws as a whole ring**, not as an arc with a hairline gap,
 * because "all of it is one thing" is the commonest state on a young book and
 * it should look settled rather than broken.
 */

/**
 * **Bright, and different hues rather than different shades.**
 *
 * The first set was muted and close together — teal, slate, ochre, plum — which
 * looked considered and failed at the only job a chart palette has. Owner,
 * 4 Sep 2026: *"I can barely see the colours because they're similar colours.
 * I want to know exactly who is who."*
 *
 * These are eight saturated hues spread around the wheel, so two slices are
 * never confusable even when they sit next to each other and even when one is a
 * sliver. Legibility beats taste on a chart somebody reads money off.
 */
export const SLICE_COLOURS = [
  "#2563eb", // blue
  "#dc2626", // red
  "#16a34a", // green
  "#f59e0b", // amber
  "#9333ea", // purple
  "#0891b2", // cyan
  "#db2777", // pink
  "#65a30d", // lime
];

export type Slice = {
  key: string | number;
  label: string;
  value: number;
  href?: string;
};

export function Donut({
  slices,
  size = 132,
  thickness = 26,
  centre,
  caption,
  empty = "Nothing yet",
}: {
  slices: Slice[];
  size?: number;
  thickness?: number;
  /** The one word inside the ring. Usually a count. */
  centre?: string;
  caption?: string;
  empty?: string;
}) {
  const live = slices.filter((s) => s.value > 0);
  const total = live.reduce((a, s) => a + s.value, 0);
  if (live.length === 0 || total <= 0) {
    return <p className="text-xs text-slate-400">{empty}</p>;
  }

  const r = (size - thickness) / 2;
  const c = 2 * Math.PI * r;

  return (
    <div className="flex items-start gap-3">
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        className="shrink-0"
        role="img"
        aria-label={live.map((s) => `${s.label} ${Math.round((s.value / total) * 100)}%`).join(", ")}
      >
        <circle
          cx={size / 2} cy={size / 2} r={r}
          fill="none" stroke="#eef1f5" strokeWidth={thickness}
        />
        {live.map((s, i) => {
          const before = live.slice(0, i).reduce((a, x) => a + x.value, 0) / total;
          const frac = s.value / total;
          return (
            <circle
              key={s.key}
              cx={size / 2} cy={size / 2} r={r}
              fill="none"
              stroke={SLICE_COLOURS[i % SLICE_COLOURS.length]}
              strokeWidth={thickness}
              strokeDasharray={`${c * frac} ${c}`}
              strokeDashoffset={-c * before}
              transform={`rotate(-90 ${size / 2} ${size / 2})`}
            />
          );
        })}
        {centre && (
          <text
            x={size / 2} y={size / 2}
            textAnchor="middle" dominantBaseline="central"
            className="fill-slate-900"
            style={{ fontSize: size / 4.6, fontWeight: 700 }}
          >
            {centre}
          </text>
        )}
      </svg>

      <ul className="min-w-0 flex-1 space-y-0.5">
        {live.map((s, i) => (
          <li key={s.key} className="flex items-baseline gap-2 text-sm leading-snug">
            <span
              aria-hidden
              className="mt-[5px] h-3 w-3 shrink-0 rounded-sm"
              style={{ background: SLICE_COLOURS[i % SLICE_COLOURS.length] }}
            />
            {s.href ? (
              <Link href={s.href} className="min-w-0 truncate text-slate-700 hover:underline">
                {s.label}
              </Link>
            ) : (
              <span className="min-w-0 truncate text-slate-700">{s.label}</span>
            )}
            <span className="ml-auto shrink-0 font-semibold tabular-nums text-slate-700">
              {Math.round((s.value / total) * 100)}%
            </span>
          </li>
        ))}
        {caption && <li className="pt-1 text-[11px] text-slate-400">{caption}</li>}
      </ul>
    </div>
  );
}

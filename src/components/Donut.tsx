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

export const SLICE_COLOURS = [
  "#0f6b5c", "#4a5b74", "#8a6a1f", "#7d4a63", "#3d6b8a", "#6b6b3d", "#8a4a3a",
];

export type Slice = {
  key: string | number;
  label: string;
  value: number;
  href?: string;
};

export function Donut({
  slices,
  size = 76,
  thickness = 14,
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
          <li key={s.key} className="flex items-baseline gap-1.5 text-[11px] leading-tight">
            <span
              aria-hidden
              className="mt-[3px] h-2 w-2 shrink-0 rounded-sm"
              style={{ background: SLICE_COLOURS[i % SLICE_COLOURS.length] }}
            />
            {s.href ? (
              <Link href={s.href} className="min-w-0 truncate text-slate-700 hover:underline">
                {s.label}
              </Link>
            ) : (
              <span className="min-w-0 truncate text-slate-700">{s.label}</span>
            )}
            <span className="ml-auto shrink-0 tabular-nums text-slate-400">
              {Math.round((s.value / total) * 100)}%
            </span>
          </li>
        ))}
        {caption && <li className="pt-0.5 text-[10px] text-slate-400">{caption}</li>}
      </ul>
    </div>
  );
}

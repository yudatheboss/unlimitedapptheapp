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
 * **Eight hues, distinct but not adversarial.**
 *
 * The first set was muted and close together and failed at the only job a chart
 * palette has. The second fixed that and introduced a new problem: red opposite
 * blue on a two-party deal reads as a contest. Owner, 4 Sep 2026: *"I don't like
 * the red and blue, it makes it look like it's a competition."*
 *
 * These are spread far enough apart that no two slices are confusable, with no
 * pure red and no pure blue, so the commonest chart in the book — two parties,
 * fifty-fifty — looks like a split rather than a fight. **No neutral in the
 * set**: a grey among seven colours always looks like the one that failed to
 * load, and whoever it lands on is usually the biggest holder.
 */
export const SLICE_COLOURS = [
  "#0d9488", // teal
  "#7c3aed", // violet
  "#ea580c", // orange
  "#0284c7", // sky
  "#ca8a04", // gold
  "#db2777", // pink
  "#65a30d", // lime
  "#4338ca", // indigo
];

/**
 * The colour for one subject, anywhere it appears.
 *
 * **A party's colour has to be theirs, not their position in a list.** Owner,
 * 4 Sep 2026: *"I'm looking at different pie charts for the people and the
 * deals — different parties, different colours on every pie. It doesn't make
 * any sense."* He is right, and it was a real defect rather than a preference:
 * the colour came from the slice's index within its own chart, so Avi was teal
 * on one card and orange on the next, and reading two charts side by side meant
 * re-learning the legend each time.
 *
 * Keyed off the subject's id instead, so a party or a deal keeps one colour for
 * as long as it exists. Multiplied and offset before the modulo because
 * consecutive ids — which is exactly what a small book has — would otherwise
 * land on neighbouring hues and undo the spacing the palette was chosen for.
 */
export function colourFor(key: string | number): string {
  const n =
    typeof key === "number"
      ? Math.abs(Math.trunc(key))
      : Math.abs([...key].reduce((a, c) => (a * 31 + c.charCodeAt(0)) | 0, 7));
  return SLICE_COLOURS[(n * 3) % SLICE_COLOURS.length];
}

export type Slice = {
  key: string | number;
  label: string;
  value: number;
  href?: string;
  /**
   * The subject's own colour, when the subject has one.
   *
   * v96 — a party's colour lives on the party (see `partyColour`), so a ring
   * that draws parties passes it here rather than letting the key hash decide.
   * Without it the key hash still decides, which is right for deals.
   */
  color?: string;
};

export function Donut({
  slices,
  size = 132,
  thickness = 26,
  centre,
  caption,
  empty = "Nothing yet",
  stack = false,
}: {
  slices: Slice[];
  size?: number;
  thickness?: number;
  /** The one word inside the ring. Usually a count. */
  centre?: string;
  caption?: string;
  empty?: string;
  /**
   * Put the legend under the ring instead of beside it.
   *
   * **For narrow columns.** Beside a 132px ring in a quarter-width column there
   * is nothing left for the names, and they truncated to two characters: *"I
   * cannot see the words on the main page — since the pie chart is so big the
   * words get cut out."* Under it they have the whole column.
   */
  stack?: boolean;
}) {
  const live = slices.filter((s) => s.value > 0);
  const total = live.reduce((a, s) => a + s.value, 0);
  if (live.length === 0 || total <= 0) {
    return <p className="text-xs text-slate-400">{empty}</p>;
  }

  const r = (size - thickness) / 2;
  const c = 2 * Math.PI * r;

  return (
    <div className={stack ? "flex flex-col items-center gap-2" : "flex items-start gap-3"}>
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
          /* Each arc starts where everything before it ended. A prefix sum
             rather than a running accumulator, so nothing is reassigned while
             the list is being rendered. */
          const before = live.slice(0, i).reduce((a, x) => a + x.value, 0) / total;
          const frac = s.value / total;
          return (
            <circle
              key={s.key}
              cx={size / 2} cy={size / 2} r={r}
              fill="none"
              stroke={s.color ?? colourFor(s.key)}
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

      <ul className={stack ? "w-full space-y-0.5" : "min-w-0 flex-1 space-y-0.5"}>
        {live.map((s) => (
          <li key={s.key} className="flex items-baseline gap-2 text-sm leading-snug">
            <span
              aria-hidden
              className="mt-[5px] h-3 w-3 shrink-0 rounded-full"
              style={{ background: s.color ?? colourFor(s.key) }}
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

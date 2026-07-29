import Link from "next/link";
import { RANGE_PRESETS, etToday, type ResolvedRange } from "@/lib/format";

/**
 * Presets plus a real calendar, above any page that reports on a date range.
 *
 * The presets cover the ninety-nine percent (today, yesterday, this month…);
 * the two date boxes cover everything else, including a single day in the past.
 * It is a plain GET form and plain links — no client JavaScript — so it works
 * on a warehouse phone with a bad connection as reliably as on a desktop.
 */
export function DateRangePicker({
  range,
  basePath,
  extra = {},
}: {
  range: ResolvedRange;
  basePath: string;
  /** Other query params to carry through, e.g. the stage on Processed. */
  extra?: Record<string, string>;
}) {
  const today = etToday();
  const href = (over: Record<string, string>) => {
    const p = new URLSearchParams({ ...extra, ...over });
    return `${basePath}?${p.toString()}`;
  };

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-1.5">
        {RANGE_PRESETS.map((o) => {
          const on = range.preset === o.key;
          return (
            <Link
              key={o.key}
              href={href({ p: o.key })}
              aria-pressed={on}
              className={`rounded-lg px-2.5 py-1.5 text-xs font-medium transition ${
                on
                  ? "bg-slate-900 text-white"
                  : "border border-slate-300 bg-white text-slate-600 hover:bg-slate-50"
              }`}
            >
              {o.label}
            </Link>
          );
        })}
      </div>

      <form method="get" action={basePath} className="flex flex-wrap items-center gap-1.5">
        {Object.entries(extra).map(([k, v]) => (
          <input key={k} type="hidden" name={k} value={v} />
        ))}
        <input
          type="date"
          name="from"
          defaultValue={range.from}
          max={today}
          className="rounded-lg border border-slate-300 px-2 py-1.5 text-xs text-slate-700"
        />
        <span className="text-xs text-slate-400">to</span>
        <input
          type="date"
          name="to"
          defaultValue={range.to}
          max={today}
          className="rounded-lg border border-slate-300 px-2 py-1.5 text-xs text-slate-700"
        />
        <button className="rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-sky-700">
          Go
        </button>
        {range.preset === "custom" && (
          <span className="text-xs font-medium text-slate-500">
            showing {range.from === range.to ? range.from : `${range.from} → ${range.to}`}
          </span>
        )}
      </form>
    </div>
  );
}

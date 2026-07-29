import Link from "next/link";
import { RANGE_PRESETS, etToday, type ResolvedRange } from "@/lib/format";

/**
 * One button showing the dates you're looking at; everything else lives behind
 * it. A row of seven chips plus two date boxes was more furniture than the page
 * could carry, and the choice is made once and then ignored — so it collapses
 * to a single control and opens only when asked.
 *
 * Built on <details>, so it needs no client JavaScript and still works on a
 * warehouse phone with a poor connection.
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
  const href = (over: Record<string, string>) =>
    `${basePath}?${new URLSearchParams({ ...extra, ...over }).toString()}`;

  return (
    <details className="group relative">
      <summary className="flex cursor-pointer select-none list-none items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50 [&::-webkit-details-marker]:hidden">
        <svg className="h-4 w-4 text-slate-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <rect x="3" y="4" width="18" height="18" rx="2" />
          <path d="M16 2v4M8 2v4M3 10h18" />
        </svg>
        {range.label}
        <span className="text-slate-400 transition group-open:rotate-180">▾</span>
      </summary>

      <div className="absolute right-0 z-30 mt-1 w-60 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-lg">
        <div className="flex flex-col py-1">
          {RANGE_PRESETS.map((o) => {
            const on = range.preset === o.key;
            return (
              <Link
                key={o.key}
                href={href({ p: o.key })}
                className={`px-3 py-1.5 text-sm ${
                  on ? "bg-slate-900 font-semibold text-white" : "text-slate-700 hover:bg-slate-50"
                }`}
              >
                {o.label}
              </Link>
            );
          })}
        </div>

        <form method="get" action={basePath} className="border-t border-slate-100 p-3">
          {Object.entries(extra).map(([k, v]) => (
            <input key={k} type="hidden" name={k} value={v} />
          ))}
          <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-400">
            Or pick dates
          </div>
          <div className="flex flex-col gap-1.5">
            <input
              type="date"
              name="from"
              defaultValue={range.from}
              max={today}
              className="w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs text-slate-700"
            />
            <input
              type="date"
              name="to"
              defaultValue={range.to}
              max={today}
              className="w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs text-slate-700"
            />
            <button className="rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-sky-700">
              Show these dates
            </button>
          </div>
        </form>
      </div>
    </details>
  );
}

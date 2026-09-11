import Link from "next/link";
import type { Period } from "@/lib/format";

/**
 * **A pane, not a white rectangle on a white page.**
 *
 * Owner, 10 Sep 2026: *"I want all white panes on white background to be the
 * colour blue, for contrast."* The ground was `slate-50` and the card was pure
 * white, which meant a 1px `slate-200` border was the only thing holding the
 * card up — on a bright warehouse screen the whole page read as one flat sheet
 * and you could not see where one figure stopped and the next began.
 *
 * The four classes that did that job are now the `pane` utility in globals.css,
 * so the treatment is defined once and every surface in the app changes
 * together rather than a hundred call sites drifting apart again.
 */
export function Card({
  title,
  children,
  className = "",
}: {
  title?: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={`pane p-4 ${className}`}>
      {title && (
        <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-slate-500">{title}</h2>
      )}
      {children}
    </div>
  );
}

export function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="pane p-4">
      <div className="text-xs font-medium uppercase tracking-wide text-slate-500">{label}</div>
      <div className="mt-1 text-2xl font-bold text-slate-900">{value}</div>
      {sub && <div className="mt-0.5 text-xs text-slate-500">{sub}</div>}
    </div>
  );
}

/** Dashboard KPI tile: one number, clickable to the detail behind it. */
export function KpiCard({
  label,
  value,
  sub,
  href,
  dot,
}: {
  label: string;
  value: string;
  sub?: string;
  href: string;
  dot?: string;
}) {
  return (
    <Link
      href={href}
      className="press pane group p-4 hover:-translate-y-0.5 hover:shadow-lg"
    >
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
          {dot && <span className="h-2 w-2 rounded-full" style={{ background: dot }} />}
          {label}
        </div>
        <span className="text-slate-300 transition group-hover:translate-x-0.5 group-hover:text-slate-500">→</span>
      </div>
      <div className="mt-1.5 text-2xl font-bold tracking-tight text-slate-900">{value}</div>
      {sub && <div className="mt-0.5 text-xs text-slate-400">{sub}</div>}
    </Link>
  );
}

export function PeriodToggle({ current, basePath }: { current: Period; basePath: string }) {
  const opts: { p: Period; label: string }[] = [
    { p: "day", label: "Today" },
    { p: "week", label: "7 days" },
    { p: "month", label: "30 days" },
  ];
  const sep = basePath.includes("?") ? "" : "?";
  return (
    <div className="inline-flex rounded-lg border border-slate-300 bg-white p-0.5 text-sm">
      {opts.map((o) => (
        <Link
          key={o.p}
          href={`${basePath}${sep}p=${o.p}`}
          className={`rounded-md px-3 py-1.5 font-medium ${
            current === o.p ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-100"
          }`}
        >
          {o.label}
        </Link>
      ))}
    </div>
  );
}

export const inputCls =
  "w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm transition-colors " +
  "focus:border-sky-500 focus:outline-none focus:ring-2 focus:ring-sky-500/25";
export const btnCls =
  "press rounded-lg bg-sky-600 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-700 " +
  "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-600 " +
  "disabled:opacity-50 disabled:active:scale-100";
export const btnSecondary =
  "press rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 " +
  "hover:border-slate-400 hover:bg-slate-50 " +
  "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-600";
/**
 * Going back, as a button rather than a word.
 *
 * Every consignment page opened one level deep carried a 12px line of blue text
 * for its way out. Owner, 2 Sep 2026: *"it's a small little word. It should be
 * a bigger button, like a full on button."* He is right, and the reason is the
 * floor: this is used on a phone with one hand holding a machine, and a link
 * the height of a line of text is not a target.
 *
 * One definition so every page's exit is the same size and in the same place.
 */
export const backCls =
  "press inline-flex h-11 shrink-0 items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 " +
  "text-sm font-semibold text-slate-700 shadow-sm hover:border-slate-400 hover:bg-slate-50 " +
  "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-600";

/**
 * The height every control on a page's top row shares.
 *
 * The back button was 42px, the buttons beside it 38px and the inputs 38px, so
 * nothing on a header line agreed with anything else. Owner, 10 Sep 2026, of
 * the one on the deals page: *"the make a deal button is disproportionate."*
 * One number, used by all three.
 */
export const headControl = "h-11";

export const thCls = "px-3 py-2 text-left text-xs font-semibold uppercase tracking-wide text-slate-500";
export const tdCls = "px-3 py-2 text-sm text-slate-700";

/** Display label for a unit state. The DB value BUYER is shown as CLIENT. */
export const STATE_LABEL: Record<string, string> = {
  UNPROCESSED: "UNPROCESSED",
  REPAIRED: "REPAIRED",
  CLEANED: "CLEANED",
  NEW: "NEW IN BOX",
  TRASH: "TRASH",
  FULFILLED: "FULFILLED",
  BUYER: "CLIENT",
  /* Where a machine came from. These are not stages a unit sits in — they only
     ever appear as the *from* side of the first scan — but they read in the log
     exactly like stages, so they are named and coloured like them. */
  SHIPMENT: "FROM TRUCK",
  RETURNS: "FROM RETURN",
  EXISTING: "FROM STOCK",
  DELIVERY: "FROM DELIVERY",
};

export function stateLabel(state: string): string {
  return STATE_LABEL[state] ?? state;
}

export function StateBadge({ state }: { state: string }) {
  const colors: Record<string, string> = {
    UNPROCESSED: "bg-amber-100 text-amber-800",
    REPAIRED: "bg-blue-100 text-blue-800",
    CLEANED: "bg-emerald-100 text-emerald-800",
    NEW: "bg-sky-100 text-sky-800",
    TRASH: "bg-red-100 text-red-800",
    FULFILLED: "bg-violet-100 text-violet-800",
    BUYER: "bg-pink-100 text-pink-800",
    /* The origins. Outlined rather than filled, because they are where a machine
       started rather than somewhere it has been — the eye can then separate
       "came off a truck" from "was tested" without reading either. Each origin
       gets its own hue so a page of them is scannable at a glance; they were
       all the same grey, which made the one column that answers "where did this
       come from" the hardest one to read. */
    SHIPMENT: "bg-white text-indigo-700 ring-1 ring-inset ring-indigo-300",
    RETURNS: "bg-white text-amber-700 ring-1 ring-inset ring-amber-300",
    EXISTING: "bg-white text-slate-600 ring-1 ring-inset ring-slate-300",
    DELIVERY: "bg-white text-teal-700 ring-1 ring-inset ring-teal-300",
  };
  return (
    <span
      className={`inline-block rounded-full px-2 py-0.5 text-xs font-semibold ${colors[state] ?? "bg-slate-100"}`}
    >
      {STATE_LABEL[state] ?? state}
    </span>
  );
}

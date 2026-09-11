import Link from "next/link";
import { money2 } from "@/lib/format";

export interface Step {
  key: string;
  label: string;
  /** Signed: money out is negative. The tile shows the plain amount. */
  value: number;
  /**
   * Whether this step takes money away. Explicit rather than `value < 0`,
   * because a cost of exactly $0.00 is still a cost and must not read as "+".
   */
  out: boolean;
  colour: string;
  href: string | null;
  active: boolean;
}

/**
 * Where the money went, as one line you read left to right.
 *
 * This replaced five equal-sized tiles. Equal tiles imply equal importance and
 * imply no order, when in fact these are stages of one subtraction: what came
 * in, then each thing that took a piece, then what is left. Reading it as a
 * sentence is the whole point — "sold this, Amazon took that, refunds took
 * that, and this is what remains".
 *
 * The **operator carries the sign, and the tile shows a plain amount**. Printing
 * a minus sign between two tiles and *also* printing "−$1,234" inside the second
 * one says the same thing twice and reads as a double negative. Client sales are
 * why this matters: they are the one step that adds, and the row has to be able
 * to say so.
 *
 * Bar widths are proportional to each step's share of the money in, so a refund
 * line that is nearly as tall as the commission line says so before any number
 * is read.
 */
export function Waterfall({ steps, into }: { steps: Step[]; into: number }) {
  const scale = (v: number) => (into > 0 ? Math.min(100, (Math.abs(v) / into) * 100) : 0);

  return (
    <div className="overflow-x-auto">
      <div className="flex min-w-max items-stretch gap-1">
        {steps.map((s, i) => {
          const out = s.out;
          const body = (
            <>
              <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: s.colour }} />
                {s.label}
              </div>
              <div
                className="mt-1 text-lg font-bold tabular-nums"
                style={{ color: out ? "#dc2626" : "#0f172a" }}
              >
                {money2(Math.abs(s.value))}
              </div>
              {/* Height carries the magnitude, so relative size reads at a glance.
                  The empty part of the track is `slate-200`: on the blue-white
                  pane `slate-100` is within a hair of the surface, so a short bar
                  had nothing to be short against. */}
              <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
                <div
                  className="h-full rounded-full"
                  style={{ width: `${scale(s.value)}%`, background: s.colour }}
                />
              </div>
            </>
          );

          /* Not the `pane` utility: the selected step is marked by a 2px border
             in the navy, and `pane` owns its own 1px edge. The surface and the
             resting edge are taken from the same two variables the utility uses,
             so a step still belongs to the family of panes around it.

             Owner, 10 Sep 2026: *"I want feedback when clicking different menu
             header items."* This row IS the page's navigation — every step
             swaps the chart above it — so `press` matters here more than
             anywhere else on the page. */
          const cls = `press min-w-[9.5rem] flex-1 rounded-xl border-2 bg-pane px-3 py-3 text-left transition ${
            s.active ? "border-slate-900 shadow-md" : "border-pane-edge"
          } ${s.href ? "hover:border-slate-400 hover:shadow-md" : ""}`;

          return (
            <div key={s.key} className="flex items-center gap-1">
              {i > 0 && (
                <span className="shrink-0 text-lg font-bold text-slate-500">
                  {out ? "−" : "+"}
                </span>
              )}
              {s.href ? (
                <Link href={s.href} scroll={false} className={cls}>
                  {body}
                </Link>
              ) : (
                <div className={cls}>{body}</div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

import Link from "next/link";
import { money2 } from "@/lib/format";

export interface Step {
  key: string;
  label: string;
  value: number;
  colour: string;
  /** Null for steps that have nothing more to show. */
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
 * Bar widths are proportional to each step's share of the money in, so a
 * refund line that is nearly as tall as the commission line says so before any
 * number is read.
 */
export function Waterfall({ steps, into }: { steps: Step[]; into: number }) {
  const scale = (v: number) => (into > 0 ? Math.min(100, (Math.abs(v) / into) * 100) : 0);

  return (
    <div className="overflow-x-auto">
      <div className="flex min-w-max items-stretch gap-1">
        {steps.map((s, i) => {
          const body = (
            <>
              <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: s.colour }} />
                {s.label}
              </div>
              <div
                className="mt-1 text-lg font-bold tabular-nums"
                style={{ color: s.value < 0 ? "#dc2626" : "#0f172a" }}
              >
                {money2(s.value)}
              </div>
              {/* Height carries the magnitude, so relative size reads at a glance. */}
              <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                <div
                  className="h-full rounded-full"
                  style={{ width: `${scale(s.value)}%`, background: s.colour }}
                />
              </div>
            </>
          );

          const cls = `min-w-[9.5rem] flex-1 rounded-xl border-2 bg-white px-3 py-3 transition ${
            s.active ? "border-slate-900" : "border-slate-200"
          } ${s.href ? "hover:border-slate-400" : ""}`;

          return (
            <div key={s.key} className="flex items-center gap-1">
              {i > 0 && <span className="shrink-0 text-lg text-slate-300">−</span>}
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

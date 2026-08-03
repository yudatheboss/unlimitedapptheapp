import Link from "next/link";

/**
 * What the returns desk still owes, in the corner of every page.
 *
 * A to-do list nobody is reminded of is a page they forget to open. This is the
 * reminder: it sits beside the account menu, shows only when there is something
 * to do, and only for the people who can do it.
 *
 * Two numbers, because they are two different jobs — boxes to open, and
 * customers to refund. Refunds lead: the machine is already back on the shelf,
 * so the only thing still outstanding is somebody's money.
 */
export function ReturnsBell({
  toProcess,
  toRefund,
  stale = 0,
}: {
  toProcess: number;
  toRefund: number;
  stale?: number;
}) {
  const total = toProcess + toRefund;
  if (total === 0) return null;
  // "Stale" is age, not a deadline. There was a countdown here; it was removed
  // because Amazon's real clock starts at delivery and that date never arrives.
  const late = stale > 0;

  return (
    <Link
      href="/admin/returns/desk"
      title={`${toRefund} to refund · ${toProcess} to grade`}
      className={`flex shrink-0 items-center gap-1.5 rounded-md px-2 py-1 text-[11px] font-semibold transition ${
        late
          ? "bg-red-500/20 text-red-300 hover:bg-red-500/30"
          : "bg-amber-500/15 text-amber-300 hover:bg-amber-500/25"
      }`}
    >
      <span className="relative flex h-1.5 w-1.5">
        <span className={`absolute inline-flex h-full w-full animate-ping rounded-full opacity-75 motion-reduce:animate-none ${late ? "bg-red-400" : "bg-amber-400"}`} />
        <span className={`relative inline-flex h-1.5 w-1.5 rounded-full ${late ? "bg-red-400" : "bg-amber-400"}`} />
      </span>
      {late && <span>{stale} sitting weeks</span>}
      {late && (toRefund > 0 || toProcess > 0) && <span className="opacity-50">·</span>}
      {toRefund > 0 && <span>{toRefund} to refund</span>}
      {toRefund > 0 && toProcess > 0 && <span className="opacity-50">·</span>}
      {toProcess > 0 && <span>{toProcess} to grade</span>}
    </Link>
  );
}

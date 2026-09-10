import Link from "next/link";
import { backCls } from "./ui";

/**
 * The top of a page: the way out, what this page is, and what you can do here.
 *
 * **The way out used to sit on top of the title, and it looked stacked.**
 * Owner, 10 Sep 2026: *"That consignment button is above the word Deals. It
 * makes it look stupid and it makes it look jammed together."* And of the same
 * shape one level deeper: *"when I click on a deal the back button is above the
 * name of the deal. It just looks really unprofessional and goofy."*
 *
 * He is right, and it was the same markup on fifteen pages: a 42px bordered
 * button with no gap under it, and a bold heading pressed against its bottom
 * edge. Two heavy things stacked with nothing between them read as one jammed
 * thing rather than as a control and a title.
 *
 * So the way out sits **beside** the title rather than above it, which is where
 * a back control belongs and is what stops it competing with the heading. The
 * button keeps its size — it is a target for somebody on a phone holding a
 * machine in the other hand, which is why it stopped being a small blue word in
 * the first place — and everything on the row is now the same height.
 *
 * **One component rather than fifteen copies.** `AGENTS.md`: *"Never build for
 * one row. Build the parameter."* Fixing the two pages he named would have left
 * thirteen still jammed and the app looking half-finished.
 */
export function PageHead({
  back,
  title,
  meta,
  action,
}: {
  /** Where this page goes back to. Omitted on a page nothing is one level under. */
  back?: { href: string; label: string };
  title: React.ReactNode;
  /** The quiet line under the title: counts, totals, whatever the page is about.
   *  A `div` rather than a `p`, because several callers hand over paragraphs of
   *  their own and a `p` inside a `p` is not valid markup. */
  meta?: React.ReactNode;
  /** What you can do from here, on the right. Wraps under on a phone. */
  action?: React.ReactNode;
}) {
  return (
    <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
      <div className="flex min-w-0 items-center gap-3">
        {back && (
          <Link href={back.href} className={backCls}>
            <span aria-hidden="true">←</span>
            {back.label}
          </Link>
        )}
        {/* `min-w-0` so a long deal name truncates rather than pushing the row
            wider than the phone it is being read on. */}
        <div className="min-w-0">
          <h1 className="truncate text-xl font-bold leading-tight">{title}</h1>
          {/* The title truncates, the meta does not: some of these carry a whole
              sentence explaining a figure, and half of that is worse than a
              second line. */}
          {meta && <div className="mt-0.5 text-sm text-slate-500">{meta}</div>}
        </div>
      </div>
      {/* **Full width on a phone, inline from `sm:` up.** `shrink-0` alone made
          this box size itself to its contents, so a form inside it asking for
          `w-full` was asking for 100% of a width its own content had just
          decided — which is a control that stays narrow on the one screen where
          it needs the room. Wrapping onto its own line is what the header's
          `flex-wrap` is for. */}
      {action && (
        <div className="flex w-full shrink-0 items-center gap-2 sm:w-auto">{action}</div>
      )}
    </header>
  );
}

/**
 * What a page looks like while its numbers are still coming.
 *
 * Next renders this the instant a link is clicked, so the screen changes
 * immediately instead of sitting on the old page looking broken. The figures
 * still take as long as they take — but a page that responds at once and fills in
 * reads as fast, where the same wait with nothing moving reads as a hang.
 *
 * Deliberately grey shapes and not a spinner: the layout that is about to appear
 * is more reassuring than an animation that could mean anything.
 */
export default function PageSkeleton({ rows = 6 }: { rows?: number }) {
  return (
    <div className="flex animate-pulse flex-col gap-4" aria-busy="true" aria-label="Loading">
      <div className="h-8 w-48 rounded-lg bg-slate-200" />
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="h-20 rounded-xl bg-slate-100" />
        ))}
      </div>
      <div className="h-56 rounded-xl bg-slate-100" />
      <div className="flex flex-col gap-2">
        {Array.from({ length: rows }).map((_, i) => (
          <div key={i} className="h-10 rounded-lg bg-slate-100" />
        ))}
      </div>
    </div>
  );
}

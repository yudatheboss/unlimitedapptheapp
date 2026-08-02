import type { DataHealth } from "@/lib/data-health";

/**
 * Says out loud when the Amazon data has stopped arriving or gone incomplete.
 *
 * A stale figure looks exactly like a true one, so the only defence is to name
 * it on the page that shows the money. Silent when everything is healthy — a
 * warning that is always present is a warning nobody reads.
 */
export function DataHealthBanner({ health }: { health: DataHealth }) {
  const problems: { title: string; detail: string }[] = [];

  if (health.stale) {
    problems.push({
      title:
        health.hoursSinceSync === null
          ? "Amazon data has never arrived."
          : `Amazon data is ${health.hoursSinceSync} hours old.`,
      detail:
        "The sync runs every 6 hours. Every figure below is frozen at that point — treat it as out of date until it catches up.",
    });
  }

  if (health.unmappedListings > 0) {
    problems.push({
      title: `${health.unmappedListings} Amazon listings are not mapped to a model.`,
      detail: `${health.unmappedOrderLines} order lines in the last 60 days. Machines of those models cannot be matched to their orders, so their money will not appear here.`,
    });
  }

  if (health.unknownConditions.length > 0) {
    problems.push({
      title: `Unrecognised condition: ${health.unknownConditions.join(", ")}.`,
      detail:
        "Orders are matched on New or Refurbished only. Machines in any other condition will never link to an order.",
    });
  }

  if (problems.length === 0) return null;

  return (
    <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3">
      <div className="text-sm font-semibold text-red-900">
        {problems.length === 1 ? "Something needs attention" : "Some things need attention"}
      </div>
      <ul className="mt-1.5 flex flex-col gap-1.5">
        {problems.map((p) => (
          <li key={p.title} className="text-sm text-red-800">
            <span className="font-semibold">{p.title}</span>{" "}
            <span className="text-red-700">{p.detail}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

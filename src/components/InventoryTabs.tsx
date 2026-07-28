import Link from "next/link";

type Tab = "stock" | "intake";

/**
 * Returns deliberately have no tab. A returned machine is ordinary stock that
 * happens to carry the date it came back, so it lives in Stock with everything
 * else — reachable through the Returns tile there, not a separate place.
 */
const TABS: { key: Tab; href: string; label: string }[] = [
  { key: "stock", href: "/admin/inventory", label: "Stock" },
  { key: "intake", href: "/admin/intake", label: "Intake" },
];

/** Everything physical in the warehouse lives under one tab. */
export function InventoryTabs({ active }: { active: Tab }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <h1 className="mr-2 text-xl font-bold">Inventory</h1>
      <div className="inline-flex rounded-lg border border-slate-300 bg-white p-0.5 text-sm">
        {TABS.map((t) => (
          <Link
            key={t.key}
            href={t.href}
            className={`rounded-md px-3 py-1.5 font-medium ${
              active === t.key ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-100"
            }`}
          >
            {t.label}
          </Link>
        ))}
      </div>
    </div>
  );
}

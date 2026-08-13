import Link from "next/link";

type Tab = "stock" | "intake" | "shipments" | "ebay";

/**
 * Returns deliberately have no tab. A returned machine is ordinary stock that
 * happens to carry the date it came back, so it lives in Stock with everything
 * else — reachable through the Returns tile there, not a separate place.
 */
const TABS: { key: Tab; href: string; label: string; adminOnly?: boolean }[] = [
  { key: "stock", href: "/admin/inventory", label: "Stock" },
  { key: "intake", href: "/admin/intake", label: "Intake" },
  /* Shipments belongs here rather than off in the top nav: a truck *is*
     inventory — it is the question of what came in and what left on it. Admin
     only, so a manager sees two tabs and never a door they cannot open. */
  { key: "shipments", href: "/admin/shipments", label: "Shipments", adminOnly: true },
  /* Relisting belongs to inventory for the same reason a truck does: it is the
     question of which machines are spoken for and which are free. An auction
     holds a machine as surely as a pallet does. Admin only — a slot decides what
     goes on sale and at what price. */
  { key: "ebay", href: "/admin/ebay", label: "eBay relisting", adminOnly: true },
];

/** Everything physical in the warehouse lives under one tab. */
export function InventoryTabs({ active, isAdmin = false }: { active: Tab; isAdmin?: boolean }) {
  const tabs = TABS.filter((t) => isAdmin || !t.adminOnly);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <h1 className="mr-2 text-xl font-bold">Inventory</h1>
      <div className="inline-flex rounded-lg border border-slate-300 bg-white p-0.5 text-sm">
        {tabs.map((t) => (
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

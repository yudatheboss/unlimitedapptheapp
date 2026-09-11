import Link from "next/link";

type Tab = "stock" | "intake" | "shipments" | "ebay" | "goflow";

/**
 * Returns deliberately have no tab. A returned machine is ordinary stock that
 * happens to carry the date it came back, so it lives in Stock with everything
 * else — reachable through the Returns tile there, not a separate place.
 */
const TABS: { key: Tab; href: string; label: string; adminOnly?: boolean; apart?: boolean }[] = [
  { key: "stock", href: "/admin/inventory", label: "Stock" },
  { key: "intake", href: "/admin/intake", label: "Intake" },
  /* Shipments belongs here rather than off in the top nav: a truck *is*
     inventory — it is the question of what came in and what left on it. Admin
     only, so a manager sees two tabs and never a door they cannot open. */
  { key: "shipments", href: "/admin/shipments", label: "Shipments", adminOnly: true },
  /* Relisting belongs to inventory for the same reason a truck does: it is the
     question of which machines are spoken for and which are free. An auction
     holds a machine as surely as a pallet does.
     `apart` puts a gap before it: the first three are the machines themselves —
     what is here, what came in, what left on a truck. Relisting is what we *do*
     with them, which is adjacent rather than the same thing, and the tab bar
     should say so without needing a second row of navigation. */
  /* Not admin-only. A manager runs the listings day to day and a partner is
     entitled to see what is being sold — the difference between them is whether
     the controls do anything, not whether the page exists. */
  { key: "ebay", href: "/admin/ebay", label: "eBay relisting", apart: true },
  /* Beside relisting, not apart from it again: both answer "what is being sold
     and what is spoken for", one auction at a time and one channel feed at a
     time. Same permissions as relisting for the same reason — a partner is
     entitled to see what is being sold; whether the switches move is the
     difference between roles, not whether the page exists. */
  { key: "goflow", href: "/admin/goflow", label: "Goflow" },
];

/** Everything physical in the warehouse lives under one tab. */
export function InventoryTabs({ active, isAdmin = false }: { active: Tab; isAdmin?: boolean }) {
  const tabs = TABS.filter((t) => isAdmin || !t.adminOnly);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <h1 className="mr-2 text-xl font-bold">Inventory</h1>
      <div className="inline-flex items-center rounded-lg border border-slate-300 bg-white p-0.5 text-sm">
        {tabs.map((t) => (
          <span key={t.key} className="contents">
            {t.apart && <span aria-hidden className="mx-1 h-5 w-px bg-slate-200" />}
            <Link
              href={t.href}
              className={`press rounded-md px-3 py-1.5 font-medium ${
                active === t.key ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-100"
              }`}
            >
              {t.label}
            </Link>
          </span>
        ))}
      </div>
    </div>
  );
}

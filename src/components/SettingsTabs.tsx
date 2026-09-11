import Link from "next/link";

/**
 * The Settings menu.
 *
 * **"Settings" is a heading, not a link.** It used to point at
 * `/admin/settings`, which was a form for the company's postal address; every
 * tab here took you off it, so the page appeared to vanish. Settings now has no
 * body of its own and opens on the catalog, so a link back to it would be a
 * link to a redirect. The word stays as a label saying where you are.
 *
 * Company is last because it is opened about twice a year. Catalog is first
 * because it is opened constantly.
 *
 * There is no `Stations` tab. A station is a team member that is not a person,
 * so it lives under Team; listing it here as well meant two routes to one screen
 * and a tab that took you out of Settings entirely.
 *
 * Test Lab only exists on a practice database. On production it is not shown at
 * all, rather than shown dead.
 *
 * **A manager gets Catalog and nothing else.** `isAdmin` used to be accepted and
 * ignored, which was harmless while only admins could open any of this. Now that
 * a manager may edit models, the other tabs would be three links that each
 * bounce him back to the dashboard. A tab that refuses is worse than no tab.
 */
export function SettingsTabs({ active, isAdmin = true }: { active: string; isAdmin?: boolean }) {
  const tabs = [
    { href: "/admin/catalog", label: "Catalog" },
    ...(isAdmin
      ? [
          { href: "/admin/trash-reasons", label: "Trash reasons" },
          { href: "/admin/settings/company", label: "Company" },
          ...(process.env.DATABASE_URL ? [] : [{ href: "/admin/test", label: "Test Lab" }]),
        ]
      : []),
  ];

  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="mr-2 text-xl font-bold text-slate-900">Settings</span>
      <div className="inline-flex flex-wrap rounded-lg border border-slate-300 bg-white p-0.5 text-sm">
        {tabs.map((t) => (
          <Link
            key={t.href}
            href={t.href}
            className={`press rounded-md px-3 py-1.5 font-medium ${
              active === t.href ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-100"
            }`}
          >
            {t.label}
          </Link>
        ))}
      </div>
    </div>
  );
}

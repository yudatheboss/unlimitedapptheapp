import Link from "next/link";

/**
 * The Settings menu.
 *
 * `Settings` is a real page now, not a redirect into Catalog, so it is the first
 * tab and the way back to the list of everything in here.
 *
 * `Stations` is admin-only because `/admin/kiosks` calls `requireAdmin` — a tab
 * that bounces the person who clicks it is worse than no tab. Test Lab only
 * exists on a practice database; on production it is not shown at all rather
 * than shown dead.
 */
export function SettingsTabs({
  active,
  isAdmin = false,
}: {
  active: string;
  isAdmin?: boolean;
}) {
  const tabs = [
    { href: "/admin/settings", label: "Settings" },
    { href: "/admin/catalog", label: "Catalog" },
    { href: "/admin/trash-reasons", label: "Trash reasons" },
    ...(isAdmin ? [{ href: "/admin/kiosks", label: "Stations" }] : []),
    ...(process.env.DATABASE_URL ? [] : [{ href: "/admin/test", label: "Test Lab" }]),
  ];

  return (
    <div className="flex flex-wrap items-center gap-2">
      <h1 className="mr-2 text-xl font-bold">Settings</h1>
      <div className="inline-flex flex-wrap rounded-lg border border-slate-300 bg-white p-0.5 text-sm">
        {tabs.map((t) => (
          <Link
            key={t.href}
            href={t.href}
            className={`rounded-md px-3 py-1.5 font-medium ${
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

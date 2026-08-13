import Link from "next/link";

/**
 * The Settings menu.
 *
 * There is no `Settings` tab. Settings is the page you are already on when you
 * arrive, and a tab pointing at the page you are looking at is a tab that does
 * nothing — the heading is the way back, which is what a heading is for.
 *
 * There is no `Stations` tab either. A station is a team member that is not a
 * person, so it lives under Team; listing it here as well meant two routes to
 * one screen and a tab that took you out of Settings entirely.
 *
 * Test Lab only exists on a practice database. On production it is not shown at
 * all, rather than shown dead.
 */
export function SettingsTabs({ active }: { active: string; isAdmin?: boolean }) {
  const tabs = [
    { href: "/admin/catalog", label: "Catalog" },
    { href: "/admin/trash-reasons", label: "Trash reasons" },
    ...(process.env.DATABASE_URL ? [] : [{ href: "/admin/test", label: "Test Lab" }]),
  ];

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Link
        href="/admin/settings"
        className={`mr-2 text-xl font-bold ${
          active === "/admin/settings" ? "text-slate-900" : "text-slate-900 hover:text-sky-700"
        }`}
      >
        Settings
      </Link>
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

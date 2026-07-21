import Link from "next/link";

/**
 * Test Lab only exists on a practice database — on production it's disabled,
 * so we don't show a dead tab at all.
 */
export function SettingsTabs({ active }: { active: string }) {
  const tabs = [
    { href: "/admin/catalog", label: "Catalog" },
    { href: "/admin/pricing", label: "Price sold items" },
    { href: "/admin/trash-reasons", label: "Trash reasons" },
    ...(process.env.DATABASE_URL ? [] : [{ href: "/admin/test", label: "Test Lab" }]),
  ];

  return (
    <div className="flex flex-wrap items-center gap-2">
      <h1 className="mr-2 text-xl font-bold">Settings</h1>
      <div className="inline-flex rounded-lg border border-slate-300 bg-white p-0.5 text-sm">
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

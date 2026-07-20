import Link from "next/link";

const TABS = [
  { href: "/admin/catalog", label: "Catalog" },
  { href: "/admin/trash-reasons", label: "Trash Reasons" },
  { href: "/admin/test", label: "Test Lab" },
];

export function SettingsTabs({ active }: { active: string }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-xl font-bold">Settings</span>
      <span className="mx-1 text-slate-300">/</span>
      {TABS.map((t) => (
        <Link
          key={t.href}
          href={t.href}
          className={`rounded-lg px-3 py-1.5 text-sm font-medium ${
            active === t.href
              ? "bg-slate-900 text-white"
              : "border border-slate-300 bg-white text-slate-600 hover:bg-slate-50"
          }`}
        >
          {t.label}
        </Link>
      ))}
    </div>
  );
}

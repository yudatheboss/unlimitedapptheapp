import Link from "next/link";
import { requireView } from "@/lib/auth";
import { SettingsTabs } from "@/components/SettingsTabs";

export const dynamic = "force-dynamic";

/**
 * Settings has a front door.
 *
 * It used to be `redirect("/admin/catalog")` — clicking Settings dropped you
 * into the model list with no way to see what else was in here, and Stations
 * was reachable only through a link buried on the Team page. A menu that shows
 * one of its four destinations is not a menu.
 *
 * Admin-only rows are hidden rather than shown-and-bounced: `/admin/kiosks`
 * calls `requireAdmin`, so offering it to a manager would be a dead end.
 */
export default async function SettingsPage() {
  const me = await requireView();
  const isAdmin = me.role === "admin";

  const sections = [
    {
      href: "/admin/catalog",
      title: "Catalog",
      body: "Every model the business sells — model numbers, item names, barcodes, and where one goes when it is scrapped. Add or edit a model, or upload the whole master list.",
      show: true,
    },
    {
      href: "/admin/trash-reasons",
      title: "Trash reasons",
      body: "The reasons a worker may give for scrapping a machine, and which of them each person is offered.",
      show: true,
    },
    {
      href: "/admin/kiosks",
      title: "Stations",
      body: "The labelling kiosks: what each one is allowed to do, and its sign-in. A station is a team member that is not a person, so it also appears under Team.",
      show: isAdmin,
    },
    {
      href: "/admin/test",
      title: "Test Lab",
      body: "Seed and clear practice data. Only exists on a practice database — never on production.",
      show: !process.env.DATABASE_URL,
    },
  ].filter((s) => s.show);

  return (
    <div className="flex flex-col gap-6">
      <SettingsTabs active="/admin/settings" isAdmin={isAdmin} />

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {sections.map((s) => (
          <Link
            key={s.href}
            href={s.href}
            className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm transition hover:border-sky-300 hover:shadow"
          >
            <div className="text-sm font-semibold text-sky-700">{s.title}</div>
            <p className="mt-1 text-sm text-slate-600">{s.body}</p>
          </Link>
        ))}
      </div>
    </div>
  );
}

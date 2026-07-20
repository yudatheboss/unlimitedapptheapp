import Link from "next/link";
import { requireView } from "@/lib/auth";
import { logoutAction } from "../login/actions";

export const dynamic = "force-dynamic";

const NAV = [
  { href: "/admin", label: "Dashboard" },
  { href: "/admin/inventory", label: "Inventory" },
  { href: "/admin/intake", label: "Intake" },
  { href: "/admin/scans", label: "Scan Log" },
  { href: "/admin/employees", label: "Employees" },
  { href: "/admin/clients", label: "Clients" },
  { href: "/admin/finance", label: "Finance" },
  { href: "/admin/settings", label: "Settings" },
];

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const me = await requireView();
  return (
    <div className="flex flex-1 flex-col">
      <header className="no-print sticky top-0 z-20 bg-slate-900 text-white">
        <div className="mx-auto flex h-12 max-w-6xl items-center gap-0.5 overflow-x-auto px-4">
          <Link href="/admin" className="mr-3 whitespace-nowrap text-sm font-bold tracking-tight">
            UA <span className="text-sky-400">Admin</span>
          </Link>
          {NAV.map((n) => (
            <Link
              key={n.href}
              href={n.href}
              className="whitespace-nowrap rounded-md px-2.5 py-1.5 text-[13px] text-slate-300 hover:bg-slate-800 hover:text-white"
            >
              {n.label}
            </Link>
          ))}
          <div className="ml-auto flex shrink-0 items-center gap-1 pl-2">
            {me.role === "partner" && (
              <span className="mr-1 rounded-md bg-sky-500/15 px-2 py-1 text-[11px] font-semibold text-sky-300">
                View only
              </span>
            )}
            {me.role !== "partner" && (
              <Link
                href="/scan"
                title="Scanner"
                className="rounded-md px-2 py-1.5 text-[13px] text-slate-300 hover:bg-slate-800 hover:text-white"
              >
                📷
              </Link>
            )}
            <form action={logoutAction}>
              <button
                title="Log out"
                className="rounded-md px-2 py-1.5 text-[13px] text-slate-400 hover:bg-slate-800 hover:text-white"
              >
                ⏻
              </button>
            </form>
          </div>
        </div>
      </header>
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6">{children}</main>
    </div>
  );
}

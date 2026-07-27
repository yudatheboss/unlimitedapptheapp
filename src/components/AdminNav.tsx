"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  IconBadge, IconBox, IconCash, IconDashboard, IconUsers,
} from "./icons";

const NAV = [
  { href: "/admin", label: "Dashboard", Icon: IconDashboard, match: (p: string) => p === "/admin" },
  {
    href: "/admin/inventory",
    label: "Inventory",
    Icon: IconBox,
    // Intake and returns live under Inventory now.
    match: (p: string) => p.startsWith("/admin/inventory") || p.startsWith("/admin/intake"),
  },
  { href: "/admin/clients", label: "Clients", Icon: IconUsers, match: (p: string) => p.startsWith("/admin/clients") },
  { href: "/admin/employees", label: "Team", Icon: IconBadge, match: (p: string) => p.startsWith("/admin/employees") },
  { href: "/admin/finance", label: "Finance", Icon: IconCash, match: (p: string) => p.startsWith("/admin/finance") },
];

export default function AdminNav({ showFinance = true }: { showFinance?: boolean }) {
  const pathname = usePathname() ?? "";
  // Managers never see money, so the Finance tab is dropped for them entirely
  // (the route redirects them out too — this just hides the door).
  const items = showFinance ? NAV : NAV.filter((n) => n.href !== "/admin/finance");
  return (
    <nav className="flex items-center gap-1">
      {items.map(({ href, label, Icon, match }) => {
        const active = match(pathname);
        return (
          <Link
            key={href}
            href={href}
            aria-current={active ? "page" : undefined}
            className={`flex items-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-1.5 text-[13px] font-medium transition ${
              active
                ? "bg-slate-800 text-white"
                : "text-slate-400 hover:bg-slate-800/60 hover:text-slate-100"
            }`}
          >
            <Icon className="h-4 w-4" />
            {label}
          </Link>
        );
      })}
    </nav>
  );
}

"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  IconBadge, IconBox, IconCash, IconDashboard, IconSplit, IconUsers,
} from "./icons";

const NAV: {
  href: string;
  label: string;
  Icon: (p: { className?: string }) => React.ReactElement;
  match: (p: string) => boolean;
  adminOnly?: boolean;
  money?: boolean;
}[] = [
  { href: "/admin", label: "Dashboard", Icon: IconDashboard, match: (p: string) => p === "/admin" },
  {
    href: "/admin/inventory",
    label: "Inventory",
    Icon: IconBox,
    // Intake, returns and shipments all live under Inventory now — a truck is
    // inventory, so it is a tab there rather than a rival tab up here.
    match: (p: string) =>
      p.startsWith("/admin/inventory") ||
      p.startsWith("/admin/intake") ||
      p.startsWith("/admin/shipments"),
  },
  { href: "/admin/clients", label: "Clients", Icon: IconUsers, match: (p: string) => p.startsWith("/admin/clients") },
    {
    href: "/admin/employees",
    label: "Team",
    Icon: IconBadge,
    // Stations are accounts too, so they live under Team rather than on a URL
    // somebody has to be told about.
    match: (p: string) => p.startsWith("/admin/employees") || p.startsWith("/admin/kiosks"),
  },
  {
    href: "/admin/consignment",
    label: "Consignment",
    Icon: IconSplit,
    match: (p: string) => p.startsWith("/admin/consignment"),
    money: true,
  },
  { href: "/admin/finance", label: "Finance", Icon: IconCash, match: (p: string) => p.startsWith("/admin/finance"), money: true },
];

export default function AdminNav({
  showFinance = true,
  isAdmin = false,
}: {
  showFinance?: boolean;
  isAdmin?: boolean;
}) {
  const pathname = usePathname() ?? "";
  // Managers never see money, so Finance and Consignment are dropped for
  // them entirely (the routes redirect them out too — this just hides the door).
  const items = NAV.filter(
    (n) => (showFinance || !n.money) && (isAdmin || !n.adminOnly)
  );
  return (
    /* `whitespace-nowrap` on each item and horizontal scroll on the container:
       on a phone this row scrolls sideways rather than wrapping into a stack
       that pushes the page down. */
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

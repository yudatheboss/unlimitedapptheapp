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
  /** Its own section of the business: a divider before it, and its own colour. */
  apart?: boolean;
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
    /* Wages and payroll, so it follows the same rule as Finance: a manager
       never sees money. Without this the tab stayed visible and bounced them
       back to /admin, which reads as the app being broken rather than as a
       door that was never theirs. */
    money: true,
  },
  { href: "/admin/finance", label: "Finance", Icon: IconCash, match: (p: string) => p.startsWith("/admin/finance"), money: true },
  /* **Last, and set apart.** Consignment is a different part of the business:
     goods that are not ours, sold by somebody else, settled on paperwork rather
     than on our own scans. Sitting it between Team and Finance read as one more
     view of our own operation, which it is not. It keeps a divider and its own
     colour so the eye can see it is somewhere else before the label is read. */
  {
    href: "/admin/consignment",
    label: "Consignment",
    Icon: IconSplit,
    match: (p: string) => p.startsWith("/admin/consignment"),
    money: true,
    apart: true,
  },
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
      {items.map(({ href, label, Icon, match, apart }) => {
        const active = match(pathname);
        return (
          <div key={href} className="flex items-center gap-1">
            {/* A hairline, not a gap: on a phone this row scrolls sideways and
                a plain margin reads as the row simply having ended. */}
            {apart && <span aria-hidden className="mx-1 h-5 w-px shrink-0 bg-slate-700" />}
          <Link
            href={href}
            aria-current={active ? "page" : undefined}
            className={`flex items-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-1.5 text-[13px] font-medium transition ${
              active
                ? apart
                  ? "bg-violet-600 text-white"
                  : "bg-slate-800 text-white"
                : apart
                  ? "text-violet-300 hover:bg-violet-600/20 hover:text-violet-100"
                  : "text-slate-400 hover:bg-slate-800/60 hover:text-slate-100"
            }`}
          >
            <Icon className="h-4 w-4" />
            {label}
          </Link>
          </div>
        );
      })}
    </nav>
  );
}

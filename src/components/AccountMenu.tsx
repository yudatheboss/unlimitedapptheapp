"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { IconCamera, IconChevronDown, IconList, IconLogout, IconSettings } from "./icons";

/** Account dropdown: holds the things you touch rarely so the nav stays short. */
export default function AccountMenu({
  name,
  role,
  logout,
}: {
  name: string;
  role: string;
  logout: () => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const initials = name
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? "")
    .join("");

  const item =
    "flex w-full items-center gap-2.5 px-3 py-2 text-left text-sm text-slate-700 hover:bg-slate-50";

  return (
    <div className="relative" ref={ref}>
      <button
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
        className="press flex items-center gap-1.5 rounded-lg py-1 pl-1 pr-1.5 text-slate-300 hover:bg-slate-800"
      >
        <span className="flex h-7 w-7 items-center justify-center rounded-full bg-slate-700 text-[11px] font-semibold text-slate-100">
          {initials || "?"}
        </span>
        <IconChevronDown className="h-3.5 w-3.5" />
      </button>

      {open && (
        <div
          role="menu"
          className="absolute right-0 z-30 mt-2 w-56 overflow-hidden rounded-xl border border-slate-200 bg-white py-1 shadow-lg"
        >
          <div className="border-b border-slate-100 px-3 py-2">
            <div className="text-sm font-semibold text-slate-900">{name}</div>
            {/* It used to read "Partner · view only", which stopped being true
                the day he was given prices and then told him, on his own
                screen, that he could not do the thing he could do. */}
            <div className="text-xs capitalize text-slate-500">
              {role === "partner" ? "Partner · sets prices" : role}
            </div>
          </div>

          <Link href="/admin/scans" className={item} onClick={() => setOpen(false)}>
            <IconList className="h-4 w-4 text-slate-400" />
            Scan log
          </Link>

          {role === "admin" && (
            <Link href="/admin/settings" className={item} onClick={() => setOpen(false)}>
              <IconSettings className="h-4 w-4 text-slate-400" />
              Settings
            </Link>
          )}

          {/* A manager has no Settings area, but he does edit the model list, so
              he gets a direct way in. Named "Models" rather than "Catalog"
              because that is the word used for it on the floor.

              **The partner needs the same door and never had one.** He was given
              the price field in August and no way to reach it: Settings is
              admin-only, the main nav has no Catalog item, and this menu offered
              the link to managers alone. The permission worked the whole time.
              He simply could not get to the page without typing the URL, so the
              feature read as broken to the one person it was built for. */}
          {(role === "manager" || role === "partner") && (
            <Link href="/admin/catalog" className={item} onClick={() => setOpen(false)}>
              <IconSettings className="h-4 w-4 text-slate-400" />
              Models
            </Link>
          )}

          {/* Admins and managers both get the (verify-only) scanner. */}
          {(role === "admin" || role === "manager") && (
            <Link href="/scan" className={item} onClick={() => setOpen(false)}>
              <IconCamera className="h-4 w-4 text-slate-400" />
              Scanner
            </Link>
          )}

          <form action={logout} className="border-t border-slate-100">
            <button className={item} type="submit">
              <IconLogout className="h-4 w-4 text-slate-400" />
              Log out
            </button>
          </form>
        </div>
      )}
    </div>
  );
}

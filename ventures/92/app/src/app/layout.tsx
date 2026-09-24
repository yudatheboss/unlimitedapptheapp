import type { Metadata, Viewport } from "next";
import Link from "next/link";
import "./globals.css";
import { currentUser, homeOf } from "@/lib/auth";
import { logoutAction } from "./actions";

export const metadata: Metadata = {
  title: "92",
  description: "Invest in liquidation deals, one lot at a time.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const me = await currentUser();
  const approved = me?.standing === "approved";
  const links = !me
    ? []
    : me.role === "admin"
      ? [
          { href: "/admin", label: "Overview" },
          { href: "/admin/investors", label: "Investors" },
          { href: "/deals", label: "Deal room" },
        ]
      : approved
        ? [
            { href: "/portfolio", label: "Portfolio" },
            { href: "/deals", label: "Deals" },
            { href: "/distributions", label: "Payouts" },
          ]
        : [];

  return (
    <html lang="en">
      <body className="min-h-screen">
        <header className="sticky top-0 z-30 border-b border-edge bg-bg/85 backdrop-blur">
          <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3 sm:px-6">
            <Link href={homeOf(me)} className="flex items-center gap-2 font-semibold tracking-tight">
              <span className="grid h-8 w-8 place-items-center rounded-lg bg-hero text-sm text-hero-ink">92</span>
              <span className="hidden sm:inline">Ninety-Two</span>
            </Link>
            {links.length > 0 ? (
              <nav className="order-last flex w-full gap-1 overflow-x-auto sm:order-none sm:w-auto">
                {links.map((l) => (
                  <Link key={l.href} href={l.href} className="rounded-lg px-3 py-1.5 text-sm font-medium text-ink-2 hover:bg-surface-2 hover:text-ink">
                    {l.label}
                  </Link>
                ))}
              </nav>
            ) : null}
            <div className="ml-auto flex items-center gap-3 text-sm">
              {me ? (
                <>
                  <span className="hidden text-ink-3 md:inline">{me.name}</span>
                  {me.role === "admin" ? (
                    <span className="rounded-full bg-surface-2 px-2 py-0.5 text-xs font-semibold text-ink-2">Admin</span>
                  ) : null}
                  <form action={logoutAction}>
                    <button className="btn-quiet">Sign out</button>
                  </form>
                </>
              ) : (
                <Link href="/login" className="btn-quiet">
                  Sign in
                </Link>
              )}
            </div>
          </div>
        </header>
        <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6 sm:py-10">{children}</main>
        <footer className="mx-auto max-w-6xl px-4 pb-10 text-xs leading-relaxed text-ink-3 sm:px-6">
          Deals on 92 are private offerings open only to accredited investors. Past results do not predict future
          results. Every deal can lose money, including all of it.
        </footer>
      </body>
    </html>
  );
}

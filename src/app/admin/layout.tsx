import Link from "next/link";
import { canSeeFinance, requireView } from "@/lib/auth";
import { logoutAction } from "../login/actions";
import AdminNav from "@/components/AdminNav";
import AccountMenu from "@/components/AccountMenu";
import { ReturnsBell } from "@/components/ReturnsBell";
import { deskCounts } from "@/lib/returns-desk";
import { stationsOf } from "@/lib/types";
import { IconQr } from "@/components/icons";

export const dynamic = "force-dynamic";

/** The badge shown next to the signed-in person's name, one per role. */
const ROLE_BADGE: Record<string, { label: string; cls: string }> = {
  admin: { label: "Admin", cls: "bg-amber-500/15 text-amber-300" },
  partner: { label: "Partner", cls: "bg-sky-500/15 text-sky-300" },
  manager: { label: "Manager", cls: "bg-emerald-500/15 text-emerald-300" },
};

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const me = await requireView();
  // The returns to-do lives in the corner of every page, but only for the
  // people who can act on it — a cleaner seeing "12 to refund" can do nothing
  // about it, so it would be noise.
  const worksReturns =
    me.role === "admin" || me.role === "manager" || stationsOf(me).includes("returns");
  const returns = worksReturns ? await deskCounts() : null;
  return (
    <div className="flex flex-1 flex-col">
      <header className="no-print sticky top-0 z-20 border-b border-slate-800 bg-slate-900 text-white">
        <div className="mx-auto flex h-14 max-w-6xl items-center gap-4 px-4">
          <Link href="/admin" className="flex shrink-0 items-center gap-2">
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-sky-400 text-slate-900">
              <IconQr className="h-4 w-4" />
            </span>
            <span className="hidden text-sm font-semibold tracking-tight sm:block">Unlimited</span>
          </Link>

          <div className="min-w-0 flex-1 overflow-x-auto">
            <AdminNav showFinance={canSeeFinance(me)} />
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {returns && (
              <ReturnsBell toProcess={returns.toProcess} toRefund={returns.toRefund} overdue={returns.overdue} />
            )}
            {ROLE_BADGE[me.role] && (
              <span className={`rounded-md px-2 py-1 text-[11px] font-semibold ${ROLE_BADGE[me.role].cls}`}>
                {ROLE_BADGE[me.role].label}
              </span>
            )}
            <AccountMenu name={me.name} role={me.role} logout={logoutAction} />
          </div>
        </div>
      </header>
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6">{children}</main>
    </div>
  );
}

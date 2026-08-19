import Link from "next/link";
import { canSeeFinance, requireView } from "@/lib/auth";
import AskPanel from "@/components/AskPanel";
import { providerInfo } from "@/lib/ai/provider";
import { logoutAction } from "../login/actions";
import AdminNav from "@/components/AdminNav";
import WarehouseSwitch from "@/components/WarehouseSwitch";
import { allWarehouses, currentWarehouse, currentView, canSwitchWarehouse } from "@/lib/warehouse";
import AccountMenu from "@/components/AccountMenu";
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
  const warehouses = await allWarehouses();
  const view = await currentView(me);
  const here = await currentWarehouse(me);
  /* Only where money is already visible. A manager sees no dollar figure
     anywhere in this app, and a question box that answers "what did we make last
     month" would be a door around that rather than a new feature. */
  const ai = providerInfo();
  const canAsk = (me.role === "admin" || me.role === "partner") && ai.configured;
  /* The returns bell is gone with the returns desk. It counted boxes Amazon
     said were coming, which nobody could act on: the box either arrives or it
     does not, and when it does somebody scans it in. */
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
            <AdminNav showFinance={canSeeFinance(me)} isAdmin={me.role === "admin"} />
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {/* Only where there is a choice to make. Everybody else has one
                building, and offering a switch would advertise something that is
                not on the table. */}
            {canSwitchWarehouse(me) && (
              <WarehouseSwitch
                warehouses={warehouses}
                currentId={view.all ? 0 : here.id}
                allowAll
              />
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
      {canAsk && <AskPanel userKey={String(me.id)} />}
    </div>
  );
}

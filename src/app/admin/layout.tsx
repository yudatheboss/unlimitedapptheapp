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

/**
 * The badge shown next to the signed-in person's name, one per role.
 *
 * **All three are the same neutral now.** They used to be amber, sky and
 * emerald, and the admin badge sat directly beside the warehouse switch — where
 * amber already means Florida. Two amber chips touching, meaning nothing to do
 * with each other, is the header teaching a colour and then breaking it. The
 * buildings own their colours; who you are signed in as is not a status and
 * does not need one.
 */
const ROLE_BADGE: Record<string, { label: string; cls: string }> = {
  admin: { label: "Admin", cls: "bg-white/10 text-slate-300" },
  partner: { label: "Partner", cls: "bg-white/10 text-slate-300" },
  manager: { label: "Manager", cls: "bg-white/10 text-slate-300" },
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
        {/* **On a phone the navigation gets its own row, and nothing shares it.**
            Everything used to sit on one line: logo, then the tabs, then the
            warehouse switch, the role badge and the account menu. On a 375px
            screen the right-hand cluster took most of the width, so Dashboard,
            Inventory and Clients were squeezed into a strip too narrow to read
            or scroll — the tabs were there, behind everything else.

            `flex-wrap` plus `order-last w-full` on the nav is the whole fix: on
            a phone it drops to a full-width row of its own, and on `sm:` and up
            it goes back to sharing the line. It is a property of the header, so
            it holds for any page and for any tab added later. */}
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-3 gap-y-1.5 px-4 py-2 sm:h-14 sm:flex-nowrap sm:gap-4 sm:py-0">
          <Link href="/admin" className="press flex shrink-0 items-center gap-2">
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-sky-400 text-slate-900">
              <IconQr className="h-4 w-4" />
            </span>
            <span className="hidden text-sm font-semibold tracking-tight sm:block">Unlimited</span>
          </Link>

          <div className="order-last -mx-4 w-full min-w-0 overflow-x-auto px-4 sm:order-none sm:mx-0 sm:w-auto sm:flex-1 sm:px-0">
            <AdminNav showFinance={canSeeFinance(me)} isAdmin={me.role === "admin"} />
          </div>

          <div className="ml-auto flex shrink-0 items-center gap-1.5 sm:ml-0 sm:gap-2">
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

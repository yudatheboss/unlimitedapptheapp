import { requireView } from "@/lib/auth";
import { db } from "@/lib/db";
import { allWarehouses } from "@/lib/warehouse";
import { companyDetails } from "@/lib/document";
import { Card, inputCls } from "@/components/ui";
import { SettingsTabs } from "@/components/SettingsTabs";
import { SubmitButton } from "@/components/SubmitButton";
import { updateCompanyAction } from "../actions";

export const dynamic = "force-dynamic";

/**
 * The company's own details, on their own tab.
 *
 * These used to BE the Settings page: opening Settings put a form for the
 * warehouse's postal address in front of you, and the two things anybody
 * actually opens Settings for — the catalog and the trash reasons — were tabs
 * above it that made it vanish when clicked. The owner, 19 Aug 2026: "I don't
 * know why the fuck that matters."
 *
 * It matters about twice a year, which is exactly what a tab is for. It is the
 * SUPPLIER block printed on every invoice and consignment agreement, so it has
 * to live somewhere; it just should not be the first thing anyone sees.
 */
export default async function CompanySettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ msg?: string }>;
}) {
  const me = await requireView();
  const { msg } = await searchParams;
  const isAdmin = me.role === "admin";
  const conn = await db();
  const c = await companyDetails();
  /* Each dock's own address, as typed — NOT via companyDetails, which fills the
     blanks in from the company settings. A box showing an inherited value looks
     like it has been set, and clearing it would then read as deleting something
     that was never there. Blank means blank. */
  const buildings = await allWarehouses();
  const addresses = await conn.all<{
    id: number; address1: string | null; address2: string | null;
    city: string | null; region: string | null; postal: string | null;
  }>("SELECT id, address1, address2, city, region, postal FROM warehouses WHERE active = 1");
  const addrFor = (id: number) => addresses.find((a) => a.id === id);

  /* Open editable, like the client details page. A read-only input that looks
     exactly like an editable one is worse than no input: you type into it and
     nothing happens. Non-admins get a line saying why instead. */
  /* **A disabled box has to look disabled.** `inputCls` carries no disabled
     styling, so on a manager's screen these read exactly like the admin's: white
     ground, same border, a cursor that lands in them and does nothing. Owner,
     10 Sep 2026: *"I want things to look fucking normal."* Greyed and
     not-allowed is what normal means here.

     `numeric` puts tabular figures on the ZIP, which is the only box on this
     page that holds digits. */
  const f = (
    name: string,
    label: string,
    value: string,
    placeholder = "",
    numeric = false,
  ) => (
    <label className="flex min-w-0 flex-col gap-1">
      <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</span>
      <input name={name} defaultValue={value} placeholder={placeholder}
             className={`${inputCls} ${numeric ? "tabular-nums" : ""} disabled:cursor-not-allowed disabled:border-pane-edge disabled:bg-app disabled:text-slate-500`}
             readOnly={!isAdmin} disabled={!isAdmin} />
    </label>
  );

  return (
    <div className="flex flex-col gap-6">
      <SettingsTabs active="/admin/settings/company" />

      {msg && (
        <div
          role="status"
          className="rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-800"
        >
          {msg}
        </div>
      )}

      <form action={updateCompanyAction} className="flex flex-col gap-6">
        <Card title="Company details">
          <p className="-mt-1 mb-4 max-w-2xl text-xs text-slate-500">
            Printed as the <strong>SUPPLIER</strong> at the top of every invoice and consignment
            agreement. Changing these does not alter a document already generated. Those are stored
            files, fixed at the moment they were made. The new details apply to the next one.
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            {f("company_name", "Company name", c.name)}
            {f("company_address1", "Address", c.address1, "26444 CR-33")}
            {f("company_address2", "Address line 2", c.address2)}
            {f("company_city", "City", c.city, "Groveland")}
            {f("company_region", "State", c.region, "FL")}
            {f("company_postal", "ZIP", c.postal, "34736", true)}
          </div>
        </Card>

        {/* One address per dock. The company name above is shared; only the
            address differs, because an invoice names the building the goods
            left. A building left blank prints the address above. */}
        {buildings.map((w) => {
          const a = addrFor(w.id);
          return (
            <Card key={w.id} title={`${w.name} — address on its invoices`}>
              <p className="-mt-1 mb-4 max-w-2xl text-xs text-slate-500">
                Printed as the supplier on invoices for sales made at this building. Leave blank to
                use the company address above.
              </p>
              <div className="grid gap-3 sm:grid-cols-2">
                {f(`wh_${w.id}_address1`, "Address", a?.address1 ?? "")}
                {f(`wh_${w.id}_address2`, "Address line 2", a?.address2 ?? "")}
                {f(`wh_${w.id}_city`, "City", a?.city ?? "")}
                {f(`wh_${w.id}_region`, "State", a?.region ?? "")}
                {f(`wh_${w.id}_postal`, "ZIP", a?.postal ?? "", "", true)}
              </div>
            </Card>
          );
        })}

        {isAdmin ? (
          <div><SubmitButton pendingLabel="Saving…">Save</SubmitButton></div>
        ) : (
          <p className="pane px-4 py-3 text-sm text-slate-600">
            <b className="font-semibold text-slate-900">Only an admin can change these.</b>{" "}
            Ask one to update the address, then reload this tab.
          </p>
        )}
      </form>
    </div>
  );
}

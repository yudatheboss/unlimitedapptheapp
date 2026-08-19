import { requireView } from "@/lib/auth";
import { db } from "@/lib/db";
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
  await db();
  const c = await companyDetails();

  /* Open editable, like the client details page. A read-only input that looks
     exactly like an editable one is worse than no input: you type into it and
     nothing happens. Non-admins get a line saying why instead. */
  const f = (name: string, label: string, value: string, placeholder = "") => (
    <label className="flex flex-col gap-1">
      <span className="text-xs font-semibold text-slate-500">{label}</span>
      <input name={name} defaultValue={value} placeholder={placeholder}
             className={inputCls} readOnly={!isAdmin} disabled={!isAdmin} />
    </label>
  );

  return (
    <div className="flex flex-col gap-6">
      <SettingsTabs active="/admin/settings/company" />

      {msg && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
          {msg}
        </div>
      )}

      <Card title="Company details">
        <p className="-mt-1 mb-4 max-w-2xl text-xs text-slate-500">
          Printed as the <strong>SUPPLIER</strong> at the top of every invoice and consignment
          agreement. Changing these does not alter a document already generated — those are stored
          files, fixed at the moment they were made. The new details apply to the next one.
        </p>
        <form action={updateCompanyAction} className="flex flex-col gap-4">
          <div className="grid gap-3 sm:grid-cols-2">
            {f("company_name", "Company name", c.name)}
            {f("company_address1", "Address", c.address1, "26444 CR-33")}
            {f("company_address2", "Address line 2", c.address2)}
            {f("company_city", "City", c.city, "Groveland")}
            {f("company_region", "State", c.region, "FL")}
            {f("company_postal", "ZIP", c.postal, "34736")}
          </div>
          {isAdmin ? (
            <div><SubmitButton pendingLabel="Saving…">Save company details</SubmitButton></div>
          ) : (
            <p className="text-xs text-slate-500">Only an admin can change these.</p>
          )}
        </form>
      </Card>
    </div>
  );
}

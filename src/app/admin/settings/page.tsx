import { requireView } from "@/lib/auth";
import { db } from "@/lib/db";
import { companyDetails } from "@/lib/document";
import { Card, inputCls } from "@/components/ui";
import { SettingsTabs } from "@/components/SettingsTabs";
import { SubmitButton } from "@/components/SubmitButton";
import { updateCompanyAction } from "./actions";

export const dynamic = "force-dynamic";

/**
 * Settings is a page with something on it.
 *
 * It used to be a menu of cards pointing at Catalog, Trash reasons and Stations
 * — the same destinations already sitting in the tab bar directly above them.
 * One list of links is a menu; the same list twice on one screen is noise, and
 * it made Settings look like it had no content of its own.
 *
 * It has content: the company details every document is printed with. Stations
 * is gone from here entirely — a station is a team member that is not a person,
 * so it belongs under Team, and offering a second route to it only took people
 * out of Settings.
 */
export default async function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ msg?: string }>;
}) {
  const me = await requireView();
  const { msg } = await searchParams;
  const isAdmin = me.role === "admin";
  await db();
  const c = await companyDetails();

  const f = (name: string, label: string, value: string, placeholder = "") => (
    <label className="flex flex-col gap-1">
      <span className="text-xs font-semibold text-slate-500">{label}</span>
      <input name={name} defaultValue={value} placeholder={placeholder}
             className={inputCls} readOnly={!isAdmin} />
    </label>
  );

  return (
    <div className="flex flex-col gap-6">
      <SettingsTabs active="/admin/settings" />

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
          {isAdmin && <div><SubmitButton pendingLabel="Saving…">Save company details</SubmitButton></div>}
        </form>
      </Card>
    </div>
  );
}

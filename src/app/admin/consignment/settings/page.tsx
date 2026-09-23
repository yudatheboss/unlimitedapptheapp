import Link from "next/link";
import { canWrite, requireFinanceView } from "@/lib/auth";
import { Card, inputCls } from "@/components/ui";
import { PageHead } from "@/components/PageHead";
import { SubmitButton } from "@/components/SubmitButton";
import { depositAccountLabel, listDepositAccounts, listProviders } from "@/lib/consignment";
import { createDepositAccountAction, createProviderAction } from "../actions";

export const dynamic = "force-dynamic";

/**
 * The two lists the consignment book is configured with.
 *
 * **They were on the tab itself and did not belong there.** Owner, 3 Sep 2026:
 * *"Why is there a settings page on the main page? It doesn't make any sense."*
 * He is right: the tab answers what a counterparty is holding and what they have
 * paid, and half of it was two forms for things typed once and then never again.
 *
 * They are also where the explanatory paragraphs went. *"I open my software and
 * I feel like I'm reading Harry Potter."* A field labelled **Bank** does not
 * need a sentence telling you it is a bank, and the reasoning that used to sit
 * under these forms is in `OWNERS_MANUAL.md`, which is where reasoning goes.
 */
export default async function ConsignmentSettings({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const me = await requireFinanceView();
  const writable = canWrite(me);
  const { error } = await searchParams;
  const accounts = await listDepositAccounts();
  const providers = await listProviders();

  return (
    <div className="flex flex-col gap-5">
      <PageHead
        back={{ href: "/admin/consignment", label: "Consignment" }}
        title="Settings"
      />

      {/* One banner, one shape. Two copies of the same six classes had already
          started to be the place a third would be pasted. */}
      {(error === "provider" || error === "account") && (
        <p
          role="alert"
          className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm font-medium text-rose-700"
        >
          {error === "provider"
            ? "A provider needs a name."
            : "An account needs the entity that owns it."}
        </p>
      )}

      <div className="grid items-start gap-4 lg:grid-cols-2">
        <Card title="Deposit accounts">
          {accounts.length > 0 && (
            <ul className="mb-3 divide-y divide-pane-edge border-y border-pane-edge text-sm tabular-nums text-slate-700">
              {accounts.map((a) => (
                <li key={a.id} className="py-1.5">{depositAccountLabel(a)}</li>
              ))}
            </ul>
          )}
          {writable && (
            <form action={createDepositAccountAction} className="flex flex-col gap-2">
              <input name="entity_name" placeholder="Entity" required className={inputCls} />
              <div className="flex gap-2">
                <input name="bank_name" placeholder="Bank, blank for cash" className={inputCls} />
                {/* Last four only. The action strips the rest, so a whole
                    account number cannot be stored even by accident. */}
                <input
                  name="account_hint"
                  placeholder="Last 4"
                  inputMode="numeric"
                  maxLength={8}
                  className={`${inputCls} w-24`}
                />
              </div>
              <div><SubmitButton pendingLabel="Adding…">Add account</SubmitButton></div>
            </form>
          )}
        </Card>

        <Card title="Providers">
          {/* **Each one links to its own figures.** Narrowing the whole tab by
              provider was the wrong shape: a settlement never says whose goods
              sold, so the filter could only ever show everything or nothing.
              A provider's own page works out what it can from what is matched. */}
          {providers.length > 0 && (
            <ul className="mb-3 divide-y divide-pane-edge border-y border-pane-edge text-sm">
              {providers.map((p) => (
                <li key={p.id} className="py-1.5">
                  <Link
                    href="/admin/consignment/people"
                    className="press inline-block font-medium text-sky-700 hover:underline"
                  >
                    {p.name}
                  </Link>
                  {p.is_us ? <span className="ml-2 text-xs text-slate-400">us</span> : null}
                </li>
              ))}
            </ul>
          )}
          {writable && (
            <form action={createProviderAction} className="flex gap-2">
              <input name="name" placeholder="Provider" required className={inputCls} />
              <SubmitButton pendingLabel="Adding…">Add</SubmitButton>
            </form>
          )}
        </Card>
      </div>
    </div>
  );
}

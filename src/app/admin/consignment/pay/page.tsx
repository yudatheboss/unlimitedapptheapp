import Link from "next/link";
import { requireAdmin } from "@/lib/auth";
import { currentWarehouse, currentView } from "@/lib/warehouse";
import { Card, backCls, inputCls } from "@/components/ui";
import { SubmitButton } from "@/components/SubmitButton";
import { money, todayKey } from "@/lib/format";
import { consignmentSeller, listProviders } from "@/lib/consignment";
import { ledger } from "@/lib/consignment-owners";
import { METHOD_LABEL, WIRE_METHODS } from "@/lib/wire-method";
import { payProviderAction } from "../actions";

export const dynamic = "force-dynamic";

/**
 * Send money to somebody who is in on a deal.
 *
 * **One form, in the place that counts these payments.** It used to sit on each
 * party's page, which meant the record of what we had paid somebody and the act
 * of paying them were on different screens from the column that totals it.
 * Owner, 3 Sep 2026: *"That is already on the paid out column on the main
 * page."*
 *
 * **Only people who can actually be owed.** Not the seller, whose share is kept
 * rather than sent, and not us: paying ourselves is not a payment.
 */
export default async function PayPage({
  searchParams,
}: {
  searchParams: Promise<{ to?: string }>;
}) {
  const me = await requireAdmin();
  const here = await currentWarehouse(me);
  const whView = await currentView(me);
  const scope = whView.all ? 0 : here.id;
  const { to } = await searchParams;

  const seller = await consignmentSeller();
  const book = seller ? await ledger(scope, seller.id) : null;
  const payable = (await listProviders()).filter((p) => !p.is_seller && !p.is_us);

  const owedBy = new Map(
    (book?.owners ?? []).map((o) => [o.providerId, o.owed])
  );
  const chosen = Number(to) || payable[0]?.id || 0;
  const owedToChosen = owedBy.get(chosen) ?? 0;

  return (
    <div className="flex flex-col gap-4">
      <div>
        <Link href="/admin/consignment" className={backCls}>← Consignment</Link>
        <h1 className="text-xl font-bold">Pay somebody</h1>
      </div>

      {payable.length === 0 ? (
        <Card title="Nobody to pay">
          <p className="text-sm text-slate-500">
            Only people who hold a stake in a deal and are not the seller can be paid.{" "}
            <Link href="/admin/consignment/people" className="font-semibold text-sky-700 hover:underline">
              People
            </Link>
          </p>
        </Card>
      ) : (
        <Card title="Record a payment out">
          <form action={payProviderAction} className="flex flex-wrap items-end gap-2">
            <label className="flex min-w-0 flex-1 flex-col gap-1">
              <span className="text-xs font-medium text-slate-500">To</span>
              <select name="provider_id" defaultValue={String(chosen)} className={inputCls}>
                {payable.map((p) => {
                  const owed = owedBy.get(p.id) ?? 0;
                  return (
                    <option key={p.id} value={p.id}>
                      {p.name}
                      {owed > 0.005 ? ` — ${money(owed)} owed` : ""}
                    </option>
                  );
                })}
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-slate-500">Amount</span>
              <input
                name="amount" type="number" min="0.01" step="0.01" required
                defaultValue={owedToChosen > 0 ? owedToChosen.toFixed(2) : ""}
                className={`${inputCls} w-32 tabular-nums`}
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-slate-500">Date</span>
              <input name="wired_on" type="date" defaultValue={todayKey()} className={inputCls} />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-slate-500">How</span>
              <select name="method" className={inputCls}>
                <option value="">Not recorded</option>
                {WIRE_METHODS.map((m) => (
                  <option key={m} value={m}>{METHOD_LABEL[m]}</option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-slate-500">Confirmation #</span>
              <input name="confirmation_no" className={`${inputCls} w-40`} />
            </label>
            <label className="flex min-w-0 flex-1 flex-col gap-1">
              <span className="text-xs font-medium text-slate-500">Note</span>
              <input name="note" className={inputCls} />
            </label>
            <SubmitButton pendingLabel="Recording…">Record payment</SubmitButton>
          </form>
          {/* Overpaying is allowed and shows as a negative: a figure somebody
              can see and correct beats a refusal about a wire that already left
              the bank. */}
          <p className="mt-2 text-xs text-slate-500">
            The amount is prefilled with what they are owed. Paying more than that is allowed and shows
            as a negative on their row.
          </p>
        </Card>
      )}
    </div>
  );
}

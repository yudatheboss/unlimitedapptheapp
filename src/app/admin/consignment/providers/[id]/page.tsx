import Link from "next/link";
import { notFound } from "next/navigation";
import { canWrite, requireFinanceView } from "@/lib/auth";
import { currentWarehouse, currentView } from "@/lib/warehouse";
import { Card, backCls, inputCls } from "@/components/ui";
import { SubmitButton } from "@/components/SubmitButton";
import { consignmentSeller, getProvider } from "@/lib/consignment";
import { dealBook, ledger } from "@/lib/consignment-owners";
import { METHOD_LABEL, WIRE_METHODS } from "@/lib/wire-method";
import { payProviderAction } from "../../actions";
import { money, todayKey } from "@/lib/format";

export const dynamic = "force-dynamic";

/**
 * One party.
 *
 * **Four figures and a way to pay them. Nothing else.** Owner, 3 Sep 2026:
 * *"When I click on a person I don't want — I don't know what you duplicated —
 * a bunch of columns for each person. That should not be the case."*
 *
 * It carried a chart of their deals and a list of them, which is the deals page
 * drawn again with one person's slices highlighted. **Where a stake sits is a
 * fact about a deal**, and it is answered once, there. What is genuinely about
 * a person is what they have earned, what they have been paid, and what is
 * still owed — plus the form to pay it.
 *
 * The deals they are on are listed by name only, as links. That is a way back
 * to the page that owns the detail, not a second copy of it.
 */
export default async function ProviderPage({
  params, searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ paid?: string; error?: string }>;
}) {
  const me = await requireFinanceView();
  const writable = canWrite(me);
  const { id } = await params;
  const provider = await getProvider(Number(id));
  if (!provider) notFound();
  const here = await currentWarehouse(me);
  const whView = await currentView(me);
  const scope = whView.all ? 0 : here.id;
  const { paid: justPaid, error } = await searchParams;

  const seller = await consignmentSeller();
  const book = seller ? await ledger(scope, seller.id) : null;
  const mine = book?.owners.find((o) => o.providerId === provider.id) ?? null;
  const isSeller = Number(provider.is_seller ?? 0) === 1;

  const deals = seller ? await dealBook(scope, seller.id) : [];
  const theirs = deals
    .map((d) => {
      const slice = d.slices.find((s) => s.providerId === provider.id);
      return slice ? { id: d.placementId, label: d.label, pct: slice.pct } : null;
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);
  const putIn = deals.reduce(
    (a, d) => a + (d.slices.find((s) => s.providerId === provider.id)?.invested ?? 0),
    0
  );

  return (
    <div className="flex flex-col gap-5">
      <div>
        <Link href="/admin/consignment/people" className={backCls}>← People</Link>
        <h1 className="text-xl font-bold">
          {provider.name}
          {isSeller ? (
            <span className="ml-2 text-sm font-normal text-slate-400">buys from us</span>
          ) : provider.is_us ? (
            <span className="ml-2 text-sm font-normal text-slate-400">us</span>
          ) : null}
        </h1>
      </div>

      {justPaid && (
        <p className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
          Payment recorded.
        </p>
      )}
      {error === "amount" && (
        <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          A payment needs an amount above zero.
        </p>
      )}

      <section className="rounded-xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-wrap items-baseline gap-x-10 gap-y-4 px-4 py-4 tabular-nums">
          {[
            { label: "Put in", value: putIn > 0 ? money(putIn) : "—" },
            { label: "Earned", value: money(mine?.earned ?? 0) },
            { label: "Paid", value: money(mine?.paid ?? 0) },
          ].map((f) => (
            <div key={f.label}>
              <div className="text-[11px] uppercase tracking-wide text-slate-400">{f.label}</div>
              <div className="text-xl font-semibold text-slate-900">{f.value}</div>
            </div>
          ))}
          <div className="ml-auto">
            <div className="text-[11px] uppercase tracking-wide text-slate-400">
              {isSeller ? "Their share" : provider.is_us ? "Ours" : (mine?.owed ?? 0) < -0.005 ? "Overpaid" : "We owe them"}
            </div>
            <div className="text-[2rem] font-bold leading-none text-slate-900">
              {isSeller ? "kept" : provider.is_us ? "—" : money(Math.abs(mine?.owed ?? 0))}
            </div>
          </div>
        </div>
        {/* Said once, where the figure it explains is. */}
        {isSeller && (
          <p className="border-t border-slate-100 px-4 py-2 text-[11px] text-slate-500">
            Their share never reaches us — it comes off before the money is sent — so it is not a debt.
          </p>
        )}
        {provider.is_us && (
          <p className="border-t border-slate-100 px-4 py-2 text-[11px] text-slate-500">
            We cannot owe ourselves. What we have earned is money the seller owes us, which the tab
            answers.
          </p>
        )}
      </section>

      {theirs.length > 0 && (
        <Card title="Deals they are on">
          <ul className="flex flex-col divide-y divide-slate-100">
            {theirs.map((d) => (
              <li key={d.id} className="flex items-baseline gap-3 py-1.5 text-sm">
                <Link
                  href={`/admin/consignment/deals/${d.id}`}
                  className="font-medium text-sky-700 hover:underline"
                >
                  {d.label}
                </Link>
                <span className="ml-auto tabular-nums text-slate-500">{d.pct.toFixed(2)}%</span>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {/* Paying them. Not the seller, whose share never travels, and not us. */}
      {writable && !isSeller && !provider.is_us && (
        <Card title="Record a payment to them">
          <form action={payProviderAction} className="flex flex-wrap items-end gap-2">
            <input type="hidden" name="provider_id" value={provider.id} />
            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-slate-500">Amount</span>
              <input
                name="amount" type="number" min="0.01" step="0.01" required
                defaultValue={mine && mine.owed > 0 ? mine.owed.toFixed(2) : ""}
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
        </Card>
      )}
    </div>
  );
}

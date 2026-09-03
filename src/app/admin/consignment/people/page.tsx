import Link from "next/link";
import { requireFinanceView, canWrite } from "@/lib/auth";
import { currentWarehouse, currentView } from "@/lib/warehouse";
import { backCls, inputCls } from "@/components/ui";
import { SubmitButton } from "@/components/SubmitButton";
import { money } from "@/lib/format";
import { consignmentSeller, listProviders } from "@/lib/consignment";
import { dealBook, ledger } from "@/lib/consignment-owners";
import { createProviderAction } from "../actions";

export const dynamic = "force-dynamic";

const count = (n: number) => n.toLocaleString("en-US");

/**
 * Everybody who can hold a stake.
 *
 * **One line each, and that is the whole page.** Owner, 3 Sep 2026: *"The
 * people tab is extremely complicated. I don't know what you duplicated — a
 * bunch of columns for each person. That should not be the case. It's very
 * simple."*
 *
 * He is right, and the reason it grew was that it was trying to be the deals
 * page as well: every person carried a bar of their deals, so the same
 * information was drawn once per person who held a slice of it. **Where a stake
 * sits is a question about a deal**, and the deals page answers it once. This
 * page answers the only question that is genuinely about a person: what have
 * they earned, what have they been paid, what do we still owe them.
 */
export default async function PeoplePage() {
  const me = await requireFinanceView();
  const writable = canWrite(me);
  const here = await currentWarehouse(me);
  const whView = await currentView(me);
  const scope = whView.all ? 0 : here.id;

  const seller = await consignmentSeller();
  const providers = await listProviders();
  const deals = seller ? await dealBook(scope, seller.id) : [];
  const book = seller ? await ledger(scope, seller.id) : null;

  const people = providers
    .map((p) => {
      const on = deals.filter((d) => d.slices.some((s) => s.providerId === p.id));
      const row = book?.owners.find((o) => o.providerId === p.id) ?? null;
      return {
        provider: p,
        deals: on.length,
        putIn: deals.reduce(
          (a, d) => a + (d.slices.find((s) => s.providerId === p.id)?.invested ?? 0),
          0
        ),
        earned: row?.earned ?? 0,
        paid: row?.paid ?? 0,
        owed: row?.owed ?? 0,
        isSeller: Number(p.is_seller ?? 0) === 1,
      };
    })
    .sort((a, b) => b.earned - a.earned || a.provider.name.localeCompare(b.provider.name));

  /* **Two parties are never owed anything, for different reasons.** The seller
     keeps their share — it never reaches us. And we cannot owe ourselves: our
     own earnings are money VIP owes us, which is a different question from what
     we have to pay out. Both read as a dash rather than a figure. */
  const owedOut = people
    .filter((x) => !x.isSeller && !x.provider.is_us)
    .reduce((a, x) => a + Math.max(0, x.owed), 0);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <Link href="/admin/consignment" className={backCls}>← Consignment</Link>
          <h1 className="text-xl font-bold">People</h1>
          <p className="mt-1 text-sm text-slate-500">
            {count(people.length)} {people.length === 1 ? "party" : "parties"}
            {owedOut > 0.005 && ` · ${money(owedOut)} owed out`}
          </p>
        </div>
        {writable && (
          <form action={createProviderAction} className="flex shrink-0 items-end gap-2">
            <input name="name" placeholder="Add somebody" required className={inputCls} />
            <SubmitButton pendingLabel="Adding…">Add</SubmitButton>
          </form>
        )}
      </div>

      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
        <table className="w-full">
          <thead>
            <tr className="border-b border-slate-100 text-[11px] uppercase tracking-wide text-slate-400">
              <th className="px-4 py-2 text-left font-medium">Name</th>
              <th className="px-4 py-2 text-right font-medium">Deals</th>
              <th className="px-4 py-2 text-right font-medium">Put in</th>
              <th className="px-4 py-2 text-right font-medium">Earned</th>
              <th className="px-4 py-2 text-right font-medium">Paid</th>
              <th className="px-4 py-2 text-right font-medium">Owed</th>
            </tr>
          </thead>
          <tbody className="tabular-nums">
            {people.map((x) => (
              <tr key={x.provider.id} className="border-b border-slate-100 last:border-0">
                <td className="px-4 py-2.5 text-sm">
                  <Link
                    href={`/admin/consignment/providers/${x.provider.id}`}
                    className="font-medium text-sky-700 hover:underline"
                  >
                    {x.provider.name}
                  </Link>
                  {/* Said once, quietly. The seller is a party like the rest;
                      the only thing that differs is that their share is kept
                      rather than owed, which the Owed column already shows. */}
                  {x.isSeller ? (
                    <span className="ml-2 text-[11px] text-slate-400">buys from us</span>
                  ) : x.provider.is_us ? (
                    <span className="ml-2 text-[11px] text-slate-400">us</span>
                  ) : null}
                </td>
                <td className="px-4 py-2.5 text-right text-sm text-slate-600">{count(x.deals)}</td>
                <td className="px-4 py-2.5 text-right text-sm text-slate-600">
                  {x.putIn > 0 ? money(x.putIn) : "—"}
                </td>
                <td className="px-4 py-2.5 text-right text-sm text-slate-600">{money(x.earned)}</td>
                <td className="px-4 py-2.5 text-right text-sm text-slate-600">{money(x.paid)}</td>
                <td className="px-4 py-2.5 text-right text-sm font-semibold text-slate-900">
                  {x.isSeller ? (
                    <span className="font-normal text-slate-400">kept</span>
                  ) : x.provider.is_us ? (
                    <span className="font-normal text-slate-400">—</span>
                  ) : (
                    money(x.owed)
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <p className="text-xs text-slate-400">
        Which deals a stake sits in is on the{" "}
        <Link href="/admin/consignment/deals" className="text-sky-700 hover:underline">deals page</Link>.
      </p>
    </div>
  );
}

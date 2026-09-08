import Link from "next/link";
import { requireFinanceView, canWrite } from "@/lib/auth";
import { currentWarehouse, currentView } from "@/lib/warehouse";
import { backCls, inputCls, tdCls, thCls } from "@/components/ui";
import { SubmitButton } from "@/components/SubmitButton";
import { money } from "@/lib/format";
import { consignmentSeller, listProviders } from "@/lib/consignment";
import { dealBook, ledger } from "@/lib/consignment-owners";
import { createProviderAction } from "../actions";

export const dynamic = "force-dynamic";

/** Which deals a party is on. Was the donut's slice shape; now it is a list. */
type DealRef = { key: string; label: string; value: number; href: string };

/**
 * Everybody who can hold a stake — and what each of them is owed.
 *
 * **This is a payout run, and it was laid out as a directory.** Every wire in
 * the book is incoming; not one has ever gone out. Avi holds 25% of the PSUDO
 * deal and Isaac 25% of it and 38% of FANATICS, and neither has been paid a
 * cent. So the question the page exists to answer is *who do I owe, and how
 * much* — and that figure was sitting inside a card, in small grey text, below a
 * 140-pixel donut of which deals their earnings came from.
 *
 * One row each, **sorted by what is owed, largest first**, so the page reads as
 * a list of things to do. The donut is gone: which deals somebody is on is a
 * short line of text, and it was never the thing anybody came here for.
 *
 * **The seller's row says "kept", not a figure.** Their cut never travels — it
 * comes off before the money reaches us — so printing it as a debt invites a
 * wire that should never be sent.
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
      const row = book?.owners.find((o) => o.providerId === p.id) ?? null;
      const pie: DealRef[] = deals
        .map((d) => ({
          key: `deal-${d.placementId}`,
          label: d.label,
          value: d.earned.find((e) => e.providerId === p.id)?.amount ?? 0,
          href: `/admin/consignment/deals/${d.placementId}`,
        }))
        .filter((x) => x.value > 0);
      /* Before anything has sold, show where their stake sits instead: an empty
         chart says "no deals", which is a different and wrong claim. */
      const stakePie: DealRef[] = deals
        .map((d) => ({
          key: `deal-${d.placementId}`,
          label: d.label,
          value: d.slices.find((sl) => sl.providerId === p.id)?.pct ?? 0,
          href: `/admin/consignment/deals/${d.placementId}`,
        }))
        .filter((x) => x.value > 0);
      return {
        provider: p,
        earned: row?.earned ?? 0,
        paid: row?.paid ?? 0,
        owed: row?.owed ?? 0,
        isSeller: Number(p.is_seller ?? 0) === 1,
        putIn: deals.reduce(
          (a, d) => a + (d.slices.find((sl) => sl.providerId === p.id)?.invested ?? 0),
          0
        ),
        pie: pie.length > 0 ? pie : stakePie,
        byEarnings: pie.length > 0,
        deals: stakePie.length,
      };
    })
    /* Owed first: the page is a to-do list, so the top of it is the next thing
       to do. Earnings break the tie, so a paid-up party still ranks sensibly. */
    .sort((a, b) => {
      const owedA = a.isSeller ? -1 : a.owed;
      const owedB = b.isSeller ? -1 : b.owed;
      return owedB - owedA || b.earned - a.earned || a.provider.name.localeCompare(b.provider.name);
    });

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
            {people.length} {people.length === 1 ? "party" : "parties"}
            {owedOut > 0.005 && ` · ${money(owedOut)} to pay out`}
            {(book?.unattributedGross ?? 0) > 0.005 &&
              ` · ${money(book!.unattributedGross)} of sales not linked to a deal, so nobody's figure includes it`}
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
            <tr className="border-b border-slate-200 text-left">
              <th className={thCls}>Party</th>
              <th className={`${thCls} text-right`}>Earned</th>
              <th className={`${thCls} text-right`}>Paid</th>
              <th className={`${thCls} text-right`}>Owed</th>
              <th className={thCls}>On which deals</th>
            </tr>
          </thead>
          <tbody>
            {people.map((x) => (
              <tr key={x.provider.id} id={`party-${x.provider.id}`} className="scroll-mt-24 border-b border-slate-100 hover:bg-slate-50">
                <td className={tdCls}>
                  <span className="font-semibold text-slate-900">{x.provider.name}</span>
                  {x.putIn > 0 && (
                    <div className="text-[11px] text-slate-400">{money(x.putIn)} put in</div>
                  )}
                </td>
                <td className={`${tdCls} text-right tabular-nums`}>
                  {x.earned > 0.005 ? money(x.earned) : <span className="text-slate-300">—</span>}
                </td>
                <td className={`${tdCls} text-right tabular-nums`}>
                  {x.paid > 0.005 ? money(x.paid) : <span className="text-slate-300">—</span>}
                </td>
                {/* **The seller keeps their cut; it is not a debt.** It never
                    travels to them — it comes off before the money reaches us —
                    so a figure here would invite a wire that must not be sent. */}
                <td className={`${tdCls} text-right font-semibold tabular-nums`}>
                  {x.isSeller ? (
                    <span className="text-[12px] font-normal text-slate-400">kept</span>
                  ) : x.owed > 0.005 ? (
                    <span className="text-emerald-700">{money(x.owed)}</span>
                  ) : x.owed < -0.005 ? (
                    <span className="text-rose-700" title="Paid more than they have earned">
                      {money(x.owed)}
                    </span>
                  ) : (
                    <span className="text-slate-300">—</span>
                  )}
                </td>
                <td className={`${tdCls} text-[12px] text-slate-500`}>
                  {x.pie.length === 0 ? (
                    <span className="text-amber-700">not on a deal yet</span>
                  ) : (
                    x.pie.map((sl, i) => (
                      <span key={sl.key}>
                        {i > 0 && " · "}
                        <Link href={sl.href ?? "#"} className="hover:text-sky-700 hover:underline">
                          {sl.label}
                        </Link>
                      </span>
                    ))
                  )}
                </td>
              </tr>
            ))}
            {/* What the whole book still owes out, on one line. */}
            <tr className="bg-slate-50 font-semibold text-slate-900">
              <td className={tdCls}>{people.length} {people.length === 1 ? "party" : "parties"}</td>
              <td className={`${tdCls} text-right tabular-nums`}>
                {money(people.reduce((a, x) => a + x.earned, 0))}
              </td>
              <td className={`${tdCls} text-right tabular-nums`}>
                {money(people.reduce((a, x) => a + x.paid, 0))}
              </td>
              {/* **Foots its own column.** `owedOut` above is what is owed to
                  outside parties, which is the right figure for "to pay out" in
                  the heading — but printing it here read as a total of the
                  column and disagreed with it, because our own row is in the
                  column and not in that figure. */}
              <td className={`${tdCls} text-right tabular-nums text-emerald-700`}>
                {(() => {
                  const t = people
                    .filter((x) => !x.isSeller)
                    .reduce((a, x) => a + Math.max(0, x.owed), 0);
                  return t > 0.005 ? money(t) : "—";
                })()}
              </td>
              <td className={tdCls} />
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  );
}

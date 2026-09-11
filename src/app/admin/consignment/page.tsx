import Link from "next/link";
import { requireFinanceView } from "@/lib/auth";
import { currentWarehouse, currentView } from "@/lib/warehouse";
import { btnCls, headControl, inputCls } from "@/components/ui";
import { PageHead } from "@/components/PageHead";
import { SubmitButton } from "@/components/SubmitButton";
import { Donut, type Slice } from "@/components/Donut";
import { createDealAction } from "./actions";
import { money, goodsCount } from "@/lib/format";
import { consignmentSeller, listProviders} from "@/lib/consignment";
import { dealBook, dealSteps } from "@/lib/consignment-owners";
import { partyColour, partyColourMap } from "@/lib/party-colors";
import { jumpCls } from "./nav-chip";

export const dynamic = "force-dynamic";

const count = (n: number) => n.toLocaleString("en-US");

/**
 * Every deal, and who owns how much of each.
 *
 * **A card each, with the money big and the pie beside it.** Owner, 3 Sep 2026:
 * *"Why does the deal look so ass? Maybe make it a square, maybe make it a pie
 * chart. It just looks like shit."* It was a row of small grey figures with a
 * thin bar underneath, which reads as a spreadsheet line rather than a thing.
 *
 * The headline is **what the deal has handed out** — the pool shared by stake
 * plus any base price that came back first — because that is the number a deal
 * exists to produce, and because it is the one the party rows add up to. The
 * pie is who it went to. Everything else sits underneath in one quiet line.
 */
export default async function DealsPage() {
  const me = await requireFinanceView();
  const here = await currentWarehouse(me);
  const whView = await currentView(me);
  const scope = whView.all ? 0 : here.id;
  const colours = partyColourMap(await listProviders());

  const seller = await consignmentSeller();
  const deals = seller ? await dealBook(scope, seller.id) : [];

  /* **What was handed out, not what was left to divide.** The pool is the part
     shared by stake; the base price comes back on top of it. Showing the pool as
     the headline made the card's own party rows add to more than its headline —
     $80,090 over rows totalling $113,712 — which reads as an error and prompted
     exactly that question. */
  const totalPool = deals.reduce((a, d) => a + dealSteps(d).total, 0);
  const totalBase = deals.reduce((a, d) => a + (d.cost ?? 0), 0);

  return (
    <div className="flex flex-col gap-4">
      <PageHead
        title="Consignment"
        meta={
          <>
            {count(deals.length)} deal{deals.length === 1 ? "" : "s"}
            {totalBase > 0 && ` · ${money(totalBase)} of goods`}
            {totalPool > 0 && ` · ${money(totalPool)} to the parties`}
          </>
        }
        action={
          /* **The same height as everything else on the row.** The input was
             `w-full` inside a shrink-0 flex and the button two pixels shorter
             than the back button beside it, which is what "disproportionate"
             was describing. */
          <form action={createDealAction} className="flex w-full items-stretch gap-2 sm:w-auto">
            <input
              name="name"
              placeholder="New deal, e.g. VIP 50/50 with Avi"
              required
              className={`${inputCls} ${headControl} w-full sm:w-64`}
            />
            <SubmitButton className={`${btnCls} ${headControl} shrink-0 whitespace-nowrap`} pendingLabel="Making…">
              Make a deal
            </SubmitButton>
          </form>
        }
      />

      {/* **The way to the record, and to the people, under the deals rather
          than above them.** Owner, 10 Sep 2026: *"When you click the
          consignment page, you only see the deals."* The four columns are still
          the proof of everything and every upload still goes through them; they
          are one click away instead of being the first thing to read. */}
      <nav aria-label="Elsewhere in consignment" className="-mt-1 flex flex-wrap items-center gap-2">
        {/* Records leads and is the only one carrying the link blue: it is
            where every piece of paper goes in, and the other four are lists. */}
        <Link href="/admin/consignment/records" className={`${jumpCls} text-sky-700`}>
          Records and uploads
        </Link>
        <Link href="/admin/consignment/people" className={`${jumpCls} text-slate-600`}>People</Link>
        <Link href="/admin/consignment/by-sku" className={`${jumpCls} text-slate-600`}>By model</Link>
        <Link href="/admin/consignment/skus" className={`${jumpCls} text-slate-600`}>Model list</Link>
        <Link href="/admin/consignment/settings" className={`${jumpCls} text-slate-600`}>Settings</Link>
      </nav>

      {deals.length === 0 ? (
        <p className="pane px-4 py-6 text-sm text-slate-500">
          No deals yet.
        </p>
      ) : (
        <div className="grid gap-3 lg:grid-cols-2">
          {deals.map((d) => {
            /* **The pie is the money once there is money.**

               Owner, 10 Sep 2026: *"The percentage should be slightly in favour
               of Unlimited, because it shows the percent of how much money each
               gets."* Right, and it was not: it drew the ownership split, so a
               deal where our base cost comes back before anything is divided
               still read as a flat 50/50 when the money is 52.8 / 47.2.

               Ownership is still the fallback, because a deal that has not sold
               yet would otherwise draw blank, and an empty ring reads as
               "nobody owns this" rather than "nothing has sold". The caption
               says which of the two you are looking at. */
            const earnedTotal = d.earned.reduce((a, e) => a + e.amount, 0);
            const showsMoney = earnedTotal > 0.005;
            const pie: Slice[] = showsMoney
              ? d.earned
                  .filter((e) => e.amount > 0.005)
                  .map((e) => ({
                    key: `party-${e.providerId}`,
                    label: e.name,
                    value: e.amount,
                    color: colours.get(e.providerId) ?? partyColour(e.providerId),
                    href: "/admin/consignment/people",
                  }))
              : d.slices
                  .filter((s) => s.pct > 0)
                  .map((s) => ({
                    key: `party-${s.providerId}`,
                    label: s.name,
                    value: s.pct,
                    color: colours.get(s.providerId) ?? partyColour(s.providerId),
                    href: "/admin/consignment/people",
                  }));
            return (
              /* A card that lifts a little under the pointer. The whole card is
                 not one link — the pie's legend has links of its own inside it,
                 and a link inside a link is not valid markup — so the lift is
                 what says the thing in front of you is openable. */
              <section
                key={d.placementId}
                className="pane p-4 transition-transform duration-200 hover:-translate-y-0.5 motion-reduce:transition-none motion-reduce:hover:translate-y-0"
              >
                <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                  <Link
                    href={`/admin/consignment/deals/${d.placementId}`}
                    className="press text-sm font-semibold text-sky-700 hover:underline"
                  >
                    {d.label}
                  </Link>
                  <span className="text-[11px] tabular-nums text-slate-400">
                    {d.invoices.length} invoice{d.invoices.length === 1 ? "" : "s"}
                  </span>
                </div>

                <div className="mt-1 text-[1.9rem] font-bold leading-none tabular-nums text-slate-900">
                  {money(dealSteps(d).total)}
                </div>
                {/* Every deduction named, in the order it is taken. A card
                    that shows a big gross and a small share without saying what
                    came out between them is the thing that prompted "I don't
                    know where these numbers are coming from". */}
                {/* **The same equation as the deal page, from the same
                    function.** This line used to name a freight deduction that
                    no longer exists and add the base price back on top, which
                    made it imply a total that was not the figure above it. */}
                <div className="mt-1 text-[11px] text-slate-400">
                  to the parties
                  {d.gross > 0 && ` · ${money(d.gross)} sold`}
                  {dealSteps(d).steps.slice(1).map((st) =>
                    ` · less ${money(Math.abs(st.value))} ${st.label.toLowerCase()}`
                  ).join("")}
                </div>

                <div className="mt-3 border-t border-slate-100 pt-3">
                  <Donut
                    slices={pie}
                    size={104}
                    thickness={20}
                    caption={showsMoney ? "who gets the money" : "who owns it"}
                    empty="No parties yet"
                  />
                </div>

                <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 border-t border-slate-100 pt-2 text-[11px] tabular-nums text-slate-500">
                  {/* The count that exists leads, so a pods-only deal does
                      not announce that nothing was sent. */}
                  {[goodsCount(d.placedUnits, d.placedPods, "sent"),
                    goodsCount(d.soldUnits, d.soldPods, "sold")].map((g) => (
                    <span key={g.noun}>
                      <b className="text-slate-700">{count(g.n)}</b> {g.noun}
                      {g.extra && ` · ${g.extra}`}
                    </span>
                  ))}
                  {d.cost != null && d.cost > 0 && (
                    <span><b className="text-slate-700">{money(d.cost)}</b> base price</span>
                  )}
                </div>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}

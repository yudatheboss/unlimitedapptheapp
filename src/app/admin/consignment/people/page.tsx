import Link from "next/link";
import { requireFinanceView, canWrite } from "@/lib/auth";
import { currentWarehouse, currentView } from "@/lib/warehouse";
import { btnCls, headControl, inputCls } from "@/components/ui";
import { PageHead } from "@/components/PageHead";
import { SubmitButton } from "@/components/SubmitButton";
import { Donut, type Slice } from "@/components/Donut";
import { money } from "@/lib/format";
import { consignmentSeller, listProviders } from "@/lib/consignment";
import { dealBook, ledger } from "@/lib/consignment-owners";
import { createProviderAction } from "../actions";
import { PartyColour } from "./PartyColour";
import { partyColour, partyColourMap } from "@/lib/party-colors";

export const dynamic = "force-dynamic";

/**
 * Everybody who can hold a stake.
 *
 * **A name, one number, and a pie.** Owner, 3 Sep 2026: *"I want their name and
 * their number under, and maybe a pie chart from different deals — just make it
 * more visual."* And on 4 Sep: *"Make the people bigger, make the graphs bigger,
 * make the boxes bigger. I can't see that."*
 *
 * **There is no page behind a name any more.** Clicking one led to four figures
 * and a list of deals, which is what the card already says: *"it brings me to
 * this page that really doesn't provide any more data than what I see on the
 * cover of the person."* A page that repeats the card is a page that exists to
 * be clicked.
 *
 * The number is what they have earned, because that is what a party is for.
 * The pie is which deals it came from, which is the only per-person breakdown
 * that is not just the deals page repeated.
 *
 * **Nobody is labelled.** They were tagged "us" and "buys from us", and the
 * owner threw that out: *"These people are parties. I don't know why you're
 * putting them into boxes."* The one place a difference still matters is the
 * money owed, and that says so in words on the row it belongs to.
 */
export default async function PeoplePage() {
  const me = await requireFinanceView();
  const writable = canWrite(me);
  const here = await currentWarehouse(me);
  const whView = await currentView(me);
  const scope = whView.all ? 0 : here.id;

  const seller = await consignmentSeller();
  const providers = await listProviders();
  const colours = partyColourMap(providers);
  const deals = seller ? await dealBook(scope, seller.id) : [];
  const book = seller ? await ledger(scope, seller.id) : null;

  const people = providers
    .map((p) => {
      const row = book?.owners.find((o) => o.providerId === p.id) ?? null;
      const pie: Slice[] = deals
        .map((d) => ({
          key: `deal-${d.placementId}`,
          label: d.label,
          value: d.earned.find((e) => e.providerId === p.id)?.amount ?? 0,
          href: `/admin/consignment/deals/${d.placementId}`,
        }))
        .filter((x) => x.value > 0);
      /* Before anything has sold, show where their stake sits instead: an empty
         chart says "no deals", which is a different and wrong claim. */
      const stakePie: Slice[] = deals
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
    .sort((a, b) => b.earned - a.earned || a.provider.name.localeCompare(b.provider.name));

  const owedOut = people
    .filter((x) => !x.isSeller && !x.provider.is_us)
    .reduce((a, x) => a + Math.max(0, x.owed), 0);

  return (
    <div className="flex flex-col gap-4">
      {/* **The Add form is the header's action, not a second header.** It sat
          in a wrapper of its own beside `PageHead`, so the back button, the
          title and the input were three different heights on one line and the
          input — `inputCls` is `w-full` inside a `shrink-0` box — sized itself
          to its own content and came out about as wide as the word in it.
          Handed to `PageHead` it lines up with every other page in the
          section, and `headControl` is the one height they all share. */}
      <PageHead
        back={{ href: "/admin/consignment", label: "Consignment" }}
        title="People"
        meta={
          <>
            {people.length} {people.length === 1 ? "party" : "parties"}
            {owedOut > 0.005 && ` · ${money(owedOut)} to pay out`}
            {(book?.unattributedGross ?? 0) > 0.005 &&
              ` · ${money(book!.unattributedGross)} of sales not linked to a deal, so nobody's figure includes it`}
          </>
        }
        action={
          writable && (
            <form action={createProviderAction} className="flex w-full items-stretch gap-2 sm:w-auto">
              <input
                name="name"
                placeholder="Add somebody"
                required
                className={`${inputCls} ${headControl} w-full sm:w-56`}
              />
              <SubmitButton
                className={`${btnCls} ${headControl} shrink-0 whitespace-nowrap`}
                pendingLabel="Adding…"
              >
                Add
              </SubmitButton>
            </form>
          )
        }
      />

      <div className="grid gap-4 lg:grid-cols-2">
        {people.map((x) => (
          <section
            key={x.provider.id}
            id={`party-${x.provider.id}`}
            className="pane scroll-mt-24 p-5 transition-transform duration-200 hover:-translate-y-0.5 motion-reduce:transition-none motion-reduce:hover:translate-y-0"
          >
            <div className="flex items-center gap-2.5">
              <PartyColour
                providerId={x.provider.id}
                stored={x.provider.color}
                writable={writable}
              />
              <div className="text-lg font-semibold text-slate-900">{x.provider.name}</div>
            </div>

            {/* The number, big, directly under the name — asked for in exactly
                those terms. */}
            <div className="mt-1 text-[2.6rem] font-bold leading-none tabular-nums text-slate-900">
              {money(x.earned)}
            </div>
            {/* **Figures, not sentences.** Owner, 6 Sep 2026: *"Remove the copy
                on the people page. Under each person it says bullshit like
                '$0 not paid'... there's no need for bullshit copy."*

                The line had grown a clause for every case — kept-not-owed for
                the seller, nothing at all for us, still-owed for everyone else —
                and read as an explanation of itself. What is left is the word
                the number needs and the figures that are actually non-zero. */}
            <div className="mt-1.5 text-xs text-slate-500">
              earned
              {x.putIn > 0 && ` · ${money(x.putIn)} put in`}
              {x.paid > 0 && ` · ${money(x.paid)} paid`}
              {!x.isSeller && !x.provider.is_us && x.owed > 0.005 && ` · ${money(x.owed)} owed`}
            </div>

            <div className="mt-4 border-t border-slate-100 pt-4">
              <Donut
                slices={x.pie}
                size={140}
                thickness={28}
                caption={x.byEarnings ? "of what they earned, by deal" : "their stake, by deal"}
                empty="Not on a deal yet"
              />
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}

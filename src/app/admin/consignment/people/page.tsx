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

const COLOURS = ["#0f6b5c", "#4a5b74", "#8a6a1f", "#7d4a63", "#3d6b8a", "#6b6b3d", "#8a4a3a"];

/**
 * Everybody who is in on a deal.
 *
 * **The other page that was missing.** Owner, 3 Sep 2026: *"Where are the
 * people?"* He had asked for *"a sort of users page, or people's page, or
 * investors page, that shows who the people who are involved in the deals are,
 * where we can see stats on each person — how much they provided, how much they
 * invested, what their total return is."*
 *
 * One row per person, each carrying the five figures and a bar of which deals
 * their stake sits in. Nobody has to open anything to compare two people, which
 * is the entire point of a list.
 *
 * Us included, and deliberately: we are the largest owner in the book and a
 * page of everyone that leaves out the biggest holder is not a page of everyone.
 * Our row simply shows no debt, because we are not owed by ourselves.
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
      const on = deals
        .map((d) => {
          const slice = d.slices.find((s) => s.providerId === p.id);
          if (!slice) return null;
          return {
            id: d.placementId,
            label: d.label,
            pct: slice.pct,
            invested: slice.invested ?? 0,
            earned: d.earned.find((e) => e.providerId === p.id)?.amount ?? 0,
            sent: (d.placedUnits * slice.pct) / 100,
          };
        })
        .filter((x): x is NonNullable<typeof x> => x !== null);
      const row = book?.owners.find((o) => o.providerId === p.id) ?? null;
      return {
        provider: p,
        deals: on,
        invested: on.reduce((a, x) => a + x.invested, 0),
        earned: on.reduce((a, x) => a + x.earned, 0),
        sent: on.reduce((a, x) => a + x.sent, 0),
        paid: row?.paid ?? 0,
        owed: row?.owed ?? 0,
      };
    })
    /* Biggest stake first: a list of people sorted by name makes you hunt for
       the one who matters. */
    .sort((a, b) => b.earned - a.earned || b.deals.length - a.deals.length);

  const owedOut = people
    .filter((x) => !x.provider.is_us && x.owed > 0.005)
    .reduce((a, x) => a + x.owed, 0);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <Link href="/admin/consignment" className={backCls}>← Consignment</Link>
          <h1 className="text-xl font-bold">People</h1>
          <p className="mt-1 text-sm text-slate-500">
            {count(people.filter((p) => p.deals.length > 0).length)} on deals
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

      <div className="flex flex-col gap-3">
        {people.map((x) => {
          const barTotal = x.deals.reduce((a, d) => a + Math.max(d.pct, 0.01), 0) || 1;
          return (
            <section key={x.provider.id} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                <Link
                  href={`/admin/consignment/providers/${x.provider.id}`}
                  className="text-sm font-semibold text-sky-700 hover:underline"
                >
                  {x.provider.name}
                </Link>
                {x.provider.is_us ? (
                  <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-600">US</span>
                ) : null}
                <span className="ml-auto text-sm font-bold tabular-nums text-slate-900">
                  {x.provider.is_us ? "—" : money(Math.abs(x.owed))}
                  <span className="ml-1.5 text-[11px] font-medium uppercase tracking-wide text-slate-400">
                    {x.provider.is_us ? "ours" : x.owed < -0.005 ? "overpaid" : "owed"}
                  </span>
                </span>
              </div>

              <div className="mt-2 flex flex-wrap gap-x-6 gap-y-1 text-xs tabular-nums text-slate-500">
                <span><b className="text-slate-800">{count(x.deals.length)}</b> deals</span>
                <span><b className="text-slate-800">{count(Math.round(x.sent))}</b> units sent</span>
                <span>
                  <b className="text-slate-800">{x.invested > 0 ? money(x.invested) : "—"}</b> put in
                </span>
                <span><b className="text-slate-800">{money(x.earned)}</b> earned</span>
                <span><b className="text-slate-800">{money(x.paid)}</b> paid</span>
              </div>

              {x.deals.length > 0 ? (
                <>
                  <div className="mt-3 flex h-6 w-full overflow-hidden rounded-md border border-slate-200">
                    {x.deals.map((d, i) => (
                      <div
                        key={d.id}
                        style={{ width: `${(Math.max(d.pct, 0.01) / barTotal) * 100}%`, background: COLOURS[i % COLOURS.length] }}
                        title={`${d.label} — ${d.pct.toFixed(2)}% · ${money(d.earned)}`}
                      />
                    ))}
                  </div>
                  <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1">
                    {x.deals.map((d, i) => (
                      <span key={d.id} className="flex items-baseline gap-1.5 text-xs">
                        <span aria-hidden className="mt-1 h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: COLOURS[i % COLOURS.length] }} />
                        <Link
                          href={`/admin/consignment/placements/${d.id}`}
                          className="font-medium text-slate-800 hover:underline"
                        >
                          {d.label}
                        </Link>
                        <span className="tabular-nums text-slate-500">{d.pct.toFixed(0)}%</span>
                        {d.earned > 0 && (
                          <span className="font-semibold tabular-nums text-slate-700">{money(d.earned)}</span>
                        )}
                      </span>
                    ))}
                  </div>
                </>
              ) : (
                <p className="mt-2 text-xs text-slate-400">Not on any deal yet.</p>
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
}

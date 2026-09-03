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

const count = (n: number) => n.toLocaleString("en-US");

/**
 * One person who is in on deals with us.
 *
 * **It was three stacked tables of the whole book and it had to go.** Owner,
 * 3 Sep 2026: *"When I click on Unlimited Appliance Corp I see a bunch of line
 * items. It just hurts my eyes. I want a bar chart or a pie chart."* And what
 * he wants from it: *"a page that simply shows how much money they provided us,
 * how much money they got in the deals, how many deals we have with them —
 * sort of like a user base, a way that we can visually see that."*
 *
 * So the page answers five questions in one screen and draws two of them:
 *
 * 1. **How much did they put in** — money, across every deal they funded.
 * 2. **What has it earned them** — their share of what those deals sold.
 * 3. **What have we paid them**, and what is still owed.
 * 4. **Which deals** — only theirs, never the whole book.
 * 5. **How their money is spread across those deals** — the bar.
 *
 * The old page also listed every settlement and every wire in the book on
 * everybody's page, which is how our own page came to be unreadable: it was not
 * a page about us, it was the entire ledger with a name at the top.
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

  /* Only the deals they hold a slice of. This is the whole difference between
     this page and the old one. */
  const all = seller ? await dealBook(scope, seller.id) : [];
  const theirs = all
    .map((d) => {
      const slice = d.slices.find((sl) => sl.providerId === provider.id);
      const earned = d.earned.find((e) => e.providerId === provider.id);
      return slice ? { deal: d, slice, earned: earned?.amount ?? 0 } : null;
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);

  const invested = theirs.reduce((a, x) => a + (x.slice.invested ?? 0), 0);
  const earned = theirs.reduce((a, x) => a + x.earned, 0);
  const supplied = theirs.reduce(
    (a, x) => a + (x.deal.placedUnits * x.slice.pct) / 100,
    0
  );
  const soldOff = theirs.reduce(
    (a, x) => a + (x.deal.soldUnits * x.slice.pct) / 100,
    0
  );

  /* The bar: where their stake actually sits. Sized by what they earned when
     anything has been earned, and by their share of each deal before that —
     otherwise a partner on three deals that have not sold yet gets an empty
     chart, which says "no deals" rather than "nothing sold yet". */
  const basis = earned > 0.005 ? "earned" : "stake";
  const bars = theirs
    .map((x) => ({
      id: x.deal.placementId,
      label: x.deal.label,
      pct: x.slice.pct,
      value: basis === "earned" ? x.earned : x.slice.pct,
      earned: x.earned,
      invested: x.slice.invested,
    }))
    .filter((b) => b.value > 0)
    .sort((a, b) => b.value - a.value);
  const barTotal = bars.reduce((a, b) => a + b.value, 0);
  const COLOURS = ["#0f6b5c", "#4a5b74", "#8a6a1f", "#7d4a63", "#3d6b8a", "#6b6b3d", "#8a4a3a"];

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Link href="/admin/consignment" className={backCls}>← Consignment</Link>
          <h1 className="text-xl font-bold">
            {provider.name}
            {provider.is_us ? (
              <span className="ml-2 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-600">US</span>
            ) : null}
          </h1>
        </div>
        <Link
          href={`/admin/consignment?provider=${provider.id}`}
          className="shrink-0 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
        >
          Their side of the tab
        </Link>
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

      {/* ---- the five figures, and the one that matters biggest ---- */}
      <section className="rounded-xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-wrap items-baseline gap-x-10 gap-y-4 px-4 py-4 tabular-nums">
          {[
            { label: "Deals with them", value: count(theirs.length) },
            { label: "They put in", value: invested > 0 ? money(invested) : "—" },
            { label: "Earned", value: money(earned) },
            { label: "Paid", value: money(mine?.paid ?? 0) },
          ].map((f) => (
            <div key={f.label}>
              <div className="text-[11px] uppercase tracking-wide text-slate-400">{f.label}</div>
              <div className="text-xl font-semibold text-slate-900">{f.value}</div>
            </div>
          ))}
          <div className="ml-auto">
            <div className="text-[11px] uppercase tracking-wide text-slate-400">
              {provider.is_us ? "Ours" : (mine?.owed ?? 0) < -0.005 ? "Overpaid" : "We owe them"}
            </div>
            <div className="text-[2rem] font-bold leading-none text-slate-900">
              {provider.is_us ? "—" : money(Math.abs(mine?.owed ?? 0))}
            </div>
          </div>
        </div>
        {/* Units, underneath and quieter: the money is why somebody opens this
            page, and the quantities are how it was arrived at. */}
        <p className="border-t border-slate-100 px-4 py-2 text-[11px] text-slate-500">
          Their share of {count(Math.round(supplied))} unit
          {Math.round(supplied) === 1 ? "" : "s"} sent, {count(Math.round(soldOff))} sold.
          {invested > 0
            ? " Percentages come from what each partner paid into the deal."
            : " Percentages are set by hand on each deal."}
        </p>
      </section>

      {/* ---- the picture ---- */}
      {bars.length > 0 && (
        <section className="rounded-xl border border-slate-200 bg-white shadow-sm">
          <header className="flex flex-wrap items-baseline justify-between gap-2 border-b border-slate-100 px-4 py-2.5">
            <h2 className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              {basis === "earned" ? "Where their money came from" : "Where their stake sits"}
            </h2>
            <span className="text-[11px] text-slate-400">
              {basis === "earned" ? money(earned) + " earned across " : "nothing sold yet · "}
              {basis === "earned" ? `${bars.length} deal${bars.length === 1 ? "" : "s"}` : `${bars.length} deal${bars.length === 1 ? "" : "s"} waiting`}
            </span>
          </header>
          <div className="px-4 py-4">
            <div className="flex h-8 w-full overflow-hidden rounded-md border border-slate-200">
              {bars.map((b, i) => (
                <div
                  key={b.id}
                  style={{ width: `${(b.value / barTotal) * 100}%`, background: COLOURS[i % COLOURS.length] }}
                  title={`${b.label} — ${money(b.earned)}`}
                  className="flex items-center justify-center"
                >
                  {(b.value / barTotal) * 100 >= 10 && (
                    <span className="truncate px-1 text-[11px] font-semibold text-white">
                      {Math.round((b.value / barTotal) * 100)}%
                    </span>
                  )}
                </div>
              ))}
            </div>
            {/* Each deal on its own line: the bar shows the shape, the rows
                carry the figures. A chart nobody can read the numbers off is a
                decoration. */}
            <ul className="mt-3 flex flex-col divide-y divide-slate-100">
              {bars.map((b, i) => (
                <li key={b.id} className="flex flex-wrap items-baseline gap-x-3 py-1.5 text-sm">
                  <span aria-hidden className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: COLOURS[i % COLOURS.length] }} />
                  <Link
                    href={`/admin/consignment/placements/${b.id}`}
                    className="font-medium text-sky-700 hover:underline"
                  >
                    {b.label}
                  </Link>
                  <span className="text-xs tabular-nums text-slate-500">
                    {b.pct.toFixed(2)}% of the deal
                  </span>
                  {b.invested != null && b.invested > 0 && (
                    <span className="text-xs tabular-nums text-slate-400">
                      {money(b.invested)} in
                    </span>
                  )}
                  <span className="ml-auto font-semibold tabular-nums text-slate-900">
                    {money(b.earned)}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </section>
      )}

      {theirs.length === 0 && (
        <Card title="No deals yet">
          <p className="text-sm text-slate-500">
            Add them to a deal and their figures appear here.
          </p>
        </Card>
      )}

      {/* Paying them. Not for us: we do not wire ourselves. */}
      {writable && !provider.is_us && (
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

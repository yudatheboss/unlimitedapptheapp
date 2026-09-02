import Link from "next/link";
import { canWrite, requireFinanceView } from "@/lib/auth";
import { currentWarehouse, currentView } from "@/lib/warehouse";
import { count, money2 } from "@/lib/format";
import { Card, inputCls } from "@/components/ui";
import { SubmitButton } from "@/components/SubmitButton";
import {
  consignmentSeller, consignmentTally, listProviders,
  type TallyDoc,
} from "@/lib/consignment";
import { linkProgress, type Progress } from "@/lib/consignment-skus";
import { createProviderAction } from "./actions";

export const dynamic = "force-dynamic";

/**
 * Consignment home — **a tally for one counterparty**.
 *
 * Three rebuilds got this wrong before landing here, and every error is worth
 * naming so nobody reinstates them.
 *
 * **It listed individual documents.** Three columns of recent deals,
 * settlements and payments. The owner, 27 Aug 2026: *"everything should be
 * tallied up. We're not here to show individuals unless you click open."* What
 * he opens this tab to learn is what a counterparty is holding and what they
 * have paid, lifetime — not what happened on the 22nd. Individual documents are
 * proof, and proof belongs behind a disclosure.
 *
 * **It said "unallocated" against payments.** That came from allocating a
 * payment to a settlement, a model he had already rejected: *"they might send
 * one wire for two shows or half a show's wire and half a show's wire. The
 * money's not gonna add up. It's about the items adding up."* A figure computed
 * from a rule nobody follows reads as an error in the data when it is an error
 * in the screen. It is gone, and so is "unmatched", which named a problem and
 * offered no way to fix it.
 *
 * **Nothing opened.** Every row said whether its PDF was filed and then refused
 * to show it, which made the badge a taunt rather than proof. *"When I click the
 * PDF, it should open. When I click the order, it should open."* The label opens
 * the record and the badge opens the document; both are plain links.
 *
 * **The seller was a control and the provider was not.** Backwards. There is one
 * seller and the owner does not expect a second: *"the seller's never gonna
 * change... the providers will change."* So the seller is stated and the
 * provider is chosen. Only deals carry a provider, so only deals narrow.
 *
 * **The layout says which things relate.** Deals and settlements sit together on
 * the left because they reconcile against each other by item — placed against
 * sold, and the difference is what is still out there. Payments sit alone on the
 * right because they are a separate reckoning that only accumulates.
 */
/**
 * One "still out" figure — units or capsules, never both in one number.
 *
 * **A negative says something and is allowed to say it.** Vertuo capsules read
 * 12,680 sold against 5,848 placed, which is a paperwork question rather than
 * an arithmetic one and is written up in `KNOWN_ISSUES.md`. Clamping it at zero
 * would hide the only evidence of it on any screen. So it prints as it falls,
 * in red, and the line underneath says what it means.
 */
function StillOut({
  figure, noun, placed, sold, pods = false,
}: {
  figure: number | null;
  noun: string;
  placed: number;
  /** `null` is not known, which is not the same as none. */
  sold: number | null;
  pods?: boolean;
}) {
  const tone = pods ? "text-amber-800" : "text-violet-900";
  const quiet = pods ? "text-amber-700" : "text-violet-700";
  if (figure === null) {
    return (
      <div>
        <div className={`text-2xl font-bold ${tone}`}>Not known yet</div>
        <div className={`max-w-xs text-[11px] ${quiet}`}>
          Settlements are not matched to deals, so what has sold of one provider&apos;s goods
          cannot be worked out. Choose all providers for the lifetime figure.
        </div>
      </div>
    );
  }
  return (
    <div>
      <div className={`text-4xl font-bold tabular-nums ${figure < 0 ? "text-red-700" : tone}`}>
        {count(figure)}
      </div>
      <div className={`text-[11px] ${quiet}`}>{noun} they are still holding</div>
      <div className={`mt-0.5 text-[11px] tabular-nums ${quiet}`}>
        <b>{count(placed)}</b> placed less <b>{sold === null ? "?" : count(sold)}</b> sold
      </div>
      {figure < 0 && (
        <div className="mt-0.5 max-w-xs text-[11px] text-red-700">
          More was reported sold than we have a record of placing.
        </div>
      )}
    </div>
  );
}

export default async function ConsignmentHome({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; provider?: string }>;
}) {
  const me = await requireFinanceView();
  const writable = canWrite(me);
  const { error, provider: providerParam } = await searchParams;
  const here = await currentWarehouse(me);
  const whView = await currentView(me);
  const scope = whView.all ? 0 : here.id;

  const seller = await consignmentSeller();
  const providers = await listProviders();
  /* 0 is every provider, the same token the warehouse scope uses. */
  const chosenProvider = Number(providerParam) || 0;
  const t = seller ? await consignmentTally(scope, seller.id, chosenProvider) : null;
  /* How far through the linking each document is, so the tab says which
     paperwork still needs a person rather than only what it adds up to. Two
     queries for the whole book, not one per row. */
  const placedProgress = await linkProgress("placed", scope);
  const soldProgress = await linkProgress("sold", scope);


  /* A tallied section: the total is the headline, the documents sit behind a
     disclosure, and the list scrolls inside its own box rather than growing the
     page — there will be hundreds of these. */
  const Section = ({
    step, title, question, total, totalLabel, pods, podsLabel, open, sub, docs,
    unit, href, action, recordHref, linkHref, progress, dated, note, showMoney = true,
  }: {
    step: number; title: string; question: string; total: string; totalLabel: string;
    /* Capsules, printed beside the units and never inside them. A section that
       counts no pods passes nothing and the second figure does not appear. */
    pods?: number; podsLabel?: string;
    /* The lines nobody has confirmed a model for, counted on the lines
       themselves. */
    open?: { qty: number; lines: number };
    sub?: string; docs: TallyDoc[]; unit?: string; href: string; action: string;
    /* Where a row goes when clicked. Payments have no page of their own, so
       they pass nothing and the document itself is the only destination. */
    recordHref?: (d: TallyDoc) => string;
    /* Where this document's lines get linked to the model list, and how far
       through that its lines are. A count of confirmed lines is the honest
       badge here: a document can be filed, readable and still say nothing
       about which models sold, and that gap is what this whole tab is for. */
    linkHref?: (d: TallyDoc) => string;
    progress?: Map<number, Progress>;
    /* Put the date in front of the label. A payment is labelled with its bank
       confirmation number — "TZ2J53AER" — which identifies it and says nothing
       about when it landed, so a list of them is unreadable and unsearchable.
       Settlements do not set this: their label already is the date. */
    dated?: boolean;
    note?: string; showMoney?: boolean;
  }) => (
    <section className="rounded-xl border border-slate-200 bg-white shadow-sm">
      <header className="flex items-start justify-between gap-3 border-b border-slate-100 px-4 py-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-violet-100 text-[11px] font-bold text-violet-700">
              {step}
            </span>
            <h2 className="text-sm font-bold text-slate-900">{title}</h2>
          </div>
          <p className="mt-0.5 text-[11px] text-slate-500">{question}</p>
        </div>
        {writable && (
          <Link href={href} className="shrink-0 rounded-lg border border-violet-200 bg-violet-50 px-2.5 py-1 text-[11px] font-semibold text-violet-700 hover:bg-violet-100">
            {action}
          </Link>
        )}
      </header>

      <div className="px-4 py-3">
        {/* Two figures, never one. A box of loose pods is five hundred of them
            and a machine is one, so a single total here is a capsule count
            wearing a machine count's label. */}
        <div className="flex flex-wrap items-end gap-x-8 gap-y-2">
          <div>
            <div className="text-3xl font-bold tabular-nums text-slate-900">{total}</div>
            <div className="text-[11px] font-medium text-slate-500">{totalLabel}</div>
          </div>
          {pods !== undefined && (
            <div>
              <div className="text-3xl font-bold tabular-nums text-amber-800">{count(pods)}</div>
              <div className="text-[11px] font-medium text-amber-700">{podsLabel}</div>
            </div>
          )}
        </div>
        {sub && <div className="mt-1 text-[11px] text-slate-400">{sub}</div>}
        {open && open.lines > 0 && (
          <div className="mt-1 text-[11px] text-amber-700">
            {open.lines} {open.lines === 1 ? "line" : "lines"} covering {count(open.qty)} on the
            paperwork are not linked to a model yet.
          </div>
        )}
        {note && <div className="mt-1.5 text-[11px] text-amber-700">{note}</div>}
      </div>

      <details className="border-t border-slate-100">
        <summary className="cursor-pointer list-none px-4 py-2 text-[11px] font-semibold text-sky-700 hover:bg-slate-50">
          {docs.length} document{docs.length === 1 ? "" : "s"} — open to see each one
        </summary>
        {/* Its own scrolling box: the page must not grow with the paperwork. */}
        <ul className="max-h-64 divide-y divide-slate-100 overflow-y-auto">
          {docs.length === 0 && <li className="px-4 py-4 text-center text-xs text-slate-400">Nothing yet.</li>}
          {docs.map((d) => {
            /* The row opens the record. Failing that it opens the document,
               so a row is never a dead end when there is something to see. */
            /* **The label opens the linking screen.** A row used to carry four
               targets: the order number to a deal page, a PDF badge, a linked
               badge, and a disclosure for the items. Owner, 2 Sep 2026: *"it's
               all bullshit... that page has been replaced by the linking page."*
               So the number IS the link, and the row carries one destination
               plus a progress badge that states rather than navigates. */
            const to = linkHref?.(d) ?? recordHref?.(d) ?? d.fileHref;
            /* The date leads, because that is what anyone scanning this list is
               looking for. It is part of the link, not a separate note beside
               it, so the whole thing is one target on a phone. */
            const text = dated && d.date ? `${d.date} · ${d.label}` : d.label;
            const label = to
              ? <Link href={to} className="font-medium text-sky-700 hover:underline">{text}</Link>
              : <span className="text-slate-700">{text}</span>;
            return (
              <li key={d.id} className="px-4 py-2">
                <div className="flex items-baseline justify-between gap-2">
                <span className="min-w-0 truncate text-[12px]">
                  {label}
                  {/* Which models this document's lines have been said to be.
                      "0 of 24 linked" is the true state of every settlement
                      until somebody sits down with the PDF. It states rather
                      than navigates: the row's own label is the way in, so a
                      second target beside it would be two links to one place. */}
                  {linkHref && (() => {
                    const p = progress?.get(Number(d.id));
                    const done = p?.confirmed ?? 0;
                    const all = p?.lines ?? 0;
                    const full = all > 0 && done === all;
                    return (
                      <span
                        className={`ml-1.5 rounded border px-1 py-px text-[10px] font-semibold ${
                          full
                            ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                            : "border-violet-200 bg-violet-50 text-violet-700"
                        }`}
                      >
                        {done} of {all} linked
                      </span>
                    );
                  })()}
                </span>
                <span className="shrink-0 text-[11px] tabular-nums text-slate-500">
                  {unit ? <b className="text-slate-900">{count(d.units)}</b> : null}
                  {unit ? ` ${unit}` : ""}
                  {/* A document's pods sit beside its units for the same reason
                      the totals do. Shown only when there are some, so a row of
                      machines does not carry a nought about capsules. */}
                  {unit && d.pods > 0 && (
                    <span className="ml-1.5 text-amber-700">
                      <b>{count(d.pods)}</b> pods
                    </span>
                  )}
                  {showMoney && <span className="ml-2 font-semibold text-slate-900">{money2(d.money)}</span>}
                </span>
                </div>
              </li>
            );
          })}
        </ul>
      </details>
    </section>
  );

  /* Said once, on both sections a provider cannot narrow. */
  const wholeBook = t?.provider
    ? "Not narrowed by provider. A settlement does not say whose goods sold."
    : undefined;

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold">Consignment</h1>
          <p className="mt-1 max-w-2xl text-sm text-slate-500">
            Goods placed with {seller?.name ?? "a seller"}, what they report sold, and what they pay.
            Lifetime totals. It never moves stock and it is not Finance.
          </p>
          {/* The two screens the linking is made of. A deal or a settlement is
              linked from its own row below; these are the list both sides
              point at, and what it adds up to. */}
          <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm">
            <Link href="/admin/consignment/by-sku" className="font-semibold text-sky-700 hover:underline">
              By model
            </Link>
            <Link href="/admin/consignment/skus" className="font-semibold text-sky-700 hover:underline">
              Model list
            </Link>
          </p>
        </div>
        <div className="flex items-end gap-3">
        {/* Whose goods, not who is selling them. The seller does not change. */}
        {providers.length > 0 && (
          <form className="flex items-end gap-2">
            <label className="flex flex-col gap-1">
              <span className="text-[11px] font-semibold text-slate-500">Provider</span>
              <select name="provider" defaultValue={String(chosenProvider)} className={inputCls}>
                <option value="0">All providers</option>
                {providers.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.is_us ? `${p.name} (us)` : p.name}
                  </option>
                ))}
              </select>
            </label>
            <SubmitButton pendingLabel="…">Show</SubmitButton>
          </form>
        )}
        </div>
      </div>

      {error === "provider" && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          Provider name is required.
        </div>
      )}

      {!t ? (
        <Card title="No deals yet">
          <p className="text-sm text-slate-500">Place goods with a client and they appear here.</p>
        </Card>
      ) : (
        <>
          {/* ---- the two numbers this tab exists for ---- */}
          <div className="rounded-xl border border-violet-200 bg-violet-50 px-5 py-4">
            <div className="text-[11px] font-semibold uppercase tracking-wide text-violet-700">
              Still out with {t.seller?.name}
              {t.provider ? ` · ${t.provider.name}` : ""}
            </div>
            <div className="mt-2 flex flex-wrap items-end gap-x-10 gap-y-4">
              {/* Machines and everything else, and then capsules. They were one
                  figure until 2 Sep 2026, and the capsules were so much the
                  larger of the two that the machines could not be seen inside
                  the total at all. */}
              <StillOut
                figure={t.stillOut} noun="units"
                placed={t.placed.units} sold={t.sold.units}
              />
              <StillOut
                figure={t.podsStillOut} noun="pods" pods
                placed={t.placed.pods} sold={t.sold.pods}
              />
              {/* Money is never narrowed by provider, so beside a narrowed
                  unit count it has to say whose money it is. */}
              <div className="text-sm tabular-nums text-violet-900">
                <div><b>{money2(t.gross)}</b> reported sold</div>
                <div className="text-violet-700"><b>{money2(t.paid)}</b> received</div>
                {t.provider && (
                  <div className="text-[11px] text-violet-700">whole book, every provider</div>
                )}
              </div>
            </div>
          </div>

          {/* ---- deals and settlements reconcile to each other; payments stand alone ---- */}
          <div className="grid items-start gap-4 lg:grid-cols-3">
            <div className="flex flex-col gap-4 lg:col-span-2">
              <Section
                step={1} title="Deals" question="What we placed with them."
                total={count(t.placed.units)} totalLabel="units placed, lifetime"
                pods={t.placed.pods} podsLabel="pods placed, lifetime"
                open={{ qty: t.placed.openQty, lines: t.placed.openLines }}
                sub={t.baseCost > 0 ? `${money2(t.baseCost)} base cost across ${t.deals.length} deals` : undefined}
                docs={t.deals} unit="units" href="/admin/consignment/placements/new" action="+ New deal"
                recordHref={(d) => `/admin/consignment/placements/${d.id}`}
                linkHref={(d) => `/admin/consignment/link/placed/${d.id}`}
                progress={placedProgress}
              />
              <Section
                step={2} title="Settlements" question="What they report sold."
                total={t.sold.units === null ? "?" : count(t.sold.units)}
                totalLabel="units sold, lifetime"
                pods={t.sold.pods ?? undefined} podsLabel="pods sold, lifetime"
                open={{ qty: t.sold.openQty, lines: t.sold.openLines }}
                sub={`${money2(t.gross)} gross${t.refunds > 0 ? ` · less ${money2(t.refunds)} refunds` : ""}${t.provider ? " · whole book" : ""}`}
                docs={t.settlements} unit="sold" href="/admin/consignment/reports/new" action="+ Upload"
                recordHref={(d) => `/admin/consignment/reports/${d.id}`}
                linkHref={(d) => `/admin/consignment/link/sold/${d.id}`}
                progress={soldProgress}
                note={wholeBook}
              />
            </div>

            <Section
              step={3} title="Payments" question="What they have actually paid."
              total={money2(t.paid)} totalLabel="received, lifetime"
              sub={`across ${t.payments.length} payment${t.payments.length === 1 ? "" : "s"}`}
              docs={t.payments} href="/admin/consignment/wires/new" action="+ Record" dated
              note={t.provider ? "Not narrowed by provider. A wire does not say whose goods it paid for." : undefined}
            />
          </div>
        </>
      )}

      {writable && (
        <Card title="Providers">
          <p className="-mt-1 mb-3 text-xs text-slate-500">
            Whose goods these are. Ours for our own stock, or another company for a third-party lot.
          </p>
          <form action={createProviderAction} className="flex max-w-md gap-2">
            <input name="name" placeholder="Add a provider" required className={inputCls} />
            <SubmitButton pendingLabel="Adding…">Add</SubmitButton>
          </form>
        </Card>
      )}
    </div>
  );
}

import Link from "next/link";
import { canWrite, requireFinanceView } from "@/lib/auth";
import { currentWarehouse, currentView } from "@/lib/warehouse";
import { money2 } from "@/lib/format";
import { Card, inputCls } from "@/components/ui";
import { SubmitButton } from "@/components/SubmitButton";
import {
  consignmentSeller, consignmentTally, listProviders,
  type TallyDoc, type TallyLine,
} from "@/lib/consignment";
import { holdingByBucket } from "@/lib/consignment-buckets";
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
  /* The headline comes from the SAME function the breakdown page uses. It used
     to be `placedUnits - soldUnits` computed here, which added pod boxes to
     machines on one side and pod 10-packs on the other and printed 561 while
     the breakdown said 1,148. Two screens answering one question with two
     numbers is the failure this codebase names first: if a fact is reachable
     from two screens it must be one row, read twice. */
  const held = seller ? await holdingByBucket(seller.id, scope) : null;
  const machines = held?.buckets.filter((b) => b.kind === "machine") ?? [];
  const pods = held?.buckets.filter((b) => b.kind === "consumable") ?? [];
  const machinesHeld = machines.reduce((a, b) => a + (b.holding ?? 0), 0);
  const machinesPlaced = machines.reduce((a, b) => a + b.placed, 0);
  const machinesSold = machines.reduce((a, b) => a + b.sold, 0);
  const podGross = pods.reduce((a, b) => a + b.gross, 0);
  /* Nothing bucketed yet means the reconciliation has no opinion, and printing
     a zero would be an opinion. */
  const reconciled = machines.length > 0;
  const unbucketed = (held?.unmappedPlaced ?? 0) + (held?.unmappedSold ?? 0);

  /**
   * The items inside one document.
   *
   * The owner, 28 Aug 2026, on a product-by-product table proposed for the
   * front page: *"why am I seeing these microstages on the main page they must
   * be within their respective stage."* So the breakdown is not a fourth
   * section. It is a second disclosure, one level further in: the tab lists
   * documents, a document lists its items.
   *
   * The last column is the matching, and it is the first place on this tab it
   * has ever been visible. A deal line says how much of it has sold; a
   * settlement line says which deal it came from. Neither guesses: "not linked"
   * is what 199 of 199 settlement lines say today, and saying so is the point.
   *
   * **A payment usually has no items**, because `consignment_wire_allocations`
   * is empty for every wire on the book. That is not an oversight to backfill.
   * The owner rejected tying money to settlements: *"they might send one wire
   * for two shows or half a show's wire and half a show's wire. The money's not
   * gonna add up. It's about the items adding up."* So this reads allocations
   * where somebody has recorded them and shows nothing where nobody has. It
   * never derives one, which is the thing that was thrown out.
   */
  const Lines = ({ kind, lines }: { kind: "deal" | "settlement" | "payment"; lines: TallyLine[] }) => (
    <table className="mt-1 w-full text-[11px]">
      <thead>
        <tr className="text-left text-[10px] uppercase tracking-wide text-slate-400">
          <th className="py-1 pr-2 font-semibold">{kind === "payment" ? "Settlement" : "Item"}</th>
          {kind !== "payment" && <th className="py-1 px-2 text-right font-semibold">{kind === "deal" ? "Placed" : "Sold"}</th>}
          {kind !== "payment" && <th className="py-1 px-2 text-right font-semibold">Each</th>}
          <th className="py-1 px-2 text-right font-semibold">{kind === "deal" ? "Cost" : "Amount"}</th>
          {kind !== "payment" && <th className="py-1 pl-2 font-semibold">{kind === "deal" ? "Sold so far" : "From deal"}</th>}
        </tr>
      </thead>
      <tbody className="divide-y divide-slate-100">
        {lines.map((l, i) => (
          <tr key={i} className="align-baseline">
            <td className="py-1 pr-2 text-slate-700">{l.label}</td>
            {kind !== "payment" && <td className="py-1 px-2 text-right font-semibold tabular-nums text-slate-900">{l.qty}</td>}
            {kind !== "payment" && <td className="py-1 px-2 text-right tabular-nums text-slate-500">{l.each == null ? "—" : money2(l.each)}</td>}
            <td className="py-1 px-2 text-right tabular-nums text-slate-700">{money2(l.total)}</td>
            {kind !== "payment" && (
              <td className="py-1 pl-2">
                {l.linked
                  ? <span className="text-slate-700">{l.linked}</span>
                  : <span className="text-slate-400">not linked</span>}
              </td>
            )}
          </tr>
        ))}
      </tbody>
    </table>
  );

  /* A tallied section: the total is the headline, the documents sit behind a
     disclosure, and the list scrolls inside its own box rather than growing the
     page — there will be hundreds of these. */
  const Section = ({
    step, title, question, total, totalLabel, sub, docs, unit, href, action,
    recordHref, dated, note, lineKind, showMoney = true,
  }: {
    step: number; title: string; question: string; total: string; totalLabel: string;
    sub?: string; docs: TallyDoc[]; unit?: string; href: string; action: string;
    /* Which shape the items inside a document take. */
    lineKind: "deal" | "settlement" | "payment";
    /* Where a row goes when clicked. Payments have no page of their own, so
       they pass nothing and the document itself is the only destination. */
    recordHref?: (d: TallyDoc) => string;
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
        <div className="text-3xl font-bold tabular-nums text-slate-900">{total}</div>
        <div className="text-[11px] font-medium text-slate-500">{totalLabel}</div>
        {sub && <div className="mt-0.5 text-[11px] text-slate-400">{sub}</div>}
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
            const to = recordHref?.(d) ?? d.fileHref;
            /* The date leads, because that is what anyone scanning this list is
               looking for. It is part of the link, not a separate note beside
               it, so the whole thing is one target on a phone. */
            const text = dated && d.date ? `${d.date} · ${d.label}` : d.label;
            const label = to
              ? <Link href={to} className="font-medium text-sky-700 hover:underline">{text}</Link>
              : <span className="text-slate-700">{text}</span>;
            /* Both forms written out. Appending an "s" gave "2 item solds". */
            const [one, many] =
              lineKind === "deal" ? ["item", "items"]
              : lineKind === "settlement" ? ["item sold", "items sold"]
              : ["settlement paid", "settlements paid"];
            return (
              <li key={d.id} className="px-4 py-2">
                <div className="flex items-baseline justify-between gap-2">
                <span className="min-w-0 truncate text-[12px]">
                  {label}
                  {/* The PDF is the proof, so it is a link to the PDF. A row
                      without one is a figure nobody can check, and that is
                      stated rather than implied. */}
                  {d.fileHref ? (
                    <a
                      href={d.fileHref}
                      target="_blank"
                      rel="noopener"
                      className="ml-1.5 rounded border border-emerald-200 bg-emerald-50 px-1 py-px text-[10px] font-semibold text-emerald-700 hover:bg-emerald-100"
                    >
                      PDF
                    </a>
                  ) : (
                    <span className="ml-1.5 text-[10px] text-amber-700">no PDF</span>
                  )}
                </span>
                <span className="shrink-0 text-[11px] tabular-nums text-slate-500">
                  {unit ? <b className="text-slate-900">{d.units}</b> : null}
                  {unit ? ` ${unit}` : ""}
                  {showMoney && <span className="ml-2 font-semibold text-slate-900">{money2(d.money)}</span>}
                </span>
                </div>
                {/* One level further in: what this document is made of. Its own
                    toggle rather than the row itself, because the row is
                    already two links and a third target on top of them would
                    make none of the three reliable on a phone. */}
                {d.lines.length > 0 && (
                  <details className="mt-0.5">
                    <summary className="cursor-pointer list-none text-[10px] font-semibold text-slate-400 hover:text-sky-700">
                      {d.lines.length} {d.lines.length === 1 ? one : many}
                    </summary>
                    <Lines kind={lineKind} lines={d.lines} />
                  </details>
                )}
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
        </div>
        <div className="flex items-end gap-3">
          <Link
            href="/admin/consignment/buckets"
            className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
          >
            Buckets
          </Link>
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
          {/* ---- the one number this tab exists for ---- */}
          <div className="rounded-xl border border-violet-200 bg-violet-50 px-5 py-4">
            <div className="flex flex-wrap items-end gap-x-10 gap-y-3">
              <div>
                <div className="text-[11px] font-semibold uppercase tracking-wide text-violet-700">
                  {reconciled ? "Machines still held by" : "Still out with"} {t.seller?.name}
                  {t.provider ? ` · ${t.provider.name}` : ""}
                </div>
                {reconciled ? (
                  <>
                    <Link
                      href="/admin/consignment/holding"
                      className="block text-4xl font-bold tabular-nums text-violet-900 hover:underline"
                    >
                      {machinesHeld}
                    </Link>
                    <div className="text-[11px] text-violet-700">
                      machines ·{" "}
                      <Link href="/admin/consignment/holding" className="font-semibold text-sky-700 hover:underline">
                        by product
                      </Link>
                    </div>
                  </>
                ) : t.stillOut === null ? (
                  <>
                    <div className="text-2xl font-bold text-violet-900">Not known yet</div>
                    <div className="text-[11px] text-violet-700">
                      Settlements are not matched to deals, so what has sold of one provider&apos;s
                      goods cannot be worked out. Choose all providers for the lifetime figure.
                    </div>
                  </>
                ) : (
                  <>
                    {/* The number opens the breakdown. It is the one figure on
                        this tab somebody wants to argue with, and until now it
                        refused to say what it was made of. The per-product view
                        lives behind it rather than on this page: "why am I
                        seeing these microstages on the main page". */}
                    <Link
                      href="/admin/consignment/holding"
                      className="block text-4xl font-bold tabular-nums text-violet-900 hover:underline"
                    >
                      {t.stillOut}
                    </Link>
                    <div className="text-[11px] text-violet-700">
                      units they are still holding ·{" "}
                      <Link href="/admin/consignment/holding" className="font-semibold text-sky-700 hover:underline">
                        by product
                      </Link>
                    </div>
                  </>
                )}
              </div>
              <div className="text-sm tabular-nums text-violet-900">
                <div><b>{reconciled ? machinesPlaced : t.placedUnits}</b> placed</div>
                <div className="text-violet-700">
                  less <b>{reconciled ? machinesSold : (t.soldUnits ?? "?")}</b> sold
                </div>
                {reconciled && podGross > 0 && (
                  <div className="text-[11px] text-violet-700">
                    pods counted apart, {money2(podGross)} sold
                  </div>
                )}
              </div>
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

          {unbucketed > 0 && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
              {unbucketed} units are in no bucket, so they are missing from the figure above.{" "}
              <Link href="/admin/consignment/buckets" className="font-semibold underline">Put them in one</Link>.
            </div>
          )}

          {/* ---- deals and settlements reconcile to each other; payments stand alone ---- */}
          <div className="grid items-start gap-4 lg:grid-cols-3">
            <div className="flex flex-col gap-4 lg:col-span-2">
              <Section
                step={1} title="Deals" question="What we placed with them."
                total={String(t.placedUnits)} totalLabel="units placed, lifetime"
                sub={t.baseCost > 0 ? `${money2(t.baseCost)} base cost across ${t.deals.length} deals` : undefined}
                docs={t.deals} unit="units" lineKind="deal" href="/admin/consignment/placements/new" action="+ New deal"
                recordHref={(d) => `/admin/consignment/placements/${d.id}`}
              />
              <Section
                step={2} title="Settlements" question="What they report sold."
                total={String(t.soldUnits ?? "?")} totalLabel="units sold, lifetime"
                sub={`${money2(t.gross)} gross${t.refunds > 0 ? ` · less ${money2(t.refunds)} refunds` : ""}${t.provider ? " · whole book" : ""}`}
                docs={t.settlements} unit="sold" lineKind="settlement" href="/admin/consignment/reports/new" action="+ Upload"
                recordHref={(d) => `/admin/consignment/reports/${d.id}`}
                note={wholeBook}
              />
            </div>

            <Section
              step={3} title="Payments" question="What they have actually paid."
              total={money2(t.paid)} totalLabel="received, lifetime"
              sub={`across ${t.payments.length} payment${t.payments.length === 1 ? "" : "s"}`}
              docs={t.payments} lineKind="payment" href="/admin/consignment/wires/new" action="+ Record" dated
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

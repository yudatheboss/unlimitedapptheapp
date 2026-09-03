import Link from "next/link";
import { canWrite, requireFinanceView } from "@/lib/auth";
import { currentWarehouse, currentView } from "@/lib/warehouse";
import { count, fmtYmd, money, money2 } from "@/lib/format";
import { Card, inputCls } from "@/components/ui";
import {
  consignmentSeller, consignmentTally, listProviders, type TallyDoc,
} from "@/lib/consignment";
import { linkProgress, type Progress } from "@/lib/consignment-skus";
import { ledger, providerBook } from "@/lib/consignment-owners";
import { SubmitButton } from "@/components/SubmitButton";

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
 * **The seller is stated, the provider is chosen.** There is one seller and the
 * owner does not expect a second: *"the seller's never gonna change."* Whose
 * goods, though, is a real question, and the dropdown answering it took three
 * attempts. The first two moved the deals and left the money and the sold total
 * where they were — *"I selected a provider, everything stayed the same"* — and
 * one of them was removed on 3 Sep 2026 for being a control that did nothing.
 *
 * **What changed is attribution, not the dropdown.** A settlement still never
 * says whose goods sold, but a settlement line linked to a model can be traced
 * to the deals that supplied that model, and a deal now says who owns it. So
 * every figure on this page narrows, weighted by the share they hold: a partner
 * on 40% of a truck placed 40% of it and sold 40% of what came off it. Counting
 * whole deals for each owner would make the totals exceed what exists the moment
 * two people share a truck.
 *
 * **The layout says which things relate.** Deals and settlements sit together on
 * the left because they reconcile against each other by item — placed against
 * sold, and the difference is what is still out there. Payments sit alone on the
 * right because they are a separate reckoning that only accumulates.
 *
 * ---
 *
 * **Then it was decorated, and that was the fourth mistake.** The pod split of
 * 2 Sep 2026 arrived wearing a violet hero panel, two competing giant numbers in
 * violet and amber, a red one when a figure went negative, and three lines of
 * eleven-pixel copy under every total. Owner, same day: *"the number is
 * misaligned with the purple number... a lot of copy that we don't need... the
 * red and purple lettering is bullshit... it's hard to look at."*
 *
 * The rules that came out of it, and they apply to anything added here next:
 *
 * - **One figure per pane, and its noun sits on the same baseline.** Two stacked
 *   number-over-label pairs of different digit widths never line up with each
 *   other, which is exactly what he was looking at. `items-baseline` and one
 *   number per pane is the fix.
 * - **Colour is for links, not for numbers.** Every figure is slate. A number
 *   printed in violet, amber or red is asking to be read as a warning, and none
 *   of these are warnings — a negative pod figure is a paperwork question that
 *   `KNOWN_ISSUES.md` explains, not an alarm on a warehouse screen.
 * - **One grey line under a figure, not three.** Cost, pods and what is still
 *   unlinked are one line joined by dots. If a fourth thing wants saying it
 *   replaces something, or it goes on its own screen.
 * - **Pods are stated, never subtracted, up here.** Placed and sold, small and
 *   grey. The subtraction lives on **By model**, which is where somebody has
 *   gone to look at pods on purpose.
 */

/** One figure and its noun, on a single baseline. The whole visual system. */
function Figure({ value, noun }: { value: string; noun: string }) {
  return (
    <div className="flex flex-wrap items-baseline gap-x-2">
      <span className="text-[2rem] font-bold leading-none tabular-nums text-slate-900">{value}</span>
      <span className="text-sm text-slate-500">{noun}</span>
    </div>
  );
}

function Section({
  step, title, value, noun, meta, docs, unit, href, action,
  recordHref, linkHref, receiptHref, exportSide, progress, dated, showMoney = true,
  writable,
}: {
  /* No `question` any more. Each pane carried a line of prose under its
       name — "What we placed with them." under DEALS — which said what the
       name already said. Owner, 3 Sep 2026: *"it already says deal,
       settlement and payments."* */
  step: number; title: string;
  value: string; noun: string;
  /* The one grey line. Falsy parts are dropped, so a book with no base cost
     and nothing unlinked prints a short line rather than an apologetic one. */
  meta: (string | false | null | undefined)[];
  docs: TallyDoc[]; unit?: string; href?: string; action?: string;
  /* Where a row goes when clicked. Payments have no page of their own, so
     they pass nothing and the document itself is the only destination. */
  recordHref?: (d: TallyDoc) => string;
  /* Where this document's lines get linked to the model list, and how far
     through that its lines are. A count of confirmed lines is the honest
     badge here: a document can be filed, readable and still say nothing
     about which models sold, and that gap is what this whole tab is for. */
  linkHref?: (d: TallyDoc) => string;
  /* Payments only. The row's own label opens the proof THEY sent us; this
     opens the receipt WE issue back. Two documents about one payment, and
     they are not interchangeable: his says the money left, ours says it
     arrived. */
  receiptHref?: (d: TallyDoc) => string;
  /* Which side of the book this pane's documents belong to, for the download.
     Named rather than a URL because the route is the same shape for all
     three and a pane should not be able to offer another pane's paperwork. */
  exportSide?: "deals" | "settlements" | "payments";
  progress?: Map<number, Progress>;
  /* Put the date in front of the label. A payment is labelled with its bank
     confirmation number — "TZ2J53AER" — which identifies it and says nothing
     about when it landed, so a list of them is unreadable and unsearchable.
     Settlements do not set this: their label already is the date. */
  dated?: boolean;
  showMoney?: boolean;
/* Passed in rather than closed over: this used to be defined inside the
     page component, which recreates the component type on every render and
     was the file's one standing lint error, four times over once the fourth
     column arrived. */
  writable: boolean;
}) {
  return (
  /* Full height with the disclosure pushed to the foot, so three panes side
     by side line up along the bottom whatever length their grey line runs
     to. Without it a pane whose meta wraps drags its own "4 documents" down
     and the row reads as three things of three different sizes. */
  <section className="flex h-full flex-col rounded-xl border border-slate-200 bg-white shadow-sm">
    <header className="flex items-start justify-between gap-3 px-4 pt-3">
      <div className="min-w-0">
        <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
          <span className="mr-1.5 text-slate-300">{step}</span>
          {title}
        </h2>
      </div>
      {/* No button when there is nobody to pay: the fourth column's action is
          "pay the person who is owed", and on a book with no partners owed
          anything there is no such person. */}
      {writable && href && action && (
        <Link
          href={href}
          className="shrink-0 rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-50"
        >
          {action}
        </Link>
      )}
    </header>

    <div className="px-4 pb-3 pt-2.5">
      <Figure value={value} noun={noun} />
      <div className="mt-1.5 text-xs tabular-nums text-slate-400">
        {meta.filter(Boolean).join(" · ")}
      </div>
    </div>

    {/* **The download sits on the row that counts the documents**, which is
        the only place on the pane already about them, and it is a text link
        the size of that count rather than a button. A pane's headline is one
        figure; a second control up beside "+ New deal" would compete with it
        for a job somebody does once a quarter. It appears only when there is
        something to download. */}
    {/* **The documents are simply here.** They sat behind a disclosure, on
        the reasoning that a pane must not grow with the paperwork. What that
        produced was a page which jumped: *"it raises and lowers, and it
        raises and lowers."* Opening a list is not a decision anybody wants to
        make on arrival, and the reason for hiding it is already solved by the
        scrolling box below — the pane is the same height whether the list
        holds three documents or thirty-three. */}
    <div className="mt-auto border-t border-slate-100">
      <div className="flex items-baseline justify-between gap-2 px-4 py-2">
        <span className="text-xs font-medium text-slate-500">
          {docs.length} document{docs.length === 1 ? "" : "s"}
        </span>
        {exportSide && docs.length > 0 && (
          <a
            href={`/api/consignment-export/${exportSide}`}
            className="shrink-0 text-xs font-medium text-slate-400 hover:text-sky-700 hover:underline"
            title={`Download every filed document on ${title.toLowerCase()} as a zip`}
          >
            Download all
          </a>
        )}
      </div>
      <ul className="max-h-64 divide-y divide-slate-100 overflow-y-auto border-t border-slate-100">
        {docs.length === 0 && <li className="px-4 py-4 text-center text-xs text-slate-400">Nothing yet.</li>}
        {docs.map((d) => {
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
          const text = dated && d.date ? `${fmtYmd(d.date)} · ${d.label}` : d.label;
          const label = to
            ? <Link href={to} className="font-medium text-sky-700 hover:underline">{text}</Link>
            : <span className="text-slate-700">{text}</span>;
          const p = progress?.get(Number(d.id));
          const done = p?.confirmed ?? 0;
          const all = p?.lines ?? 0;
          return (
            <li key={d.id} className="flex items-baseline justify-between gap-2 px-4 py-2">
              {/* **The label truncates and nothing else does.** The badge and
                  the figures used to sit inside this span, so a long
                  settlement period took the link and the count down with it
                  and the row ended in an ellipsis that hid what it was for.
                  Only the name is allowed to lose characters. */}
              <span className="min-w-0 flex-1 truncate text-xs">{label}</span>
              {/* Which models this document's lines have been said to be.
                  "0/24" is the true state of every settlement until somebody
                  sits down with the PDF. Grey while there is work left and
                  green when there is none: a partial count is a fact, not a
                  warning, and colouring it as one put an alarm beside every
                  document in the book. */}
              {linkHref && (
                <span
                  className={`shrink-0 text-[11px] tabular-nums ${
                    all > 0 && done === all ? "text-emerald-600" : "text-slate-400"
                  }`}
                >
                  {done}/{all}
                </span>
              )}
              {receiptHref && (
                <a
                  href={receiptHref(d)}
                  target="_blank"
                  rel="noreferrer"
                  className="shrink-0 text-[11px] font-medium text-sky-700 hover:underline"
                >
                  Receipt
                </a>
              )}
              <span className="shrink-0 text-xs tabular-nums text-slate-500">
                {unit && <b className="text-slate-900">{count(d.units)}</b>}
                {/* A document's pods sit beside its units, in the same grey
                    as everything else about the row. Shown only when there
                    are some, so a row of machines carries no nought about
                    capsules. */}
                {unit && d.pods > 0 && ` · ${count(d.pods)} pods`}
                {showMoney && <span className="ml-2 font-semibold text-slate-900">{money2(d.money)}</span>}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  </section>
);
}

export default async function ConsignmentHome({
  searchParams,
}: {
  searchParams: Promise<{ provider?: string }>;
}) {
  const me = await requireFinanceView();
  const writable = canWrite(me);
  const here = await currentWarehouse(me);
  const whView = await currentView(me);
  const scope = whView.all ? 0 : here.id;

  const seller = await consignmentSeller();
  /* **Partners only.** We are the house, not a provider: narrowing the tab to
     ourselves shows the tab, and our own partner page answered questions that
     are meaningless about us. `listProviders` still returns everyone — the
     ownership editor needs us in its list, since we own most deals. */
  const partners = (await listProviders()).filter((p) => !p.is_us);
  /* 0 is every provider, the same token the warehouse scope uses. */
  const chosenProvider = Number((await searchParams).provider) || 0;
  const t = seller ? await consignmentTally(scope, seller.id, chosenProvider) : null;
  /* **Narrowed, and every pane has to answer for it.** The first version of
     this control was removed because choosing a provider moved the deals and
     left the money and the sold figure exactly where they were: *"I selected a
     provider, everything stayed the same."*

     The cause is in the data and has not changed — a settlement never says
     whose goods sold and a wire never says whose goods it paid for. What has
     changed is that the screen no longer pretends otherwise. Deals narrow for
     real; the two panes that cannot narrow print **—** and say so, which is a
     screen that visibly responded rather than one that quietly did not. */
  const narrowed = t?.provider ?? null;
  /* How far through the linking each document is, so the tab says which
     paperwork still needs a person rather than only what it adds up to. Two
     queries for the whole book, not one per row. */
  const placedProgress = await linkProgress("placed", scope);
  const soldProgress = await linkProgress("sold", scope);
  /* Earned, paid and owed for every owner in the book. Derived from the pies on
     the deals and the settlement money traced back to them. */
  const book = seller ? await ledger(scope, seller.id) : null;
  /* **One provider's slice of all of it.** Weighted by what they own, so the
     card, the panes and the ledger all narrow to the same person rather than
     three of them narrowing and one quietly showing the whole book. */
  const mine =
    seller && chosenProvider ? await providerBook(scope, seller.id, chosenProvider) : null;
  /* What is still owed to everybody who is not us, and whoever is owed the
     most — so the fourth column's action button goes straight to the person
     the money is going to rather than to a list of people. */
  const owedRows = (book?.owners ?? []).filter((o) => !o.isUs && o.owed > 0.005);
  const owedOut = owedRows.reduce((a, o) => a + o.owed, 0);
  const owedTo = owedRows[0] ?? null;

  /* A tallied section: one figure is the headline, one grey line carries
     everything else about it, and the documents sit behind a disclosure that
     scrolls inside its own box rather than growing the page. */

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold">Consignment</h1>
          {/* The subtitle used to explain what a consignment book is. The
              table below says "Still out with VIPLiquidations" and the three
              panes are named; a paragraph repeating that is the copy the owner
              threw this page out for the second time. */}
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
            {/* **Where the two forms went.** Deposit accounts and providers were
                cards on this page, which made a dashboard half settings screen. */}
            <Link href="/admin/consignment/settings" className="font-semibold text-sky-700 hover:underline">
              Settings
            </Link>
          </p>
        </div>
        {/* **Whose goods.** A GET form, so the choice is in the URL and a
            narrowed view can be linked and reloaded. */}
        {partners.length > 0 && (
          <form className="flex items-end gap-2">
            <label className="flex flex-col gap-1">
              <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                Provider
              </span>
              <select name="provider" defaultValue={String(chosenProvider)} className={inputCls}>
                <option value="0">All providers</option>
                {partners.map((p) => (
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

      {!t ? (
        <Card title="No deals yet">
          <p className="text-sm text-slate-500">Place goods with a client and they appear here.</p>
        </Card>
      ) : (
        <>
          {/* ---- where the money stands ----
              **The figure that made no sense, and why it needed a strip.**
              Owner, 3 Sep 2026: *"It says their share of the book is $56,000
              but we earned $77,000. I don't understand what the hell."*

              Both were right and the screen never said which was which. The
              cash figure is money VIP wired. The earned figure is half of only
              the settlement lines somebody has linked to a model — not what we
              earned, but what the paperwork can prove we earned. On his book
              that was 86% of it, so the derived figure sat $20,672 under the
              bank and looked like an error.

              **A derived figure never appears beside real cash without the gap
              that explains the difference.** The untraced row is a to-do list:
              link the open lines and it shrinks. Read top to bottom it is one
              sentence — they sold this, we can account for this much of it,
              their half is this, ours is this, this much arrived. */}
          {book && (
            <section className="rounded-xl border border-slate-200 bg-white shadow-sm">
              <header className="border-b border-slate-100 px-4 py-2.5">
                <h2 className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  Where the money stands
                </h2>
              </header>
              <dl className="divide-y divide-slate-100">
                {[
                  {
                    label: "They report selling",
                    sub: "gross on their settlements",
                    value: t.gross,
                  },
                  t.refunds > 0 && {
                    label: "Refunds they took back",
                    sub: "off the top, before any split",
                    value: -t.refunds,
                  },
                  {
                    label: "Traced to one of our deals",
                    sub: "through a confirmed model link",
                    value: book.attributedGross,
                  },
                  book.unattributedGross > 0 && {
                    label: "Traced to nothing yet",
                    sub: `${count(book.unattributedQty)} sold, no deal supplied that model`,
                    value: book.unattributedGross,
                    open: true,
                  },
                  {
                    label: `${t.seller?.name ?? "The seller"}'s cut`,
                    sub: "of the traced part, per each deal's terms",
                    value: book.sellerShare,
                  },
                  {
                    label: "Our side of the traced part",
                    sub: "split between whoever owns those deals",
                    value: book.owners.reduce((a, o) => a + o.earned, 0),
                  },
                  {
                    label: "Cash that has arrived",
                    sub: `${t.payments.length} payment${t.payments.length === 1 ? "" : "s"}, against the bank`,
                    value: t.paid,
                    lead: true,
                  },
                ]
                  .filter((r): r is Exclude<typeof r, false | undefined> => Boolean(r))
                  .map((r) => (
                    <div
                      key={r.label}
                      className={`flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-4 py-2.5 ${
                        r.open ? "bg-amber-50/60" : ""
                      }`}
                    >
                      <dt className="text-sm text-slate-700">
                        <span className="font-medium">{r.label}</span>
                        <span className="ml-2 text-[11px] text-slate-400">{r.sub}</span>
                      </dt>
                      <dd
                        className={`tabular-nums font-bold text-slate-900 ${
                          r.lead ? "text-[1.75rem] leading-none" : "text-base"
                        }`}
                      >
                        {money(r.value)}
                      </dd>
                    </div>
                  ))}
              </dl>
              {/* The one line that answers the question directly, rather than
                  leaving the reader to subtract two rows themselves. */}
              {book.unattributedGross > 0 && (
                <p className="border-t border-slate-100 px-4 py-2 text-[11px] text-slate-500">
                  The bank is ahead of the arithmetic because{" "}
                  {money(book.unattributedGross)} of what they sold is not linked to a deal
                  yet.{" "}
                  {t.sold.openLines > 0 && (
                    <>
                      {count(t.sold.openLines)} settlement line
                      {t.sold.openLines === 1 ? "" : "s"} still need a model.
                    </>
                  )}
                </p>
              )}
            </section>
          )}

          {/* ---- the numbers this tab exists for ----
              **A card, and each row is a sentence.** This started as one big
              figure over a run-on grey line, and was then turned into a bare
              three-column table, which was worse: *"the numbers are just
              disconnected... it looks like a bunch of numbers on a spreadsheet,
              I don't know which is what."*

              Both versions made the reader assemble the meaning. A row now
              carries it: **Units — 3,827 placed less 2,456 sold — 1,371.** The
              words are the join, the answer sits at the end where the eye lands,
              and the box around it says the whole thing is one statement rather
              than six figures that happen to be near each other. Pods are the
              same sentence underneath, at half the weight. */}
          <section className="rounded-xl border border-slate-200 bg-white shadow-sm">
            <header className="border-b border-slate-100 px-4 py-2.5">
              <h2 className="flex flex-wrap items-baseline gap-x-2 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                <span>Still out with {t.seller?.name}</span>
                {narrowed && (
                  <>
                    <span className="text-slate-300">/</span>
                    <span className="text-slate-700">{narrowed.name}</span>
                  </>
                )}
              </h2>
              {/* **Why the narrowed total does not match the unnarrowed one.**
                  Sold counts only what traced back to a deal, so a settlement
                  line whose model was never placed belongs to nobody and shows
                  up as a shortfall against the book. Saying the figure out loud
                  turns that gap from a discrepancy into a job: link the lines. */}
              {narrowed && mine && (
                <p className="mt-1 text-[11px] text-slate-400">
                  Their share of {count(mine.deals)} deal{mine.deals === 1 ? "" : "s"}.
                  {book && book.unattributedQty > 0
                    ? ` ${count(book.unattributedQty)} sold across the book traced to no deal.`
                    : ""}{" "}
                  <Link
                    href={`/admin/consignment/providers/${narrowed.id}`}
                    className="font-medium text-sky-700 hover:underline"
                  >
                    Their page
                  </Link>
                </p>
              )}
            </header>
            <dl className="divide-y divide-slate-100">
              {[
                {
                  noun: "Units",
                  placed: mine ? mine.placedUnits : t.placed.units,
                  sold: mine ? mine.soldUnits : t.sold.units,
                  /* Not clamped at zero. A provider whose goods sold faster than
                     the linking recorded them reads as negative, which is a
                     figure somebody can chase. */
                  left: mine ? mine.placedUnits - mine.soldUnits : t.stillOut,
                  lead: true,
                },
                {
                  noun: "Pods",
                  placed: mine ? mine.placedPods : t.placed.pods,
                  sold: mine ? mine.soldPods : t.sold.pods,
                  left: mine ? mine.placedPods - mine.soldPods : t.podsStillOut,
                  lead: false,
                },
              ].map((r) => (
                <div
                  key={r.noun}
                  className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-4 py-3"
                >
                  <dt className="flex flex-wrap items-baseline gap-x-2 text-sm text-slate-500">
                    <span className="w-11 font-medium text-slate-700">{r.noun}</span>
                    <span className="tabular-nums">
                      <b className="font-semibold text-slate-700">{count(r.placed)}</b> placed
                    </span>
                    <span className="text-slate-400">less</span>
                    <span className="tabular-nums">
                      <b className="font-semibold text-slate-700">
                        {r.sold === null ? "—" : count(r.sold)}
                      </b>{" "}
                      sold
                    </span>
                  </dt>
                  <dd
                    className={`tabular-nums font-bold text-slate-900 ${
                      r.lead ? "text-[2rem] leading-none" : "text-xl"
                    }`}
                  >
                    {r.left === null ? "—" : count(r.left)}
                  </dd>
                </div>
              ))}
            </dl>
          </section>

          {/* ---- deals and settlements reconcile to each other; payments stand alone ---- */}
          {/* **Three panes across, in the order the work happens**: what we
              placed, what they sold, what they paid. Deals and settlements used
              to share a column because they reconcile against each other and
              each was tall enough to need the room. Four lines each, they do
              not, and stacking them left Payments alone beside half a page of
              nothing. */}
          {/* **Four columns, in the order the money moves.** Owner, 3 Sep
              2026: *"There will be units sent received by VIP which is the
              deals, then units sold by VIP settlements, then payments which is
              money that has been sent to us, then outgoing payments of people
              that we wired that are part of deals."*

              Three of them only ever answered what the counterparty owed us.
              The fourth is what we owe, and without it the page could not
              close the loop it exists to close. */}
          <div className="grid gap-4 lg:grid-cols-2 xl:grid-cols-4">
              <Section
                writable={writable}
                step={1} title="Deals"
                value={count(mine ? mine.placedUnits : t.placed.units)} noun="units placed"
                meta={[
                  (mine ? mine.placedPods : t.placed.pods) > 0 &&
                    `${count(mine ? mine.placedPods : t.placed.pods)} pods`,
                  t.baseCost > 0 && `${money(t.baseCost)} cost`,
                  t.placed.openLines > 0 && `${count(t.placed.openQty)} unlinked`,
                ]}
                docs={t.deals} unit="units" href="/admin/consignment/placements/new" action="+ New deal"
                recordHref={(d) => `/admin/consignment/placements/${d.id}`}
                linkHref={(d) => `/admin/consignment/link/placed/${d.id}`}
                exportSide="deals"
                progress={placedProgress}
              />
              <Section
                writable={writable}
                step={2} title="Settlements"
                value={
                  mine ? count(mine.soldUnits) : t.sold.units === null ? "—" : count(t.sold.units)
                }
                noun="units sold"
                meta={[
                  (mine ? mine.soldPods : t.sold.pods ?? 0) > 0 &&
                    `${count(mine ? mine.soldPods : t.sold.pods ?? 0)} pods`,
                  `${money(mine ? mine.attributedGross : t.gross)} gross`,
                  /* **Refunds and unlinked lines are the book's, not theirs.**
                     A refund names no deal and an unlinked line names no model,
                     so neither can be split by ownership. Printing the whole
                     book's figures beside a narrowed gross would put somebody
                     else's money under this person's name — the same lie the
                     old selector told, in smaller type. */
                  !mine && t.refunds > 0 && `${money(t.refunds)} refunds`,
                  !mine && t.sold.openLines > 0 && `${count(t.sold.openQty)} unlinked`,
                ]}
                docs={t.settlements} unit="sold" href="/admin/consignment/reports/new" action="+ Upload"
                recordHref={(d) => `/admin/consignment/reports/${d.id}`}
                linkHref={(d) => `/admin/consignment/link/sold/${d.id}`}
                exportSide="settlements"
                progress={soldProgress}
              />

            <Section
                writable={writable}
              step={3} title="Payments"
              /* **Narrowed, this pane changes what it is measuring.** Unnarrowed
                 it is money in from the seller. Narrowed it is money out to that
                 provider, because "what has VIP paid us for their goods" has no
                 answer — a wire names no deal — while "what have we paid them"
                 has an exact one. The noun says which. */
              value={money(mine ? mine.paid : t.paid)}
              noun={mine ? "paid to them" : "received"}
              meta={[
                mine
                  ? `${money(mine.earned)} earned${mine.owed > 0 ? ` · ${money(mine.owed)} owed` : ""}`
                  : `${t.payments.length} payment${t.payments.length === 1 ? "" : "s"}`,
              ]}
              docs={t.payments} href="/admin/consignment/wires/new" action="+ Record" dated
              /* The row opens the payment. It used to open the file they sent,
                 which was the only document a payment had; it now has two and a
                 method and an account to record, so the record is the
                 destination and the proof is a link on it. */
              recordHref={(d) => `/admin/consignment/wires/${d.id}`}
              receiptHref={(d) => `/api/consignment-receipt/${d.id}`}
              exportSide="payments"
            />

            <Section
                writable={writable}
              step={4} title="Paid out"
              value={money(t.paidOut)} noun="wired to partners"
              meta={[
                `${t.outgoing.length} payment${t.outgoing.length === 1 ? "" : "s"}`,
                /* What is still owed across everybody who is not us. The
                   number this column exists to make shrink. */
                book && owedOut > 0 ? `${money(owedOut)} still owed` : false,
              ]}
              docs={t.outgoing} dated
              href={owedTo ? `/admin/consignment/providers/${owedTo.providerId}` : undefined}
              action={owedTo ? `Pay ${owedTo.name}` : undefined}
              recordHref={(d) => `/admin/consignment/providers/${d.id}`}
              exportSide="payments"
            />
          </div>

          {/* **The owners table that used to sit here is gone.** Owner, 3 Sep
              2026: *"Delete the owners thing on the bottom of the page. I wanna
              keep it as simple as possible."* It answered "who do we owe",
              which the fourth column now answers where somebody is already
              looking, and each partner's own page answers in full. The bottom
              of a page is where a figure goes to be missed. */}
        </>
      )}

    </div>
  );
}

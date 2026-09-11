import Link from "next/link";
import { canWrite, requireFinanceView } from "@/lib/auth";
import { currentWarehouse, currentView } from "@/lib/warehouse";
import { count, fmtYmd, money, money2 } from "@/lib/format";
import { Card, headControl } from "@/components/ui";
import { PageHead } from "@/components/PageHead";
import { jumpCls } from "../nav-chip";
import {
  consignmentSeller,
  consignmentTally,
  listProviders,
  type TallyDoc,
} from "@/lib/consignment";
import { linkProgress, type Progress } from "@/lib/consignment-skus";
import { dealBook, ledger, providerBook } from "@/lib/consignment-owners";
import { Donut, type Slice } from "@/components/Donut";
import { partyColour, partyColourMap } from "@/lib/party-colors";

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
  step, title, value, noun, meta, docs, unit, href, action, pie, pieCaption,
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
  /** Whose this column's contents are. Drawn under the figure. */
  pie?: Slice[];
  pieCaption?: string;
}) {
  return (
  /* Full height with the disclosure pushed to the foot, so three panes side
     by side line up along the bottom whatever length their grey line runs
     to. Without it a pane whose meta wraps drags its own "4 documents" down
     and the row reads as three things of three different sizes. */
  <section className="pane flex h-full flex-col">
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
          className="press shrink-0 rounded-lg border border-pane-edge bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-600 hover:border-slate-300 hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-600"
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
      {/* **Whose it is, under how much it is.** The figure answers one question
          and the pie answers the other; a book with one deal draws a single
          whole ring, which is the honest picture of a book with one deal. */}
      {pie && pie.length > 0 && (
        <div className="mt-3 border-t border-slate-100 pt-3">
          {/* Small and stacked: a quarter-width column has no room for a ring
              and a legend side by side, and the names truncated to nothing. */}
          <Donut slices={pie} size={92} thickness={18} caption={pieCaption} stack />
        </div>
      )}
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
  const colours = partyColourMap(await listProviders());

  const seller = await consignmentSeller();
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
  /* **Whose is what, per column.** Owner, 3 Sep 2026: *"Maybe you can make a
     pie chart under each column that shows what each thing is attributed to —
     what percent of the invoices belong to which deals, same with the
     settlements, and for the money we send out, who we sent it to."*

     Money in gets none: it all arrives from one seller, so a pie of it would be
     one ring saying 100%, which is decoration rather than an answer. */
  const deals = seller ? await dealBook(scope, seller.id) : [];
  const sentPie: Slice[] = deals
    .map((d) => ({
      /* Namespaced so a deal's colour is a deal's colour and a party's is a
         party's: ids collide across the two, and the same number landing on
         the same hue in two different kinds of chart is the confusion this
         whole change exists to remove. */
      key: `deal-${d.placementId}`,
      label: d.label,
      value: d.placedUnits + d.placedPods,
      href: `/admin/consignment/deals/${d.placementId}`,
    }))
    .filter((x) => x.value > 0);
  const soldPie: Slice[] = deals
    .map((d) => ({
      key: `deal-${d.placementId}`,
      label: d.label,
      value: d.gross,
      href: `/admin/consignment/deals/${d.placementId}`,
    }))
    .filter((x) => x.value > 0);
  /* Grouped by party id rather than by the printed name. v96: the name was the
     hash input here and the id was the hash input everywhere else, so one
     company was one colour on this page and another colour on the next. */
  const paidOutPie: Slice[] = [
    ...(t?.outgoing ?? []).reduce<Map<string, { label: string; value: number; id: number | null }>>(
      (acc, w) => {
        const id = w.providerId ?? null;
        const k = id === null ? `name-${w.label}` : `id-${id}`;
        const at = acc.get(k) ?? { label: w.label, value: 0, id };
        at.value += w.money;
        acc.set(k, at);
        return acc;
      },
      new Map()
    ).values(),
  ].map((x) => ({
    key: x.id === null ? `party-name-${x.label}` : `party-${x.id}`,
    label: x.label,
    value: x.value,
    color: x.id === null ? undefined : (colours.get(x.id) ?? partyColour(x.id)),
  }));

  /* Never us and never the seller: we cannot owe ourselves, and the seller's
     share never travels. */
  const owedRows = (book?.owners ?? []).filter(
    (o) => !o.isUs && !o.isSeller && o.owed > 0.005
  );
  const owedOut = owedRows.reduce((a, o) => a + o.owed, 0);
  const owedTo = owedRows[0] ?? null;

  /* A tallied section: one figure is the headline, one grey line carries
     everything else about it, and the documents sit behind a disclosure that
     scrolls inside its own box rather than growing the page. */

  return (
    <div className="flex flex-col gap-4">
      {/* **The same header component as every other page in the section.** This
          was a hand-built copy of `PageHead` — the same back button, the same
          truncating h1, the same grey line — and it had already drifted: the
          meta sat at `mt-0.5` here and `mt-1` next door, and the action column
          used `items-end` where the shared one uses `items-center`, so the
          People button hung a few pixels below the one across from it. Owner,
          10 Sep 2026: *"I want things to look fucking normal."* Two headers
          that are nearly the same is what stops a section reading as one piece
          of software.

          **People stays a main button.** Owner, 3 Sep 2026: *"The deals and the
          people buttons are main buttons — they do not belong next to the model
          list in settings."* Right: the model list is machinery, and Deals and
          People are the two questions this whole section exists to answer. The
          back button is Deals, so People is the header's action, and the
          machinery is the chip row underneath.

          **The provider selector is gone with them.** *"There is no point in
          that, because the page will always stay the same. You can look at
          deals and people to filter down which parts of the settlements and
          payments belong to different deals and people."* A dropdown that
          reorders one page is a worse version of a page per party, and both of
          those now exist. */}
      <PageHead
        back={{ href: "/admin/consignment", label: "Deals" }}
        title="Records"
        meta="Everything the deals are built from, and where new paperwork goes in."
        action={
          <Link
            href="/admin/consignment/people"
            className={`press inline-flex ${headControl} items-center rounded-lg bg-ink px-4 text-sm font-semibold text-white hover:bg-slate-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-600`}
          >
            People
          </Link>
        }
      />

      {/* The machinery, small and out of the way — but still a target. The same
          chips as the row on the deals page, so the two navigations that do the
          same job are the same object. */}
      <nav aria-label="Elsewhere in consignment" className="-mt-1 flex flex-wrap items-center gap-2">
        <Link href="/admin/consignment/by-sku" className={`${jumpCls} text-slate-600`}>By model</Link>
        <Link href="/admin/consignment/skus" className={`${jumpCls} text-slate-600`}>Model list</Link>
        <Link href="/admin/consignment/settings" className={`${jumpCls} text-slate-600`}>Settings</Link>
      </nav>

      {!t ? (
        <Card title="No deals yet">
          <p className="text-sm text-slate-500">Place goods with a client and they appear here.</p>
        </Card>
      ) : (
        <>
          {/* ---- how much of what we sent has sold ----
              **Three attempts, and the first two made the reader do the work.**
              A run-on grey line, then a bare three-column table, then a sentence
              per row: *"Units — 3,827 placed less 2,456 sold — 1,371."* Owner,
              3 Sep 2026: *"I don't know what the fuck that means. It looks like
              shit."*

              He is right, and the reason is that "placed less sold" is an
              equation, not an answer. **The question is how far through the
              stock is**, and a bar answers that before any number is read: what
              has gone, what is still sitting there. The figures sit under it for
              anybody who wants them. */}
          <section className="pane">
            <header className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 border-b border-slate-100 px-4 py-2.5">
              <h2 className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                With {t.seller?.name}
                {narrowed && <span className="ml-2 text-slate-700">{narrowed.name}</span>}
              </h2>
              {book && book.unattributedQty > 0 && (
                <span className="text-[11px] text-slate-400">
                  {count(book.unattributedQty)} sold traced to no deal
                </span>
              )}
            </header>
            <div className="flex flex-col gap-4 px-4 py-4">
              {[
                {
                  /* Not "Machines" any more: the book carries shoes now, and
                     will carry whatever comes next. */
                  noun: "Items",
                  placed: mine ? mine.placedUnits : t.placed.units,
                  sold: mine ? mine.soldUnits ?? 0 : t.sold.units ?? 0,
                  lead: true,
                },
                {
                  /* Same size as the row above it. A half-height bar and a
                     smaller number said pods matter less, which is a judgement
                     the screen has no business making. */
                  noun: "Pods",
                  placed: mine ? mine.placedPods : t.placed.pods,
                  sold: mine ? mine.soldPods ?? 0 : t.sold.pods ?? 0,
                  lead: true,
                },
              ]
                .filter((r) => r.placed > 0 || r.sold > 0)
                .map((r) => {
                  const left = Math.max(0, r.placed - r.sold);
                  const pct = r.placed > 0 ? Math.min(100, (r.sold / r.placed) * 100) : 0;
                  return (
                    <div key={r.noun}>
                      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                        <span className="text-sm font-medium text-slate-700">
                          {r.noun}
                        </span>
                        <span className="text-xs tabular-nums text-slate-500">
                          <b className="text-slate-800">{count(r.sold)}</b> of {count(r.placed)} sold
                        </span>
                        <span
                          className="ml-auto text-[1.75rem] font-bold leading-none tabular-nums text-slate-900"
                        >
                          {count(left)}
                          <span className="ml-1.5 text-[11px] font-medium uppercase tracking-wide text-slate-400">
                            still there
                          </span>
                        </span>
                      </div>
                      {/* The bar carries the reading; the numbers confirm it. */}
                      <div className="mt-1.5 h-2.5 overflow-hidden rounded-full bg-app ring-1 ring-inset ring-pane-edge">
                        <div
                          className="h-full rounded-full bg-ink transition-[width] duration-500 ease-out motion-reduce:transition-none"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
            </div>
          </section>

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
                step={1} title="Invoices"
                value={count(mine ? mine.placedUnits : t.placed.units)} noun="units placed"
                meta={[
                  (mine ? mine.placedPods : t.placed.pods) > 0 &&
                    `${count(mine ? mine.placedPods : t.placed.pods)} pods`,
                  t.baseCost > 0 && `${money(t.baseCost)} base price`,
                  t.placed.openLines > 0 && `${count(t.placed.openQty)} unlinked`,
                ]}
                /* **No price against each row.** Owner, 4 Sep 2026: *"There's
                   no need for the price — these are invoices, that column is
                   basically just for units."* The base price that does matter
                   is the book's total, and it is on the grey line above. */
                docs={t.deals} unit="units" showMoney={false}
                href="/admin/consignment/placements/new" action="+ New invoice"
                recordHref={(d) => `/admin/consignment/placements/${d.id}`}
                linkHref={(d) => `/admin/consignment/link/placed/${d.id}`}
                exportSide="deals"
                progress={placedProgress}
                pie={sentPie}
                pieCaption="of what we sent, by deal"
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
                pie={soldPie}
                pieCaption="of what sold, by deal"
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
              pie={paidOutPie}
              pieCaption="of what we sent out, by who got it"
              href={writable ? `/admin/consignment/pay${owedTo ? `?to=${owedTo.providerId}` : ""}` : undefined}
              action={writable ? (owedTo ? `Pay ${owedTo.name}` : "+ Record") : undefined}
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

import Link from "next/link";
import { notFound } from "next/navigation";
import { canWrite, requireFinanceView } from "@/lib/auth";
import { currentWarehouse, currentView } from "@/lib/warehouse";
import { headControl, inputCls } from "@/components/ui";
import { PageHead } from "@/components/PageHead";
import { SubmitButton } from "@/components/SubmitButton";
import { Donut, type Slice } from "@/components/Donut";
import { type ViewerFile } from "@/components/DocumentViewer";
import { goodsCount, money } from "@/lib/format";
import { db } from "@/lib/db";
import { consignmentSeller, DOC_LABEL, dealDocs, filesFor, listProviders } from "@/lib/consignment";
import { dealBook, dealBySku, dealSteps, ownersFor } from "@/lib/consignment-owners";
import { OwnersEditor } from "../../placements/[id]/OwnersEditor";
import { DealPaperwork } from "./DealPaperwork";
import { DealModels } from "./DealModels";
import { assignInvoiceAction, updateDealAction } from "../../actions";
import { partyColour, partyColourMap } from "@/lib/party-colors";

export const dynamic = "force-dynamic";

const count = (n: number) => n.toLocaleString("en-US");

/**
 * One deal, whole, on one page.
 *
 * **Everything is here because a deal is one thing.** Owner, 4 Sep 2026: *"It's
 * extremely complex for no reason. Why are there so many moving parts? A deal is
 * a deal — you open the deal page and everything should be there. So many pages
 * within pages, so many text boxes, so much floating text."*
 *
 * So the paperwork sits on the right where it can be read, the money is one
 * column of rows from what sold down to what each party got, and the shares are
 * edited in place. The invoices are listed here with their freight rather than
 * behind a link to another screen.
 *
 * **Nothing explains itself in a paragraph.** A row that needs a sentence under
 * it is a row that is named wrongly, and the previous version of this page had
 * five such sentences.
 */
export default async function DealPage({ params }: { params: Promise<{ id: string }> }) {
  const me = await requireFinanceView();
  const writable = canWrite(me);
  const { id: rawId } = await params;
  const id = Number(rawId);
  if (!id) notFound();

  const here = await currentWarehouse(me);
  const whView = await currentView(me);
  const scope = whView.all ? 0 : here.id;

  const conn = await db();

  const deal = await conn.get<{ id: number; name: string; note: string | null; size: number | null }>(
    `SELECT id, name, note, size FROM consignment_deals
      WHERE id = ? AND warehouse_id = COALESCE(NULLIF(?,0), warehouse_id)`,
    [id, scope]
  );
  if (!deal) notFound();

  const seller = await consignmentSeller();
  const row = seller ? (await dealBook(scope, seller.id)).find((d) => d.placementId === id) ?? null : null;
  /* **No line items on the deal page.** Owner, 6 Sep 2026: *"There's a massive
     box at the bottom of the page that says invoices and it has a bunch of line
     items... it's displayed in the PDF. That entire box that displays the line
     items and lets the user fuck up everything is just dumb. Take it out."*

     He is right and it is the same mistake as the people page: a deal is read to
     see how the money divides, and a hundred editable rows underneath is both
     noise and a way to break the figures above them. The lines belong on the
     document they came from. */

  /* **The chart the deal is read for.** Provided against sold, model by model,
     from the same attribution every other figure here uses — so a bar and the
     Sold figure above it cannot disagree. */
  const byModel = await dealBySku(id, scope, seller?.id ?? null);

  const owners = await ownersFor(id);
  const providers = await listProviders();
  const colours = partyColourMap(providers);

  /* Every document of every invoice in this deal, in one viewer. The paperwork
     is why somebody opens a deal as often as the money is. */
  const docs: ViewerFile[] = [];
  for (const i of row?.invoices ?? []) {
    for (const f of await filesFor("placement", i.id)) {
      docs.push({
        id: f.id,
        label: `${i.label} · ${DOC_LABEL[f.doc_type as keyof typeof DOC_LABEL] ?? f.doc_type}`,
        href: `/api/consignment-files/${f.id}`,
        group: "Manifests and invoices",
      });
    }
  }
  /* v90 — and the deal's own paper, which hangs off no invoice: what we paid
     for the goods and what we paid to move them. It reads in the same viewer
     because somebody opening a deal for the paperwork wants all of it. */
  /* **Named so two of them can be told apart.** A deal with two shipments filed
     four papers into this group and every one read "Freight invoice" or "Bill
     of lading" with nothing saying which shipment it belonged to, which is
     exactly the case the several-papers-per-cost work exists to serve. The
     filename is what the person who uploaded it chose, so it is the thing they
     will recognise. */
  for (const f of await filesFor("deal", id)) {
    const kind = DOC_LABEL[f.doc_type as keyof typeof DOC_LABEL] ?? f.doc_type;
    docs.push({
      id: f.id,
      label: f.filename ? `${kind} · ${f.filename}` : kind,
      href: `/api/consignment-files/${f.id}`,
      group: "What the deal cost",
    });
  }
  const paperwork = await dealDocs(id);

  /* **Only invoices that belong to no deal.** It used to offer every invoice in
     the book, so the PSUDO deal proposed adding VIP ORDER #11 — which is part of
     the coffee deal and has no business here. Owner, 4 Sep 2026: *"What's the
     point of that? We already have the PSUDO invoice selected."* An invoice
     already in a deal is moved from that deal, not poached from this one. */
  const free = await conn.all<{ id: number; label: string; placedOn: string }>(
    `SELECT p.id, COALESCE(p.order_number, 'Invoice ' || p.id) AS label,
            p.placed_on AS "placedOn"
       FROM consignment_placements p
      WHERE p.warehouse_id = COALESCE(NULLIF(?,0), p.warehouse_id)
        AND p.deal_id IS NULL
      ORDER BY p.placed_on DESC, p.id DESC`,
    [scope]
  );

  const slices = (row?.slices ?? []).filter((s) => s.pct > 0);
  const pie: Slice[] = slices.map((s) => ({
    key: `party-${s.providerId}`,
    label: s.name,
    value: s.pct,
    color: colours.get(s.providerId) ?? partyColour(s.providerId),
    href: "/admin/consignment/people",
  }));

  /* **How big the deal is, from its own purchase invoices.**
     Owner, 10 Sep 2026: *"How can we display the unit total of the deal?"*

     It goes at the top of the sent-and-sold block, because that block already
     answers "how much stuff" and this makes it read as a funnel: what the deal
     covers, what has gone out, what has come back as money. Nothing new on the
     page, one line above two that were already there.

     Derived from the purchase invoices filed against the deal, so it follows
     the paperwork the way every other figure here does. A deal with no purchase
     invoice shows no line rather than a zero, because zero would be a claim and
     the truth is that nobody has said yet. */
  const dealUnits = paperwork
    .filter((d) => d.doc_type === "purchase_invoice")
    .reduce((a, d) => a + (d.qty ?? 0), 0);

  const sent = goodsCount(row?.placedUnits ?? 0, row?.placedPods ?? 0, "sent");
  const sold = goodsCount(row?.soldUnits ?? 0, row?.soldPods ?? 0, "sold");

  /* Each step from what sold down to what was shared out, and only the steps
     that actually happened. A zero row is a question nobody asked. */
  /* **The column is not assembled here any more.** Three screens were each
     doing this arithmetic and each drifting from it in its own way; `dealSteps`
     is the one place that says what comes off a sale, and the smoke check
     asserts its total against what the parties are shown. */
  const { steps, total: sharedOutTotal } = dealSteps({
    gross: row?.gross ?? 0,
    refunds: row?.refunds ?? 0,
    platformFee: row?.platformFee ?? 0,
    pool: row?.pool ?? 0,
    recoveredCost: row?.recoveredCost ?? 0,
  });
  const sharedOut = sharedOutTotal;

  /* Two things pull a payout away from the stakes on the pie, and which one it
     is depends on the deal rather than on the party. Cost recovery returns what
     somebody paid for the goods before anything divides; a settlement that
     prices itself can hand back less than the split says. Where neither
     applies, the page says nothing. */
  const soldSeller = (row?.earned ?? []).find(
    (e) => slices.find((sl) => sl.providerId === e.providerId)?.isSeller
  );
  const sellerStake = slices.find((sl) => sl.isSeller)?.pct ?? 0;
  const sellerOver =
    soldSeller && sharedOut > 0.005
      ? (soldSeller.amount / sharedOut) * 100 - sellerStake > 0.5
      : false;
  const driftCause =
    (row?.recoveredCost ?? 0) > 0.005
      ? `${money(row!.recoveredCost)} of base cost came back to whoever paid for the goods before anything was divided.`
      : sellerOver
        ? "The settlements that price themselves take a fee per item out of the other side."
        : null;

  return (
    <div className="flex flex-col gap-4">
      <PageHead
        back={{ href: "/admin/consignment/deals", label: "Deals" }}
        title={deal.name}
        /* **Editing a deal is one form, and it is the same shape as making
           one.** Owner, 10 Sep 2026: *"We have to streamline what the process
           is for adding deals, and exactly what the process for editing it."*
           It was a Rename box next to a cost override, with which invoices the
           deal covers and what shipping cost living in a panel on the far side
           of the page. A deal is its name, what it cost, and what is in it, so
           that is what this asks. */
        action={writable && (
          <details className="relative">
            {/* The same height as the back button across the row from it. A
                summary at eleven pixels beside a full-size button was the same
                mismatch as the one on the deals page. */}
            <summary className={`press flex ${headControl} cursor-pointer list-none items-center rounded-lg border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-700 shadow-sm hover:border-slate-400 hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-600`}>
              Edit deal
            </summary>
            {/* **It floats from `sm:` up and stays in flow on a phone.** Open
                on a laptop it used to push the title, the money and the whole
                page down by the height of a form, which reads as the page
                breaking rather than as a drawer opening. A phone keeps the old
                behaviour on purpose: 26rem anchored to the right edge of a
                100px summary starts off the left of a 375px screen. */}
            <div className="pane mt-2 flex w-full flex-col gap-3 p-3 sm:absolute sm:right-0 sm:z-20 sm:w-[26rem]">
              <form action={updateDealAction} className="grid gap-2 sm:grid-cols-2">
                <input type="hidden" name="deal_id" value={deal.id} />
                <input type="hidden" name="note" value={deal.note ?? ""} />
                <label className="flex flex-col gap-1 sm:col-span-2">
                  <span className="text-[11px] font-medium text-slate-500">Name</span>
                  <input name="name" defaultValue={deal.name} required className={inputCls} />
                </label>
                {/* The two figures that make the deal size. Stated, because he
                    knows them the day it is agreed and the paper comes later. */}
                <label className="flex flex-col gap-1">
                  <span className="text-[11px] font-medium text-slate-500">Product cost</span>
                  <input
                    name="product_cost" type="number" min="0" step="0.01" inputMode="decimal"
                    defaultValue={row?.productCost ?? ""}
                    className={`${inputCls} tabular-nums`}
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-[11px] font-medium text-slate-500">Shipping cost</span>
                  <input
                    name="shipping_cost" type="number" min="0" step="0.01" inputMode="decimal"
                    defaultValue={row?.shippingCost ?? ""}
                    className={`${inputCls} tabular-nums`}
                  />
                </label>
                <div className="sm:col-span-2">
                  <SubmitButton pendingLabel="Saving…">Save</SubmitButton>
                </div>
              </form>

              {/* **Which invoices the deal covers.** This was a panel in the
                  document viewer with a freight box and a Save on every row:
                  *"the invoices button, I don't know what the fuck that does."*
                  It is deal membership, so it belongs with editing the deal, and
                  it is a list and one control rather than a form per row. */}
              <div className="border-t border-slate-100 pt-3">
                <h2 className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  Invoices in this deal
                </h2>
                {(row?.invoices.length ?? 0) === 0 ? (
                  <p className="text-xs text-slate-500">None yet.</p>
                ) : (
                  <ul className="divide-y divide-slate-100">
                    {row!.invoices.map((i) => (
                      <li key={i.id} className="flex items-center gap-2 py-1.5 text-xs">
                        <Link
                          href={`/admin/consignment/placements/${i.id}`}
                          className="min-w-0 flex-1 truncate font-medium text-sky-700 hover:underline"
                        >
                          {i.label}
                        </Link>
                        <span className="shrink-0 text-[11px] tabular-nums text-slate-400">
                          {i.placedOn}
                        </span>
                        <form action={assignInvoiceAction} className="shrink-0">
                          <input type="hidden" name="placement_id" value={i.id} />
                          <input type="hidden" name="deal_id" value="" />
                          <button
                            type="submit"
                            className="press rounded-lg border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-500 hover:border-rose-300 hover:bg-rose-50 hover:text-rose-600"
                          >
                            Take out
                          </button>
                        </form>
                      </li>
                    ))}
                  </ul>
                )}
                {free.length > 0 && (
                  <form
                    action={assignInvoiceAction}
                    className="mt-2 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-2"
                  >
                    <input type="hidden" name="deal_id" value={deal.id} />
                    <select name="placement_id" className={`${inputCls} min-w-0 flex-1 py-1 text-xs`}>
                      {free.map((f) => (
                        <option key={f.id} value={f.id}>{f.label} · {f.placedOn}</option>
                      ))}
                    </select>
                    <SubmitButton pendingLabel="…">Add invoice</SubmitButton>
                  </form>
                )}
              </div>
            </div>
          </details>
        )}
      />

      <div className="grid gap-4 lg:grid-cols-2">
        {/* ---- the money, top to bottom ---- */}
        <div className="flex flex-col gap-4">
          {/* **The two panes a deal is opened for are navy.** Owner, 10 Sep
              2026: *"I want all the deal panes to be coloured the same dark
              blue as the dashboard graph."* Both of these were white cards on a
              blue ground, which made the money — the one figure the page exists
              to produce — weigh exactly the same as the file picker beside it.

              The paperwork and the model chart stay light on purpose. If every
              pane is navy nothing is lifted, and what he was pointing at is the
              money. Dark here, light there, is the contrast doing its job.

              **Every text class inside a navy pane is set deliberately.**
              Nothing here may inherit a slate-600/700/900 from the light
              system: dark on dark is invisible and the figure is the point. */}
          <section className="pane-ink">
            <div className="flex flex-wrap items-end justify-between gap-4 px-4 pt-4">
              <div>
                <div className="text-[2rem] font-bold leading-none tabular-nums text-white">
                  {money(sharedOut)}
                </div>
                {/* *"I don't know what the shared out number means."* Because
                    "shared out" is jargon for a thing with an ordinary name:
                    it is what the deal paid its parties. */}
                <div className="mt-1 text-[11px] uppercase tracking-wide text-slate-400">
                  to the parties
                </div>
              </div>
              <div className="text-right text-xs tabular-nums text-slate-400">
                {dealUnits > 0 && (
                  <div className="font-semibold text-slate-200">
                    {count(dealUnits)} in the deal
                  </div>
                )}
                {/* The count that exists leads. A pods-only deal used to open
                    with "0 sent" beside 6,498 capsules. */}
                <div>
                  {count(sent.n)} {sent.noun}
                  {sent.extra && ` · ${sent.extra}`}
                </div>
                <div>
                  {count(sold.n)} {sold.noun}
                  {sold.extra && ` · ${sold.extra}`}
                </div>
                {row?.cost != null && row.cost > 0 && <div>{money(row.cost)} base price</div>}
              </div>
            </div>

            <dl className="mt-3 divide-y divide-white/10 border-t border-white/10">
              {steps.map((st) => (
                <div key={st.label} className="flex items-baseline justify-between gap-4 px-4 py-1.5">
                  <dt className="text-sm text-slate-300">{st.label}</dt>
                  {/* Amber-300 rather than amber-700: a deduction has to read as
                      a deduction, and the 700 it used to carry is a colour
                      chosen to sit on white. */}
                  <dd
                    className={`text-sm font-semibold tabular-nums ${
                      st.sign < 0 ? "text-amber-300" : "text-white"
                    }`}
                  >
                    {st.sign < 0 ? `−${money(Math.abs(st.value))}` : money(st.value)}
                  </dd>
                </div>
              ))}
            </dl>
          </section>

          <section className="pane-ink p-4">
            {/* **`Donut` is shared with four other pages and cannot be
                themed**, so it is re-coloured from the outside. Its legend
                names are `text-slate-700`, which on this navy is unreadable;
                a descendant rule beats a single class on specificity, so the
                one class that fails here is the one class that is replaced.

                The scoping is tight on purpose — this wrapper holds the ring
                and nothing else. Widening it would catch the `text-slate-700`
                inside `btnSecondary` further down the pane and paint a white
                button's label white. */}
            <div className="[&_.text-slate-700]:text-slate-200">
              <Donut slices={pie} size={112} thickness={20} empty="No parties yet" />
            </div>
            {(row?.earned.length ?? 0) > 0 && (
              <ul className="mt-3 divide-y divide-white/10 border-t border-white/10">
                {row!.earned.map((e) => {
                  /* **When what somebody got is not the share they hold, say
                     so.** Owner, 10 Sep 2026: *"Why is VIP 52% on PSUDO? How
                     does that make sense."*

                     It made sense and it was unreadable. PSUDO is 50/25/25, and
                     VIP came out at 51.88%. The cause is one settlement line
                     they priced themselves: on the 24 August shoes they stated
                     $3,554.16 comes back to us out of $8,038.31, where half of
                     the gross is $4,019.16 — a gap of $465.00 on 465 shoes.

                     **It is a fee per item, and it comes out of one side.**
                     Every line any settlement has priced itself — eight of them,
                     across three deals, all dated 24 August — is exactly our
                     half of the gross less one dollar for every unit sold. On
                     465 shoes: half of $8,038.31 is $4,019.16, less $465, is the
                     $3,554.16 they sent. It predicts all eight to the penny.

                     **The seller's half is untouched.** A fee taken off the top
                     before dividing would have returned $3,786.66 and cost each
                     side $232.50. Taking it whole from one half is a different
                     arrangement, and across 755 units it is $755 rather than the
                     $377.50 a shared fee would be.

                     The app cannot express either shape: `platform_fee_pct` is a
                     percentage of gross and this is a rate per unit, so it has
                     nowhere to live and surfaces as the seller appearing to hold
                     more than their stake. The wording stays factual — what was
                     taken and from where — because whether it was agreed is a
                     question for the counterparty, not for this page.

                     Now it does, and only when it has something to explain: a
                     tenth of a point of rounding says nothing. */
                  const slice = slices.find((s) => s.providerId === e.providerId);
                  const stake = slice?.pct ?? 0;
                  const isSeller = Boolean(slice?.isSeller);
                  const got = sharedOut > 0.005 ? (e.amount / sharedOut) * 100 : stake;
                  const drift = got - stake;
                  const off = Math.abs(drift) >= 0.5;
                  return (
                    <li key={e.providerId} className="py-1.5 text-sm">
                      <div className="flex items-baseline gap-3">
                        <Link
                          href="/admin/consignment/people"
                          className="press font-medium text-slate-100 hover:underline"
                        >
                          {e.name}
                        </Link>
                        <span className="text-xs tabular-nums text-slate-400">
                          {stake.toFixed(0)}%
                        </span>
                        <span className="ml-auto font-semibold tabular-nums text-white">
                          {money(e.amount)}
                        </span>
                      </div>
                      {off && (
                        /* The row carries its own figures. The reason they
                           drift is the deal's, not the party's, so it is said
                           once under the list instead of on every line. */
                        <div className="mt-0.5 text-[11px] tabular-nums text-slate-400">
                          {[
                            `took ${got.toFixed(1)}% of what was handed out, `,
                            `${money(Math.abs(e.amount - (stake / 100) * sharedOut))} `,
                            drift > 0 ? "more" : "less",
                            ` than a flat ${stake.toFixed(0)}%`,
                          ].join("")}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}

            {/* **Why they drift, said once.** It was on every party's row, so a
                two-party deal printed the same sentence twice and a three-party
                one three times. The cause belongs to the deal. */}
            {driftCause && (
              <p className="mt-2 border-t border-white/10 pt-2 text-[11px] text-slate-400">
                {driftCause}
              </p>
            )}

            {/* **The shares live with the pie that draws them.** They were a
                card of their own holding one control, which cost a heading, a
                border and forty vertical pixels to say what the ring above it
                already says. Owner, 10 Sep 2026: *"fix the dimensions of the
                whole page, it's lopsided."* Some of the lopsidedness was this. */}
            {/* **`OwnersEditor` belongs to the placements page too**, so it is
                a light-theme form that cannot be edited from here. Each rule
                below replaces exactly one class that was picked to sit on
                white and goes invisible on navy, and every one of them is on
                an element with no background of its own:

                  text-slate-500  labels, the Remove button, Close
                  <b>             the "put in" figure, slate-700 on transparent
                  emerald/rose-700  the running total and the error line
                  input/select    now carry `bg-white` from `inputCls`, so
                                  their text must stop inheriting this pane's
                                  light ink and go back to near-black.

                Not touched: `text-slate-700`, because `btnSecondary` carries
                it on a white button, and `text-slate-400`, which already
                clears 6:1 on this navy. If you widen any of these selectors,
                check both. */}
            <div
              className="mt-3 border-t border-white/10 pt-3
                         [&_.text-slate-500]:text-slate-300
                         [&_.text-emerald-700]:text-emerald-300
                         [&_.text-rose-700]:text-rose-300
                         [&_b]:text-slate-100
                         [&_input]:text-slate-900 [&_select]:text-slate-900"
            >
                <OwnersEditor
                  placementId={deal.id}
                  providers={providers.map((p) => ({
                    id: p.id, name: p.name, is_us: p.is_us, is_seller: p.is_seller,
                  }))}
                  initial={owners.map((o) => ({
                    providerId: o.provider_id,
                    pct: Number(o.pct),
                    invested: o.invested === null ? null : Number(o.invested),
                    note: o.note,
                  }))}
                  dealCost={row?.cost ?? null}
                  canEdit={writable}
                />
            </div>
          </section>


        </div>

        {/* ---- the paperwork, and what is in the deal ---- */}
        {/* **One card.** It was four: a viewer with a button per document, a
            Documents-and-costs disclosure over a five-column table, and an
            Invoices panel with a freight box and a Save on every row. Owner,
            10 Sep 2026: *"The whole right side of the page is incoherent. It
            needs to be fully bulldozed."* The sales sheet opens, everything
            else is in the menu beside it, and the two things an admin does
            here are two buttons on that same row. */}
        <DealPaperwork
          dealId={deal.id}
          files={docs}
          costs={paperwork}
          productCost={row?.productCost ?? null}
          shippingCost={row?.shippingCost ?? null}
          salesGross={row?.gross ?? 0}
          sheetHref={`/consignment/sheet/${deal.id}`}
          isAdmin={writable}
        />
      </div>

      {/* **Across both columns, because a bar chart is a wide thing.**
          Owner, 10 Sep 2026: *"I want the PDF viewer smaller and the bar chart
          to be wider, stretching across both panes — it's too small."*

          It sat in the left column for one round, which fixed the lopsidedness
          but cost the chart its width: thirty models in half a page gave each
          bar five pixels. Width is what this chart is for — it is the only
          thing on the page you read by scanning sideways — so it gets the full
          measure and the viewer above it gives back the height instead. */}
      <DealModels
        models={byModel.models}
        unlinkedProvided={byModel.unlinkedProvided}
        dealId={deal.id}
      />

    </div>
  );
}

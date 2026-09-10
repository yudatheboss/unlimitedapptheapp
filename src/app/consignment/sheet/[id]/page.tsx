import { notFound } from "next/navigation";
import { requireFinanceView } from "@/lib/auth";
import { currentWarehouse, currentView } from "@/lib/warehouse";
import { money, money2 } from "@/lib/format";
import { db } from "@/lib/db";
import { consignmentSeller } from "@/lib/consignment";
import { dealBook, dealSales, dealSteps } from "@/lib/consignment-owners";

export const dynamic = "force-dynamic";

/**
 * One deal's sales, as a sheet of paper.
 *
 * **It is a document, so it looks like one.** Owner, 8 Sep 2026: *"I still want
 * the feature that pulls all the line items for a certain deal, but I don't like
 * the way it's laid out... it should be an image sort of format, the same way the
 * manifest is viewed. It shouldn't be line items like that, it's kinda goofy. It
 * should be in the same part of the page as the manifest."*
 *
 * The first version was a list stapled to the side of the deal page. This is the
 * same figures shaped like the manifest and the shipping invoice that sit beside
 * it — a page you can flick to in the same viewer, open full screen, or print.
 *
 * **Deliberately outside `/admin`.** Everything under that path wears the
 * navigation chrome, and a nav bar inside the document frame would be the frame
 * showing the app rather than the paper. `/kiosk` already escapes the same way.
 * The login still applies: it is `requireFinanceView()`, the same gate the deal
 * page itself uses.
 *
 * **It reads the deal page's own book.** `dealSales` used to filter the
 * hand-written `deal_id` on settlement lines, so this sheet stopped wherever
 * somebody's annotating had stopped while the deal page counted everything.
 * It now runs off the same attribution, so the totals here and the deal page's
 * Sold figure are the same arithmetic on the same rows.
 *
 * A line stated by hand whose model was never linked is in neither, so it
 * prints under **Not counted above** rather than being folded into a total the
 * ledger would not back.
 *
 * scope-ok: the deal is fetched under the building filter in the COALESCE form,
 * and `dealSales` filters its settlements the same way.
 */
export default async function DealSheetPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ view?: string }>;
}) {
  const me = await requireFinanceView();
  const here = await currentWarehouse(me);
  const whView = await currentView(me);
  const scope = whView.all ? 0 : here.id;

  const { id } = await params;
  const dealId = Number(id);
  if (!Number.isFinite(dealId)) notFound();

  const conn = await db();
  const deal = await conn.get<{ id: number; name: string }>(
    `SELECT id, name FROM consignment_deals
      WHERE id = ? AND warehouse_id = COALESCE(NULLIF(?,0), warehouse_id)`,
    [dealId, scope]
  );
  if (!deal) notFound();

  const seller = await consignmentSeller();
  const book = seller ? await dealBook(scope, seller.id) : [];
  const row = book.find((d) => d.placementId === deal.id);
  const sales = await dealSales(deal.id, scope, seller?.id ?? null);

  /* **Two ways to read the same sales, and consolidated is the one he asked
     for.** Owner, 10 Sep 2026: *"I want to be able to see the sales breakdown,
     which is either a consolidated view which combines all the items, or a date
     view, which is what it is currently. It's a long scroll down file."*

     By date answers "what came in on the 31st". Consolidated answers "what has
     this deal sold", which is the question somebody has when they are about to
     pay a supplier, and it was a scroll and a calculator away. */
  const { view } = await searchParams;
  const byDate = view === "dates";

  /* One row per model, across every settlement. A line with no model matched
     keeps its own name rather than being folded in with something else, because
     two unnamed lines are not evidence of the same product. */
  const models = new Map<string, { key: string; sku: string | null; product: string; qty: number; gross: number }>();
  for (const d of sales.days) {
    for (const l of d.lines) {
      const key = l.sku ?? `name:${l.name}`;
      const at = models.get(key) ?? {
        key,
        sku: l.sku,
        product: l.sku ? (l.product ?? l.name) : l.name,
        qty: 0,
        gross: 0,
      };
      at.qty += l.qty;
      at.gross += l.gross;
      models.set(key, at);
    }
  }
  const consolidated = [...models.values()].sort((a, b) => b.gross - a.gross);

  return (
    /* The sheet is white on grey and holds its own margins, so it reads as paper
       whether it is inside the viewer's frame or filling a tab on its own. */
    <div className="min-h-screen bg-slate-100 p-4 print:bg-white print:p-0">
      <div className="mx-auto max-w-3xl bg-white p-8 shadow-sm print:shadow-none">
        <div className="flex items-start justify-between gap-6 border-b-2 border-slate-900 pb-3">
          <div>
            <h1 className="text-lg font-bold tracking-tight text-slate-900">
              Sales on this deal
            </h1>
            <p className="mt-0.5 text-[11px] text-slate-500">
              {deal.name}{seller ? ` · sold by ${seller.name}` : ""}
            </p>
            {/* A printed copy has to say which of the two it is. */}
            <p className="text-[10px] text-slate-400">
              {byDate ? "By settlement date" : "Every model, consolidated"}
            </p>
          </div>
          <div className="text-right">
            <div className="text-[9px] font-semibold uppercase tracking-wide text-slate-500">
              Gross sold
            </div>
            <div className="text-xl font-bold tabular-nums text-slate-900">{money(sales.gross)}</div>
            <div className="text-[10px] text-slate-500">
              {sales.qty.toLocaleString("en-US")} units ·{" "}
              {sales.documents === 1 ? "1 settlement" : `${sales.documents} settlements`}
            </div>
            {/* **The average price, said out loud.** Owner, 10 Sep 2026: *"I
                see the average cost number but it doesn't say the average cost
                anywhere."* He was reading the price column, which had no
                heading, on a sheet whose only other figure was a total. It is
                gross over units, which is what every price on this page is. */}
            {sales.qty > 0 && (
              <div className="text-[10px] text-slate-500">
                {money2(sales.avgPrice)} average price
              </div>
            )}
          </div>
        </div>

        {sales.days.length === 0 ? (
          <p className="py-10 text-center text-sm text-slate-500">
            Nothing has sold on this deal yet.
          </p>
        ) : !byDate ? (
          /* **Consolidated: one line per model, biggest first.** The same money
             as the dated view, added up the way somebody about to pay a
             supplier needs it. */
          <div className="mt-4">
            <div className="flex items-baseline gap-3 border-b-2 border-slate-900 py-1 text-[9px] font-semibold uppercase tracking-wide text-slate-500">
              <span className="min-w-0 flex-1">Item</span>
              <span className="w-12 text-right">Qty</span>
              <span className="w-16 text-right">Avg price</span>
              <span className="w-20 text-right">Total</span>
            </div>
            <ul>
              {consolidated.map((m) => (
                <li
                  key={m.key}
                  className="flex items-baseline gap-3 border-b border-slate-100 py-1 text-[11px]"
                >
                  <span className="min-w-0 flex-1 text-slate-800">
                    {m.sku ? (
                      <>
                        <span className="font-semibold">{m.sku}</span> {m.product}
                      </>
                    ) : (
                      m.product
                    )}
                  </span>
                  <span className="w-12 text-right tabular-nums text-slate-600">
                    {m.qty.toLocaleString("en-US")}
                  </span>
                  <span className="w-16 text-right tabular-nums text-slate-500">
                    {m.qty > 0 ? money2(m.gross / m.qty) : "—"}
                  </span>
                  <span className="w-20 text-right font-semibold tabular-nums text-slate-900">
                    {money(m.gross)}
                  </span>
                </li>
              ))}
            </ul>
            <div className="mt-4 flex items-baseline justify-between border-t-2 border-slate-900 pt-2">
              <span className="text-sm font-bold text-slate-900">Total</span>
              <span className="text-sm font-bold tabular-nums text-slate-900">
                {sales.qty.toLocaleString("en-US")} units · {money(sales.gross)}
              </span>
            </div>
          </div>
        ) : (
          /* **Grouped by settlement, not flattened into one table.** The first
             draft made it five columns with a quiet subtotal at the foot of each
             group, and the shape of the thing was lost: a settlement is a day
             with a total, and its lines belong under it. Owner, 8 Sep 2026 sent
             back the layout he wanted, and it is this — the date and what it
             came to, then what made it up. */
          <div className="mt-4">
            {sales.days.map((d) => (
              <div key={`${d.day}-${d.reportId}`} className="mb-3 break-inside-avoid">
                <div className="flex items-baseline justify-between gap-4 border-b border-slate-300 pb-1">
                  <span className="text-[12px] font-bold tabular-nums text-slate-900">{d.day}</span>
                  <span className="text-[11px] tabular-nums text-slate-600">
                    {d.qty.toLocaleString("en-US")} units · {money(d.gross)}
                  </span>
                </div>
                {/* **Three numbers in a row need three names.** Until now the
                    sheet printed a quantity, a price and a total with nothing
                    saying which was which, and the middle one is the figure he
                    goes to this page for. */}
                <div className="flex items-baseline gap-3 border-b border-slate-100 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-slate-400">
                  <span className="min-w-0 flex-1">Item</span>
                  <span className="w-12 text-right">Qty</span>
                  <span className="w-16 text-right">Avg price</span>
                  <span className="w-20 text-right">Total</span>
                </div>
                <ul>
                  {d.lines.map((l, i) => (
                    <li
                      key={`${d.day}-${d.reportId}-${i}`}
                      className="flex items-baseline gap-3 border-b border-slate-100 py-1 text-[11px]"
                    >
                      <span className="min-w-0 flex-1 text-slate-800">
                        {l.sku ? (
                          <>
                            <span className="font-semibold">{l.sku}</span> {l.product}
                          </>
                        ) : (
                          l.name
                        )}
                      </span>
                      <span className="w-12 text-right tabular-nums text-slate-600">{l.qty}</span>
                      {/* Cents, on the price only. A total to the dollar is
                          the house style; an average price to the dollar loses
                          the digits that make it an average. */}
                      <span className="w-16 text-right tabular-nums text-slate-500">
                        {money2(l.price)}
                      </span>
                      <span className="w-20 text-right font-semibold tabular-nums text-slate-900">
                        {money(l.gross)}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
            <div className="mt-4 flex items-baseline justify-between border-t-2 border-slate-900 pt-2">
              <span className="text-sm font-bold text-slate-900">Total</span>
              <span className="text-sm font-bold tabular-nums text-slate-900">
                {sales.qty.toLocaleString("en-US")} units · {money(sales.gross)}
              </span>
            </div>
          </div>
        )}

        {/* **Stated on this deal, traced to nothing.** Somebody put these lines
            on the deal by hand and their model was never linked, so the
            attribution that produces every figure above never walked them. They
            are printed because a person said they belong here, and they are
            kept out of the total because the deal page does not carry them
            either. A supplier reading this sheet sees both facts. */}
        {sales.unmatched.lines.length > 0 && (
          <div className="mt-6 border-t border-slate-200 pt-3">
            <div className="flex items-baseline justify-between gap-4">
              <span className="text-[11px] font-bold text-slate-700">
                Not counted above
              </span>
              <span className="text-[11px] tabular-nums text-slate-500">
                {sales.unmatched.qty.toLocaleString("en-US")} units · {money(sales.unmatched.gross)}
              </span>
            </div>
            <p className="mt-0.5 text-[10px] text-slate-500">
              Put on this deal by hand, with no model matched yet. Link the model
              on the settlement and these join the figures above.
            </p>
            <ul className="mt-1">
              {sales.unmatched.lines.map((l, i) => (
                <li
                  key={`un-${l.reportId}-${i}`}
                  className="flex items-baseline gap-3 border-b border-slate-100 py-1 text-[11px]"
                >
                  <span className="w-20 shrink-0 tabular-nums text-slate-500">{l.reportedOn}</span>
                  <span className="min-w-0 flex-1 text-slate-700">{l.name}</span>
                  <span className="w-12 text-right tabular-nums text-slate-600">{l.qty}</span>
                  <span className="w-16 text-right tabular-nums text-slate-500">{money2(l.price)}</span>
                  <span className="w-20 text-right tabular-nums text-slate-700">{money(l.gross)}</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* What came off the top and who divides the rest — the same figures the
            deal page shows, so the sheet and the screen cannot disagree. */}
        {row && sales.days.length > 0 && (
          <div className="mt-6 border-t border-slate-200 pt-3 text-[11px] text-slate-600">
            <div className="flex flex-wrap gap-x-5 gap-y-1 tabular-nums">
              {/* Same function as both admin screens, so the paper a supplier
                  reads and the screen we read cannot disagree. */}
              {dealSteps(row).steps.slice(1).map((st) => (
                <span key={st.label}>less {money(Math.abs(st.value))} {st.label.toLowerCase()}</span>
              ))}
              <span className="font-semibold text-slate-900">
                {money(dealSteps(row).total)} to divide
              </span>
            </div>
            {row.slices.filter((s) => s.pct > 0).length > 0 && (
              <p className="mt-1 text-slate-500">
                {row.slices
                  .filter((s) => s.pct > 0)
                  .map((s) => `${s.name} ${s.pct % 1 === 0 ? s.pct : s.pct.toFixed(1)}%`)
                  .join(" · ")}
              </p>
            )}
          </div>
        )}

        <p className="mt-6 border-t border-slate-100 pt-3 text-[9px] text-slate-400">
          {deal.name} · read from the settlements filed against this deal, as at{" "}
          {new Date().toISOString().slice(0, 10)}.
        </p>
      </div>
    </div>
  );
}

import Link from "next/link";
import { notFound } from "next/navigation";
import { requireFinanceView } from "@/lib/auth";
import { currentWarehouse, currentView } from "@/lib/warehouse";
import { backCls } from "@/components/ui";
import { money } from "@/lib/format";
import { db } from "@/lib/db";
import { consignmentSeller, dealSales } from "@/lib/consignment";
import { dealBook } from "@/lib/consignment-owners";
import PrintBreakdown from "./PrintBreakdown";

export const dynamic = "force-dynamic";

/**
 * One party's statement for one deal — the thing you actually send them.
 *
 * **Because knowing somebody is owed money is not the same as being able to show
 * them why.** Owner, 8 Sep 2026: *"So that we can send separate breakdowns and
 * wires to the individual suppliers."* The deal page can now split a shared
 * settlement down its own lines, but reading it on screen is not sending it. A
 * supplier wants their own sheet: what sold, on what days, what came off it, and
 * what their share of the rest is.
 *
 * **Per party, not per deal.** Avi holds 25% of PSUDO; his statement is PSUDO's
 * sales with 25% applied, not the whole deal's figures with a percentage
 * mentioned at the bottom. The deal's own totals are shown beside his so the
 * arithmetic is checkable rather than asserted.
 *
 * **Every figure comes from `dealBook` and `dealSales`.** Nothing is computed
 * here. If this page and the deal page ever disagreed, one of them would be
 * lying to a business partner.
 *
 * scope-ok: both sources filter on the warehouse in the COALESCE form, and the
 * deal itself is fetched under it below.
 */
export default async function BreakdownPage({
  params,
}: {
  params: Promise<{ id: string; party: string }>;
}) {
  const me = await requireFinanceView();
  const here = await currentWarehouse(me);
  const whView = await currentView(me);
  const scope = whView.all ? 0 : here.id;

  const { id, party } = await params;
  const dealId = Number(id);
  const partyId = Number(party);
  if (!Number.isFinite(dealId) || !Number.isFinite(partyId)) notFound();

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
  const slice = row?.slices.find((s) => s.providerId === partyId);
  const earned = row?.earned.find((e) => e.providerId === partyId);
  if (!slice) notFound();

  const sales = await dealSales(deal.id, scope);

  /* Their share of each deduction, at their stake, so the sheet foots. The
     deal's own figure sits beside it — a statement a partner cannot check is a
     statement they have to take on trust. */
  const pct = slice.pct / 100;
  const share = (n: number) => n * pct;

  /* **The seller is a party, not a deduction.** `dealBook` divides the pool
     among every slice by stake, and the seller holds one — their "cut" IS their
     share of the pool. Listing it as a deduction *and then* applying a stake
     percentage subtracts it twice: on VIP ORDER #003 that turned a true $2,880
     into $1,440. The chain is gross, less what comes off the top, equals the
     pool; the pool is then divided by stake, seller included. */
  const rows: { label: string; deal: number; theirs: number; sign: -1 | 1 }[] = [
    { label: "Sold", deal: row?.gross ?? 0, theirs: share(row?.gross ?? 0), sign: 1 },
    ...((row?.refunds ?? 0) > 0.005
      ? [{ label: "Refunds", deal: -(row?.refunds ?? 0), theirs: -share(row?.refunds ?? 0), sign: -1 as const }]
      : []),
    ...((row?.platformFee ?? 0) > 0.005
      ? [{ label: "Platform fee", deal: -(row?.platformFee ?? 0), theirs: -share(row?.platformFee ?? 0), sign: -1 as const }]
      : []),
    ...((row?.freight ?? 0) > 0.005
      ? [{ label: "Freight", deal: -(row?.freight ?? 0), theirs: -share(row?.freight ?? 0), sign: -1 as const }]
      : []),
  ];

  /* Who else is in the pool, so the sheet says who the rest went to rather than
     leaving a partner to wonder. */
  const others = (row?.slices ?? []).filter((s) => s.providerId !== partyId && s.pct > 0);

  const th = "px-3 py-2 text-left text-[10px] font-semibold uppercase tracking-wide text-slate-500";
  const td = "px-3 py-2 align-top text-sm";

  return (
    <div className="flex flex-col gap-4">
      <div className="no-print flex flex-wrap items-end justify-between gap-3">
        <Link href={`/admin/consignment/deals/${deal.id}`} className={backCls}>
          ← {deal.name}
        </Link>
        <PrintBreakdown />
      </div>

      <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm print:border-0 print:shadow-none">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-4">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">{slice.name}</h1>
            <p className="mt-1 text-sm text-slate-500">
              {deal.name} · {slice.pct % 1 === 0 ? slice.pct : slice.pct.toFixed(1)}% share
            </p>
          </div>
          <div className="text-right">
            <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
              Their share
            </div>
            <div className="text-3xl font-bold tabular-nums text-slate-900">
              {money(earned?.amount ?? 0)}
            </div>
          </div>
        </div>

        {/* ---- what sold ---- */}
        <h2 className="mt-6 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
          Sales on this deal · {sales.qty} units across {sales.documents}{" "}
          {sales.documents === 1 ? "settlement" : "settlements"}
        </h2>
        {sales.days.length === 0 ? (
          <p className="mt-2 text-sm text-slate-500">Nothing has sold on this deal yet.</p>
        ) : (
          <table className="mt-2 w-full">
            <thead>
              <tr className="border-b border-slate-200">
                <th className={th}>Date</th>
                <th className={th}>Item</th>
                <th className={`${th} text-right`}>Qty</th>
                <th className={`${th} text-right`}>Price</th>
                <th className={`${th} text-right`}>Gross</th>
              </tr>
            </thead>
            <tbody>
              {sales.days.map((d) =>
                d.lines.map((l, i) => (
                  <tr key={`${d.day}-${d.reportId}-${i}`} className="border-b border-slate-100">
                    <td className={`${td} whitespace-nowrap tabular-nums text-slate-500`}>
                      {i === 0 ? d.day : ""}
                    </td>
                    <td className={`${td} text-slate-800`}>
                      {l.sku ? `${l.sku} · ${l.product}` : l.name}
                    </td>
                    <td className={`${td} text-right tabular-nums`}>{l.qty}</td>
                    <td className={`${td} text-right tabular-nums text-slate-500`}>{money(l.price)}</td>
                    <td className={`${td} text-right tabular-nums font-semibold`}>{money(l.gross)}</td>
                  </tr>
                ))
              )}
              <tr className="bg-slate-50 font-semibold">
                <td className={td} colSpan={2}>
                  Total sold
                </td>
                <td className={`${td} text-right tabular-nums`}>{sales.qty}</td>
                <td className={td} />
                <td className={`${td} text-right tabular-nums`}>{money(sales.gross)}</td>
              </tr>
            </tbody>
          </table>
        )}

        {/* ---- how it becomes their number ---- */}
        <h2 className="mt-8 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
          How that becomes {slice.name}&rsquo;s share
        </h2>
        <table className="mt-2 w-full max-w-xl">
          <thead>
            <tr className="border-b border-slate-200">
              <th className={th} />
              <th className={`${th} text-right`}>The deal</th>
              <th className={`${th} text-right`}>
                Their {slice.pct % 1 === 0 ? slice.pct : slice.pct.toFixed(1)}%
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.label} className="border-b border-slate-100">
                <td className={`${td} text-slate-700`}>{r.label}</td>
                <td className={`${td} text-right tabular-nums ${r.sign < 0 ? "text-rose-700" : "text-slate-800"}`}>
                  {money(r.deal)}
                </td>
                <td className={`${td} text-right tabular-nums ${r.sign < 0 ? "text-rose-700" : "text-slate-800"}`}>
                  {money(r.theirs)}
                </td>
              </tr>
            ))}
            {(row?.recoveredCost ?? 0) > 0.005 && (
              <tr className="border-b border-slate-100">
                <td className={`${td} text-slate-700`}>
                  Cost of the goods back
                  <div className="text-[11px] text-slate-400">
                    what was paid for them, returned before profit is split
                  </div>
                </td>
                <td className={`${td} text-right tabular-nums text-slate-800`}>
                  {money(row?.recoveredCost ?? 0)}
                </td>
                <td className={`${td} text-right tabular-nums text-slate-800`}>
                  {money(share(row?.recoveredCost ?? 0))}
                </td>
              </tr>
            )}
            <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-900">
              <td className={td}>
                Left to divide
                {others.length > 0 && (
                  <div className="text-[11px] font-normal text-slate-400">
                    split with{" "}
                    {others
                      .map((o) => `${o.name} ${o.pct % 1 === 0 ? o.pct : o.pct.toFixed(1)}%`)
                      .join(", ")}
                  </div>
                )}
              </td>
              <td className={`${td} text-right tabular-nums`}>
                {money((row?.pool ?? 0) + (row?.recoveredCost ?? 0))}
              </td>
              <td className={`${td} text-right tabular-nums`}>{money(earned?.amount ?? 0)}</td>
            </tr>
            <tr className="text-base font-bold text-slate-900">
              <td className={td}>Due to {slice.name}</td>
              <td className={td} />
              <td className={`${td} text-right tabular-nums`}>{money(earned?.amount ?? 0)}</td>
            </tr>
          </tbody>
        </table>

        <p className="mt-6 border-t border-slate-100 pt-4 text-[11px] text-slate-400">
          {deal.name} · {slice.name} at{" "}
          {slice.pct % 1 === 0 ? slice.pct : slice.pct.toFixed(1)}% · figures from the settlements
          filed against this deal, as at {new Date().toISOString().slice(0, 10)}.
        </p>
      </div>
    </div>
  );
}

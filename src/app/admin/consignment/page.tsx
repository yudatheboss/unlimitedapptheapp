import Link from "next/link";
import { canWrite, requireFinanceView } from "@/lib/auth";
import { currentWarehouse, currentView } from "@/lib/warehouse";
import { money2 } from "@/lib/format";
import { Card, inputCls, tdCls, thCls } from "@/components/ui";
import { SubmitButton } from "@/components/SubmitButton";
import {
  figuresByProvider, recentPlacements, recentReports, recentWires,
} from "@/lib/consignment";
import { createProviderAction } from "./actions";

export const dynamic = "force-dynamic";

/**
 * Consignment home — the three folders, in the order the money moves.
 *
 * **It used to be one table of providers and three buttons.** Placements,
 * settlements and payments — the three things this entire tab exists to track,
 * and the three folders the real paperwork lives in — could not be seen from
 * here at all. With three placements, two settlements and two wires on file the
 * page showed none of them: you had to already know to click a provider first,
 * and the rest of the screen was empty.
 *
 * So the three are the page, laid out left to right in the order they happen:
 *
 *     goods go out  →  a settlement says what sold  →  a payment arrives
 *
 * **The columns are named as the Drive folders are named** — Deal, Settlement,
 * Payment — which was a standing request and kept being missed. The tables and
 * the code still say placement, report and wire; this is what the screen says,
 * and the screen is what the owner reads.
 *
 * That order is the whole model and it is now the layout. Each column owns its
 * own "add" button, so the action sits with the thing it creates rather than in
 * a row of three rival buttons at the top where nothing says which comes first.
 *
 * **The money summary stays above them**, because "who owes whom" is the one
 * number somebody opens this tab to read. It is money only. Quantities belong
 * to the placements column, where a count of machines means something.
 */
export default async function ConsignmentHome({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const me = await requireFinanceView();
  const writable = canWrite(me);
  const { error } = await searchParams;
  const here = await currentWarehouse(me);
  const whView = await currentView(me);
  const scope = whView.all ? 0 : here.id;

  const providers = await figuresByProvider(scope);
  const placements = await recentPlacements(scope);
  const reports = await recentReports(scope);
  const wires = await recentWires(scope);

  const stillOut = providers.reduce((a, p) => a + p.stillOut, 0);
  const owedToUs = providers.reduce((a, p) => a + p.owedToUs, 0);
  const owedToThem = providers.reduce((a, p) => a + p.owedToThem, 0);
  const paidIn = providers.reduce((a, p) => a + p.paidIn, 0);
  /* **Money that has arrived but has not been told what it is for.**
     `paidIn` counts what a wire has been allocated to a settlement, so a wire
     recorded and not yet allocated makes the tile read $0.00 while the Wires
     column beside it plainly shows the money. That contradiction is the tile's
     fault, not the wire's: it was stating a total without saying which total.
     Now it says both. */
  const unallocated = wires.reduce((a, w) => a + Math.max(0, w.amount - w.allocated), 0);
  const unmatchedLines = reports.reduce((a, r) => a + r.unmatched, 0);

  /* One column of the pipeline. The heading carries the step number and the
     plain-English question the column answers, because "Placements" alone does
     not tell somebody opening this for the first time what it is. */
  const Pillar = ({
    step, title, question, count, action, href, children,
  }: {
    step: number; title: string; question: string; count: number;
    action: string; href: string; children: React.ReactNode;
  }) => (
    <section className="flex min-w-0 flex-col rounded-xl border border-slate-200 bg-white shadow-sm">
      <header className="flex items-start justify-between gap-2 border-b border-slate-100 px-4 py-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-violet-100 text-[11px] font-bold text-violet-700">
              {step}
            </span>
            <h2 className="truncate text-sm font-bold text-slate-900">{title}</h2>
            <span className="shrink-0 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600">
              {count}
            </span>
          </div>
          <p className="mt-1 text-[11px] leading-snug text-slate-500">{question}</p>
        </div>
        {writable && (
          <Link
            href={href}
            className="shrink-0 rounded-lg border border-violet-200 bg-violet-50 px-2.5 py-1 text-[11px] font-semibold text-violet-700 hover:bg-violet-100"
          >
            {action}
          </Link>
        )}
      </header>
      <div className="flex-1">{children}</div>
    </section>
  );

  const Empty = ({ children }: { children: React.ReactNode }) => (
    <p className="px-4 py-6 text-center text-xs text-slate-400">{children}</p>
  );

  return (
    <div className="flex flex-col gap-5">
      <div>
        <h1 className="text-xl font-bold">Consignment</h1>
        <p className="mt-1 max-w-3xl text-sm text-slate-500">
          Goods placed with a seller, what they report sold, and what they pay. This is the book
          for those three things. It never moves stock and it is not Finance.
        </p>
      </div>

      {error === "provider" && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          Provider name is required.
        </div>
      )}

      {/* ---- the bottom line, money only ---- */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          { label: "Still out", value: String(stillOut), sub: "machines with sellers", tone: "text-slate-900" },
          {
            label: "Paid in", value: money2(paidIn), tone: "text-slate-900",
            sub: unallocated > 0
              ? `${money2(unallocated)} more arrived, not yet allocated`
              : "wires allocated to settlements",
          },
          {
            label: "Owed to us", value: money2(owedToUs), tone: "text-emerald-700",
            sub: unmatchedLines > 0
              ? `${unmatchedLines} report line${unmatchedLines === 1 ? "" : "s"} still unmatched`
              : "sold, not yet paid",
          },
          { label: "We owe providers", value: money2(owedToThem), sub: "their share of what sold", tone: "text-amber-800" },
        ].map((s) => (
          <div key={s.label} className="rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-sm">
            <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">{s.label}</div>
            <div className={`mt-0.5 text-xl font-bold tabular-nums ${s.tone}`}>{s.value}</div>
            <div className="text-[11px] text-slate-400">{s.sub}</div>
          </div>
        ))}
      </div>

      {/* ---- the three folders, in the order the money moves ---- */}
      <div className="grid gap-4 xl:grid-cols-3">
        <Pillar
          step={1} title="Deals" question="What went out, and to whom."
          count={placements.length} action="+ New" href="/admin/consignment/placements/new"
        >
          {placements.length === 0 ? (
            <Empty>No deals yet.</Empty>
          ) : (
            <ul className="divide-y divide-slate-100">
              {placements.map((p) => {
                const left = Math.max(0, p.placed_qty - p.sold_qty);
                return (
                  <li key={p.id} className="px-4 py-2.5">
                    <div className="flex items-baseline justify-between gap-2">
                      <Link href={`/admin/consignment/placements/${p.id}`} className="truncate text-[13px] font-semibold text-sky-700 hover:underline">
                        {p.order_number || `Placement ${p.id}`}
                      </Link>
                      <span className="shrink-0 text-[11px] tabular-nums text-slate-500">
                        <b className="text-slate-900">{left}</b> of {p.placed_qty} left
                      </span>
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] text-slate-500">
                      <span className="truncate">{p.seller_name}</span>
                      <span className="text-slate-300">·</span>
                      <span>{String(p.placed_on).slice(0, 10)}</span>
                      {p.terms === "waterfall" && (
                        <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-800">
                          {p.platform_fee_pct}% + cost back
                        </span>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </Pillar>

        <Pillar
          step={2} title="Settlements" question="What the seller reports sold."
          count={reports.length} action="+ Upload" href="/admin/consignment/reports/new"
        >
          {reports.length === 0 ? (
            <Empty>No settlements yet.</Empty>
          ) : (
            <ul className="divide-y divide-slate-100">
              {reports.map((r) => (
                <li key={r.id} className="px-4 py-2.5">
                  <div className="flex items-baseline justify-between gap-2">
                    <Link href={`/admin/consignment/reports/${r.id}`} className="truncate text-[13px] font-semibold text-sky-700 hover:underline">
                      {r.period_start && r.period_end
                        ? `${String(r.period_start).slice(5, 10)} – ${String(r.period_end).slice(5, 10)}`
                        : String(r.reported_on).slice(0, 10)}
                    </Link>
                    <span className="shrink-0 text-[11px] font-semibold tabular-nums text-slate-900">
                      {money2(r.gross)}
                    </span>
                  </div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] text-slate-500">
                    <span className="truncate">{r.seller_name}</span>
                    <span className="text-slate-300">·</span>
                    <span className="tabular-nums">{r.sold_qty} sold</span>
                    {r.refunds > 0 && (
                      <span className="tabular-nums text-slate-400">less {money2(r.refunds)} refunds</span>
                    )}
                    {/* Unmatched is the one thing on this card that needs doing. */}
                    {r.unmatched > 0 && (
                      <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-800">
                        {r.unmatched} unmatched
                      </span>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Pillar>

        <Pillar
          step={3} title="Payments" question="What actually arrived."
          count={wires.length} action="+ Record" href="/admin/consignment/wires/new"
        >
          {wires.length === 0 ? (
            <Empty>No payments yet.</Empty>
          ) : (
            <ul className="divide-y divide-slate-100">
              {wires.map((w) => (
                <li key={w.id} className="px-4 py-2.5">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="truncate text-[13px] font-semibold text-slate-900">
                      {String(w.wired_on).slice(0, 10)}
                    </span>
                    <span className="shrink-0 text-[13px] font-bold tabular-nums text-emerald-700">
                      {money2(w.amount)}
                    </span>
                  </div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] text-slate-500">
                    <span className="truncate">{w.seller_name}</span>
                    {w.confirmation_no && (
                      <>
                        <span className="text-slate-300">·</span>
                        <span className="font-mono text-[10px]">{w.confirmation_no}</span>
                      </>
                    )}
                    {/* A wire that is not fully allocated is money nobody has
                        told the book what to do with. */}
                    {w.allocated < w.amount && (
                      <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-800">
                        {money2(w.amount - w.allocated)} unallocated
                      </span>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Pillar>
      </div>

      {/* ---- who owes whom, per provider ---- */}
      <Card title="By provider">
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr className="border-b border-slate-200">
                <th className={thCls}>Provider</th>
                <th className={thCls}>Still out</th>
                <th className={thCls}>Sold</th>
                <th className={thCls}>Paid</th>
                <th className={thCls}>Owed to us</th>
                <th className={thCls}>We owe them</th>
              </tr>
            </thead>
            <tbody>
              {providers.length === 0 && (
                <tr><td colSpan={6} className={tdCls}>No providers yet.</td></tr>
              )}
              {providers.map((r) => (
                <tr key={r.provider.id} className="border-b border-slate-100">
                  <td className={`${tdCls} font-medium`}>
                    <Link href={`/admin/consignment/providers/${r.provider.id}`} className="text-sky-700 hover:underline">
                      {r.provider.name}
                    </Link>
                    {r.provider.is_us ? (
                      <span className="ml-2 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-600">US</span>
                    ) : null}
                  </td>
                  <td className={`${tdCls} font-bold tabular-nums`}>{r.stillOut}</td>
                  <td className={`${tdCls} tabular-nums`}>{r.soldQty}</td>
                  <td className={`${tdCls} tabular-nums`}>{money2(r.paidIn)}</td>
                  <td className={`${tdCls} font-semibold tabular-nums text-emerald-700`}>{money2(r.owedToUs)}</td>
                  <td className={`${tdCls} tabular-nums ${r.owedToThem > 0 ? "text-amber-800" : "text-slate-400"}`}>
                    {r.provider.is_us ? "—" : money2(r.owedToThem)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {/* Setup, not reading. Kept quiet and last so it stops competing with
            the figures above it, which is what a bare input under a table did. */}
        {writable && (
          <form action={createProviderAction} className="mt-4 flex max-w-md gap-2 border-t border-slate-100 pt-4">
            <input name="name" placeholder="Add a provider — whose goods these are" required className={inputCls} />
            <SubmitButton pendingLabel="Adding…">Add</SubmitButton>
          </form>
        )}
      </Card>
    </div>
  );
}

import Link from "next/link";
import { requireApproved } from "@/lib/auth";
import { listDeals, progressFor, type Deal, type Progress } from "@/lib/queries";
import { investorBreakEvenPct, projectedMultiple } from "@/lib/deal-math";
import { multiple, pct, usd, usdShort } from "@/lib/money";
import { Empty, PageHead, StatusBadge } from "@/components/ui";

export default async function Deals() {
  const me = await requireApproved();
  const statuses = me.role === "admin" ? (["draft", "open", "funded", "selling", "closed"] as const) : (["open", "funded", "selling", "closed"] as const);
  const deals = await listDeals([...statuses]);
  const progress = await progressFor(deals);
  const open = deals.filter((d) => d.status === "open" || d.status === "draft");
  const past = deals.filter((d) => d.status !== "open" && d.status !== "draft");

  return (
    <div>
      <PageHead title="Deals" sub="Each deal is one lot of inventory with its own fixed terms." />
      <h2 className="eyebrow mb-3">Raising now</h2>
      {open.length === 0 ? (
        <Empty title="No deals are raising right now" body="New deals appear here the moment they open. We will also let you know directly." />
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {open.map((d) => (
            <DealCard key={d.id} deal={d} p={progress.get(d.id)!} />
          ))}
        </div>
      )}

      {past.length > 0 ? (
        <>
          <h2 className="eyebrow mb-3 mt-10">Funded deals</h2>
          <div className="grid gap-4 md:grid-cols-2">
            {past.map((d) => (
              <DealCard key={d.id} deal={d} p={progress.get(d.id)!} />
            ))}
          </div>
        </>
      ) : null}
    </div>
  );
}

function DealCard({ deal, p }: { deal: Deal; p: Progress }) {
  const raised = p.funded + p.pending;
  const raisedPct = p.capital > 0 ? Math.min(100, (raised / p.capital) * 100) : 0;
  const soldPct = deal.units > 0 ? (p.soldUnits / deal.units) * 100 : 0;
  const raising = deal.status === "open" || deal.status === "draft";
  return (
    <Link href={`/deals/${deal.slug}`} className="card block p-5 transition hover:border-ink-3 sm:p-6">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="truncate text-lg font-semibold">{deal.name}</div>
          <div className="mt-0.5 line-clamp-2 text-sm text-ink-2">{deal.summary}</div>
        </div>
        <StatusBadge status={deal.status} />
      </div>
      <div className="mt-5 grid grid-cols-3 gap-3 text-sm">
        <div>
          <div className="text-ink-3">Raise</div>
          <div className="num font-semibold">{usdShort(p.capital)}</div>
        </div>
        <div>
          <div className="text-ink-3">Break-even</div>
          <div className="num font-semibold">{pct(investorBreakEvenPct(deal))} sold</div>
        </div>
        <div>
          <div className="text-ink-3">If all sells</div>
          <div className="num font-semibold">{multiple(projectedMultiple(deal, 100))}</div>
        </div>
      </div>
      <div className="mt-5">
        <div className="mb-1.5 flex justify-between text-xs text-ink-3">
          {raising ? (
            <>
              <span>
                <span className="num font-semibold text-ink">{usd(raised, true)}</span> committed
              </span>
              <span className="num">{pct(raisedPct, 0)}</span>
            </>
          ) : (
            <>
              <span>
                <span className="num font-semibold text-ink">{p.soldUnits.toLocaleString()}</span> of {deal.units.toLocaleString()} units sold
              </span>
              <span className="num">{pct(soldPct, 0)}</span>
            </>
          )}
        </div>
        <div className="h-2 rounded-full" style={{ background: "var(--track)" }}>
          <div
            className="h-2 rounded-full"
            style={{ width: `${raising ? raisedPct : Math.min(100, soldPct)}%`, background: raising ? "var(--series-1)" : "var(--series-3)" }}
          />
        </div>
      </div>
    </Link>
  );
}

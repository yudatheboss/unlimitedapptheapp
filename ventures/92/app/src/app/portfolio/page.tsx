import Link from "next/link";
import { redirect } from "next/navigation";
import { requireApproved } from "@/lib/auth";
import { positionsFor, type Position } from "@/lib/queries";
import { pct, usd } from "@/lib/money";
import { Empty, PageHead, Stat, StatusBadge } from "@/components/ui";
import { Funnel, Ownership, Recovery, SERIES } from "@/components/charts";

export default async function Portfolio() {
  const me = await requireApproved();
  if (me.role === "admin") redirect("/admin");
  const positions = await positionsFor(me.id);

  const invested = positions.reduce((a, p) => a + p.funded, 0);
  const pending = positions.reduce((a, p) => a + p.pending, 0);
  const earned = positions.reduce((a, p) => a + p.earned, 0);
  const paid = positions.reduce((a, p) => a + p.paid, 0);
  const owed = positions.reduce((a, p) => a + p.owed, 0);

  return (
    <div>
      <PageHead title={`Hello, ${me.name.split(" ")[0]}`} sub="Everything you own on 92, updated with every settlement." />
      {positions.length === 0 ? (
        <Empty title="You are not in any deals yet" body="Browse the deals that are raising now and commit to the ones you want." href="/deals" cta="See deals" />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat label="Invested" value={usd(invested, true)} sub={pending ? `${usd(pending, true)} awaiting wire` : `${positions.length} deal${positions.length === 1 ? "" : "s"}`} />
            <Stat label="Earned" value={usd(earned, true)} tone={earned > 0 ? "good" : undefined} sub={invested ? `${pct((earned / invested) * 100)} of invested` : undefined} />
            <Stat label="Paid to you" value={usd(paid, true)} />
            <Stat label="On the way" value={usd(owed, true)} sub="Earned, not yet paid" />
          </div>
          <div className="mt-8 space-y-4">
            {positions.map((p) => (
              <PositionCard key={p.deal.id} p={p} />
            ))}
          </div>
        </>
      )}
    </div>
  );
}

function PositionCard({ p }: { p: Position }) {
  const investorsPct = p.stakes.filter((s) => s.user_id !== null).reduce((a, s) => a + s.pct, 0);
  return (
    <Link href={`/deals/${p.deal.slug}`} className="card block p-5 transition hover:border-ink-3 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-lg font-semibold">{p.deal.name}</div>
          <div className="text-sm text-ink-2">{p.deal.summary}</div>
        </div>
        <StatusBadge status={p.deal.status} />
      </div>
      <div className="mt-6 grid gap-6 lg:grid-cols-3">
        <Ownership
          size={112}
          slices={
            p.locked
              ? [
                  { label: "You", pct: p.pct, color: SERIES.you },
                  { label: "Other investors", pct: Math.max(0, investorsPct - p.pct), color: SERIES.others },
                  { label: "92", pct: 100 - investorsPct, color: SERIES.sponsor },
                ]
              : [
                  { label: "You", pct: p.pct, color: SERIES.you, note: "Locks when the raise closes" },
                  { label: "Everyone else", pct: 100 - p.pct, color: SERIES.others },
                ]
          }
        />
        <Funnel units={p.deal.units} placed={p.progress.placedUnits} sold={p.progress.soldUnits} />
        <div className="space-y-3">
          <Recovery inCents={p.funded} backCents={p.earned} label="Earned" />
          <div className="grid grid-cols-2 gap-2 text-sm">
            <div>
              <div className="text-ink-3">Paid</div>
              <div className="num font-semibold">{usd(p.paid, true)}</div>
            </div>
            <div>
              <div className="text-ink-3">On the way</div>
              <div className="num font-semibold">{usd(p.owed, true)}</div>
            </div>
          </div>
        </div>
      </div>
    </Link>
  );
}

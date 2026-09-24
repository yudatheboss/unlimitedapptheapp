import Link from "next/link";
import { notFound } from "next/navigation";
import { requireAdmin } from "@/lib/auth";
import {
  commitmentsFor,
  dealById,
  distributions,
  ledgerFor,
  placementsFor,
  progressFor,
  settlementsFor,
  type DealStatus,
} from "@/lib/queries";
import { investorBreakEvenPct } from "@/lib/deal-math";
import { pct, usd } from "@/lib/money";
import { today } from "@/lib/forms";
import { Flash, PageHead, Section, Stat, StatusBadge, fmtDate } from "@/components/ui";
import { Funnel, Recovery } from "@/components/charts";
import {
  addPlacementAction,
  addSettlementAction,
  advanceDealAction,
  payOwedAction,
  settleCommitmentAction,
  updateDealAction,
} from "../../actions";
import { DealForm } from "../DealForm";

const NEXT_STEP: Partial<Record<DealStatus, { to: DealStatus; label: string; note: string }>> = {
  draft: { to: "open", label: "Open to investors", note: "Investors can see it and commit. The terms lock." },
  open: { to: "funded", label: "Close the raise", note: "Locks the cap table from funded commitments. The unfunded rest is 92's." },
  funded: { to: "selling", label: "Mark selling", note: "Recording the first settlement does this for you." },
  selling: { to: "closed", label: "Close the deal", note: "No more placements or settlements." },
};

export default async function AdminDeal({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string; notice?: string }>;
}) {
  await requireAdmin();
  const { id } = await params;
  const { error, notice } = await searchParams;
  const deal = await dealById(Number(id));
  if (!deal) notFound();

  const progress = (await progressFor([deal])).get(deal.id)!;
  const commitments = await commitmentsFor({ dealId: deal.id });
  const ledger = await ledgerFor(deal.id, progress.received);
  const placements = await placementsFor(deal.id);
  const settlements = await settlementsFor(deal.id);
  const paid = await distributions({ dealId: deal.id });
  const owedTotal = ledger.reduce((a, l) => a + l.owed, 0);
  const step = NEXT_STEP[deal.status];
  const active = deal.status === "funded" || deal.status === "selling";

  return (
    <div className="space-y-6">
      <Link href="/admin" className="text-sm text-ink-3 hover:text-ink">
        ← Overview
      </Link>
      <PageHead
        title={deal.name}
        sub={
          <span className="inline-flex flex-wrap items-center gap-2">
            <StatusBadge status={deal.status} /> <span>{deal.summary}</span>
          </span>
        }
        action={
          <Link href={`/deals/${deal.slug}`} className="btn-quiet">
            Investor view
          </Link>
        }
      />
      <Flash error={error} notice={notice} />

      {step ? (
        <div className="card flex flex-wrap items-center justify-between gap-4 p-5">
          <div>
            <div className="font-semibold">Next: {step.label}</div>
            <div className="text-sm text-ink-2">{step.note}</div>
          </div>
          <form action={advanceDealAction}>
            <input type="hidden" name="deal_id" value={deal.id} />
            <input type="hidden" name="to" value={step.to} />
            <button className="btn">{step.label}</button>
          </form>
        </div>
      ) : null}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Raise" value={usd(progress.capital, true)} sub={`Investor break-even ${pct(investorBreakEvenPct(deal))} sold`} />
        <Stat label="Funded" value={usd(progress.funded, true)} sub={progress.pending ? `${usd(progress.pending, true)} pending` : undefined} />
        <Stat label="Received" value={usd(progress.received, true)} sub={`${progress.settlements} settlement${progress.settlements === 1 ? "" : "s"}`} />
        <Stat label="Owed to investors" value={usd(owedTotal, true)} />
      </div>

      <Section title="Commitments">
        {commitments.length === 0 ? (
          <p className="text-sm text-ink-3">No commitments yet.</p>
        ) : (
          <table className="tbl">
            <thead>
              <tr>
                <th>Investor</th>
                <th>Date</th>
                <th className="r">Amount</th>
                <th>Status</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {commitments.map((c) => (
                <tr key={c.id}>
                  <td>
                    <div className="font-medium">{c.user_name}</div>
                    <div className="text-xs text-ink-3">{c.user_email}</div>
                  </td>
                  <td>{fmtDate(c.created_at)}</td>
                  <td className="r num">{usd(c.amount_cents)}</td>
                  <td>{c.status === "funded" ? `Funded ${fmtDate(c.funded_at)}` : c.status === "pending" ? "Awaiting wire" : "Cancelled"}</td>
                  <td className="r">
                    {c.status === "pending" && deal.status === "open" ? (
                      <form action={settleCommitmentAction} className="flex justify-end gap-2">
                        <input type="hidden" name="commitment_id" value={c.id} />
                        <button name="verdict" value="funded" className="btn !py-1.5 text-sm">Wire received</button>
                        <button name="verdict" value="cancelled" className="btn-quiet">Cancel</button>
                      </form>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Section>

      <Section
        title="Cap table and payouts"
        aside={ledger.length ? <span className="text-sm text-ink-3">Locked {fmtDate(deal.funded_at)}</span> : null}
      >
        {ledger.length === 0 ? (
          <p className="text-sm text-ink-3">The cap table is written when you close the raise.</p>
        ) : (
          <>
            <table className="tbl">
              <thead>
                <tr>
                  <th>Holder</th>
                  <th className="r">Stake</th>
                  <th className="r">Put in</th>
                  <th className="r">Earned</th>
                  <th className="r">Paid</th>
                  <th className="r">Owed</th>
                </tr>
              </thead>
              <tbody>
                {ledger.map((l) => (
                  <tr key={l.user_id ?? "92"}>
                    <td className="font-medium">{l.name}</td>
                    <td className="r num">{pct(l.pct, 3)}</td>
                    <td className="r num">{usd(l.invested)}</td>
                    <td className="r num">{usd(l.earned)}</td>
                    <td className="r num">{l.user_id === null ? "" : usd(l.paid)}</td>
                    <td className="r num font-semibold">{l.user_id === null ? "" : usd(l.owed)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {owedTotal > 0 ? (
              <form action={payOwedAction} className="mt-5 grid gap-3 rounded-2xl bg-surface-2 p-4 sm:grid-cols-[auto_1fr_auto] sm:items-end">
                <input type="hidden" name="deal_id" value={deal.id} />
                <div>
                  <label className="label" htmlFor="paid_on">Paid on</label>
                  <input className="field" type="date" id="paid_on" name="paid_on" defaultValue={today()} required />
                </div>
                <div>
                  <label className="label" htmlFor="reference">Reference</label>
                  <input className="field" id="reference" name="reference" placeholder="Wire batch or note" />
                </div>
                <button className="btn">Record {usd(owedTotal)} paid</button>
              </form>
            ) : null}
            {paid.length > 0 ? (
              <details className="mt-5">
                <summary className="cursor-pointer text-sm font-semibold text-ink-2">{paid.length} payouts recorded</summary>
                <table className="tbl mt-2">
                  <tbody>
                    {paid.map((p) => (
                      <tr key={p.id}>
                        <td>{fmtDate(p.paid_on)}</td>
                        <td>{p.user_name}</td>
                        <td className="text-ink-3">{p.reference ?? ""}</td>
                        <td className="r num">{usd(p.amount_cents)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </details>
            ) : null}
          </>
        )}
      </Section>

      <div className="grid gap-6 lg:grid-cols-2">
        <Section title="Stock">
          <Funnel units={deal.units} placed={progress.placedUnits} sold={progress.soldUnits} />
          {active ? (
            <form action={addPlacementAction} className="mt-5 grid gap-3 sm:grid-cols-[1fr_1fr] sm:items-end">
              <input type="hidden" name="deal_id" value={deal.id} />
              <div>
                <label className="label" htmlFor="units">Units sent to seller</label>
                <input className="field" id="units" name="units" inputMode="numeric" required />
              </div>
              <div>
                <label className="label" htmlFor="placed_on">Date</label>
                <input className="field" type="date" id="placed_on" name="placed_on" defaultValue={today()} required />
              </div>
              <div className="sm:col-span-2">
                <label className="label" htmlFor="pnote">Note</label>
                <input className="field" id="pnote" name="note" placeholder="Order number, pallet count" />
              </div>
              <button className="btn-quiet sm:col-span-2">Record placement</button>
            </form>
          ) : null}
          {placements.length > 0 ? (
            <table className="tbl mt-5">
              <tbody>
                {placements.map((p) => (
                  <tr key={p.id}>
                    <td>{fmtDate(p.placed_on)}</td>
                    <td className="text-ink-3">{p.note ?? ""}</td>
                    <td className="r num">{Number(p.units).toLocaleString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : null}
        </Section>

        <Section title="Settlements from the seller">
          <Recovery inCents={progress.capital} backCents={progress.received} label="Received" />
          {active ? (
            <form action={addSettlementAction} className="mt-5 grid gap-3 sm:grid-cols-2 sm:items-end">
              <input type="hidden" name="deal_id" value={deal.id} />
              <div>
                <label className="label" htmlFor="settled_on">Date</label>
                <input className="field" type="date" id="settled_on" name="settled_on" defaultValue={today()} required />
              </div>
              <div>
                <label className="label" htmlFor="units_sold">Units sold</label>
                <input className="field" id="units_sold" name="units_sold" inputMode="numeric" required />
              </div>
              <div>
                <label className="label" htmlFor="received">Received ($)</label>
                <input className="field" id="received" name="received" inputMode="decimal" required />
              </div>
              <div>
                <label className="label" htmlFor="gross_sales">Gross sales ($, optional)</label>
                <input className="field" id="gross_sales" name="gross_sales" inputMode="decimal" />
              </div>
              <div className="sm:col-span-2">
                <label className="label" htmlFor="sref">Reference</label>
                <input className="field" id="sref" name="reference" placeholder="Settlement or wire number" />
              </div>
              <p className="text-xs text-ink-3 sm:col-span-2">Received is the amount that arrived in the deal account, after the seller&apos;s split and fees.</p>
              <button className="btn-quiet sm:col-span-2">Record settlement</button>
            </form>
          ) : null}
          {settlements.length > 0 ? (
            <table className="tbl mt-5">
              <thead>
                <tr>
                  <th>Date</th>
                  <th className="r">Units</th>
                  <th className="r">Received</th>
                </tr>
              </thead>
              <tbody>
                {settlements.map((s) => (
                  <tr key={s.id}>
                    <td>
                      {fmtDate(s.settled_on)}
                      {s.reference ? <div className="text-xs text-ink-3">{s.reference}</div> : null}
                    </td>
                    <td className="r num">{Number(s.units_sold).toLocaleString()}</td>
                    <td className="r num">{usd(s.received_cents)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : null}
        </Section>
      </div>

      <Section title="Edit deal">
        <DealForm deal={deal} action={updateDealAction} submit="Save" locked={deal.status !== "draft"} />
      </Section>
    </div>
  );
}

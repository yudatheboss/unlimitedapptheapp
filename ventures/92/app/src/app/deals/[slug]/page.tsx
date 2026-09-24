import Link from "next/link";
import { notFound } from "next/navigation";
import { requireApproved } from "@/lib/auth";
import {
  commitmentsFor,
  dealBySlug,
  ledgerFor,
  progressFor,
  stakesFor,
} from "@/lib/queries";
import {
  capitalCents,
  dealBreakEvenPct,
  investorBreakEvenPct,
  projectedGrossCents,
  projectedPoolCents,
  projectionTable,
  stakeForInvestment,
} from "@/lib/deal-math";
import { multiple, pct, usd } from "@/lib/money";
import { Flash, Section, Stat, StatusBadge, fmtDate } from "@/components/ui";
import { Funnel, Ownership, Recovery, SERIES } from "@/components/charts";
import { commitAction, withdrawAction } from "../actions";

export default async function DealPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ error?: string; notice?: string }>;
}) {
  const me = await requireApproved();
  const { slug } = await params;
  const { error, notice } = await searchParams;
  const deal = await dealBySlug(slug);
  if (!deal || (deal.status === "draft" && me.role !== "admin")) notFound();

  const progress = (await progressFor([deal])).get(deal.id)!;
  const mine = me.role === "investor" ? await commitmentsFor({ dealId: deal.id, userId: me.id }) : [];
  const stakes = await stakesFor(deal.id);
  const ledger = stakes.length ? await ledgerFor(deal.id, progress.received) : [];
  const myRow = ledger.find((l) => l.user_id === me.id);

  const cap = capitalCents(deal);
  const pool = projectedPoolCents(deal);
  const invPool = deal.investor_pool_pct;
  const raised = progress.funded + progress.pending;
  const myLive = mine.filter((c) => c.status !== "cancelled");
  const myCommitted = myLive.reduce((a, c) => a + c.amount_cents, 0);
  const myPending = mine.filter((c) => c.status === "pending");
  const myPct = myRow ? myRow.pct : stakeForInvestment(deal, myCommitted);
  const perTenK = stakeForInvestment(deal, 1_000_000);
  const investorsTotalPct = stakes.filter((s) => s.user_id !== null).reduce((a, s) => a + s.pct, 0);

  return (
    <div className="space-y-6">
      <div>
        <Link href="/deals" className="text-sm text-ink-3 hover:text-ink">
          ← All deals
        </Link>
      </div>
      <Flash error={error} notice={notice} />

      <section className="rounded-3xl bg-hero p-6 text-hero-ink sm:p-10">
        <div className="flex flex-wrap items-center gap-3">
          <StatusBadge status={deal.status} />
          {deal.category ? <span className="text-sm text-hero-ink-2">{deal.category}</span> : null}
        </div>
        <h1 className="mt-3 text-3xl font-semibold tracking-tight sm:text-5xl">{deal.name}</h1>
        <p className="mt-3 max-w-3xl text-lg text-hero-ink-2">{deal.summary}</p>
        <dl className="mt-8 grid grid-cols-2 gap-x-6 gap-y-5 sm:grid-cols-4">
          <HeroFigure label="Raise" value={usd(cap, true)} />
          <HeroFigure label="Investors hold" value={`${pct(invPool)} of the pool`} />
          <HeroFigure label="Your break-even" value={`${pct(investorBreakEvenPct(deal))} sold`} />
          <HeroFigure label="If every unit sells" value={multiple(projectionTable(deal, [100])[0].multiple)} />
        </dl>
      </section>

      {myLive.length > 0 || myRow ? (
        <Section title="Your position" aside={<span className="text-sm text-ink-3">{myRow ? "Stake locked" : "Stake locks when the raise closes"}</span>}>
          <div className="grid gap-6 lg:grid-cols-[auto_1fr]">
            <Ownership
              slices={
                stakes.length
                  ? [
                      { label: "You", pct: myPct, color: SERIES.you },
                      { label: "Other investors", pct: Math.max(0, investorsTotalPct - myPct), color: SERIES.others },
                      { label: "92", pct: 100 - investorsTotalPct, color: SERIES.sponsor },
                    ]
                  : [
                      { label: "You", pct: myPct, color: SERIES.you },
                      { label: "Everyone else", pct: 100 - myPct, color: SERIES.others },
                    ]
              }
            />
            <div className="grid content-start gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <Stat label="Put in" value={usd(myRow?.invested ?? myCommitted, true)} sub={myPending.length ? `${usd(myPending.reduce((a, c) => a + c.amount_cents, 0), true)} awaiting wire` : undefined} />
              <Stat label="Your stake" value={pct(myPct, 2)} sub="of the owners' pool" />
              <Stat label="Earned" value={usd(myRow?.earned ?? 0, true)} tone={myRow && myRow.earned > 0 ? "good" : undefined} />
              <Stat label="Paid to you" value={usd(myRow?.paid ?? 0, true)} sub={myRow && myRow.owed > 0 ? `${usd(myRow.owed)} on the way` : undefined} />
            </div>
          </div>
          {myRow ? (
            <div className="mt-6">
              <Recovery inCents={myRow.invested} backCents={myRow.earned} label="Earned" />
            </div>
          ) : null}

          {myPending.length > 0 ? (
            <div className="mt-6 rounded-2xl border border-edge bg-surface-2 p-5">
              <div className="font-semibold">Wire instructions</div>
              <p className="mt-1 text-sm text-ink-2">
                Send each amount below to this deal&apos;s account. Include your full name in the reference. We mark a
                commitment funded when the money arrives.
              </p>
              <pre className="mt-3 whitespace-pre-wrap rounded-xl bg-surface p-4 font-mono text-sm">{deal.wire_instructions}</pre>
              <p className="mt-3 text-xs text-ink-3">
                We will never change these instructions by email. If you receive different instructions anywhere else,
                call us before you send anything.
              </p>
            </div>
          ) : null}

          {mine.length > 0 ? (
            <div className="mt-6">
              <table className="tbl">
                <thead>
                  <tr>
                    <th>Committed</th>
                    <th className="r">Amount</th>
                    <th>Status</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {mine.map((c) => (
                    <tr key={c.id}>
                      <td>{fmtDate(c.created_at)}</td>
                      <td className="r num">{usd(c.amount_cents)}</td>
                      <td>
                        {c.status === "funded" ? `Funded ${fmtDate(c.funded_at)}` : c.status === "pending" ? "Awaiting wire" : "Withdrawn"}
                      </td>
                      <td className="r">
                        {c.status === "pending" && deal.status === "open" ? (
                          <form action={withdrawAction}>
                            <input type="hidden" name="commitment_id" value={c.id} />
                            <button className="text-sm font-semibold text-bad hover:underline">Withdraw</button>
                          </form>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </Section>
      ) : null}

      {deal.status === "open" && me.role === "investor" ? (
        <Section title="Commit to this deal">
          <div className="grid gap-6 md:grid-cols-2">
            <form action={commitAction} className="space-y-4">
              <input type="hidden" name="deal_id" value={deal.id} />
              <div>
                <label className="label" htmlFor="amount">Amount (USD)</label>
                <input className="field num text-lg" id="amount" name="amount" inputMode="decimal" placeholder={usd(Math.max(deal.min_ticket_cents, 100), true)} required />
                <p className="mt-1.5 text-xs text-ink-3">
                  Minimum {usd(deal.min_ticket_cents, true)}. {usd(progress.remaining, true)} left in this raise.
                </p>
              </div>
              <button className="btn w-full" disabled={progress.remaining <= 0}>
                {progress.remaining > 0 ? "Commit" : "Raise is full"}
              </button>
            </form>
            <div className="rounded-2xl bg-surface-2 p-5 text-sm text-ink-2">
              <p>
                Every <span className="font-semibold text-ink">$10,000</span> buys{" "}
                <span className="num font-semibold text-ink">{pct(perTenK, 3)}</span> of the owners&apos; pool. You are
                paid that share of every settlement from the first sale.
              </p>
              <p className="mt-3">
                Your commitment is held until your wire arrives. You can withdraw it until then.
              </p>
            </div>
          </div>
        </Section>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-2">
        <Section title="Where the stock is">
          <Funnel units={deal.units} placed={progress.placedUnits} sold={progress.soldUnits} />
          <p className="mt-4 text-xs text-ink-3">Updated with every settlement from the seller.</p>
        </Section>
        <Section title="Money back to the deal">
          <Recovery inCents={cap} backCents={progress.received} label="Received" />
          <dl className="mt-5 grid grid-cols-2 gap-4 text-sm">
            <div>
              <dt className="text-ink-3">Settlements</dt>
              <dd className="num font-semibold">{progress.settlements}</dd>
            </div>
            <div>
              <dt className="text-ink-3">Raised</dt>
              <dd className="num font-semibold">
                {usd(raised, true)} <span className="font-normal text-ink-3">of {usd(cap, true)}</span>
              </dd>
            </div>
          </dl>
        </Section>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Section title="The terms">
          <table className="tbl">
            <tbody>
              <Row k="Units in the lot" v={deal.units.toLocaleString()} />
              <Row k="Cost per unit" v={usd(deal.unit_cost_cents)} />
              <Row k="Freight" v={usd(deal.freight_cents, true)} />
              {deal.other_costs_cents > 0 ? <Row k="Other costs" v={usd(deal.other_costs_cents, true)} /> : null}
              <Row k="Total raise" v={usd(cap, true)} strong />
              <Row k="Seller" v={deal.seller ?? "To be confirmed"} />
              <Row k="Seller's split" v={`${pct(deal.seller_split_pct)} of sales after fees`} />
              <Row k="Marketplace fees (assumed)" v={pct(deal.platform_fee_pct)} />
              <Row k="Investors' share of the pool" v={pct(deal.investor_pool_pct)} />
              <Row k="92's share of the pool" v={pct(100 - deal.investor_pool_pct)} />
              <Row k="Minimum commitment" v={usd(deal.min_ticket_cents, true)} />
            </tbody>
          </table>
          <p className="mt-4 text-xs leading-relaxed text-ink-3">
            The split is fixed. Each settlement is divided by the stakes on the day it arrives. Nobody is repaid ahead
            of anybody else, and 92 is paid its share from the first sale.
          </p>
        </Section>

        <Section title="Projection" aside={<span className="rounded-full bg-warn-bg px-2 py-0.5 text-xs font-semibold text-warn">Estimate</span>}>
          <p className="mb-4 text-sm text-ink-2">
            If units sell at <span className="num font-semibold text-ink">{usd(deal.projected_unit_price_cents)}</span>{" "}
            each, the lot brings in {usd(projectedGrossCents(deal), true)} and{" "}
            <span className="num font-semibold text-ink">{usd(pool, true)}</span> reaches the owners after fees and the
            seller.
          </p>
          <table className="tbl">
            <thead>
              <tr>
                <th>Sold</th>
                <th className="r">To investors</th>
                <th className="r">Per $1 in</th>
              </tr>
            </thead>
            <tbody>
              {projectionTable(deal).map((r) => (
                <tr key={r.sellThroughPct}>
                  <td className="num">{r.sellThroughPct}%</td>
                  <td className="r num">{usd(r.investorsCents, true)}</td>
                  <td className={`r num font-semibold ${r.multiple >= 1 ? "text-good" : "text-bad"}`}>{multiple(r.multiple)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="mt-4 grid grid-cols-2 gap-3 text-sm">
            <div className="rounded-xl bg-surface-2 p-3">
              <div className="text-ink-3">Deal break-even</div>
              <div className="num font-semibold">{pct(dealBreakEvenPct(deal))} sold</div>
            </div>
            <div className="rounded-xl bg-surface-2 p-3">
              <div className="text-ink-3">Investor break-even</div>
              <div className="num font-semibold">{pct(investorBreakEvenPct(deal))} sold</div>
            </div>
          </div>
          <p className="mt-4 text-xs leading-relaxed text-ink-3">
            This is arithmetic on the assumptions above. It is not a forecast or a promise. Prices, fees and how much
            of the lot sells can all come in lower, and the deal can lose money.
          </p>
        </Section>
      </div>

      {deal.description ? (
        <Section title="About this lot">
          <div className="whitespace-pre-wrap text-ink-2">{deal.description}</div>
          {deal.supplier ? <p className="mt-4 text-sm text-ink-3">Sourced from {deal.supplier}.</p> : null}
        </Section>
      ) : null}
    </div>
  );
}

function HeroFigure({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-sm text-hero-ink-2">{label}</dt>
      <dd className="num mt-1 text-xl font-semibold sm:text-2xl">{value}</dd>
    </div>
  );
}

function Row({ k, v, strong }: { k: string; v: string; strong?: boolean }) {
  return (
    <tr>
      <td className="text-ink-2">{k}</td>
      <td className={`r num ${strong ? "font-semibold" : ""}`}>{v}</td>
    </tr>
  );
}

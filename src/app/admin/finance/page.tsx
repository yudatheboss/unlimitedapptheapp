/* scope-ok: Finance is the owner's whole-business view and sums both buildings
   deliberately. Per-building costs and payroll are read through the scoped calls
   in metrics.ts. */
import Link from "next/link";
import { currentWarehouse, currentView } from "@/lib/warehouse";
import { canWrite, requireFinanceView } from "@/lib/auth";
import { db } from "@/lib/db";
import type { Expense } from "@/lib/types";
import { money2, fmtDate, resolveRange, shiftYmd } from "@/lib/format";
import { clientRevenueInRange, expensesByCategory, payrollInRange } from "@/lib/metrics";
import {
  amazonBalance, feeBreakdown, ledgerFor, moneyByModel, moneySummary, payouts,
  refundsByReason, returnLabelCosts, settledShare, type LineKey,
} from "@/lib/amazon-money";
import { financeSeries, type FinanceDay } from "@/lib/finance-series";
import { reasonInfo, FAULT_LABEL } from "@/lib/return-reasons";
import { BUSINESS_START } from "@/lib/business";
import { dataHealth } from "@/lib/data-health";
import { Card, tdCls, thCls } from "@/components/ui";
import { DataHealthBanner } from "@/components/DataHealthBanner";
import { DateRangePicker } from "@/components/DateRangePicker";
import TrendChart from "./TrendChart";
import { Waterfall, type Step } from "./Waterfall";
import { deleteExpenseAction } from "./actions";
import { ExpenseFiler } from "./ExpenseFiler";

export const dynamic = "force-dynamic";

/**
 * Finance. One question at a time, and every figure on it is a graph.
 *
 * **One basis: the day the customer ordered.** That is the only basis that
 * reconciles with Amazon's own Business Reports — the owner compared the two and
 * they disagreed by 44% when the page dated by settlement instead.
 *
 * The page reads top to bottom as four questions:
 *
 *   1. Am I making money?      one number, and the graph of how it got there
 *   2. Where did it go?        the waterfall, read left to right
 *   3. What should I fix?      only what is actionable, only when true
 *   4. What is in the bank?    cash, as opposed to everything above it
 *
 * **Every number here is a line on the same chart.** Before, the headline profit
 * had no graph at all while some of the smaller lines did, and Payroll and
 * Expenses were dead ends you could not click. That taught the reader that the
 * page was a pile of unrelated widgets. Now there is exactly one chart, always
 * on screen, and clicking any step of the waterfall swaps which line it draws.
 * Profit is what it draws by default, because profit is the headline.
 *
 * The chart sits *above* the waterfall rather than at the bottom of an opened
 * drawer. The shape of the money is the fastest thing on the page to read and it
 * used to be the last thing you reached.
 */

/** Everything the page can draw. `series` names the column in a `FinanceDay`. */
type ViewKey = "profit" | "sold" | "fees" | "refunds" | "clients" | "payroll" | "expenses";

const VIEW: Record<
  ViewKey,
  {
    label: string;
    colour: string;
    /** Days can be either sign, so bars are coloured by sign. */
    signed: boolean;
    series: keyof FinanceDay;
    /** Amazon ledger key, where one exists. Our own costs have no ledger. */
    ledger: LineKey | null;
    blurb: string;
    detail: string;
  }
> = {
  profit: {
    label: "Profit", colour: "#0f172a", signed: true, series: "profit", ledger: null,
    blurb: "What is left after everything below.",
    detail:
      "Amazon's net, plus what we sold to clients directly, less payroll and expenses. Not yet in it: what the machines cost to buy, and what they cost to ship.",
  },
  sold: {
    label: "Sold", colour: "#2a78d6", signed: false, series: "sold", ledger: "sold",
    blurb: "What customers paid, before anything comes off.",
    detail:
      "Principal only. Sales tax is not in it — Amazon collects that from the buyer and remits it, so it was never ours.",
  },
  fees: {
    label: "Amazon's cut", colour: "#e34948", signed: false, series: "fees", ledger: "fees",
    blurb: "Commission and selling fees Amazon kept.",
    detail:
      "Almost entirely referral commission, charged per order line. Amazon's own figure, not a percentage we applied — the rate below is worked out from what was actually taken.",
  },
  refunds: {
    label: "Refunds", colour: "#c2410c", signed: false, series: "refunds", ledger: "refunds",
    blurb: "Money handed back to customers, less the commission Amazon returns with it.",
    detail:
      "This costs more than Amazon's entire commission. The breakdown below is the useful part: a faulty machine is a testing problem, a change of mind is a fee we are not charging, a wrong item is a picking problem.",
  },
  clients: {
    label: "Client sales", colour: "#0891b2", signed: false, series: "clients", ledger: null,
    blurb: "Machines sold in bulk, off Amazon.",
    detail:
      "Priced at the rate agreed with that client on the move, never the catalog price a walk-up customer would pay. Amazon takes no cut of these.",
  },
  payroll: {
    label: "Payroll", colour: "#7c3aed", signed: false, series: "payroll", ledger: null,
    blurb: "What the floor cost to run.",
    detail:
      "Hours come from scans, not a timesheet — a person's first and last scan of the day bound their shift — plus a piece rate on every machine moved forward.",
  },
  expenses: {
    label: "Expenses", colour: "#a16207", signed: false, series: "expenses", ledger: null,
    blurb: "Everything else we paid for.",
    detail: "Entered by hand, dated to the day of the receipt. The full list is at the foot of the page.",
  },
};

const VIEWS = Object.keys(VIEW) as ViewKey[];

export default async function FinancePage({
  searchParams,
}: {
  searchParams: Promise<{ p?: string; from?: string; to?: string; line?: string; error?: string }>;
}) {
  const me = await requireFinanceView();
  const here = await currentWarehouse(me);
  /* **`scope` is the building this page is READING, and 0 means all of them.**
     `here` stays the real building for anything that has to name one. */
  const whView = await currentView(me);
  const scope = whView.all ? 0 : here.id;
  const writable = canWrite(me);
  const sp = await searchParams;
  const range = resolveRange(sp.p || sp.from || sp.to ? sp : { p: "30d" });
  // Profit is the default view, not "nothing selected" — the headline number and
  // the chart under it must always be the same thing.
  const view: ViewKey = VIEWS.includes(sp.line as ViewKey) ? (sp.line as ViewKey) : "profit";
  const info = VIEW[view];

  /* The same window immediately before this one, so the headline says whether
     things are getting better. Skipped when it would reach back past the day the
     business was bought, because that money was the previous owner's. */
  const span = Math.max(1, Math.round((+new Date(range.end) - +new Date(range.start)) / 86_400_000));
  const prevTo = shiftYmd(range.from, -1);
  const prevFrom = shiftYmd(prevTo, -(span - 1));

  /* Sequential on purpose.

     `Promise.all` over these looked like the obvious win and was tried. It is
     not safe here: the connection pool is five, this page has ten queries of its
     own, and two of them fan out further. Under that load backends wedged in
     `ClientRead` for minutes at a time and the page stopped responding at all —
     worse than the slowness it was meant to cure. The speed came from making
     the slow query fast (`settledShare`, 10.5s -> 148ms), not from firing
     everything at once. Leave this alone unless the pool is sized for it. */
  const total = await moneySummary(range.start, range.end);
  const paid = await payouts(range.start, range.end);
  /* Not date-ranged, and must not be: a balance is a fact about now. */
  const bank = await amazonBalance();
  const health = await dataHealth();
  const settled = await settledShare(range.start, range.end);
  const payroll = await payrollInRange(scope, range.start, range.end);
  const categories = await expensesByCategory(scope, range.from, range.to);
  const clients = await clientRevenueInRange(range.start, range.end);
  // Always fetched now: the chart is never absent, so neither is its data.
  const series = await financeSeries(range.start, range.end);
  const prior = prevFrom >= BUSINESS_START ? await priorProfit(prevFrom, prevTo, scope) : null;

  const totalPayroll = payroll.reduce((n, p) => n + p.total, 0);
  const totalExpenses = categories.reduce((n, c) => n + Number(c.total), 0);
  const clientRevenue = Number(clients.revenue ?? 0);
  const profit = total.net + clientRevenue - totalPayroll - totalExpenses;

  // Only fetched when the matching line is open, so the page stays cheap.
  const feeKinds = view === "fees" ? await feeBreakdown(range.start, range.end, total.gross) : [];
  const reasons = view === "refunds" ? await refundsByReason(range.start, range.end) : [];
  const labels = view === "refunds" ? await returnLabelCosts(range.start, range.end) : [];
  const models =
    view === "sold" || view === "profit" ? await moneyByModel(range.start, range.end) : [];
  const ledger = info.ledger ? await ledgerFor(info.ledger, range.start, range.end) : [];

  const href = (k: ViewKey) =>
    `/admin/finance?from=${range.from}&to=${range.to}${k === "profit" ? "" : `&line=${k}`}`;

  // Refunds and the commission credited back are ONE step: they are the same
  // event seen from two sides, and splitting them made the reader do arithmetic.
  const steps: Step[] = [
    step("sold", total.gross),
    step("fees", total.fees),
    step("refunds", total.refunds + total.feesReturned),
    ...(clientRevenue > 0 ? [step("clients", clientRevenue)] : []),
    step("payroll", -totalPayroll),
    step("expenses", -totalExpenses),
  ];
  function step(k: ViewKey, value: number): Step {
    return {
      key: k, label: VIEW[k].label, value, colour: VIEW[k].colour,
      // A cost is a cost even at exactly $0.00, so the direction is declared
      // rather than inferred from the sign.
      out: k !== "sold" && k !== "clients",
      // Clicking the open one returns to profit, so there is always a selection.
      href: href(view === k ? "profit" : k), active: view === k,
    };
  }

  const ourFault = reasons.length
    ? reasons.filter((r) => reasonInfo(r.reason).fault === "us").reduce((n, r) => n + r.refunded, 0)
    : 0;
  const feeable = reasons.filter((r) => reasonInfo(r.reason).restock);
  const sellerLabels = labels.find((l) => l.paidBy === "Seller");

  const points = series.map((d) => ({ day: d.day, value: Number(d[info.series]) }));
  const headline =
    view === "profit" ? profit : (steps.find((s) => s.key === view)?.value ?? 0);

  const ranked =
    view === "sold"
      ? [...models].sort((a, b) => Number(b.gross) - Number(a.gross)).slice(0, 10)
      : view === "profit"
        ? [...models]
            .sort((a, b) => Number(b.net) - Number(a.net))
            .filter((_, i, a) => i < 6 || i >= a.length - 4)
        : [];

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h1 className="text-xl font-bold">Finance</h1>
        <DateRangePicker
          range={range}
          basePath="/admin/finance"
          extra={view === "profit" ? {} : { line: view }}
        />
      </div>

      <DataHealthBanner health={health} />

      {/* 1 — Am I making money?  The headline and its graph are one card, so the
             number can never again be a figure with no shape behind it. */}
      {/* `pane-ink` rather than a second `bg-slate-900` written out here: this is
          the same navy as the dashboard hero and there is now one definition of
          it, so the two headline panels cannot drift apart. */}
      <div className="pane-ink overflow-hidden">
        <div className="p-6 pb-4">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-400">
                {/* The opened line wears its own colour here as well as on the
                    waterfall, so the headline and the step that produced it are
                    visibly the same thing. Profit is the exception: its colour
                    is the navy this panel is made of, so it would be an
                    invisible dot. It borrows the sky the dashboard's throughput
                    line uses, which is the other "this is the headline" accent
                    in the application. */}
                <span
                  className="h-2 w-2 shrink-0 rounded-full"
                  style={{ background: view === "profit" ? "#38bdf8" : VIEW[view].colour }}
                />
                {view === "profit" ? "Profit" : VIEW[view].label} · {range.label.toLowerCase()}
              </div>
              <div className={`mt-1 text-5xl font-bold tabular-nums ${headline < 0 ? "text-red-400" : ""}`}>
                {money2(headline)}
              </div>
            </div>
            {view === "profit" && prior !== null && (
              <Delta now={profit} before={prior} span={span} />
            )}
            {view !== "profit" && (
              <Link
                href={href("profit")}
                className="press rounded-lg border border-ink-edge bg-white/5 px-3 py-2 text-xs font-semibold text-slate-300 transition hover:bg-white/10 hover:text-white"
              >
                ← Back to profit
              </Link>
            )}
          </div>

          <div className="mt-3 max-w-2xl text-sm text-slate-400">
            {view === "profit" ? (
              <>
                {total.units.toLocaleString()} machines sold, after Amazon&apos;s cut, refunds,
                payroll and expenses. Dated by{" "}
                <span className="font-semibold text-slate-300">when the customer ordered</span>,
                which is how Amazon&apos;s own reports count — so these figures reconcile with
                Seller Central.{" "}
                {settled < 0.97 && (
                  <>
                    Amazon has settled{" "}
                    <span className="font-semibold text-slate-300">{(settled * 100).toFixed(0)}%</span>{" "}
                    of this period; fees and refunds on the rest are still arriving, so profit reads
                    better than it will finish.{" "}
                  </>
                )}
                Not yet counted: what the machines cost to buy, and what they cost to ship.
              </>
            ) : (
              <>
                {info.blurb} <span className="text-slate-500">{info.detail}</span>
              </>
            )}
          </div>
        </div>

        {/* The chart is part of the headline card, on the dark ground, so the two
            read as one statement rather than a number and a widget. The strip is
            the ordinary pane colour, not white — a white block inside a navy
            card was the brightest thing on the page and pulled the eye off the
            figure it was there to explain. */}
        <div className="border-t border-ink-edge bg-pane px-3 py-4">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              Day by day
            </span>
            <span className="flex items-center gap-3 text-[11px] text-slate-500">
              <span className="flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-sm" style={{ background: info.signed ? "#15803d" : info.colour }} />
                each day
              </span>
              <span className="flex items-center gap-1.5">
                <span className="h-0.5 w-4 rounded" style={{ background: "#0f172a" }} />
                running total
              </span>
            </span>
          </div>
          <TrendChart data={points} colour={info.colour} signed={info.signed} />
        </div>
      </div>

      {/* 2 — Where did it go?  Every step is clickable; the chart above follows. */}
      <Waterfall steps={steps} into={total.gross} />

      {/* Detail for whatever is selected. Profit gets the model ranking, because
          "which machines actually earn" is the question behind the headline. */}
      {(ranked.length > 0 ||
        feeKinds.length > 0 ||
        reasons.length > 0 ||
        view === "payroll" ||
        view === "expenses" ||
        view === "clients" ||
        ledger.length > 0) && (
        <Card title={`${info.label} — ${money2(headline)}`}>
          {view === "profit" && (
            <p className="-mt-1 text-sm text-slate-500">
              Every machine we sold in this period, ranked by what it kept after Amazon&apos;s cut
              and its own refunds.
            </p>
          )}

          {view === "fees" && feeKinds.length > 0 && (
            <Mini title="What the cut is made of">
              <tbody>
                {feeKinds.map((f) => (
                  <tr key={f.fee} className="border-b border-slate-200/70 transition last:border-0 hover:bg-sky-50/60">
                    <td className={tdCls}>{f.fee}</td>
                    <td className={`${tdCls} text-right tabular-nums text-slate-500`}>{f.count.toLocaleString()}×</td>
                    <td className={`${tdCls} text-right font-semibold tabular-nums text-red-600`}>{money2(f.total)}</td>
                    <td className={`${tdCls} text-right tabular-nums text-slate-500`}>{(f.pctOfSales * 100).toFixed(2)}% of sales</td>
                  </tr>
                ))}
              </tbody>
            </Mini>
          )}

          {view === "refunds" && reasons.length > 0 && (
            <>
              <Mini title="Why the money went back">
                <tbody>
                  {reasons.filter((r) => r.refunded > 0).map((r) => {
                    const i = reasonInfo(r.reason);
                    return (
                      <tr key={r.reason} className="border-b border-slate-200/70 transition last:border-0 hover:bg-sky-50/60">
                        <td className={tdCls}>
                          <div className="font-medium">{i.label}</div>
                          <div className={`text-[11px] ${i.fault === "us" ? "font-semibold text-red-700" : "text-slate-500"}`}>
                            {FAULT_LABEL[i.fault]}
                          </div>
                        </td>
                        <td className={`${tdCls} text-right tabular-nums text-slate-500`}>{r.units}</td>
                        <td className={`${tdCls} text-right font-bold tabular-nums text-red-600`}>{money2(-r.refunded)}</td>
                        <td className={`${tdCls} text-right text-xs`}>
                          {i.restock ? (
                            <span className="rounded bg-sky-100 px-1.5 py-0.5 font-semibold text-sky-900">charge a fee</span>
                          ) : i.claimable ? (
                            <span className="rounded bg-amber-100 px-1.5 py-0.5 font-semibold text-amber-900">claim it back</span>
                          ) : (
                            <span className="text-slate-400">{(r.share * 100).toFixed(0)}%</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </Mini>

              {/* 3 — What should I fix? Sits with the refunds, because that is
                  where everything actionable turned out to be. */}
              {(ourFault > 0 || feeable.length > 0 || (sellerLabels?.cost ?? 0) > 0) && (
                /* A severity stripe rather than another bordered box. This is
                   the only actionable block on the page and it read as one more
                   panel among six; the heavy left edge is what separates "here
                   is a figure" from "here is something to do about it". */
                <div className="mt-4 rounded-lg border border-amber-200 border-l-4 border-l-amber-500 bg-amber-50 p-4">
                  <div className="text-xs font-semibold uppercase tracking-wider text-amber-900">
                    Worth doing something about
                  </div>
                  <ul className="mt-2 flex flex-col gap-1.5 text-sm text-amber-950">
                    {ourFault > 0 && (
                      <li>
                        <span className="font-bold">{money2(ourFault)}</span> of it was our own
                        fault — faulty machines, wrong listings, wrong items picked.
                      </li>
                    )}
                    {feeable.length > 0 && (
                      <li>
                        <span className="font-bold">{feeable.reduce((n, r) => n + r.units, 0)} returns</span>{" "}
                        were the buyer changing their mind and could carry a restocking fee, charged
                        in Seller Central.
                      </li>
                    )}
                    {(sellerLabels?.cost ?? 0) > 0 && (
                      <li>
                        <span className="font-bold">{money2(sellerLabels!.cost)}</span> of return
                        postage we paid for, across {sellerLabels!.count} labels. Who pays is set
                        per listing.
                      </li>
                    )}
                  </ul>
                </div>
              )}
            </>
          )}

          {view === "payroll" && (
            <Mini title={`${payroll.length} ${payroll.length === 1 ? "person" : "people"} worked`}>
              <tbody>
                {payroll.length === 0 && <tr><td className={tdCls}>Nobody worked in this period.</td></tr>}
                {payroll.map((p) => (
                  <tr key={p.employeeId} className="border-b border-slate-200/70 transition last:border-0 hover:bg-sky-50/60">
                    <td className={tdCls}>
                      <Link href={`/admin/employees/${p.employeeId}`} className="press font-medium text-sky-700 hover:underline">
                        {p.name}
                      </Link>
                    </td>
                    <td className={`${tdCls} text-right tabular-nums text-slate-500`}>{p.hours.toFixed(1)} h</td>
                    <td className={`${tdCls} text-right tabular-nums text-slate-500`}>{p.machines} machines</td>
                    <td className={`${tdCls} text-right font-bold tabular-nums`}>{money2(p.total)}</td>
                  </tr>
                ))}
              </tbody>
            </Mini>
          )}

          {view === "expenses" && (
            <Mini title="By category">
              <tbody>
                {categories.length === 0 && <tr><td className={tdCls}>Nothing recorded in this period.</td></tr>}
                {categories.map((c) => (
                  <tr key={c.category} className="border-b border-slate-200/70 transition last:border-0 hover:bg-sky-50/60">
                    <td className={tdCls}>{c.category}</td>
                    <td className={`${tdCls} text-right tabular-nums text-slate-500`}>{c.count}×</td>
                    <td className={`${tdCls} text-right font-bold tabular-nums`}>{money2(c.total)}</td>
                  </tr>
                ))}
              </tbody>
            </Mini>
          )}

          {view === "clients" && (
            <p className="mt-2 text-sm text-slate-600">
              {clients.units.toLocaleString()} machines moved to clients in this period, worth{" "}
              <span className="font-bold">{money2(clientRevenue)}</span>.{" "}
              <Link href="/admin/clients" className="press text-sky-700 hover:underline">See the clients</Link>.
            </p>
          )}

          {ranked.length > 0 && (
            <Mini title={view === "sold" ? "Biggest sellers" : "Best and worst earners"}>
              <tbody>
                {ranked.map((m) => (
                  <tr key={m.model} className="border-b border-slate-200/70 transition last:border-0 hover:bg-sky-50/60">
                    <td className={tdCls}>
                      <div className="font-medium">{m.itemName ?? m.model}</div>
                      <div className="font-mono text-[11px] text-slate-400">{m.model}</div>
                    </td>
                    <td className={`${tdCls} text-right tabular-nums text-slate-500`}>{Number(m.units).toLocaleString()}</td>
                    <td className={`${tdCls} text-right font-bold tabular-nums ${Number(m.net) < 0 ? "text-red-700" : ""}`}>
                      {money2(Number(view === "sold" ? m.gross : m.net))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </Mini>
          )}

          {ledger.length > 0 && (
            <details className="mt-4">
              <summary className="press inline-block cursor-pointer rounded-lg bg-sky-50 px-3 py-1.5 text-xs font-semibold text-sky-800 transition hover:bg-sky-100">
                Show the {ledger.length} most recent ledger entries
              </summary>
              <div className="mt-2 max-h-80 overflow-auto rounded-lg border border-pane-edge">
                <table className="w-full text-sm">
                  <thead className="sticky top-0 bg-pane shadow-[0_1px_0_var(--color-pane-edge)]">
                    <tr>
                      <th className={thCls}>Posted</th>
                      <th className={thCls}>Order</th>
                      <th className={thCls}>Machine</th>
                      <th className={`${thCls} text-right`}>Amount</th>
                    </tr>
                  </thead>
                  <tbody>
                    {ledger.map((r, i) => (
                      <tr key={`${r.order_id}-${i}`} className="border-b border-slate-200/70 transition last:border-0 hover:bg-sky-50/60">
                        <td className={`${tdCls} whitespace-nowrap text-xs text-slate-500`}>{fmtDate(r.posted)}</td>
                        <td className={`${tdCls} font-mono text-[11px]`}>{r.order_id}</td>
                        <td className={`${tdCls} text-xs`}>{r.model ?? r.sku}</td>
                        <td className={`${tdCls} text-right font-semibold tabular-nums ${Number(r.amount) < 0 ? "text-red-600" : ""}`}>
                          {money2(Number(r.amount))}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          )}
        </Card>
      )}

      {/* 4 — What is in the bank? */}
      <Card title="In the bank">
        <div className="flex flex-wrap gap-10">
          <Figure
            label="Paid out"
            value={money2(paid.total)}
            sub={`${paid.count} payouts in this period`}
            tone="text-emerald-700"
          />
          <Figure
            label="Amazon is holding"
            value={money2(bank.balance)}
            sub={
              bank.since
                ? `since ${new Date(bank.since).toLocaleDateString("en-US", { month: "short", day: "numeric" })}`
                : "current balance"
            }
            tone="text-slate-700"
          />
          {bank.lastPaidOn && (
            <Figure
              label="Last payout"
              value={money2(bank.lastPaidAmount)}
              sub={new Date(bank.lastPaidOn).toLocaleDateString("en-US", { month: "short", day: "numeric" })}
              tone="text-slate-500"
            />
          )}
        </div>
        <p className="mt-3 text-xs text-slate-400">
          {/* Read from Amazon's own settlement periods, so it should match Seller
              Central's Payments page to the cent. It is not date-ranged — changing
              the period above will not change it. */}
          Amazon pays out daily. <strong>Paid out</strong> is what actually left in the
          selected period; <strong>Amazon is holding</strong> is today&rsquo;s balance,
          straight off Amazon&rsquo;s open settlement period — the same figure as the
          Payments page in Seller Central.
        </p>
      </Card>

      <ExpensesCard writable={writable} error={sp.error} total={totalExpenses} />

      {range.from < BUSINESS_START && (
        <p className="text-xs text-slate-400">
          Starts 1 May 2026, when the business was bought. Earlier money belonged to the previous
          owner.
        </p>
      )}
    </div>
  );
}

/** Profit for a window, computed exactly as the headline is. */
async function priorProfit(from: string, to: string, warehouseId: number): Promise<number> {
  const r = resolveRange({ from, to });
  const m = await moneySummary(r.start, r.end);
  const payroll = await payrollInRange(warehouseId, r.start, r.end);
  const categories = await expensesByCategory(warehouseId, r.from, r.to);
  const clients = await clientRevenueInRange(r.start, r.end);
  const pay = payroll.reduce((n, p) => n + p.total, 0);
  const exp = categories.reduce((n, c) => n + Number(c.total), 0);
  return m.net + Number(clients.revenue ?? 0) - pay - exp;
}

/**
 * How this period compares with the one before it.
 *
 * A headline figure alone cannot say whether it is good. The same length of time
 * immediately before is the only comparison that needs no explaining.
 */
function Delta({ now, before, span }: { now: number; before: number; span: number }) {
  const diff = now - before;
  const pct = before !== 0 ? (diff / Math.abs(before)) * 100 : null;
  const up = diff >= 0;
  return (
    <div className="text-right">
      <div className={`text-sm font-bold tabular-nums ${up ? "text-emerald-400" : "text-red-400"}`}>
        {up ? "▲" : "▼"} {money2(Math.abs(diff))}
        {pct !== null && <span className="ml-1 font-semibold">({Math.abs(pct).toFixed(0)}%)</span>}
      </div>
      {/* `slate-500` is 2.4:1 on the navy this sits on. The lighter grey is the
          one that belongs on a dark panel. */}
      <div className="text-[11px] tabular-nums text-slate-400">
        vs {money2(before)} the previous {span} days
      </div>
    </div>
  );
}

function Figure({ label, value, sub, tone }: { label: string; value: string; sub: string; tone: string }) {
  return (
    <div>
      <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">{label}</div>
      <div className={`mt-1 text-3xl font-bold tabular-nums ${tone}`}>{value}</div>
      <div className="text-xs text-slate-400">{sub}</div>
    </div>
  );
}

/** A small table inside an opened line. No headers — the labels carry it. */
function Mini({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="mt-4">
      <div className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-500">{title}</div>
      <div className="overflow-x-auto rounded-lg border border-pane-edge">
        <table className="w-full text-sm">{children}</table>
      </div>
    </div>
  );
}

async function ExpensesCard({
  writable, error, total,
}: { writable: boolean; error?: string; total: number }) {
  const conn = await db();
  const rows = await conn.all<Expense & { entered_by_name: string | null }>(
    `SELECT e.*, emp.name AS entered_by_name FROM expenses e
     LEFT JOIN employees emp ON emp.id = e.entered_by
     ORDER BY e.date DESC, e.id DESC LIMIT 100`
  );
  return (
    <details className="pane">
      <summary className="press cursor-pointer rounded-xl px-4 py-3 text-sm font-semibold text-slate-700 transition hover:bg-slate-500/5">
        Add or review expenses ·{" "}
        <span className="tabular-nums">{money2(total)}</span> in this period
      </summary>
      <div className="border-t border-pane-edge p-4">
        {error && (
          <div className="mb-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
            {error === "big" ? "That file is larger than 25MB. The expense was not saved."
              : error === "type" ? "An invoice must be a PDF or a photo. The expense was not saved."
              : error === "upload" ? "The file could not be uploaded, so the expense was not saved."
              : "Description, a category, a positive amount and a date are required."}
          </div>
        )}

        {writable && <ExpenseFiler />}


        <table className="w-full">
          <tbody>
            {rows.length === 0 && <tr><td className={tdCls}>Nothing recorded yet.</td></tr>}
            {rows.map((e) => (
              <tr key={e.id} className="border-b border-slate-200/70 transition last:border-0 hover:bg-sky-50/60">
                <td className={tdCls}>
                  <div className="font-medium">{e.description}</div>
                  <div className="text-[11px] text-slate-400">{e.category} · {fmtDate(`${e.date}T12:00:00Z`)}</div>
                </td>
                <td className={`${tdCls} text-right font-bold tabular-nums`}>{money2(Number(e.amount))}</td>
                {writable && (
                  <td className={`${tdCls} text-right`}>
                    <form action={deleteExpenseAction}>
                      <input type="hidden" name="id" value={e.id} />
                      <button className="press rounded-md px-2 py-1 text-xs font-semibold text-slate-400 transition hover:bg-red-50 hover:text-red-700">
                        Remove
                      </button>
                    </form>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

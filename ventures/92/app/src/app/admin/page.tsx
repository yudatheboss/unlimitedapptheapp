import Link from "next/link";
import { requireAdmin } from "@/lib/auth";
import { commitmentsFor, investors, listDeals, progressFor, recentEvents } from "@/lib/queries";
import { usd, usdShort } from "@/lib/money";
import { Empty, PageHead, Section, Stat, StatusBadge, fmtDate } from "@/components/ui";

export default async function AdminHome() {
  await requireAdmin();
  const deals = await listDeals(["draft", "open", "funded", "selling", "closed"]);
  const progress = await progressFor(deals);
  const pending = await commitmentsFor({ status: "pending" });
  const people = await investors();
  const events = await recentEvents(15);

  const toReview = people.filter((p) => p.submitted_at && (!p.reviewed_at || p.submitted_at > p.reviewed_at));
  const approved = people.filter((p) => p.decision === "approved").length;
  let funded = 0;
  let received = 0;
  for (const p of progress.values()) {
    funded += p.funded;
    received += p.received;
  }

  return (
    <div className="space-y-6">
      <PageHead
        title="Overview"
        action={
          <Link href="/admin/deals/new" className="btn">
            New deal
          </Link>
        }
      />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Capital funded" value={usd(funded, true)} sub={`${deals.length} deal${deals.length === 1 ? "" : "s"}`} />
        <Stat label="Received from sellers" value={usd(received, true)} />
        <Stat label="Awaiting wires" value={usd(pending.reduce((a, c) => a + c.amount_cents, 0), true)} sub={`${pending.length} commitment${pending.length === 1 ? "" : "s"}`} />
        <Stat label="Approved investors" value={approved} sub={toReview.length ? `${toReview.length} to review` : undefined} />
      </div>

      {toReview.length > 0 || pending.length > 0 ? (
        <div className="grid gap-6 lg:grid-cols-2">
          {toReview.length > 0 ? (
            <Section title="Investors to review" aside={<Link href="/admin/investors" className="text-sm font-semibold text-accent">Review</Link>}>
              <ul className="divide-y divide-edge text-sm">
                {toReview.slice(0, 6).map((p) => (
                  <li key={p.id} className="flex justify-between gap-3 py-2">
                    <span className="font-medium">{p.name}</span>
                    <span className="text-ink-3">{fmtDate(p.submitted_at)}</span>
                  </li>
                ))}
              </ul>
            </Section>
          ) : null}
          {pending.length > 0 ? (
            <Section title="Wires to confirm">
              <ul className="divide-y divide-edge text-sm">
                {pending.slice(0, 8).map((c) => (
                  <li key={c.id} className="flex justify-between gap-3 py-2">
                    <Link href={`/admin/deals/${c.deal_id}`} className="font-medium hover:underline">{c.user_name}</Link>
                    <span className="num">{usd(c.amount_cents)}</span>
                  </li>
                ))}
              </ul>
            </Section>
          ) : null}
        </div>
      ) : null}

      <Section title="Deals">
        {deals.length === 0 ? (
          <Empty title="No deals yet" body="Create the first deal. It stays a draft until you open it." href="/admin/deals/new" cta="New deal" />
        ) : (
          <table className="tbl">
            <thead>
              <tr>
                <th>Deal</th>
                <th>Status</th>
                <th className="r">Raise</th>
                <th className="r">Funded</th>
                <th className="r">Sold</th>
                <th className="r">Received</th>
              </tr>
            </thead>
            <tbody>
              {deals.map((d) => {
                const p = progress.get(d.id)!;
                return (
                  <tr key={d.id}>
                    <td>
                      <Link href={`/admin/deals/${d.id}`} className="font-semibold hover:underline">{d.name}</Link>
                    </td>
                    <td><StatusBadge status={d.status} /></td>
                    <td className="r num">{usdShort(p.capital)}</td>
                    <td className="r num">{usdShort(p.funded)}</td>
                    <td className="r num">{p.soldUnits.toLocaleString()}</td>
                    <td className="r num">{usdShort(p.received)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </Section>

      <Section title="Activity">
        {events.length === 0 ? (
          <p className="text-sm text-ink-3">Nothing yet.</p>
        ) : (
          <ul className="divide-y divide-edge text-sm">
            {events.map((e) => (
              <li key={e.id} className="flex flex-wrap justify-between gap-x-4 gap-y-0.5 py-2">
                <span>
                  <span className="font-medium">{e.actor ?? "System"}</span>{" "}
                  <span className="text-ink-2">{e.kind.replaceAll("_", " ")}</span>
                  {e.subject && e.subject !== e.actor ? <span className="text-ink-2"> · {e.subject}</span> : null}
                  {e.deal ? <span className="text-ink-2"> · {e.deal}</span> : null}
                  {e.detail ? <span className="text-ink-3"> · {e.detail}</span> : null}
                </span>
                <span className="text-ink-3">{fmtDate(e.created_at)}</span>
              </li>
            ))}
          </ul>
        )}
      </Section>
    </div>
  );
}

import Link from "next/link";
import { redirect } from "next/navigation";
import { requireApproved } from "@/lib/auth";
import { distributions } from "@/lib/queries";
import { usd } from "@/lib/money";
import { Empty, PageHead, fmtDate } from "@/components/ui";

export default async function Payouts() {
  const me = await requireApproved();
  if (me.role === "admin") redirect("/admin");
  const rows = await distributions({ userId: me.id });
  const total = rows.reduce((a, r) => a + r.amount_cents, 0);

  return (
    <div>
      <PageHead title="Payouts" sub={rows.length ? `${usd(total)} paid to you across ${rows.length} payment${rows.length === 1 ? "" : "s"}.` : undefined} />
      {rows.length === 0 ? (
        <Empty title="No payouts yet" body="When a deal you are in receives money from the seller, your share is paid out and listed here." />
      ) : (
        <div className="card overflow-hidden">
          <table className="tbl">
            <thead>
              <tr>
                <th>Date</th>
                <th>Deal</th>
                <th>Reference</th>
                <th className="r">Amount</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td>{fmtDate(r.paid_on)}</td>
                  <td>
                    <Link href={`/deals/${r.deal_slug}`} className="font-medium hover:underline">
                      {r.deal_name}
                    </Link>
                  </td>
                  <td className="text-ink-3">{r.reference ?? ""}</td>
                  <td className="r num font-semibold">{usd(r.amount_cents)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

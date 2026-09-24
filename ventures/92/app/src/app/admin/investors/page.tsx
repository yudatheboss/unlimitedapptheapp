import { headers } from "next/headers";
import { requireAdmin } from "@/lib/auth";
import { investors, openInvites } from "@/lib/queries";
import { Flash, PageHead, Section, fmtDate } from "@/components/ui";
import { createInviteAction, revokeInviteAction, reviewInvestorAction } from "../actions";

const BASIS: Record<string, string> = {
  income: "Income",
  net_worth: "Net worth over $1M",
  license: "Series 7, 65 or 82",
  entity_assets: "Entity assets over $5M",
  entity_owners: "All owners accredited",
};

export default async function Investors({ searchParams }: { searchParams: Promise<{ error?: string; notice?: string }> }) {
  await requireAdmin();
  const { error, notice } = await searchParams;
  const people = await investors();
  const invites = await openInvites();
  const h = await headers();
  const origin = `${h.get("x-forwarded-proto") ?? "http"}://${h.get("host") ?? "localhost:3092"}`;

  return (
    <div className="space-y-6">
      <PageHead title="Investors" sub="Invite, review and approve. Nobody sees a deal until you approve them." />
      <Flash error={error} notice={notice} />

      <Section title="Invite an investor">
        <form action={createInviteAction} className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
          <div>
            <label className="label" htmlFor="email">Email (optional)</label>
            <input className="field" id="email" name="email" type="email" placeholder="Locks the invite to this address" />
          </div>
          <div>
            <label className="label" htmlFor="note">Note</label>
            <input className="field" id="note" name="note" placeholder="Who this is for" />
          </div>
          <button className="btn">Create invite</button>
        </form>
        {invites.length > 0 ? (
          <div className="mt-5 space-y-2">
            <div className="eyebrow">Unused invites</div>
            {invites.map((i) => (
              <div key={i.id} className="flex flex-wrap items-center gap-3 rounded-xl border border-edge p-3 text-sm">
                <div className="min-w-0 flex-1">
                  <div className="font-medium">{i.email || i.note || "Open invite"}</div>
                  <input readOnly className="field mt-1 font-mono text-xs" value={`${origin}/join?code=${i.code}`} />
                </div>
                <form action={revokeInviteAction}>
                  <input type="hidden" name="invite_id" value={i.id} />
                  <button className="btn-quiet">Revoke</button>
                </form>
              </div>
            ))}
          </div>
        ) : null}
      </Section>

      <Section title="Everyone">
        {people.length === 0 ? (
          <p className="text-sm text-ink-3">No investors have joined yet.</p>
        ) : (
          <div className="divide-y divide-edge">
            {people.map((p) => {
              const waiting = !!p.submitted_at && (!p.reviewed_at || p.submitted_at > p.reviewed_at);
              const status = waiting ? "To review" : p.decision ? p.decision[0].toUpperCase() + p.decision.slice(1) : p.submitted_at ? "To review" : "Has not submitted";
              return (
                <div key={p.id} className="grid gap-3 py-4 md:grid-cols-[1fr_1fr_auto] md:items-center">
                  <div className="min-w-0">
                    <div className="font-semibold">{p.name}</div>
                    <div className="truncate text-sm text-ink-3">{p.email}</div>
                  </div>
                  <div className="text-sm">
                    <div className={waiting ? "font-semibold text-warn" : "text-ink-2"}>{status}</div>
                    {p.basis ? (
                      <div className="text-ink-3">
                        {p.investor_type === "entity" ? `${p.entity_name} · ` : ""}
                        {BASIS[p.basis] ?? p.basis} · {fmtDate(p.submitted_at)}
                      </div>
                    ) : null}
                    {p.detail ? <div className="text-ink-3">{p.detail}</div> : null}
                  </div>
                  {p.submitted_at ? (
                    <form action={reviewInvestorAction} className="flex flex-wrap gap-2">
                      <input type="hidden" name="user_id" value={p.id} />
                      {p.decision !== "approved" || waiting ? (
                        <button name="decision" value="approved" className="btn !py-1.5 text-sm">Approve</button>
                      ) : null}
                      {waiting ? (
                        <button name="decision" value="rejected" className="btn-quiet">Reject</button>
                      ) : null}
                      {p.decision === "approved" && !waiting ? (
                        <button name="decision" value="suspended" className="btn-quiet">Suspend</button>
                      ) : null}
                    </form>
                  ) : null}
                </div>
              );
            })}
          </div>
        )}
      </Section>
    </div>
  );
}

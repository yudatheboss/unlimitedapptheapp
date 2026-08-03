import Link from "next/link";
import { requireView } from "@/lib/auth";
import { money2, fmtDate } from "@/lib/format";
import { advice, daysWaiting, deskCounts, findOpen, soldFor, toProcess, toRefund, waited, OUTCOMES } from "@/lib/returns-desk";
import { FAULT_LABEL, reasonInfo } from "@/lib/return-reasons";
import { stationsOf } from "@/lib/types";
import { Card, inputCls, btnCls, tdCls, thCls } from "@/components/ui";
import { refreshIfStale } from "@/lib/returns-import";
import { markRefundedAction, processReturnAction } from "../desk-actions";

export const dynamic = "force-dynamic";

/**
 * The returns desk — a to-do list, and the way stock gets back on the shelf.
 *
 * Two jobs, and nothing else presented as a task: **process the box** and
 * **refund the customer**. Everything on this page serves one of those, because
 * the point of returns is recovery — a returned machine has already cost us the
 * refund, and only re-shelving it earns that back.
 */
export default async function ReturnsDeskPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; msg?: string; error?: string; open?: string; label?: string; batch?: string }>;
}) {
  const me = await requireView();
  const canWork =
    me.role === "admin" || me.role === "manager" || stationsOf(me).includes("returns");
  const sp = await searchParams;

  // The cron is daily (Hobby's limit) while Airbyte runs every six hours, so
  // the desk pulls anything new itself when somebody opens it. Cheap: it only
  // does real work if the last pull was over half an hour ago.
  await refreshIfStale();

  const counts = await deskCounts();
  const scanned = sp.q ? await findOpen(sp.q) : [];
  const bench = await toProcess();
  const owed = await toRefund();
  // Scanning jumps straight to the box in hand; otherwise work down the list.
  const openId = Number(sp.open) || (scanned.length === 1 ? scanned[0].id : 0);
  const working = openId ? bench.find((r) => r.id === openId) ?? scanned.find((r) => r.id === openId) : null;
  // Asked for one return only, and never fatal — see soldFor().
  const soldPrice = working ? await soldFor(working.order_id) : null;

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-xl font-bold">Returns desk</h1>
        <p className="mt-1 text-sm text-slate-500">
          Every box here has already cost us the refund. Grading it and putting it back on the
          shelf is how that money comes back.
        </p>
      </div>

      {sp.msg && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
          <span>{sp.msg}</span>
          {/* A new serial is useless until it is on the machine. Offer the
              sticker here rather than sending somebody to find the batch. */}
          {sp.label && sp.batch && (
            <Link
              href={`/admin/intake/${sp.batch}/print?only=${encodeURIComponent(sp.label)}`}
              className="shrink-0 rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800"
            >
              Print its QR label →
            </Link>
          )}
        </div>
      )}
      {sp.error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{sp.error}</div>
      )}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Tile
          label="On the bench"
          value={String(counts.toProcess)}
          sub={counts.stale > 0 ? `${counts.stale} waiting over 3 weeks` : "boxes to open and grade"}
          tone={counts.stale > 0 ? "text-red-600" : "text-slate-900"}
        />
        <Tile label="Owed a refund" value={String(counts.toRefund)} sub="you must refund in Seller Central" tone="text-amber-700" />
        <Tile label="Charge a fee" value={String(counts.toCharge)} sub="buyer changed their mind" tone="text-sky-700" />
        <Tile label="Money out, nothing back" value={money2(counts.atStake)} sub="refunded on boxes still unopened" tone="text-red-600" />
      </div>

      {canWork && (
        <Card title="Scan the box">
          <form method="GET" className="flex flex-wrap gap-2">
            <input
              name="q"
              autoFocus
              defaultValue={sp.q ?? ""}
              placeholder="Tracking number, RMA, or order number"
              className={`${inputCls} min-w-0 flex-1`}
            />
            <button className={btnCls}>Find it</button>
          </form>
          {sp.q && scanned.length === 0 && (
            <p className="mt-3 text-sm text-red-700">
              Nothing waiting matches <span className="font-mono">{sp.q}</span>. It may already have
              been processed, or Amazon may not have told us about it yet.
            </p>
          )}
          {scanned.length > 1 && (
            <p className="mt-3 text-sm text-slate-600">
              {scanned.length} machines came back under that number — pick the one in your hand.
            </p>
          )}
        </Card>
      )}

      {working && canWork && (
        <Card title={`Grade it — ${working.item_name ?? working.model_number ?? working.rma_id}`}>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="text-sm">
              <Row k="Machine" v={working.model_number ?? "—"} mono />
              <Row k="Order" v={working.order_id} mono />
              <Row k="Sold for" v={soldPrice ? money2(soldPrice) : "—"} />
              <Row k="Amazon refunded" v={working.refund_amount ? money2(Number(working.refund_amount)) : "not yet"} />
              <Row k="Waiting" v={waited(daysWaiting(working)).text} />
            </div>
            <div className="rounded-lg bg-slate-50 p-3 text-sm">
              <div className="font-semibold text-slate-800">{advice(working).label}</div>
              <div className="mt-0.5 text-xs text-slate-500">{FAULT_LABEL[advice(working).fault]}</div>
              <p className="mt-2 text-xs text-slate-600">{advice(working).note}</p>
              {advice(working).restock && (
                <p className="mt-2 rounded bg-sky-100 px-2 py-1 text-xs font-semibold text-sky-900">
                  Charge a restocking fee when you refund this one.
                </p>
              )}
            </div>
          </div>

          <p className="mt-4 text-xs text-slate-500">
            If the machine still has our QR sticker, scan it here and it keeps its own history.
            Leave it empty and a new label is created for it.
          </p>
          <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            {OUTCOMES.map((o) => (
              <form key={o.key} action={processReturnAction}>
                <input type="hidden" name="id" value={working.id} />
                <input type="hidden" name="outcome" value={o.key} />
                <input
                  name="serial"
                  placeholder="existing serial (optional)"
                  className="mb-2 w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs"
                />
                <button className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-left hover:border-slate-900 hover:bg-slate-50">
                  <span className="block text-sm font-semibold text-slate-900">{o.label}</span>
                  <span className="block text-[11px] text-slate-500">{o.blurb}</span>
                </button>
              </form>
            ))}
          </div>
        </Card>
      )}

      {/* Why the bench looks like it does. A queue of boxes tells you nothing;
          a queue that is 40% "we sent the wrong item" tells you where to go. */}
      {bench.length > 0 && (
        <Card title="Why these came back">
          <div className="flex flex-wrap gap-2">
            {[...bench.reduce((m, r) => {
              const i = reasonInfo(r.reason);
              const cur = m.get(i.label) ?? { n: 0, fault: i.fault, restock: i.restock, claimable: i.claimable };
              cur.n += 1;
              m.set(i.label, cur);
              return m;
            }, new Map<string, { n: number; fault: string; restock: boolean; claimable: boolean }>()).entries()]
              .sort((a, b) => b[1].n - a[1].n)
              .map(([label, v]) => (
                <div
                  key={label}
                  className={`rounded-lg border px-3 py-2 ${
                    v.fault === "us" ? "border-red-200 bg-red-50"
                      : v.fault === "buyer" ? "border-sky-200 bg-sky-50"
                      : "border-slate-200 bg-slate-50"
                  }`}
                >
                  <div className="text-lg font-bold tabular-nums text-slate-900">{v.n}</div>
                  <div className="text-xs font-medium text-slate-700">{label}</div>
                  <div className="text-[10px] text-slate-500">{FAULT_LABEL[v.fault as keyof typeof FAULT_LABEL]}</div>
                  {v.restock && (
                    <div className="mt-1 text-[10px] font-bold text-sky-800">charge a fee</div>
                  )}
                  {v.claimable && (
                    <div className="mt-1 text-[10px] font-bold text-amber-800">claim it back</div>
                  )}
                </div>
              ))}
          </div>
        </Card>
      )}

      <Card title={`Owed a refund — ${owed.length}`}>
        <p className="-mt-1 mb-3 text-xs text-slate-500">
          These machines are back in stock. The customer still has to be refunded in Seller
          Central; mark it here once you have.
        </p>
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr className="border-b border-slate-200">
                <th className={thCls}>Order</th>
                <th className={thCls}>Machine</th>
                <th className={thCls}>Why it came back</th>
                <th className={`${thCls} text-right`}>Refund</th>
                {canWork && <th className={thCls}></th>}
              </tr>
            </thead>
            <tbody>
              {owed.length === 0 && (
                <tr><td colSpan={5} className={tdCls}>Nothing waiting on a refund.</td></tr>
              )}
              {owed.map((r) => {
                const a = advice(r);
                return (
                  <tr key={r.id} className="border-b border-slate-100 hover:bg-slate-50">
                    <td className={`${tdCls} font-mono text-xs`}>{r.order_id}</td>
                    <td className={tdCls}>
                      <div className="font-medium">{r.item_name ?? r.model_number}</div>
                      <div className="font-mono text-[11px] text-slate-400">{r.serial}</div>
                    </td>
                    <td className={tdCls}>
                      <div className="text-sm">{a.label}</div>
                      {a.restock && (
                        <span className="mt-0.5 inline-block rounded bg-sky-100 px-1.5 py-0.5 text-[10px] font-bold text-sky-900">
                          CHARGE RESTOCKING FEE
                        </span>
                      )}
                    </td>
                    <td className={`${tdCls} text-right tabular-nums`}>
                      {r.refund_amount ? money2(Number(r.refund_amount)) : "—"}
                    </td>
                    {canWork && (
                      <td className={`${tdCls} text-right`}>
                        <form action={markRefundedAction}>
                          <input type="hidden" name="id" value={r.id} />
                          <button className="text-xs font-semibold text-sky-700 hover:underline">
                            Refunded
                          </button>
                        </form>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>

      <Card title={`On the bench — ${bench.length}`}>
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr className="border-b border-slate-200">
                <th className={thCls}>Machine</th>
                <th className={thCls}>Waiting</th>
                <th className={thCls}>Why</th>
                <th className={thCls}>Tracking</th>
                <th className={`${thCls} text-right`}>Refunded</th>
                <th className={thCls}></th>
              </tr>
            </thead>
            <tbody>
              {bench.length === 0 && (
                <tr><td colSpan={6} className={tdCls}>Nothing waiting. The bench is clear.</td></tr>
              )}
              {bench.slice(0, 100).map((r) => (
                <tr key={r.id} className="border-b border-slate-100 hover:bg-slate-50">
                  <td className={tdCls}>
                    <div className="font-medium">{r.item_name ?? r.model_number ?? "unknown"}</div>
                    <div className="text-[11px] text-slate-400">{fmtDate(r.requested_at)}</div>
                  </td>
                  <td className={tdCls}>
                    <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${waited(daysWaiting(r)).tone}`}>
                      {waited(daysWaiting(r)).text}
                    </span>
                  </td>
                  <td className={`${tdCls} text-sm`}>{advice(r).label}</td>
                  <td className={`${tdCls} font-mono text-[11px] text-slate-500`}>{r.tracking_id ?? "—"}</td>
                  <td className={`${tdCls} text-right tabular-nums`}>
                    {r.refund_amount ? money2(Number(r.refund_amount)) : "—"}
                  </td>
                  <td className={`${tdCls} text-right`}>
                    {canWork && (
                      <Link href={`/admin/returns/desk?open=${r.id}`} className="text-xs font-semibold text-sky-700 hover:underline">
                        Grade it
                      </Link>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {bench.length > 100 && (
          <p className="mt-2 text-xs text-slate-400">
            Showing the 100 oldest of {bench.length}. Scan a box to jump straight to it.
          </p>
        )}
      </Card>
    </div>
  );
}

function Tile({ label, value, sub, tone }: { label: string; value: string; sub: string; tone: string }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">{label}</div>
      <div className={`mt-1 text-2xl font-bold tabular-nums ${tone}`}>{value}</div>
      <div className="mt-0.5 text-xs text-slate-400">{sub}</div>
    </div>
  );
}

function Row({ k, v, mono }: { k: string; v: string; mono?: boolean }) {
  return (
    <div className="flex justify-between gap-3 border-b border-slate-100 py-1">
      <span className="text-xs text-slate-500">{k}</span>
      <span className={mono ? "font-mono text-xs" : "text-sm font-medium"}>{v}</span>
    </div>
  );
}

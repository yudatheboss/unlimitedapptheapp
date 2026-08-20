/* scope-ok: this page is one batch, and a batch belongs to one building —
   everything it reads is already inside that batch. */
import { notFound } from "next/navigation";
import Link from "next/link";
import { canWrite, requireView } from "@/lib/auth";
import { db } from "@/lib/db";
import { SOURCE_KINDS } from "@/lib/types";
import type { Source } from "@/lib/types";
import { Card, StateBadge, btnSecondary, tdCls, thCls } from "@/components/ui";
import { printRuns, reprintHref } from "@/lib/prints";
import { fmtDateTime } from "@/lib/format";
import { VoidButton } from "./VoidButton";
import { restoreUnitAction, voidUnitAction } from "../actions";

export const dynamic = "force-dynamic";

export default async function SourceDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ msg?: string; error?: string }>;
}) {
  const me = await requireView();
  const isAdmin = me.role === "admin";
  const { id } = await params;
  const { msg, error } = await searchParams;
  const conn = await db();
  const source = await conn.get<Source>("SELECT * FROM sources WHERE id = ?", [Number(id)]);
  if (!source) notFound();

  // Who logged it and which shipment it rolls up under — shown, never editable.
  const meta = await conn.get<{ creator: string | null; creator_role: string | null; shipment: string | null }>(
    `SELECT e.name AS creator, e.role AS creator_role, sh.name AS shipment
       FROM sources src
       LEFT JOIN employees e ON e.id = src.created_by
       LEFT JOIN shipments sh ON sh.id = src.shipment_id
      WHERE src.id = ?`,
    [source!.id]
  );

  /* Only a label nobody has used can be cancelled: still in the state intake
     put it in, with its intake scan the only accepted scan on it. The moment a
     tester or cleaner touches it, it is a real machine and the button is not
     rendered — the guard is in the query as well as in the action, so the list
     can never offer something the action would refuse.

     **The rule used to be "still UNPROCESSED", which quietly meant "Groveland
     only".** New York does not refurbish, so its batches book machines straight
     in as NEW and never produce an UNPROCESSED unit — 1,113 untouched labels
     sat there with nothing offered, and because the card hides itself when the
     list is empty, the feature appeared not to exist rather than to be refusing.

     TRASH is deliberately not cancellable: a machine booked in as scrap carries
     a reason, and that is a disposition decision rather than a misprinted
     sticker. */
  const cancellable = isAdmin
    ? await conn.all<{ serial: string; model_number: string; item_name: string | null }>(
        `SELECT u.serial, u.model_number, c.item_name
           FROM units u LEFT JOIN catalog c ON c.model_number = u.model_number
          WHERE u.source_id = ? AND u.state IN ('UNPROCESSED','NEW','CLEANED','REPAIRED')
            AND (SELECT COUNT(*) FROM scans s WHERE s.serial = u.serial AND s.accepted = 1 AND s.bookkeeping = 0) <= 1
          ORDER BY u.serial`,
        [source!.id]
      )
    : [];
  const voided = isAdmin
    ? await conn.all<{ serial: string; voided_by_name: string | null }>(
        `SELECT u.serial, e.name AS voided_by_name
           FROM units u LEFT JOIN employees e ON e.id = u.voided_by
          WHERE u.source_id = ? AND u.state = 'VOID' ORDER BY u.serial`,
        [source!.id]
      )
    : [];

  const perModel = await conn.all<{ model_number: string; item_name: string | null; state: string; n: number }>(
    `SELECT u.model_number, c.item_name, u.state, COUNT(*) AS n
     FROM units u LEFT JOIN catalog c ON c.model_number = u.model_number
     WHERE u.source_id = ? GROUP BY u.model_number, c.item_name, u.state ORDER BY u.model_number`,
    [source!.id]
  );

  const models = new Map<string, { itemName: string; counts: Record<string, number>; total: number }>();
  for (const r of perModel) {
    if (!models.has(r.model_number)) {
      models.set(r.model_number, { itemName: r.item_name ?? r.model_number, counts: {}, total: 0 });
    }
    const m = models.get(r.model_number)!;
    m.counts[r.state] = Number(r.n);
    m.total += Number(r.n);
  }

  const runs = await printRuns(source!.id);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-center justify-between">
        <div>
          <Link href="/admin/intake" className="text-xs text-sky-700 hover:underline">← All batches</Link>
          <h1 className="text-xl font-bold">{source!.name}</h1>
          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm text-slate-500">
            <span>{SOURCE_KINDS.find((k) => k.value === source!.kind)?.short ?? "Shipment"}</span>
            {meta?.shipment && <span>· Shipment: <span className="font-medium text-slate-700">{meta.shipment}</span></span>}
            {meta?.creator && (
              <span>· Created by <span className="font-medium text-slate-700">{meta.creator}</span>
                <span className="text-slate-400"> · {meta.creator_role}</span>
              </span>
            )}
            <span>· Logged {fmtDateTime(source!.created_at)}</span>
          </div>
        </div>
        <Link href={`/admin/intake/${source!.id}/print`} className={btnSecondary}>
          🖨 Print stickers
        </Link>
      </div>

      {msg && <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{msg}</div>}
      {error && <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>}

      <Card title="Sticker prints">
        <p className="mb-3 text-sm text-slate-500">
          Every sticker run for this batch. Reprint any run to get the same machines and the
          same codes. Serials never change, so a reprint replaces a sticker rather than creating
          a new one.
        </p>
        {runs.length === 0 ? (
          <p className="text-sm text-slate-500">Nothing printed for this batch yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="border-b border-slate-200">
                  <th className={thCls}>When</th>
                  <th className={thCls}>What</th>
                  <th className={`${thCls} text-right`}>Stickers</th>
                  <th className={thCls}>Serial range</th>
                  <th className={thCls}>By</th>
                  <th className={`${thCls} text-right`}>Reprint</th>
                </tr>
              </thead>
              <tbody>
                {runs.map((r) => (
                  <tr key={r.id} className="border-b border-slate-100">
                    <td className={`${tdCls} whitespace-nowrap text-xs`}>{fmtDateTime(r.printed_at)}</td>
                    <td className={tdCls}>
                      <span className="font-medium">
                        {r.item_name ?? r.model_number ?? "All models"}
                      </span>
                      <span className="ml-1.5 rounded bg-slate-100 px-1.5 text-[10px] font-semibold uppercase text-slate-500">
                        {r.format === "zpl" ? "Zebra" : "Paper"}
                      </span>
                      {r.page ? (
                        <span className="ml-1 text-xs text-slate-400">page {r.page}</span>
                      ) : null}
                    </td>
                    <td className={`${tdCls} text-right font-semibold`}>{r.unit_count}</td>
                    <td className={`${tdCls} font-mono text-[11px] text-slate-500`}>
                      {r.first_serial}
                      {r.last_serial !== r.first_serial ? ` → ${r.last_serial}` : ""}
                    </td>
                    <td className={`${tdCls} text-xs text-slate-500`}>{r.printed_by_name ?? "—"}</td>
                    <td className={`${tdCls} text-right`}>
                      <a href={reprintHref(r)} className="text-xs font-medium text-sky-700 hover:underline">
                        {r.format === "zpl" ? "⬇ .zpl again" : "Open again"}
                      </a>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {isAdmin && (cancellable.length > 0 || voided.length > 0) && (
        <Card title="Cancel a label">
          <p className="-mt-1 mb-3 max-w-2xl text-xs text-slate-500">
            A label printed by mistake is <strong>voided, not deleted</strong> — the way a carrier
            voids a shipping label. The serial is never reused, its history stays, it stops counting
            as stock everywhere, and the scanner refuses it by name. Anything already tested,
            cleaned or shipped is not here: once a machine has been worked on it is a real machine.
            <strong> One at a time, on purpose.</strong>
          </p>

          {cancellable.length > 0 && (
            <div className="max-h-72 overflow-y-auto rounded-xl border border-slate-200">
              <table className="w-full">
                <tbody>
                  {cancellable.map((u) => (
                    <tr key={u.serial} className="border-b border-slate-100 last:border-0">
                      <td className={`${tdCls} font-mono text-xs`}>{u.serial}</td>
                      <td className={`${tdCls} text-xs text-slate-500`}>{u.item_name ?? u.model_number}</td>
                      <td className={`${tdCls} text-right`}>
                        <form action={voidUnitAction}>
                          <input type="hidden" name="serial" value={u.serial} />
                          <input type="hidden" name="source_id" value={source!.id} />
                          <VoidButton serial={u.serial} />
                        </form>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {voided.length > 0 && (
            <>
              <p className="mb-2 mt-4 text-xs font-semibold text-slate-500">
                Cancelled ({voided.length}) — still here, still restorable
              </p>
              <div className="max-h-52 overflow-y-auto rounded-xl border border-dashed border-slate-200">
                <table className="w-full">
                  <tbody>
                    {voided.map((u) => (
                      <tr key={u.serial} className="border-b border-slate-100 last:border-0">
                        <td className={`${tdCls} font-mono text-xs text-slate-400 line-through`}>{u.serial}</td>
                        <td className={`${tdCls} text-xs text-slate-400`}>
                          cancelled{u.voided_by_name ? ` by ${u.voided_by_name}` : ""}
                        </td>
                        <td className={`${tdCls} text-right`}>
                          <form action={restoreUnitAction}>
                            <input type="hidden" name="serial" value={u.serial} />
                            <input type="hidden" name="source_id" value={source!.id} />
                            <button className="rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-semibold text-sky-700 hover:bg-sky-50">
                              Restore
                            </button>
                          </form>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </Card>
      )}

      <Card title="Machines in this batch">
        <table className="w-full">
          <thead>
            <tr className="border-b border-slate-200">
              <th className={thCls}>Item</th>
              <th className={thCls}>Model</th>
              <th className={thCls}>Total</th>
              <th className={thCls}>By state</th>
            </tr>
          </thead>
          <tbody>
            {models.size === 0 && (
              <tr><td colSpan={4} className={tdCls}>No machines in this batch.</td></tr>
            )}
            {[...models.entries()].map(([model, m]) => (
              <tr key={model} className="border-b border-slate-100">
                <td className={`${tdCls} font-medium`}>{m.itemName}</td>
                <td className={`${tdCls} font-mono text-xs`}>{model}</td>
                <td className={tdCls}>{m.total}</td>
                <td className={tdCls}>
                  <div className="flex flex-wrap gap-1.5">
                    {Object.entries(m.counts).map(([state, n]) => (
                      <span key={state} className="inline-flex items-center gap-1">
                        <StateBadge state={state} />
                        <span className="text-xs font-semibold">{n}</span>
                      </span>
                    ))}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </div>
  );
}

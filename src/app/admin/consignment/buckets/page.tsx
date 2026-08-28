import Link from "next/link";
import { canWrite, requireFinanceView } from "@/lib/auth";
import { currentWarehouse, currentView } from "@/lib/warehouse";
import { money2 } from "@/lib/format";
import { Card, inputCls } from "@/components/ui";
import { SubmitButton } from "@/components/SubmitButton";
import { consignmentSeller } from "@/lib/consignment";
import { bucketNames, listBuckets } from "@/lib/consignment-buckets";
import {
  createBucketFormAction, saveBucketMapAction, suggestBucketsFormAction,
} from "../actions";

export const dynamic = "force-dynamic";

/**
 * Where product names get put in buckets.
 *
 * This screen is the fix for a feature that never once ran. Matching used to
 * live inside the settlement upload wizard and nowhere else, so a settlement
 * saved with nothing matched could never be matched afterwards. Thirty-three
 * settlements went in that way and all 199 lines are still unlinked.
 *
 * It maps **names**, not lines, and that is the whole reason it is tractable.
 * "10 CT Nespresso Vertuo Pods Assorted" appears on 19 separate settlements;
 * mapping the name once maps all 19 and every settlement that has not arrived
 * yet. The list only ever grows by names nobody has seen before.
 *
 * Sorted by units, biggest first, because the twentieth name is worth a
 * thousand times less than the first and the work should stop paying off before
 * it stops being fun.
 */
export default async function BucketsPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; saved?: string; suggested?: string }>;
}) {
  const me = await requireFinanceView();
  const writable = canWrite(me);
  const { error, saved, suggested } = await searchParams;
  const here = await currentWarehouse(me);
  const whView = await currentView(me);
  const scope = whView.all ? 0 : here.id;

  const seller = await consignmentSeller();
  if (!seller) {
    return (
      <Card title="No deals yet">
        <p className="text-sm text-slate-500">Place goods with a client and buckets become useful.</p>
      </Card>
    );
  }

  const buckets = await listBuckets(seller.id);
  const names = await bucketNames(seller.id, scope);
  const open = names.filter((n) => n.bucketId == null);
  const placedOpen = open.filter((n) => n.side === "placed").reduce((a, n) => a + n.qty, 0);
  const soldOpen = open.filter((n) => n.side === "sold").reduce((a, n) => a + n.qty, 0);

  return (
    <div className="flex flex-col gap-5">
      <div>
        <Link href="/admin/consignment" className="text-xs text-sky-700 hover:underline">← Consignment</Link>
        <h1 className="text-xl font-bold">Buckets</h1>
        <p className="mt-1 max-w-2xl text-sm text-slate-500">
          {seller.name} writes one set of product names and we write another. A bucket is what
          both sets count into. Map a name once and every document using it is mapped, including
          the ones that have not arrived yet.
        </p>
      </div>

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>
      )}
      {saved && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
          Mapping saved.
        </div>
      )}
      {suggested && (
        <div className="rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-sm text-sky-800">
          {suggested} name{suggested === "1" ? "" : "s"} given a suggested bucket. Check them and save.
        </div>
      )}

      <div className="rounded-xl border border-violet-200 bg-violet-50 px-5 py-4">
        <div className="flex flex-wrap items-end gap-x-10 gap-y-3">
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-wide text-violet-700">
              Names still without a bucket
            </div>
            <div className="text-4xl font-bold tabular-nums text-violet-900">{open.length}</div>
            <div className="text-[11px] text-violet-700">of {names.length} across both sides</div>
          </div>
          <div className="text-sm tabular-nums text-violet-900">
            <div><b>{placedOpen}</b> placed units unaccounted</div>
            <div><b>{soldOpen}</b> sold units unaccounted</div>
          </div>
          <div className="text-sm text-violet-900">
            <Link href="/admin/consignment/holding" className="font-semibold text-sky-700 hover:underline">
              See what this adds up to →
            </Link>
          </div>
        </div>
      </div>

      {writable && (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card title="New bucket">
            <p className="-mt-1 mb-3 text-xs text-slate-500">
              Name it however you think of it. A loose bucket like &quot;Braun assorted&quot; is the
              point: it can hold several models at once.
            </p>
            <form action={createBucketFormAction} className="flex flex-wrap gap-2">
              <input type="hidden" name="sellerId" value={seller.id} />
              <input name="name" placeholder="Vertuo Next" required className={`${inputCls} flex-1`} />
              <select name="kind" defaultValue="machine" className={inputCls}>
                <option value="machine">Machines, count them</option>
                <option value="consumable">Pods, money only</option>
              </select>
              <SubmitButton pendingLabel="Adding…">Add</SubmitButton>
            </form>
            <p className="mt-2 text-xs text-slate-500">
              Machines go out one and come back sold one, so placed minus sold means something.
              Pods go out as a box nobody counted and come back as a 10 pack. A pod bucket reports
              money and no holding figure.
            </p>
          </Card>

          <Card title="Suggest the rest">
            <p className="-mt-1 mb-3 text-xs text-slate-500">
              Offers a bucket for every unmapped name by comparing it to the bucket names you have
              made. Suggestions count in the totals and stay marked as suggestions until you save
              them.
            </p>
            <form action={suggestBucketsFormAction}>
              <input type="hidden" name="sellerId" value={seller.id} />
              <SubmitButton pendingLabel="Looking…">Suggest buckets</SubmitButton>
            </form>
          </Card>
        </div>
      )}

      <Card title={`${names.length} product names`}>
        {buckets.length === 0 ? (
          <p className="text-sm text-slate-500">Make a bucket first. Then names can go in one.</p>
        ) : (
          <form action={saveBucketMapAction} className="flex flex-col gap-3">
            <input type="hidden" name="sellerId" value={seller.id} />
            <table className="w-full text-[12px]">
              <thead>
                <tr className="border-b border-slate-200 text-left text-[10px] uppercase tracking-wide text-slate-400">
                  <th className="py-1.5 pr-2 font-semibold">Name on the document</th>
                  <th className="py-1.5 px-2 font-semibold">Side</th>
                  <th className="py-1.5 px-2 text-right font-semibold">Units</th>
                  <th className="py-1.5 px-2 text-right font-semibold">Value</th>
                  <th className="py-1.5 px-2 text-right font-semibold">Lines</th>
                  <th className="py-1.5 pl-2 font-semibold">Bucket</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {names.map((n) => (
                  <tr key={`${n.side}:${n.nameKey}`} className={n.bucketId == null ? "bg-amber-50/70" : undefined}>
                    <td className="py-1.5 pr-2 text-slate-700">
                      {n.name}
                      {n.confidence === "suggested" && (
                        <span className="ml-1.5 rounded border border-sky-200 bg-sky-50 px-1 py-px text-[9px] font-semibold uppercase text-sky-700">
                          suggested
                        </span>
                      )}
                    </td>
                    <td className="py-1.5 px-2 text-slate-500">{n.side === "placed" ? "We placed" : "They sold"}</td>
                    <td className="py-1.5 px-2 text-right font-semibold tabular-nums text-slate-900">{n.qty}</td>
                    <td className="py-1.5 px-2 text-right tabular-nums text-slate-500">{money2(n.total)}</td>
                    <td className="py-1.5 px-2 text-right tabular-nums text-slate-400">{n.lines}</td>
                    <td className="py-1.5 pl-2">
                      <input type="hidden" name={`name:${n.side}:${n.nameKey}`} value={n.name} />
                      <select
                        name={`map:${n.side}:${n.nameKey}`}
                        defaultValue={String(n.bucketId ?? 0)}
                        disabled={!writable}
                        className="w-full rounded border border-slate-300 bg-white px-1.5 py-1 text-[12px]"
                      >
                        <option value="0">— none —</option>
                        {buckets.map((b) => (
                          <option key={b.id} value={b.id}>
                            {b.name}
                            {b.kind === "consumable" ? " (pods)" : ""}
                          </option>
                        ))}
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {writable && (
              <div className="flex items-center gap-3">
                <SubmitButton pendingLabel="Saving…">Save mapping</SubmitButton>
                <span className="text-xs text-slate-500">Saves every row on this screen.</span>
              </div>
            )}
          </form>
        )}
      </Card>
    </div>
  );
}

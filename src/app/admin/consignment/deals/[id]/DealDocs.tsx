"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { btnCls, inputCls } from "@/components/ui";
import { money, money2 } from "@/lib/format";
import { addDealDocAction, signConsignmentUploadAction } from "../../actions";
import type { DealDoc } from "@/lib/consignment";

const TYPE_LABEL: Record<string, string> = {
  purchase_invoice: "Purchase invoice",
  freight_invoice: "Freight invoice",
  other: "Document",
};

async function upload(file: File | null) {
  if (!file) return null;
  const signed = await signConsignmentUploadAction(file.name);
  if ("error" in signed) throw new Error(signed.error);
  const put = await fetch(signed.url, {
    method: "PUT",
    headers: { "Content-Type": file.type || "application/octet-stream" },
    body: file,
  });
  if (!put.ok) throw new Error("The file would not upload.");
  return { path: signed.path, name: file.name, type: file.type, size: file.size };
}

/**
 * A deal's own paperwork: what we paid for the goods, and what we paid to move
 * them.
 *
 * **This is not consignment paperwork and none of it reaches the split.**
 * Owner, 10 Sep 2026: *"No base cost, the percentages are already set."* The
 * figures here are a record of what was spent, filed where somebody looking at
 * the deal will find it.
 *
 * The whole thing is closed by default and the one control inside it is
 * rendered only for an admin, because he asked for exactly that: *"Hide the
 * menu or something. It shouldn't be easy to delete or add."*
 *
 * **There is no remove button.** Owner, same day: *"There should not be a
 * delete option, to be honest. Delete it from the back end if necessary."* So
 * a filed document stays filed, and taking one out is a deliberate database
 * job rather than something a screen offers.
 */
export function DealDocs({
  dealId,
  docs,
  isAdmin,
}: {
  dealId: number;
  docs: DealDoc[];
  isAdmin: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [file, setFile] = useState<File | null>(null);

  const spent = docs.reduce((a, d) => a + (d.amount ?? 0), 0);

  async function add(form: FormData) {
    setBusy(true);
    setProblem(null);
    try {
      const put = await upload(file);
      if (put) {
        form.set("file_path", put.path);
        form.set("file_name", put.name);
        form.set("file_type", put.type);
        form.set("file_size", String(put.size));
      }
      await addDealDocAction(form);
      setFile(null);
      router.refresh();
    } catch (e) {
      setProblem(e instanceof Error ? e.message : "The document was not saved.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-xl border border-slate-200 bg-white shadow-sm">
      <details>
        <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3">
          <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
            Documents and costs
          </span>
          <span className="text-xs tabular-nums text-slate-400">
            {docs.length === 0
              ? "none filed"
              : `${docs.length} filed · ${money(spent)} paid`}
          </span>
        </summary>

        <div className="border-t border-slate-100 px-4 py-3">
          {/* Said once, at the top, because it is the thing somebody reading
              these figures will otherwise assume. */}
          <p className="mb-3 text-xs text-slate-500">
            What we paid for the goods and to move them. These figures are a
            record only. They do not change the split.
          </p>

          {docs.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-left text-[11px] uppercase tracking-wide text-slate-400">
                    <th className="py-1 pr-3 font-medium">Document</th>
                    <th className="py-1 pr-3 font-medium">Date</th>
                    <th className="py-1 pr-3 text-right font-medium">Qty</th>
                    <th className="py-1 pr-3 text-right font-medium">Each</th>
                    <th className="py-1 pr-3 text-right font-medium">Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {docs.map((d) => (
                    <tr key={d.id} className="border-t border-slate-100 align-top">
                      <td className="py-1.5 pr-3">
                        <div className="font-medium text-slate-800">
                          {d.supplier ?? TYPE_LABEL[d.doc_type] ?? "Document"}
                          {d.doc_number ? ` · ${d.doc_number}` : ""}
                        </div>
                        <div className="text-slate-500">
                          {d.description ?? TYPE_LABEL[d.doc_type]}
                        </div>
                        {d.note && <div className="text-slate-400">{d.note}</div>}
                        {d.file_id ? (
                          <a
                            href={`/api/consignment-files/${d.file_id}`}
                            className="text-sky-700 underline"
                          >
                            {d.filename ?? "Open"}
                          </a>
                        ) : (
                          <span className="text-amber-700">No document attached yet</span>
                        )}
                      </td>
                      <td className="py-1.5 pr-3 tabular-nums text-slate-600">{d.doc_date ?? "—"}</td>
                      <td className="py-1.5 pr-3 text-right tabular-nums text-slate-600">
                        {d.qty == null ? "—" : d.qty.toLocaleString()}
                      </td>
                      <td className="py-1.5 pr-3 text-right tabular-nums text-slate-600">
                        {d.unit_price == null ? "—" : money2(d.unit_price)}
                      </td>
                      <td className="py-1.5 pr-3 text-right font-semibold tabular-nums text-slate-800">
                        {d.amount == null ? "—" : money2(d.amount)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {isAdmin && (
            <details className="mt-3">
              <summary className="cursor-pointer list-none text-[11px] font-semibold text-slate-400 hover:text-slate-600">
                Add a document
              </summary>
              <form action={add} className="mt-2 grid gap-2 sm:grid-cols-2">
                <input type="hidden" name="deal_id" value={dealId} />
                <label className="flex flex-col gap-1">
                  <span className="text-[11px] font-medium text-slate-500">What it is</span>
                  <select name="doc_type" defaultValue="purchase_invoice" className={inputCls}>
                    <option value="purchase_invoice">Purchase invoice</option>
                    <option value="freight_invoice">Freight invoice</option>
                    <option value="other">Other</option>
                  </select>
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-[11px] font-medium text-slate-500">Who billed us</span>
                  <input name="supplier" className={inputCls} />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-[11px] font-medium text-slate-500">Invoice number</span>
                  <input name="doc_number" className={inputCls} />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-[11px] font-medium text-slate-500">Date</span>
                  <input name="doc_date" type="date" className={inputCls} />
                </label>
                <label className="flex flex-col gap-1 sm:col-span-2">
                  <span className="text-[11px] font-medium text-slate-500">What was on it</span>
                  <input name="description" className={inputCls} />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-[11px] font-medium text-slate-500">Quantity</span>
                  <input name="qty" inputMode="decimal" className={`${inputCls} tabular-nums`} />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-[11px] font-medium text-slate-500">Price each</span>
                  <input name="unit_price" inputMode="decimal" className={`${inputCls} tabular-nums`} />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-[11px] font-medium text-slate-500">Total</span>
                  <input name="amount" inputMode="decimal" placeholder="worked out if left blank" className={`${inputCls} tabular-nums`} />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-[11px] font-medium text-slate-500">Note</span>
                  <input name="note" className={inputCls} />
                </label>
                <label className="flex flex-col gap-1 sm:col-span-2">
                  <span className="text-[11px] font-medium text-slate-500">The document</span>
                  <input
                    type="file"
                    accept="application/pdf,image/*"
                    onChange={(e) => setFile(e.target.files?.[0] ?? null)}
                    className="text-xs"
                  />
                  <span className="text-[11px] text-slate-400">
                    Optional. A figure can be recorded before its paper arrives.
                  </span>
                </label>
                <div className="sm:col-span-2">
                  <button type="submit" disabled={busy} className={btnCls}>
                    {busy ? "Saving…" : "File it"}
                  </button>
                  {problem && <span className="ml-3 text-xs text-rose-700">{problem}</span>}
                </div>
              </form>
            </details>
          )}
        </div>
      </details>
    </section>
  );
}

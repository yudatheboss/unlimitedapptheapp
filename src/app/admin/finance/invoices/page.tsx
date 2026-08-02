import Link from "next/link";
import { requireFinanceView } from "@/lib/auth";
import { money2, fmtDate, todayKey } from "@/lib/format";
import { groupByMonth, listInvoices } from "@/lib/invoices";
import { storageConfigured } from "@/lib/storage";
import { EXPENSE_CATEGORIES } from "@/lib/types";
import { Card, btnCls, inputCls, tdCls, thCls } from "@/components/ui";
import { addInvoiceAction, archiveInvoiceAction } from "./actions";

export const dynamic = "force-dynamic";

/**
 * Every invoice we have paid, filed against the expense it represents.
 *
 * Grouped by the month the expense falls in, because that is how invoices are
 * actually reconciled — against a statement, a card bill, a filing period.
 * Grouping by upload date would sort them by when somebody got round to
 * scanning, which is not a fact about the business.
 *
 * Filing an invoice records the expense too, so the Finance page subtracts it
 * automatically. There is one set of money in this system, not two.
 */
export default async function InvoicesPage({
  searchParams,
}: {
  searchParams: Promise<{ msg?: string; error?: string }>;
}) {
  const me = await requireFinanceView();
  const sp = await searchParams;
  // Partners read the books; they do not file paperwork against them.
  const writable = me.role === "admin";
  const rows = await listInvoices();
  const months = groupByMonth(rows);
  const total = rows.reduce((n, r) => n + Number(r.amount ?? 0), 0);
  const configured = storageConfigured();

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Link href="/admin/finance" className="text-xs text-sky-700 hover:underline">
            ← Finance
          </Link>
          <h1 className="text-xl font-bold">Invoices</h1>
          <p className="mt-1 text-sm text-slate-500">
            Every bill we have paid, with the document behind it. Filing one records the expense,
            so Finance subtracts it on its own date.
          </p>
        </div>
        <div className="text-right">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            On file
          </div>
          <div className="text-2xl font-bold tabular-nums text-slate-900">{money2(total)}</div>
          <div className="text-xs text-slate-400">
            {rows.length} invoice{rows.length === 1 ? "" : "s"}
          </div>
        </div>
      </div>

      {sp.msg && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
          {sp.msg}
        </div>
      )}
      {sp.error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          {sp.error}
        </div>
      )}

      {!configured && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          File storage is not configured, so invoices cannot be uploaded here yet.
        </div>
      )}

      {writable && configured && (
        <Card title="File an invoice">
          <form
            action={addInvoiceAction}
            className="grid grid-cols-1 items-end gap-3 sm:grid-cols-2 lg:grid-cols-[2fr_1fr_1fr_1fr_auto]"
          >
            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-slate-500">What was it for?</span>
              <input
                name="description"
                required
                placeholder="FedEx — July shipping"
                className={inputCls}
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-slate-500">Category</span>
              <select name="category" defaultValue="Other" className={inputCls}>
                {EXPENSE_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-slate-500">Amount</span>
              <input
                name="amount"
                type="number"
                step="0.01"
                min="0.01"
                required
                placeholder="0.00"
                className={inputCls}
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-slate-500">Date on the invoice</span>
              <input name="date" type="date" required defaultValue={todayKey()} className={inputCls} />
            </label>
            <label className="flex flex-col gap-1 sm:col-span-2 lg:col-span-1">
              <span className="text-xs font-medium text-slate-500">The document</span>
              <input
                name="file"
                type="file"
                required
                accept="application/pdf,image/jpeg,image/png,image/heic"
                className="text-sm file:mr-3 file:rounded-lg file:border-0 file:bg-slate-900 file:px-3 file:py-1.5 file:text-sm file:font-semibold file:text-white"
              />
            </label>
            <button type="submit" className={`${btnCls} sm:col-span-2 lg:col-span-5 lg:w-fit`}>
              File it
            </button>
          </form>
          <p className="mt-3 text-xs text-slate-400">
            PDF or a photo, up to 25MB. The date on the invoice is what Finance uses — not the day
            you uploaded it — so a bill filed late still lands in the month it belongs to.
          </p>
        </Card>
      )}

      {months.length === 0 && (
        <Card title="Nothing filed yet">
          <p className="text-sm text-slate-500">
            No invoices have been filed. Once they are, they appear here grouped by month, with the
            document one click away.
          </p>
        </Card>
      )}

      {months.map((g) => (
        <Card key={g.month} title={`${g.label} — ${money2(g.total)}`}>
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="border-b border-slate-200">
                  <th className={thCls}>What for</th>
                  <th className={thCls}>Category</th>
                  <th className={thCls}>Date</th>
                  <th className={`${thCls} text-right`}>Amount</th>
                  <th className={thCls}>Document</th>
                  {writable && <th className={thCls}></th>}
                </tr>
              </thead>
              <tbody>
                {g.rows.map((r) => (
                  <tr key={r.id} className="border-b border-slate-100 hover:bg-slate-50">
                    <td className={tdCls}>
                      <div className="font-medium">{r.description}</div>
                      <div className="text-[11px] text-slate-400">
                        filed by {r.uploadedByName ?? "—"}
                      </div>
                    </td>
                    <td className={`${tdCls} text-xs text-slate-500`}>{r.category}</td>
                    <td className={`${tdCls} text-xs text-slate-500`}>{fmtDate(`${r.date}T12:00:00Z`)}</td>
                    <td className={`${tdCls} text-right font-bold tabular-nums`}>
                      {money2(Number(r.amount))}
                    </td>
                    <td className={tdCls}>
                      <a
                        href={`/api/invoices/${r.id}`}
                        target="_blank"
                        rel="noreferrer"
                        className="text-sm text-sky-700 hover:underline"
                      >
                        {r.filename}
                      </a>
                      {r.sizeBytes ? (
                        <span className="ml-1 text-[11px] text-slate-400">
                          {(Number(r.sizeBytes) / 1024 / 1024).toFixed(1)}MB
                        </span>
                      ) : null}
                    </td>
                    {writable && (
                      <td className={`${tdCls} text-right`}>
                        <form action={archiveInvoiceAction}>
                          <input type="hidden" name="id" value={r.id} />
                          <button
                            type="submit"
                            className="text-xs text-slate-400 hover:text-red-600 hover:underline"
                          >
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
        </Card>
      ))}

      <p className="text-xs text-slate-400">
        Documents are kept in private storage and opened through a link that expires after a few
        minutes, so an invoice cannot be reached by URL alone. Removing one takes it off this list
        and leaves the document stored — nothing here is ever destroyed.
      </p>
    </div>
  );
}

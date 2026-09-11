import Link from "next/link";
import { requireFinanceView } from "@/lib/auth";
import { money2, fmtDate } from "@/lib/format";
import { groupByMonth, listInvoices } from "@/lib/invoices";
import { storageConfigured } from "@/lib/storage";
import { Card, tdCls, thCls } from "@/components/ui";
import { PageHead } from "@/components/PageHead";
import { archiveInvoiceAction } from "./actions";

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
  /* Summed per invoice, not per sheet. Counting each page separately doubled a
     two-page invoice and inflated the whole total with it. */
  const total = rows
    .filter((r) => Number(r.pageNo) === 1)
    .reduce((n, r) => n + Number(r.amount ?? 0), 0);
  const configured = storageConfigured();

  return (
    <div className="flex flex-col gap-6">
      {/* The way back is a button beside the title, not a 12px word above it —
          the shape `PageHead` exists to stop repeating. The total keeps its
          place on the right, now inside the header's own action slot so it
          drops onto its own line at phone width instead of squeezing the
          heading. */}
      <PageHead
        back={{ href: "/admin/finance", label: "Finance" }}
        title="Invoices"
        meta={
          <>
            Every bill we have paid, with the document behind it. Filing one records the expense,
            so Finance subtracts it on its own date.
          </>
        }
        action={
          <div className="pane ml-auto px-4 py-2 text-right">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              On file
            </div>
            <div className="text-2xl font-bold tabular-nums text-slate-900">{money2(total)}</div>
            <div className="text-xs tabular-nums text-slate-500">
              {rows.length} invoice{rows.length === 1 ? "" : "s"}
            </div>
          </div>
        }
      />

      {sp.msg && (
        <div className="rounded-lg border border-emerald-200 border-l-4 border-l-emerald-500 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
          {sp.msg}
        </div>
      )}
      {sp.error && (
        <div className="rounded-lg border border-red-200 border-l-4 border-l-red-500 bg-red-50 px-3 py-2 text-sm text-red-700">
          {sp.error}
        </div>
      )}

      {!configured && (
        <div className="rounded-lg border border-amber-200 border-l-4 border-l-amber-500 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          File storage is not configured, so invoices cannot be uploaded here yet.
        </div>
      )}

      {/* No upload form here on purpose. Money going out is recorded in one
          place — the expense form on Finance — with the invoice as an optional
          attachment. A second form here would mean two ways to create an
          expense, and the one carrying the document was the one nobody could
          find. This page is for reading what has been filed. */}
      {writable && configured && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-sky-200 border-l-4 border-l-sky-500 bg-sky-50 px-4 py-3">
          <div className="text-sm text-sky-900">
            Invoices are attached when you record the expense, so the money and the paperwork can
            never disagree.
          </div>
          <Link
            href="/admin/finance"
            className="press h-11 shrink-0 rounded-lg bg-sky-700 px-4 text-sm font-semibold leading-[2.75rem] text-white transition hover:bg-sky-800"
          >
            Add an expense →
          </Link>
        </div>
      )}

      {months.length === 0 && (
        <Card title="Nothing filed yet">
          <p className="text-sm text-slate-500">
            No invoices have been filed. Record an expense on{" "}
            <Link href="/admin/finance" className="press font-medium text-sky-700 hover:underline">
              Finance
            </Link>{" "}
            and attach the PDF or photo — it appears here, grouped by the month the expense falls
            in.
          </p>
        </Card>
      )}

      {months.map((g) => (
        <Card key={g.month} title={`${g.label} — ${money2(g.total)}`}>
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="border-b border-pane-edge">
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
                  <tr key={r.id} className="border-b border-slate-200/70 transition hover:bg-sky-50/60">
                    <td className={tdCls}>
                      {Number(r.pageNo) === 1 ? (
                        <>
                          <div className="font-medium">{r.description}</div>
                          <div className="text-[11px] text-slate-400">
                            filed by {r.uploadedByName ?? "—"}
                            {Number(r.pageCount) > 1 && ` · ${r.pageCount} pages`}
                          </div>
                        </>
                      ) : (
                        <div className="pl-4 text-[11px] text-slate-400">
                          page {Number(r.pageNo)} of {r.pageCount}
                        </div>
                      )}
                    </td>
                    <td className={`${tdCls} text-xs text-slate-500`}>
                      {Number(r.pageNo) === 1 ? r.category : ""}
                    </td>
                    <td className={`${tdCls} text-xs text-slate-500`}>
                      {Number(r.pageNo) === 1 ? fmtDate(`${r.date}T12:00:00Z`) : ""}
                    </td>
                    {/* The amount is the invoice's, not each sheet's. Printing
                        it on every page made a two-page invoice read as twice
                        the money — a $5,135 truck showed $10,270 because a
                        packing slip was filed behind its bill. */}
                    <td className={`${tdCls} text-right font-bold tabular-nums`}>
                      {Number(r.pageNo) === 1 ? money2(Number(r.amount)) : ""}
                    </td>
                    <td className={tdCls}>
                      <a
                        href={`/api/invoices/${r.id}`}
                        target="_blank"
                        rel="noreferrer"
                        className="press text-sm font-medium text-sky-700 hover:underline"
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
                            className="press rounded-md px-2 py-1 text-xs font-semibold text-slate-400 transition hover:bg-red-50 hover:text-red-700"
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

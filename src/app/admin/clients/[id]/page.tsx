/* scope-ok: one client, found by id, and its own deals. A client belongs to a
   building, so everything on this page is already that building's. */
import { notFound, redirect } from "next/navigation";
import Link from "next/link";
import { requireAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import type { Buyer } from "@/lib/types";
import { backCls, inputCls, tdCls, thCls } from "@/components/ui";
import { SubmitButton } from "@/components/SubmitButton";
import { fmtDateTime, money2 } from "@/lib/format";
import { updateClientAction } from "./actions";

export const dynamic = "force-dynamic";

/**
 * One client, everything about them.
 *
 * The address is here rather than on the invoice form because it belongs to the
 * client and not to any one document. Typed per invoice it disagrees with itself
 * by the third one, and nobody finds out until something is posted to the wrong
 * place.
 */
export default async function ClientPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ msg?: string; error?: string }>;
}) {
  await requireAdmin();
  const { id } = await params;
  const { msg, error } = await searchParams;
  const conn = await db();
  const client = await conn.get<Buyer>("SELECT * FROM buyers WHERE id = ?", [Number(id)]);
  if (!client) notFound();

  const moves = await conn.all<{
    id: number; model_number: string; item_name: string | null; quantity: number;
    sale_price: number; pool: string | null; performed_at: string; description: string | null;
  }>(
    `SELECT m.id, m.model_number, c.item_name, m.description, m.quantity, m.sale_price, m.pool, m.performed_at
       FROM bulk_moves m LEFT JOIN catalog c ON c.model_number = m.model_number
      WHERE m.buyer_id = ? ORDER BY m.performed_at DESC`,
    [client!.id]
  );
  const units = await conn.get<{ n: number }>(
    "SELECT COUNT(*) AS n FROM units WHERE buyer_id = ?", [client!.id]
  );

  const f = (name: keyof Buyer, label: string, placeholder = "") => (
    <label className="flex flex-col gap-1">
      <span className="text-xs font-semibold text-slate-500">{label}</span>
      <input
        name={name as string}
        defaultValue={(client![name] as string | null) ?? ""}
        placeholder={placeholder}
        className={inputCls}
      />
    </label>
  );

  return (
    <div className="flex flex-col gap-6">
      {/* The way out is a button, not a word. Owner, 2 Sep 2026, of exactly this
          12px link: *"it's a small little word. It should be a bigger button."*
          `backCls` is that button, already defined once for every page one level
          deep, so this page stops being the exception. */}
      <div className="flex flex-wrap items-center gap-3">
        <Link href="/admin/clients" className={`${backCls} press`}>← Clients</Link>
        <h1 className="text-xl font-bold text-slate-900">{client!.name}</h1>
      </div>

      {msg && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{msg}</div>
      )}
      {error === "name" && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">A client needs a name.</div>
      )}

      <section className="pane p-4">
        <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-slate-500">Details</h2>
        <p className="-mt-1 mb-4 max-w-2xl text-xs text-slate-500">
          Used at the top of every invoice and consignment agreement for this client. All optional —
          a client who collects in person needs none of it, and a document leaves out the lines that
          are blank rather than printing empty ones.
        </p>
        <form action={updateClientAction} className="flex flex-col gap-4">
          <input type="hidden" name="id" value={client!.id} />
          <div className="grid gap-3 sm:grid-cols-2">
            {f("name", "Client name")}
            {f("email", "Email")}
            {f("address_line1", "Address", "8901 Boggy Creek Rd.")}
            {f("address_line2", "Address line 2", "Suite 100")}
            {f("city", "City", "Orlando")}
            {f("region", "State", "FL")}
            {f("postal_code", "ZIP")}
            {f("phone", "Phone")}
          </div>
          <label className="flex flex-col gap-1">
            <span className="text-xs font-semibold text-slate-500">Notes</span>
            <textarea
              name="notes"
              defaultValue={client!.notes ?? ""}
              rows={2}
              className={inputCls}
              placeholder="Anything worth knowing about this client."
            />
          </label>
          <div><SubmitButton pendingLabel="Saving…">Save details</SubmitButton></div>
        </form>
      </section>

      <section className="pane p-4">
        <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-slate-500">
          Move history · {moves.length} line{moves.length === 1 ? "" : "s"}
        </h2>
        <p className="-mt-1 mb-3 text-xs text-slate-500">
          {units?.n ?? 0} machine{Number(units?.n) === 1 ? "" : "s"} have gone to this client.
        </p>
        <div className="overflow-x-auto">
        <table className="w-full">
          <thead>
            <tr className="border-b border-pane-edge bg-app/70">
              <th className={thCls}>When</th>
              <th className={thCls}>Item</th>
              <th className={`${thCls} text-right`}>Qty</th>
              <th className={`${thCls} text-right`}>Price / unit</th>
              <th className={`${thCls} text-right`}>Total</th>
            </tr>
          </thead>
          <tbody>
            {moves.length === 0 && (
              <tr>
                <td colSpan={5} className="px-3 py-8 text-center text-sm text-slate-500">
                  Nothing sold to this client yet. Sales made from the Clients page land here.
                </td>
              </tr>
            )}
            {moves.map((m) => (
              <tr key={m.id} className="border-b border-slate-100 hover:bg-sky-50/60">
                <td className={`${tdCls} text-xs tabular-nums`}>{fmtDateTime(m.performed_at)}</td>
                <td className={tdCls}>
                  {m.description ?? m.item_name ?? m.model_number}{" "}
                  {m.description ? (
                    <span className="rounded bg-slate-100 px-1.5 py-px text-[10px] font-semibold text-slate-500">
                      not from stock
                    </span>
                  ) : (
                    <span className="font-mono text-xs text-slate-400">{m.model_number}</span>
                  )}
                </td>
                <td className={`${tdCls} text-right font-bold tabular-nums`}>{m.quantity}</td>
                <td className={`${tdCls} text-right tabular-nums`}>
                  {Number(m.sale_price) > 0 ? money2(Number(m.sale_price)) : "—"}
                </td>
                <td className={`${tdCls} text-right font-semibold tabular-nums`}>
                  {Number(m.sale_price) > 0 ? money2(Number(m.sale_price) * m.quantity) : "—"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      </section>
    </div>
  );
}

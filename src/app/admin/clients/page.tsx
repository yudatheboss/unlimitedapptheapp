import { requireAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import { clientTotals } from "@/lib/metrics";
import { fmtDateTime } from "@/lib/format";
import { Card, inputCls, btnCls, tdCls, thCls } from "@/components/ui";
import { bulkMoveAction, createClientAction } from "./actions";

export const dynamic = "force-dynamic";

export default async function ClientsPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; moved?: string; requested?: string }>;
}) {
  await requireAdmin();
  const { error, moved, requested } = await searchParams;
  const conn = await db();
  const totals = await clientTotals();
  const cleanedByModel = await conn.all<{ model_number: string; item_name: string | null; n: number }>(
    `SELECT u.model_number, c.item_name, COUNT(*) AS n
     FROM units u LEFT JOIN catalog c ON c.model_number = u.model_number
     WHERE u.state = 'CLEANED' AND u.track = 'main'
     GROUP BY u.model_number, c.item_name ORDER BY n DESC`
  );
  const moves = await conn.all<{
    id: number; client_name: string; item_name: string | null; model_number: string;
    quantity: number; admin_name: string; performed_at: string;
  }>(
    `SELECT m.id, m.model_number, m.quantity, m.performed_at,
            b.name AS client_name, c.item_name, e.name AS admin_name
     FROM bulk_moves m
     JOIN buyers b ON b.id = m.buyer_id
     LEFT JOIN catalog c ON c.model_number = m.model_number
     JOIN employees e ON e.id = m.performed_by
     ORDER BY m.performed_at DESC LIMIT 50`
  );

  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-xl font-bold">Clients</h1>
      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          {error === "name" ? "Client name is required." : "Pick a client, a model and a positive quantity."}
        </div>
      )}
      {moved !== undefined && (
        <div
          className={`rounded-lg border px-3 py-2 text-sm ${
            Number(moved) < Number(requested)
              ? "border-amber-200 bg-amber-50 text-amber-800"
              : "border-emerald-200 bg-emerald-50 text-emerald-800"
          }`}
        >
          Moved {moved} unit(s) to the client{" "}
          {Number(moved) < Number(requested) &&
            `— only ${moved} cleaned units were available (${requested} requested).`}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Units sent, running totals">
          <table className="w-full">
            <thead>
              <tr className="border-b border-slate-200">
                <th className={thCls}>Client</th>
                <th className={thCls}>Units total</th>
                <th className={thCls}>Last move</th>
              </tr>
            </thead>
            <tbody>
              {totals.length === 0 && (
                <tr><td colSpan={3} className={tdCls}>No clients yet.</td></tr>
              )}
              {totals.map((b) => (
                <tr key={b.id} className="border-b border-slate-100">
                  <td className={`${tdCls} font-medium`}>{b.name}</td>
                  <td className={`${tdCls} font-bold`}>{b.units}</td>
                  <td className={`${tdCls} text-xs`}>{b.last_move ? fmtDateTime(b.last_move) : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <form action={createClientAction} className="mt-4 flex gap-2 border-t border-slate-100 pt-4">
            <input name="name" placeholder="New client name" required className={inputCls} />
            <input name="notes" placeholder="Notes (e.g. consignment)" className={inputCls} />
            <button className={btnCls}>Add</button>
          </form>
        </Card>

        <Card title="Bulk move: Cleaned → client">
          <form action={bulkMoveAction} className="flex flex-col gap-3">
            <select name="client_id" required className={inputCls} defaultValue="">
              <option value="" disabled>Client…</option>
              {totals.map((b) => (
                <option key={b.id} value={b.id}>{b.name}</option>
              ))}
            </select>
            <select name="model" required className={inputCls} defaultValue="">
              <option value="" disabled>Model (cleaned available)…</option>
              {cleanedByModel.map((m) => (
                <option key={m.model_number} value={m.model_number}>
                  {m.item_name ?? m.model_number} — {m.n} cleaned
                </option>
              ))}
            </select>
            <input name="quantity" type="number" min="1" placeholder="Quantity" required className={inputCls} />
            <div>
              <button className={btnCls}>Move units</button>
            </div>
          </form>
        </Card>
      </div>

      <Card title="Move history">
        <table className="w-full">
          <thead>
            <tr className="border-b border-slate-200">
              <th className={thCls}>When</th>
              <th className={thCls}>Client</th>
              <th className={thCls}>Item</th>
              <th className={thCls}>Qty</th>
              <th className={thCls}>By</th>
            </tr>
          </thead>
          <tbody>
            {moves.length === 0 && <tr><td colSpan={5} className={tdCls}>No bulk moves yet.</td></tr>}
            {moves.map((m) => (
              <tr key={m.id} className="border-b border-slate-100">
                <td className={`${tdCls} text-xs`}>{fmtDateTime(m.performed_at)}</td>
                <td className={tdCls}>{m.client_name}</td>
                <td className={tdCls}>
                  {m.item_name ?? m.model_number}{" "}
                  <span className="font-mono text-xs text-slate-400">{m.model_number}</span>
                </td>
                <td className={`${tdCls} font-bold`}>{m.quantity}</td>
                <td className={tdCls}>{m.admin_name}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </div>
  );
}

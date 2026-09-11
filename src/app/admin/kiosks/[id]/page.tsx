/* scope-ok: one station, found by id. */
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import { currentWarehouse } from "@/lib/warehouse";
import { fmtDateTime, etDayStart } from "@/lib/format";
import { CAPABILITIES, capabilitiesOf, type Kiosk } from "@/lib/kiosk";
import { Card, Stat, thCls, tdCls } from "@/components/ui";
import {
  setKioskCapabilitiesAction, setKioskActiveAction, setKioskPasswordAction,
} from "../actions";

export const dynamic = "force-dynamic";

/**
 * One station, read the way a person's page is read.
 *
 * A kiosk is a team member that is not a person, so its page answers the same
 * questions: what is it allowed to do, what has it done, and how much of it.
 * The controls that used to sit inline on the list live here instead — the list
 * is for scanning down, this is for changing one thing.
 */
export default async function KioskPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ saved?: string; pw?: string }>;
}) {
  const me = await requireAdmin();
  const { id } = await params;
  const { saved, pw } = await searchParams;
  const kioskId = Number(id);
  if (!Number.isFinite(kioskId)) notFound();

  const conn = await db();
  /* Scoped as well as the list. A hidden row is not a rule if typing its id in
     the address bar still opens it. */
  const here = await currentWarehouse(me);
  const k = await conn.get<Kiosk>(
    "SELECT * FROM kiosks WHERE id = ? AND warehouse_id = ?",
    [kioskId, here.id]
  );
  if (!k) notFound();
  const caps = capabilitiesOf(k);

  const since = (days: number) => etDayStart(new Date(), days).toISOString();
  /* An origin scan is one sticker, so these are machines labelled — not
     batches. The same thing the dashboard's QR-codes-per-hour counts. */
  const LABELLED = `SELECT COUNT(*) AS n FROM scans
     -- work-ok: counts one kiosk's own labelling; a swap note carries no kiosk
     WHERE kiosk_id = ? AND accepted = 1
       AND from_state IN ('SHIPMENT','DELIVERY','EXISTING','RETURNS')`;
  const count = async (extra = "", args: (string | number)[] = []) =>
    Number((await conn.get<{ n: number }>(`${LABELLED} ${extra}`, [kioskId, ...args]))?.n ?? 0);

  const today = await count("AND scanned_at >= ?", [since(0)]);
  const week = await count("AND scanned_at >= ?", [since(6)]);
  const total = await count();

  const byKind = await conn.all<{ kind: string; n: number }>(
    `SELECT src.kind, COUNT(*) AS n
       FROM scans sc JOIN units u ON u.serial = sc.serial
       JOIN sources src ON src.id = u.source_id
      -- work-ok: counts one kiosk's own labelling; a swap note carries no kiosk
      WHERE sc.kiosk_id = ? AND sc.accepted = 1
        AND sc.from_state IN ('SHIPMENT','DELIVERY','EXISTING','RETURNS')
      GROUP BY src.kind ORDER BY n DESC`,
    [kioskId]
  );

  const batches = await conn.all<{ id: number; name: string; kind: string; created_at: string; units: number }>(
    `SELECT s.id, s.name, s.kind, s.created_at,
            (SELECT COUNT(*) FROM units u WHERE u.source_id = s.id) AS units
       FROM sources s WHERE s.kiosk_id = ? ORDER BY s.id DESC LIMIT 40`,
    [kioskId]
  );

  const KIND_LABEL: Record<string, string> = {
    existing: "Existing stock",
    shipment: "Truck stock",
    returns: "Returns",
    delivery: "Delivery",
  };

  return (
    <div className="flex flex-col gap-6">
      <div>
        <Link href="/admin/kiosks" className="press inline-block text-xs text-sky-700 hover:underline">
          ← All stations
        </Link>
        <h1 className="mt-1 flex flex-wrap items-center gap-2 text-xl font-bold">
          {k.name}
          {!k.active && (
            <span className="rounded bg-slate-200 px-2 py-0.5 text-[11px] font-bold uppercase tracking-wider text-slate-700">
              Switched off
            </span>
          )}
        </h1>
        <p className="mt-1 text-sm text-slate-500">
          Signs in as <span className="font-mono font-semibold">{k.username}</span> ·{" "}
          {k.last_seen_at ? `last used ${fmtDateTime(k.last_seen_at)}` : "never used"}
        </p>
      </div>

      {saved && (
        <div className="rounded-lg border-2 border-emerald-500 bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-900">
          ✓ {pw ? "New password set." : "Saved."}
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="QR coded today" value={String(today)} sub="machines labelled" />
        <Stat label="Last 7 days" value={String(week)} />
        <Stat label="All time" value={String(total)} />
        <Stat label="Batches made" value={String(batches.length >= 40 ? "40+" : batches.length)} />
      </div>

      <Card title="Role — what this station may do">
        <form action={setKioskCapabilitiesAction}>
          <input type="hidden" name="kiosk_id" value={k.id} />
          <div className="grid gap-2 sm:grid-cols-3">
            {CAPABILITIES.map((c) => (
              <label
                key={c.value}
                className="flex cursor-pointer items-start gap-2 rounded-xl border-2 border-slate-200 p-3 has-[:checked]:border-slate-900 has-[:checked]:bg-slate-50"
              >
                <input
                  type="checkbox"
                  name={`cap_${c.value}`}
                  defaultChecked={caps.includes(c.value)}
                  className="mt-0.5 h-4 w-4"
                />
                <span>
                  <span className="block text-sm font-semibold">{c.label}</span>
                  <span className="block text-[11px] text-slate-500">{c.hint}</span>
                </span>
              </label>
            ))}
          </div>
          <button className="press mt-3 rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white">
            Save role
          </button>
          <p className="mt-2 text-xs text-slate-500">
            Checked here and again on every action, so taking one away takes effect now rather than
            when the station is next restarted.
          </p>
        </form>
      </Card>

      {byKind.length > 0 && (
        <Card title="What it has labelled">
          <div className="flex flex-wrap gap-8">
            {byKind.map((b) => (
              <div key={b.kind}>
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  {KIND_LABEL[b.kind] ?? b.kind}
                </div>
                <div className="mt-0.5 text-2xl font-bold tabular-nums text-slate-900">
                  {Number(b.n)}
                </div>
                <div className="text-[11px] text-slate-400">machines</div>
              </div>
            ))}
          </div>
        </Card>
      )}

      <Card title="Batches, newest first">
        {batches.length === 0 ? (
          <p className="text-sm text-slate-500">Nothing labelled at this station yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="border-b border-slate-200">
                  <th className={thCls}>Batch</th>
                  <th className={thCls}>Kind</th>
                  <th className={`${thCls} text-right`}>Machines</th>
                  <th className={thCls}>When</th>
                  <th className={thCls}></th>
                </tr>
              </thead>
              <tbody>
                {batches.map((b) => (
                  <tr key={b.id} className="border-b border-slate-100">
                    <td className={`${tdCls} font-medium`}>{b.name}</td>
                    <td className={tdCls}>
                      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-700">
                        {KIND_LABEL[b.kind] ?? b.kind}
                      </span>
                    </td>
                    <td className={`${tdCls} text-right tabular-nums`}>{Number(b.units)}</td>
                    <td className={`${tdCls} whitespace-nowrap text-xs text-slate-500`}>
                      {fmtDateTime(b.created_at)}
                    </td>
                    <td className={tdCls}>
                      <Link href={`/kiosk/print/${b.id}`} className="press inline-block text-xs font-semibold text-sky-700">
                        labels
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card title="Sign-in and switch">
        <div className="flex flex-wrap items-end gap-4">
          <form action={setKioskPasswordAction} className="flex items-end gap-2">
            <input type="hidden" name="kiosk_id" value={k.id} />
            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-slate-500">New password</span>
              <input
                name="password" type="password" minLength={6}
                className="w-44 rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </label>
            <button className="press rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold">
              Set
            </button>
          </form>
          <form action={setKioskActiveAction}>
            <input type="hidden" name="kiosk_id" value={k.id} />
            <input type="hidden" name="active" value={k.active ? "0" : "1"} />
            <button
              className={`press rounded-lg px-4 py-2 text-sm font-semibold ${
                k.active ? "border border-slate-300 text-slate-700" : "bg-slate-900 text-white"
              }`}
            >
              {k.active ? "Switch this station off" : "Switch this station on"}
            </button>
          </form>
        </div>
        <p className="mt-3 text-xs text-slate-500">
          Switching it off signs it out everywhere — the session is re-checked against this on every
          action, so it stops working immediately rather than at the next restart.
        </p>
      </Card>
    </div>
  );
}

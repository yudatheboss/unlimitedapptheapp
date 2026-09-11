import Link from "next/link";
import { requireView } from "@/lib/auth";
import { currentWarehouse, currentView } from "@/lib/warehouse";
import { db } from "@/lib/db";
import { etDayStart, fmtDateTime, resolveRange } from "@/lib/format";
import { Card, StateBadge, tdCls, thCls } from "@/components/ui";
import { PageHead } from "@/components/PageHead";
import { NavDate, NavSelect } from "@/components/NavFilters";

export const dynamic = "force-dynamic";

const PAGE_SIZE = 100;

export default async function ScanLogPage({
  searchParams,
}: {
  searchParams: Promise<{
    emp?: string; model?: string; stage?: string; source?: string; date?: string;
    from?: string; to?: string; disp?: string;
    days?: string; rejected?: string; page?: string;
  }>;
}) {
  const me = await requireView();
  const here = await currentWarehouse(me);
  /* **`scope` is the building this page is READING, and 0 means all of them.**
     `here` stays the real building for anything that has to name one. */
  const whView = await currentView(me);
  const scope = whView.all ? 0 : here.id;
  const sp = await searchParams;
  const page = Math.max(1, Number(sp.page ?? 1));
  const conn = await db();

  const employees = await conn.all<{ id: number; name: string }>(
    "SELECT id, name FROM employees WHERE warehouse_id = ? ORDER BY name", [scope]
  );
  /* A station is functionally an employee: it scans, it moves machines, and its
     work has to be answerable for. It is filtered alongside people, prefixed so
     one dropdown can carry both without the ids colliding. */
  const kiosks = await conn.all<{ id: number; name: string }>(
    "SELECT id, name FROM kiosks WHERE warehouse_id = ? ORDER BY name", [scope]
  );
  const models = await conn.all<{ model_number: string; item_name: string }>(
    "SELECT model_number, item_name FROM catalog ORDER BY item_name"
  );
  const sources = await conn.all<{ id: number; name: string }>(
    "SELECT id, name FROM sources WHERE warehouse_id = ? ORDER BY id DESC", [scope]
  );

  const where: string[] = [];
  const params: (string | number)[] = [];
  if (sp.emp) {
    if (sp.emp === "stations") where.push("s.kiosk_id IS NOT NULL");
    else if (sp.emp.startsWith("k")) { where.push("s.kiosk_id = ?"); params.push(Number(sp.emp.slice(1))); }
    else { where.push("s.employee_id = ?"); params.push(Number(sp.emp)); }
  }
  if (sp.model) { where.push("s.model_number = ?"); params.push(sp.model); }
  if (sp.stage) { where.push("s.to_state = ?"); params.push(sp.stage); }
  if (sp.source) { where.push("u.source_id = ?"); params.push(Number(sp.source)); }
  // Pulled from stock splits four ways; the Losses page links here meaning only
  // the machines actually thrown out, so it can say which pile it wants.
  if (sp.disp) {
    if (sp.disp === "trash") where.push("(u.disposition IS NULL OR u.disposition = 'trash')");
    else { where.push("u.disposition = ?"); params.push(sp.disp); }
  }
  if (sp.date) {
    // The chosen East Coast calendar day, not the server's. Noon UTC always
    // falls on the same ET calendar date, so it anchors etDayStart safely.
    const ref = new Date(`${sp.date}T12:00:00Z`);
    const start = etDayStart(ref, 0);
    const end = etDayStart(new Date(ref.getTime() + 86_400_000), 0);
    where.push("s.scanned_at >= ? AND s.scanned_at < ?");
    params.push(start.toISOString(), end.toISOString());
  } else if (sp.from || sp.to) {
    // An explicit window, which is what every drill-down now sends. `days` only
    // ever meant "the last N days ending today", so a link built from a range
    // that ended in the past — yesterday, last month — landed on the wrong days.
    const range = resolveRange({ from: sp.from, to: sp.to });
    where.push("s.scanned_at >= ? AND s.scanned_at < ?");
    params.push(range.start, range.end);
  } else if (sp.days) {
    // "last N days" on ET day boundaries — used by the dashboard drill-downs
    const start = etDayStart(new Date(), Math.max(1, Number(sp.days)) - 1);
    where.push("s.scanned_at >= ?");
    params.push(start.toISOString());
  }
  if (sp.rejected === "1") where.push("s.accepted = 0");

  /* The log is this building's. A scan belongs to the machine it moved, so it is
     filtered through the unit rather than carrying a building of its own that
     could disagree with it.

     `u.warehouse_id IS NULL` is kept deliberately: a refused scan of a code that
     is not one of ours has no unit to join to, and those rows are exactly the
     ones somebody comes to this page to find. Dropping them would hide the
     mis-scans while claiming to show everything. */
  where.push("(u.warehouse_id = ? OR u.warehouse_id IS NULL)");
  params.push(scope);

  const whereSql = where.length ? "WHERE " + where.join(" AND ") : "";
  const totalRow = await conn.get<{ n: number }>(
    `SELECT COUNT(*) AS n FROM scans s LEFT JOIN units u ON u.serial = s.serial ${whereSql}`,
    params
  );
  const total = Number(totalRow?.n ?? 0);

  const rows = await conn.all<{
    id: number; serial: string; model_number: string | null; employee_id: number | null;
    kiosk_id: number | null; scanned_at: string;
    from_state: string | null; to_state: string | null; accepted: number; message: string | null;
    employee_name: string | null; kiosk_name: string | null;
    item_name: string | null; source_name: string | null; trash_reason: string | null;
  }>(
    /* LEFT JOIN, not JOIN. An inner join on the employee silently hid every
       scan a station made — 129 of them, the entire kiosk's work — because a
       station has no employee id. A log that drops the rows it cannot name is
       worse than one that names them plainly. */
    // scope-ok: `where` already carries
    // "(u.warehouse_id = ? OR u.warehouse_id IS NULL)" — built above, so the
    // audit cannot see it in the string.
    `SELECT s.id, s.serial, s.model_number, s.employee_id, s.kiosk_id, s.scanned_at,
            s.from_state, s.to_state, s.accepted, s.message,
            e.name AS employee_name, k.name AS kiosk_name,
            c.item_name, src.name AS source_name, tr.label AS trash_reason
     FROM scans s
     LEFT JOIN employees e ON e.id = s.employee_id
     LEFT JOIN kiosks k ON k.id = s.kiosk_id
     LEFT JOIN catalog c ON c.model_number = s.model_number
     LEFT JOIN units u ON u.serial = s.serial
     LEFT JOIN sources src ON src.id = u.source_id
     LEFT JOIN trash_reasons tr ON tr.id = s.trash_reason_id
     ${whereSql}
     ORDER BY s.scanned_at DESC LIMIT ? OFFSET ?`,
    [...params, PAGE_SIZE, (page - 1) * PAGE_SIZE]
  );

  /* Who did it, and where that name points. A person links to their record; a
     station links to the stations list. Same column, same weight — the station
     is an actor here, not a footnote. */
  const actorOf = (s: { employee_id: number | null; employee_name: string | null;
                        kiosk_id: number | null; kiosk_name: string | null }) =>
    s.employee_id
      ? { name: s.employee_name ?? "—", href: `/admin/employees/${s.employee_id}`, station: false }
      : s.kiosk_id
        ? { name: s.kiosk_name ?? "Station", href: "/admin/kiosks", station: true }
        : { name: "—", href: null, station: false };

  const qs = (over: Record<string, string | undefined>) => {
    const merged = { ...sp, ...over };
    const parts = Object.entries(merged)
      .filter(([, v]) => v)
      .map(([k, v]) => `${k}=${encodeURIComponent(v!)}`);
    return "?" + parts.join("&");
  };

  return (
    <div className="flex flex-col gap-6">
      <PageHead
        back={{ href: "/admin", label: "Dashboard" }}
        title="Scan Log"
        /* Name the window actually being shown, so this page and the tile that
           opened it can be checked against each other. */
        meta={
          (sp.from || sp.to)
            ? resolveRange({ from: sp.from, to: sp.to }).label
            : sp.days
              ? `Last ${sp.days} days`
              : undefined
        }
      />

      <Card>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          <NavSelect
            param="emp"
            value={sp.emp ?? ""}
            allLabel="Everyone"
            options={[
              ...employees.map((e) => ({ value: String(e.id), label: e.name })),
              ...(kiosks.length > 1 ? [{ value: "stations", label: "Every station" }] : []),
              ...kiosks.map((k) => ({ value: `k${k.id}`, label: `${k.name} (station)` })),
            ]}
          />
          <NavSelect
            param="model"
            value={sp.model ?? ""}
            allLabel="All models"
            options={models.map((m) => ({ value: m.model_number, label: m.item_name }))}
          />
          <NavSelect
            param="stage"
            value={sp.stage ?? ""}
            allLabel="All stages"
            options={["UNPROCESSED", "REPAIRED", "CLEANED", "NEW", "FULFILLED", "TRASH", "BUYER"].map((s) => ({
              value: s,
              label: `→ ${s === "BUYER" ? "CLIENT" : s}`,
            }))}
          />
          <NavSelect
            param="source"
            value={sp.source ?? ""}
            allLabel="All sources"
            options={sources.map((s) => ({ value: String(s.id), label: s.name }))}
          />
          <NavDate param="date" value={sp.date ?? ""} />
          <NavSelect
            param="rejected"
            value={sp.rejected ?? ""}
            allLabel="All scans"
            options={[{ value: "1", label: "Rejected only" }]}
          />
        </div>
      </Card>

      <Card>
        <div className="mb-3 flex flex-wrap items-baseline gap-x-2 text-xs text-slate-500">
          <span className="text-base font-bold tabular-nums text-slate-900">
            {total.toLocaleString()}
          </span>
          scans match · page <span className="tabular-nums">{page}</span>
        </div>

        {/* On a phone the six-column table is twice the width of the screen, so
            it scrolls sideways and the employee name ends up a sliver at the
            edge — effectively untappable. Below `sm` each scan becomes a card
            instead, with the name as a full-size link. */}
        <div className="flex flex-col gap-2 sm:hidden">
          {rows.length === 0 && <p className="text-sm text-slate-500">No scans match.</p>}
          {rows.map((s) => (
            /* A refused scan is the row somebody opened this page to find, so it
               is marked twice over: the red wash it already had, and a stripe
               down the left edge. Colour alone fails on a bright warehouse
               screen and fails again for anybody who cannot separate the red
               from the blue-white around it. */
            <div
              key={s.id}
              className={`rounded-xl border p-3 ${
                s.accepted
                  ? "border-pane-edge"
                  : "border-red-200 border-l-4 border-l-red-500 bg-red-50"
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="truncate font-medium">{s.item_name ?? s.model_number ?? "?"}</div>
                  <div className="truncate font-mono text-[10px] text-slate-400">{s.serial}</div>
                </div>
                <div className="whitespace-nowrap text-[11px] text-slate-400">
                  {fmtDateTime(s.scanned_at)}
                </div>
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1">
                {s.accepted ? (
                  <span className="inline-flex items-center gap-1">
                    {s.from_state && <StateBadge state={s.from_state} />}
                    <span className="text-slate-400">→</span>
                    {s.to_state && <StateBadge state={s.to_state} />}
                  </span>
                ) : (
                  <span className="text-xs font-semibold text-red-700">✕ REJECTED</span>
                )}
                {s.source_name && <span className="text-[11px] text-slate-400">{s.source_name}</span>}
              </div>
              {(() => {
                const a = actorOf(s);
                return a.href ? (
                  <Link
                    href={a.href}
                    className="press mt-2 inline-block rounded-lg bg-sky-50 px-3 py-1.5 text-sm font-semibold text-sky-800 transition hover:bg-sky-100"
                  >
                    {a.name}
                    {a.station && <span className="text-slate-400"> · station</span>} →
                  </Link>
                ) : (
                  <span className="mt-2 inline-block text-sm text-slate-400">{a.name}</span>
                );
              })()}
              {(s.trash_reason || (!s.accepted && s.message)) && (
                <div className="mt-2 text-xs text-slate-500">
                  {s.trash_reason ? `Reason: ${s.trash_reason}` : s.message}
                </div>
              )}
            </div>
          ))}
        </div>

        <div className="hidden overflow-x-auto sm:block">
          <table className="w-full">
            <thead>
              <tr className="border-b border-pane-edge">
                <th className={thCls}>When</th>
                <th className={thCls}>Item / serial</th>
                <th className={thCls}>Who</th>
                <th className={thCls}>Move</th>
                <th className={thCls}>Source</th>
                <th className={thCls}>Note</th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 && <tr><td colSpan={6} className={tdCls}>No scans match.</td></tr>}
              {rows.map((s) => (
                /* Same double marking as the phone card above: a wash and a
                   stripe, so a refused scan is findable by shape as well as by
                   colour when you are scrolling a hundred rows. */
                <tr
                  key={s.id}
                  className={`border-b border-slate-200/70 transition ${
                    s.accepted
                      ? "hover:bg-sky-50/60"
                      : "border-l-4 border-l-red-500 bg-red-50"
                  }`}
                >
                  <td className={`${tdCls} whitespace-nowrap text-xs`}>{fmtDateTime(s.scanned_at)}</td>
                  <td className={tdCls}>
                    <div className="font-medium">{s.item_name ?? s.model_number ?? "?"}</div>
                    <div className="font-mono text-[10px] text-slate-400">{s.serial}</div>
                  </td>
                  <td className={tdCls}>
                    {(() => {
                      const a = actorOf(s);
                      return a.href ? (
                        <Link href={a.href} className="press font-medium text-sky-700 hover:underline">
                          {a.name}
                          {a.station && (
                            <span className="ml-1 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                              station
                            </span>
                          )}
                        </Link>
                      ) : (
                        <span className="text-slate-400">{a.name}</span>
                      );
                    })()}
                  </td>
                  <td className={tdCls}>
                    {s.accepted ? (
                      <span className="inline-flex items-center gap-1">
                        {s.from_state && <StateBadge state={s.from_state} />}
                        <span className="text-slate-400">→</span>
                        {s.to_state && <StateBadge state={s.to_state} />}
                      </span>
                    ) : (
                      <span className="text-xs font-semibold text-red-700">✕ REJECTED</span>
                    )}
                  </td>
                  <td className={`${tdCls} text-xs`}>{s.source_name ?? "—"}</td>
                  <td className={`${tdCls} max-w-xs text-xs text-slate-500`}>
                    {s.trash_reason ? `Trash: ${s.trash_reason}` : s.accepted ? "" : s.message}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {/* Paging as two real targets. These are pressed on a phone, and a
            line of 14px blue text is not one. */}
        <div className="mt-4 flex items-center justify-between gap-2 border-t border-pane-edge pt-3 text-sm">
          {page > 1 ? (
            <Link
              href={qs({ page: String(page - 1) })}
              className="press rounded-lg border border-pane-edge px-3 py-2 font-semibold text-sky-800 transition hover:border-slate-400 hover:text-sky-900"
            >
              ← Newer
            </Link>
          ) : <span />}
          {page * PAGE_SIZE < total ? (
            <Link
              href={qs({ page: String(page + 1) })}
              className="press rounded-lg border border-pane-edge px-3 py-2 font-semibold text-sky-800 transition hover:border-slate-400 hover:text-sky-900"
            >
              Older →
            </Link>
          ) : <span />}
        </div>
      </Card>
    </div>
  );
}

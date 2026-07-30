import Link from "next/link";
import { requireView } from "@/lib/auth";
import { db } from "@/lib/db";
import { etDayStart, fmtDateTime, resolveRange } from "@/lib/format";
import { Card, StateBadge, tdCls, thCls } from "@/components/ui";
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
  await requireView();
  const sp = await searchParams;
  const page = Math.max(1, Number(sp.page ?? 1));
  const conn = await db();

  const employees = await conn.all<{ id: number; name: string }>(
    "SELECT id, name FROM employees ORDER BY name"
  );
  const models = await conn.all<{ model_number: string; item_name: string }>(
    "SELECT model_number, item_name FROM catalog ORDER BY item_name"
  );
  const sources = await conn.all<{ id: number; name: string }>(
    "SELECT id, name FROM sources ORDER BY id DESC"
  );

  const where: string[] = [];
  const params: (string | number)[] = [];
  if (sp.emp) { where.push("s.employee_id = ?"); params.push(Number(sp.emp)); }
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

  const whereSql = where.length ? "WHERE " + where.join(" AND ") : "";
  const totalRow = await conn.get<{ n: number }>(
    `SELECT COUNT(*) AS n FROM scans s LEFT JOIN units u ON u.serial = s.serial ${whereSql}`,
    params
  );
  const total = Number(totalRow?.n ?? 0);

  const rows = await conn.all<{
    id: number; serial: string; model_number: string | null; employee_id: number; scanned_at: string;
    from_state: string | null; to_state: string | null; accepted: number; message: string | null;
    employee_name: string; item_name: string | null; source_name: string | null; trash_reason: string | null;
  }>(
    `SELECT s.id, s.serial, s.model_number, s.employee_id, s.scanned_at, s.from_state, s.to_state,
            s.accepted, s.message,
            e.name AS employee_name, c.item_name, src.name AS source_name, tr.label AS trash_reason
     FROM scans s
     JOIN employees e ON e.id = s.employee_id
     LEFT JOIN catalog c ON c.model_number = s.model_number
     LEFT JOIN units u ON u.serial = s.serial
     LEFT JOIN sources src ON src.id = u.source_id
     LEFT JOIN trash_reasons tr ON tr.id = s.trash_reason_id
     ${whereSql}
     ORDER BY s.scanned_at DESC LIMIT ? OFFSET ?`,
    [...params, PAGE_SIZE, (page - 1) * PAGE_SIZE]
  );

  const qs = (over: Record<string, string | undefined>) => {
    const merged = { ...sp, ...over };
    const parts = Object.entries(merged)
      .filter(([, v]) => v)
      .map(([k, v]) => `${k}=${encodeURIComponent(v!)}`);
    return "?" + parts.join("&");
  };

  return (
    <div className="flex flex-col gap-6">
      <div>
        <Link href="/admin" className="text-xs text-sky-700 hover:underline">← Dashboard</Link>
        <h1 className="text-xl font-bold">Scan Log</h1>
        {/* Name the window actually being shown, so this page and the tile that
            opened it can be checked against each other. */}
        {(sp.from || sp.to) ? (
          <p className="mt-1 text-sm text-slate-500">
            {resolveRange({ from: sp.from, to: sp.to }).label}
          </p>
        ) : sp.days ? (
          <p className="mt-1 text-sm text-slate-500">Last {sp.days} days</p>
        ) : null}
      </div>

      <Card>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          <NavSelect
            param="emp"
            value={sp.emp ?? ""}
            allLabel="Everyone"
            options={employees.map((e) => ({ value: String(e.id), label: e.name }))}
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
        <div className="mb-2 text-xs text-slate-500">{total} scans match · page {page}</div>

        {/* On a phone the six-column table is twice the width of the screen, so
            it scrolls sideways and the employee name ends up a sliver at the
            edge — effectively untappable. Below `sm` each scan becomes a card
            instead, with the name as a full-size link. */}
        <div className="flex flex-col gap-2 sm:hidden">
          {rows.length === 0 && <p className="text-sm text-slate-500">No scans match.</p>}
          {rows.map((s) => (
            <div
              key={s.id}
              className={`rounded-xl border p-3 ${
                s.accepted ? "border-slate-200" : "border-red-200 bg-red-50/60"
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
              <Link
                href={`/admin/employees/${s.employee_id}`}
                className="mt-2 inline-block rounded-lg bg-slate-50 px-3 py-1.5 text-sm font-medium text-sky-700"
              >
                {s.employee_name} →
              </Link>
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
              <tr className="border-b border-slate-200">
                <th className={thCls}>When</th>
                <th className={thCls}>Item / serial</th>
                <th className={thCls}>Employee</th>
                <th className={thCls}>Move</th>
                <th className={thCls}>Source</th>
                <th className={thCls}>Note</th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 && <tr><td colSpan={6} className={tdCls}>No scans match.</td></tr>}
              {rows.map((s) => (
                <tr key={s.id} className={`border-b border-slate-100 ${s.accepted ? "" : "bg-red-50/60"}`}>
                  <td className={`${tdCls} whitespace-nowrap text-xs`}>{fmtDateTime(s.scanned_at)}</td>
                  <td className={tdCls}>
                    <div className="font-medium">{s.item_name ?? s.model_number ?? "?"}</div>
                    <div className="font-mono text-[10px] text-slate-400">{s.serial}</div>
                  </td>
                  <td className={tdCls}>
                    <Link href={`/admin/employees/${s.employee_id}`} className="text-sky-700 hover:underline">
                      {s.employee_name}
                    </Link>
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
        <div className="mt-3 flex justify-between text-sm">
          {page > 1 ? (
            <Link href={qs({ page: String(page - 1) })} className="text-sky-700 hover:underline">← Newer</Link>
          ) : <span />}
          {page * PAGE_SIZE < total ? (
            <Link href={qs({ page: String(page + 1) })} className="text-sky-700 hover:underline">Older →</Link>
          ) : <span />}
        </div>
      </Card>
    </div>
  );
}

import Link from "next/link";
import { canSeeFinance, canWrite, requireView } from "@/lib/auth";
import { etDayStartOf, money2, resolveRange } from "@/lib/format";
import { DateRangePicker } from "@/components/DateRangePicker";
import { itemsProcessed, scansInRange } from "@/lib/metrics";
import { salesByDay } from "@/lib/pricing";
import { Card, StateBadge, tdCls, thCls } from "@/components/ui";
import DayPrice from "./DayPrice";

export const dynamic = "force-dynamic";

const STAGE_INFO: Record<string, { title: string }> = {
  REPAIRED: { title: "Tested" },
  CLEANED: { title: "Cleaned" },
  NEW: { title: "New checked in" },
  FULFILLED: { title: "Fulfilled" },
  TRASH: { title: "Pulled from stock" },
};

/** Drill-down behind the dashboard stage KPIs: per-model and per-person breakdown. */
export default async function ProcessedPage({
  searchParams,
}: {
  searchParams: Promise<{ stage?: string; p?: string; from?: string; to?: string; msg?: string; error?: string }>;
}) {
  const me = await requireView();
  const writable = canWrite(me);
  const showMoney = canSeeFinance(me); // managers see units shipped, never sale prices
  const sp = await searchParams;
  const stage = STAGE_INFO[sp.stage ?? ""] ? sp.stage! : "FULFILLED";
  const range = resolveRange(sp);
  const scans = await scansInRange(range.start, range.end);
  const processed = itemsProcessed(scans);
  const days = Math.max(
    1,
    Math.round((etDayStartOf(range.to).getTime() - etDayStartOf(range.from).getTime()) / 86_400_000) + 1
  );

  // Sales are grouped by the day they shipped so a day's price can be set from
  // here — the price then holds for every day after it. Money-only, so it is
  // never even queried for a manager.
  // Scoped to the chosen dates like everything else on the page — it used to
  // list every day ever, so picking "last month" still showed this month's
  // sales underneath last month's counts.
  const sales = showMoney && stage === "FULFILLED" ? await salesByDay(60, range) : [];
  const byDay = new Map<string, typeof sales>();
  for (const r of sales) {
    if (!byDay.has(r.day)) byDay.set(r.day, []);
    byDay.get(r.day)!.push(r);
  }
  const params = `from=${range.from}&to=${range.to}`;

  const stageScans = scans.filter((s) => s.to_state === stage);
  const perPerson = new Map<number, { name: string; n: number }>();
  for (const s of stageScans) {
    const row = perPerson.get(s.employee_id) ?? { name: s.employee_name, n: 0 };
    row.n += 1;
    perPerson.set(s.employee_id, row);
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Link href="/admin" className="text-xs text-sky-700 hover:underline">← Dashboard</Link>
          <h1 className="text-xl font-bold">Items processed — {range.label}</h1>
        </div>
        <DateRangePicker range={range} basePath="/admin/processed" extra={{ stage }} />
      </div>

      {sp.msg && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{sp.msg}</div>
      )}
      {sp.error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{sp.error}</div>
      )}

      {/* Stage tabs */}
      <div className="flex flex-wrap gap-2">
        {Object.entries(STAGE_INFO).map(([key, info]) => (
          <Link
            key={key}
            href={`/admin/processed?stage=${key}&${params}`}
            className={`rounded-lg px-4 py-2 text-sm font-semibold ${
              stage === key ? "bg-slate-900 text-white" : "border border-slate-300 bg-white text-slate-600 hover:bg-slate-50"
            }`}
          >
            {info.title} · {processed.byStage[key]}
          </Link>
        ))}
      </div>

      {showMoney && stage === "FULFILLED" && (
        <Card title="What each day sold for">
          <p className="mb-3 text-sm text-slate-500">
            Set the price for a day and it holds for{" "}
            <span className="font-semibold text-slate-700">that day and every day after it</span>,
            until you set a different price on a later day. Sell five at $100 on Tuesday and
            Wednesday&apos;s are $100 too — you only come back here when the price actually changes.{" "}
            The first price you set also reaches{" "}
            <span className="font-semibold text-slate-700">backwards</span> over anything sold
            earlier that was never priced, so nothing is left sitting at $0. Sales that already
            recorded a real price are never touched — to change one of those, set the price on its
            own day.
          </p>
          {sales.length === 0 ? (
            <p className="text-sm text-slate-500">Nothing has shipped yet.</p>
          ) : (
            <div className="flex flex-col gap-5">
              {[...byDay.entries()].map(([day, rows]) => {
                const units = rows.reduce((n, r) => n + Number(r.units), 0);
                const total = rows.reduce((n, r) => n + Number(r.total), 0);
                return (
                  <div key={day}>
                    <div className="mb-1 flex items-baseline justify-between gap-2 border-b border-slate-200 pb-1">
                      <div className="text-sm font-semibold text-slate-700">
                        {new Date(`${day}T12:00:00`).toLocaleDateString(undefined, {
                          weekday: "long", month: "short", day: "numeric",
                        })}
                      </div>
                      <div className="text-xs text-slate-400">
                        {units} unit{units === 1 ? "" : "s"} · {money2(total)}
                      </div>
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full text-sm">
                        <tbody>
                          {rows.map((r) => (
                            <DayPrice
                              key={r.model_number}
                              total={Number(r.total)}
                              day={r.day}
                              model={r.model_number}
                              itemName={r.item_name ?? r.model_number}
                              upc={r.upc ?? null}
                              units={Number(r.units)}
                              price={Number(r.price ?? 0)}
                              mixed={Number(r.mixed) === 1}
                              pinned={Number(r.pinned) === 1}
                              params={params}
                              writable={writable}
                            />
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </Card>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <Card title={`${STAGE_INFO[stage].title} per model`}>
          <table className="w-full">
            <thead>
              <tr className="border-b border-slate-200">
                <th className={thCls}>Item</th>
                <th className={`${thCls} text-right`}>Units</th>
              </tr>
            </thead>
            <tbody>
              {processed.perModel.filter((m) => m[stage as "FULFILLED"] > 0).length === 0 && (
                <tr><td colSpan={2} className={tdCls}>Nothing in this period.</td></tr>
              )}
              {processed.perModel
                .filter((m) => m[stage as "FULFILLED"] > 0)
                .sort((a, b) => b[stage as "FULFILLED"] - a[stage as "FULFILLED"])
                .map((m) => (
                  <tr key={m.model} className="border-b border-slate-100">
                    <td className={tdCls}>
                      <div className="font-medium">{m.itemName}</div>
                      <div className="font-mono text-xs text-slate-400">{m.model}</div>
                    </td>
                    <td className={`${tdCls} text-right font-bold`}>{m[stage as "FULFILLED"]}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </Card>

        <Card title={`${STAGE_INFO[stage].title} per person`}>
          <table className="w-full">
            <thead>
              <tr className="border-b border-slate-200">
                <th className={thCls}>Employee</th>
                <th className={`${thCls} text-right`}>Units</th>
              </tr>
            </thead>
            <tbody>
              {perPerson.size === 0 && (
                <tr><td colSpan={2} className={tdCls}>Nothing in this period.</td></tr>
              )}
              {[...perPerson.entries()]
                .sort((a, b) => b[1].n - a[1].n)
                .map(([id, r]) => (
                  <tr key={id} className="border-b border-slate-100">
                    <td className={tdCls}>
                      <Link href={`/admin/employees/${id}`} className="text-sky-700 hover:underline">{r.name}</Link>
                    </td>
                    <td className={`${tdCls} text-right font-bold`}>{r.n}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </Card>
      </div>

      <Card title="All stages per model">
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr className="border-b border-slate-200">
                <th className={thCls}>Item</th>
                <th className={`${thCls} text-center`}>Tested</th>
                <th className={`${thCls} text-center`}>Cleaned</th>
                <th className={`${thCls} text-center`}>New</th>
                <th className={`${thCls} text-center`}>Fulfilled</th>
                <th className={`${thCls} text-center`}>Pulled</th>
              </tr>
            </thead>
            <tbody>
              {processed.perModel.length === 0 && (
                <tr><td colSpan={6} className={tdCls}>No scans in this period.</td></tr>
              )}
              {processed.perModel.map((m) => (
                <tr key={m.model} className="border-b border-slate-100">
                  <td className={tdCls}>
                    <div className="font-medium">{m.itemName}</div>
                    <div className="font-mono text-xs text-slate-400">{m.model}</div>
                  </td>
                  <td className={`${tdCls} text-center`}>{m.REPAIRED}</td>
                  <td className={`${tdCls} text-center`}>{m.CLEANED}</td>
                  <td className={`${tdCls} text-center`}>{m.NEW}</td>
                  <td className={`${tdCls} text-center`}>{m.FULFILLED}</td>
                  <td className={`${tdCls} text-center`}>{m.TRASH}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <div className="text-right text-sm">
        <Link
          href={`/admin/scans?stage=${stage}&${params}`}
          className="text-sky-700 hover:underline"
        >
          <StateBadge state={stage} /> scans in the log →
        </Link>
      </div>
    </div>
  );
}

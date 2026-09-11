/* scope-ok: scrap reasons are business rules, shared by both buildings. */
import { canWrite, requireView } from "@/lib/auth";
import { db } from "@/lib/db";
import {
  DISPOSITION_LABELS, DISPOSITIONS, STATIONS, STRIP_REASON_ID, reasonVisibleTo, stationsOf,
  type Disposition, type Station, type TrashReason,
} from "@/lib/types";
import { inputCls, btnCls, tdCls, thCls } from "@/components/ui";
import { SettingsTabs } from "@/components/SettingsTabs";
import {
  addReasonAction, setReasonAudienceAction, setReasonRoutingAction, toggleReasonAction,
  updateReasonAction,
} from "./actions";

export const dynamic = "force-dynamic";

/**
 * This page answers one question: **what does each person see when they pull a
 * machine from stock, and where does it go?**
 *
 * It used to be a table of reason rows — which is how the data is stored, not
 * how anybody thinks about it. Two people can share a reason's wording and get
 * different outcomes, so a list of reasons could not show the thing that
 * actually matters, and it read as two identical rows.
 *
 * So the people come first and the reasons are shown underneath each of them,
 * with the real destination worked out the same way the scanner works it out.
 * Editing still exists, tucked at the bottom, because it is rare.
 */

/**
 * `disposition` is a plain text column, so it can hold something unexpected —
 * older data, a hand-edited row, a value added later. Looking it up blindly
 * threw "Cannot read properties of undefined" and 500'd the entire page, which
 * is a poor trade for a label. Anything unrecognised is shown as-is instead.
 */
function dispositionLabel(v: string | null): string {
  if (!v) return "the model decides";
  return DISPOSITION_LABELS[v as Disposition]?.label ?? v;
}

/**
 * When an option actually appears on the phone.
 *
 * The scanner decides per machine, so a flat list of a person's reasons is a
 * half-truth: it showed the strip-pile exit as though it were always available,
 * and hid the strip option entirely because that row is inactive and appended by
 * hand. Both are stated plainly now — this page is only useful if it says the
 * same thing the scanner does.
 */
const SHELF_WORDS: Record<string, string> = {
  parts: "already in the strip pile",
  salvage: "already on the buyer's pallet",
  warranty: "already on the warranty pile",
  trash: "already thrown out",
};
function whenShown(r: { requires_disposition: string | null }): string | null {
  if (!r.requires_disposition) return null;
  return `only on a machine ${SHELF_WORDS[r.requires_disposition] ?? "on that shelf"}`;
}

const PILE_TONE: Record<string, string> = {
  parts: "bg-sky-100 text-sky-800",
  salvage: "bg-violet-100 text-violet-800",
  warranty: "bg-amber-100 text-amber-800",
  trash: "bg-slate-200 text-slate-700",
};

/**
 * Where a machine actually lands — the same rule as `scan.ts`, kept in step
 * deliberately: only a technician's scrap consults the reason or the model, and
 * everyone else's is simply thrown out.
 */
function destination(
  reason: TrashReason,
  stations: Station[],
  modelRule: string
): { label: string; detail: string; tone: string } {
  const isTester = stations.includes("tester");
  if (!isTester) {
    return {
      label: DISPOSITION_LABELS.trash.label,
      detail: "cleaners and returns staff only ever throw machines out",
      tone: "bg-slate-200 text-slate-700",
    };
  }
  if (reason.disposition) {
    const d = DISPOSITION_LABELS[reason.disposition as Disposition];
    return {
      label: d?.label ?? reason.disposition,
      detail: d?.blurb ?? "custom destination",
      tone: PILE_TONE[reason.disposition] ?? "bg-slate-200 text-slate-700",
    };
  }
  return {
    label: "The model decides",
    detail: modelRule,
    tone: "bg-emerald-100 text-emerald-800",
  };
}

export default async function TrashReasonsPage() {
  const me = await requireView();
  const writable = canWrite(me);
  const conn = await db();
  const reasons = await conn.all<TrashReason>("SELECT * FROM trash_reasons ORDER BY id");
  const people = await conn.all<{
    id: number; name: string; role: string; station: Station | null; stations: string | null;
  }>(
    `SELECT id, name, role, station, stations FROM employees
      WHERE active = 1 AND role IN ('worker','manager')
      ORDER BY name`
  );
  const usage = await conn.all<{ trash_reason_id: number; n: number }>(
    `SELECT trash_reason_id, COUNT(*) AS n FROM scans
     -- work-ok: needs a trash reason, which a note never has
     WHERE accepted = 1 AND to_state = 'TRASH' AND trash_reason_id IS NOT NULL
     GROUP BY trash_reason_id`
  );
  const usageMap = new Map(usage.map((u) => [u.trash_reason_id, Number(u.n)]));
  /* The model's own routing, counted live. It was written here as prose —
     "Magnifica → Sell broken · Specialista → Warranty" — which was true the day
     it was typed and silently stops being true the moment somebody changes a
     model in the catalog. That is the same drift that made this page disagree
     with the scanner, so the rule is read rather than remembered. */
  const routes = await conn.all<{ scrap_route: string | null; n: number }>(
    `SELECT scrap_route, COUNT(*) AS n FROM catalog GROUP BY scrap_route`
  );
  const routeCount = (v: string) =>
    Number(routes.find((r) => r.scrap_route === v)?.n ?? 0);
  const salvageN = routeCount("salvage");
  const warrantyN = routeCount("warranty");
  const plainN = routes
    .filter((r) => r.scrap_route !== "salvage" && r.scrap_route !== "warranty")
    .reduce((t, r) => t + Number(r.n), 0);
  const modelRule = [
    salvageN ? `${salvageN} set to Sell broken` : null,
    warrantyN ? `${warrantyN} set to Warranty` : null,
    `${plainN} thrown out`,
  ]
    .filter(Boolean)
    .join(" · ");
  const protectedN = salvageN + warrantyN;
  const active = reasons.filter((r) => r.active);

  return (
    <div className="flex flex-col gap-6">
      <SettingsTabs active="/admin/trash-reasons" isAdmin={me.role === "admin"} />

      <div>
        <h1 className="text-xl font-bold">What each person can do</h1>
        <p className="mt-1 text-sm text-slate-500">
          The options each person sees on their phone when they pull a machine from stock, and
          where the machine actually goes.
        </p>
      </div>

      <div className="grid gap-3 lg:grid-cols-2">
        {people.map((p) => {
          const stations = stationsOf(p);
          const mine = active.filter((r) => reasonVisibleTo(r, p));
          /* The scanner appends this one by hand for a technician holding a
             machine worth money whole — its rule is about the model, which no
             column expresses, and the row itself is inactive. Leaving it out
             here hid the single most important thing the technician can do. */
          const strip = stations.includes("tester")
            ? reasons.find((r) => r.id === STRIP_REASON_ID && !mine.some((m) => m.id === r.id))
            : undefined;
          const stationText = stations.length
            ? stations.map((s) => STATIONS.find((x) => x.value === s)?.label ?? s).join(" · ")
            : "no station — verify only";
          return (
            <div key={p.id} className="pane p-4">
              <div className="flex items-baseline justify-between gap-2">
                <div className="font-semibold text-slate-900">{p.name}</div>
                <div className="text-xs text-slate-400">{stationText}</div>
              </div>

              {mine.length === 0 ? (
                <p className="mt-3 text-sm text-slate-400">
                  No options — this person cannot pull machines from stock.
                </p>
              ) : (
                <ul className="mt-3 flex flex-col gap-2">
                  {mine.map((r) => {
                    const d = destination(r, stations, modelRule);
                    return (
                      <li key={r.id} className="rounded-xl border border-pane-edge bg-white px-3 py-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-sm font-medium text-slate-800">{r.label}</span>
                          <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${d.tone}`}>
                            {d.label}
                          </span>
                        </div>
                        <div className="mt-0.5 text-[11px] text-slate-400">{d.detail}</div>
                        {whenShown(r) && (
                          <div className="mt-1 text-[11px] font-medium text-amber-700">{whenShown(r)}</div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
              {strip && (
                <ul className="mt-2 flex flex-col gap-2">
                  <li className="rounded-xl border border-dashed border-sky-200 bg-sky-50/60 px-3 py-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-sm font-medium text-slate-800">{strip.label}</span>
                      <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${PILE_TONE.parts}`}>
                        {DISPOSITION_LABELS.parts.label}
                      </span>
                    </div>
                    <div className="mt-1 text-[11px] font-medium text-amber-700">
                      only on the {protectedN} models worth money whole — the ones set to Sell
                      broken or Warranty in the catalog, and never on one already stripped or
                      already thrown out
                    </div>
                  </li>
                </ul>
              )}
            </div>
          );
        })}
      </div>

      {writable && (
        <details className="pane">
          <summary className="press cursor-pointer select-none rounded-xl px-4 py-3 text-sm font-semibold text-sky-700 hover:bg-sky-50/60">
            Change the wording, or who gets what
          </summary>

          <div className="border-t border-pane-edge p-4">
            <p className="mb-3 text-xs text-slate-500">
              A reason aimed at named people shows only to them. Aimed at a station, it shows to
              everyone who works that station. Aimed at neither, it belongs to everyone.
            </p>

            <div className="overflow-x-auto">
              <table className="w-full">
                <thead>
                  <tr className="border-b border-pane-edge bg-app/70">
                    <th className={thCls}>Reason</th>
                    <th className={thCls}>Who gets it</th>
                    <th className={thCls}>Files as</th>
                    <th className={`${thCls} text-right`}>Used</th>
                    <th className={thCls}></th>
                  </tr>
                </thead>
                <tbody>
                  {reasons.map((r) => {
                    const ids = (r.employee_ids ?? "").split(",").map((x) => x.trim()).filter(Boolean);
                    const names = ids.map((id) => people.find((e) => String(e.id) === id)?.name ?? `#${id}`);
                    return (
                      <tr key={r.id} className={`border-b border-slate-100 hover:bg-sky-50/60 ${r.active ? "" : "opacity-50"}`}>
                        <td className={tdCls}>
                          <div className="font-medium">{r.label}</div>
                          <div className="text-[11px] text-slate-400">
                            {r.label_es || "no Spanish — shows English"}
                          </div>
                        </td>
                        <td className={`${tdCls} text-xs`}>
                          {names.length
                            ? names.join(", ")
                            : r.station
                              ? `${STATIONS.find((s) => s.value === r.station)?.label ?? r.station} only`
                              : "everyone"}
                        </td>
                        <td className={`${tdCls} text-xs`}>
                          {dispositionLabel(r.disposition)}
                        </td>
                        <td className={`${tdCls} text-right tabular-nums`}>{usageMap.get(r.id) ?? 0}</td>
                        <td className={tdCls}>
                          <div className="flex flex-col items-end gap-1">
                            <form action={toggleReasonAction}>
                              <input type="hidden" name="id" value={r.id} />
                              <button className="press rounded-md px-1.5 py-0.5 text-xs font-semibold text-sky-700 underline underline-offset-2 hover:bg-sky-50">
                                {r.active ? "Turn off" : "Turn on"}
                              </button>
                            </form>
                            <details>
                              <summary className="press cursor-pointer select-none rounded-md px-1.5 py-0.5 text-xs font-semibold text-sky-700 hover:bg-sky-50">
                                Edit
                              </summary>
                              <div className="mt-2 flex flex-col gap-3 text-left">
                                <form action={updateReasonAction} className="flex flex-col gap-2">
                                  <input type="hidden" name="id" value={r.id} />
                                  <input name="label" defaultValue={r.label} required className={`${inputCls} text-sm`} />
                                  <input
                                    name="label_es"
                                    defaultValue={r.label_es ?? ""}
                                    placeholder="Español (blank = show English)"
                                    className={`${inputCls} text-sm`}
                                  />
                                  <button className="press rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800">
                                    Save wording
                                  </button>
                                </form>
                                <form action={setReasonAudienceAction} className="flex flex-col gap-1.5 border-t border-pane-edge pt-2">
                                  <input type="hidden" name="id" value={r.id} />
                                  {people.map((e) => (
                                    <label key={e.id} className="flex items-center gap-2 text-xs">
                                      <input
                                        type="checkbox"
                                        name="employee_ids"
                                        value={e.id}
                                        defaultChecked={ids.includes(String(e.id))}
                                      />
                                      {e.name}
                                    </label>
                                  ))}
                                  <select name="station" defaultValue={r.station ?? ""} className={`${inputCls} text-xs`}>
                                    <option value="">…nobody ticked = everyone</option>
                                    {STATIONS.map((s) => (
                                      <option key={s.value} value={s.value}>{s.label} only</option>
                                    ))}
                                  </select>
                                  <button className="press rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800">
                                    Save who gets it
                                  </button>
                                </form>
                                {/* Where it sends the machine, and which shelf it may be
                                    picked from. Both used to be beyond reach: the
                                    destination had no form field, and the shelf rule was a
                                    hardcoded reason id in the scanner. */}
                                <form action={setReasonRoutingAction} className="flex flex-col gap-1.5 border-t border-pane-edge pt-2">
                                  <input type="hidden" name="id" value={r.id} />
                                  <label className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                                    Sends it to
                                  </label>
                                  <select name="disposition" defaultValue={r.disposition ?? ""} className={`${inputCls} text-xs`}>
                                    <option value="">…let the model decide</option>
                                    {DISPOSITIONS.map((d) => (
                                      <option key={d} value={d}>{DISPOSITION_LABELS[d].label}</option>
                                    ))}
                                  </select>
                                  <label className="mt-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                                    Only offer it when the machine is
                                  </label>
                                  <select name="requires_disposition" defaultValue={r.requires_disposition ?? ""} className={`${inputCls} text-xs`}>
                                    <option value="">…anywhere (the normal case)</option>
                                    {DISPOSITIONS.map((d) => (
                                      <option key={d} value={d}>already {DISPOSITION_LABELS[d].label.toLowerCase()}</option>
                                    ))}
                                  </select>
                                  <p className="text-[11px] text-slate-400">
                                    Use the second one to build a way <em>off</em> a shelf — “I took parts off
                                    it, now I&apos;m throwing it out” is only offered on a machine already in
                                    the strip pile.
                                  </p>
                                  <button className="press rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800">
                                    Save routing
                                  </button>
                                </form>
                              </div>
                            </details>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <form action={addReasonAction} className="mt-4 flex flex-wrap items-center gap-2 border-t border-pane-edge pt-4">
              <input name="label" placeholder="New reason (English)" required className={`${inputCls} max-w-xs`} />
              <input name="label_es" placeholder="Español (optional)" className={`${inputCls} max-w-xs`} />
              <select name="station" defaultValue="" className={`${inputCls} max-w-[13rem]`}>
                <option value="">Everyone sees it</option>
                {STATIONS.map((s) => (
                  <option key={s.value} value={s.value}>{s.label} only</option>
                ))}
              </select>
              <button className={`${btnCls} press`}>Add reason</button>
            </form>
          </div>
        </details>
      )}
    </div>
  );
}

import { requireAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import { InventoryTabs } from "@/components/InventoryTabs";
import { inputCls, btnCls, stateLabel } from "@/components/ui";
import { saveSlotAction, toggleSlotAction, relistTodayAction, cancelTodayAction, releaseAuctionAction, testSlotAction } from "./actions";
import { availabilityByModel, reservedUnits } from "@/lib/reserved";

export const dynamic = "force-dynamic";

/**
 * eBay relisting.
 *
 * **One list, in columns.** The first version was a ten-column grid and
 * unreadable: "a lot of numbers, my eyes just fly across". The second split the
 * slots into a section per start time, which read better but made the page twice
 * as tall — and every card already states its own time, so the headings bought
 * nothing but scrolling. Everything a slot does is now one sentence in plain
 * English on a card, and the cards run two or three abreast.
 *
 * **Stock here means FREE stock** — in the building and not already reserved by
 * an auction. Showing the on-hand count invited the reading that machines already
 * spoken for were spare.
 *
 * **"Relist today" queues rather than lists**, and only appears on a slot that is
 * under its stock minimum — the one case the automatic rules hold back and the
 * owner may want to overrule. An auction ends at the clock time it began, so a
 * button that listed on click would end the auction at whatever hour it was
 * clicked. It marks the slot due for tonight; the runner puts it up at its hour.
 */

type Slot = {
  id: number;
  model_number: string;
  label: string;
  ebay_item_id: string;
  start_price: number | null;
  duration_days: number;
  running: number;
  start_time: string;
  every_days: number;
  min_stock: number;
  promo_campaign_id: string | null;
  promo_percent: number | null;
  relist_today: string | null;
  active: number;
};

/** "19:15" -> "7:15 PM". The floor does not read 24-hour time. */
function clock(hhmm: string): string {
  const [h, m] = hhmm.split(":").map(Number);
  const period = h >= 12 ? "PM" : "AM";
  const hour = h % 12 === 0 ? 12 : h % 12;
  return `${hour}:${String(m).padStart(2, "0")} ${period}`;
}

/** The whole schedule as one sentence, because six columns of numbers was not readable. */
function schedule(s: Slot): string {
  const cadence = s.every_days === 1 ? "Every day" : `Every ${s.every_days} days`;
  const run = s.duration_days === 1 ? "1-day auction" : `${s.duration_days}-day auction`;
  return `${cadence} at ${clock(s.start_time)} · ${run} · ${s.running} at a time`;
}

export default async function EbayRelistingPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; msg?: string; edit?: string; add?: string }>;
}) {
  await requireAdmin();
  const { error, msg, edit, add } = await searchParams;
  const conn = await db();

  const slots = await conn.all<Slot>("SELECT * FROM auction_slots ORDER BY start_time, label");

  /* On hand, reserved and free, from the one definition every screen reads. */
  const stock = await availabilityByModel();
  const reserved = await reservedUnits();

  /* Bids alongside the count, because "two live" and "two live, neither bid on"
     are very different evenings and the owner asked to see which. */
  const liveRows = await conn.all<{ model_number: string; n: number; bid: number }>(
    `SELECT model_number, COUNT(*) AS n,
            SUM(CASE WHEN bid_count > 0 THEN 1 ELSE 0 END) AS bid
       FROM auction_listings WHERE status = 'live' GROUP BY model_number`
  );
  const live = new Map(liveRows.map((r) => [r.model_number.toUpperCase(), { n: Number(r.n), bid: Number(r.bid ?? 0) }]));

  const editing = edit ? slots.find((s) => String(s.id) === edit) : undefined;
  const blank: Partial<Slot> = { duration_days: 1, running: 1, start_time: "19:15", every_days: 1, min_stock: 5, active: 1 };
  const f = editing ?? blank;

  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());

  const onCount = slots.filter((s) => s.active).length;
  const liveTotal = [...live.values()].reduce((a, v) => a + v.n, 0);

  return (
    <div className="flex flex-col gap-5">
      <InventoryTabs active="ebay" isAdmin />

      {msg && <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{msg}</div>}
      {error && <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>}

      <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1 text-sm">
        <p className="text-slate-600">
          <strong className="text-slate-900">{onCount}</strong> of {slots.length} listings relist automatically
        </p>
        <p className="text-slate-500">
          <strong className="text-slate-800">{liveTotal}</strong> on auction now
        </p>
        <p className="text-slate-500">
          Stock is what is <strong>free</strong> — in the building and not already on an auction
        </p>
      </div>

      {/* One list, in columns. It used to be split into a section per start time,
          which made the page twice as tall for no gain: every row already says
          its own time, so the headings only added scrolling. */}
      <div className="grid gap-2 lg:grid-cols-2 2xl:grid-cols-3">
        {slots.map((s) => {
          const st = stock.get(s.model_number.toUpperCase()) ?? { onHand: 0, reserved: 0, available: 0 };
          const l = live.get(s.model_number.toUpperCase()) ?? { n: 0, bid: 0 };
          const nowLive = l.n;
          const short = st.available < s.min_stock;
          return (
            <div
              key={s.id}
              className={`flex flex-col gap-1.5 rounded-lg border p-3 shadow-sm ${
                s.active ? "border-slate-200 bg-white" : "border-slate-200 bg-slate-50/80"
              }`}
            >
              <div className="flex items-start gap-2">
                {/* the switch, first, because it is the thing most often changed */}
                <form action={toggleSlotAction} className="shrink-0 pt-0.5">
                  <input type="hidden" name="id" value={s.id} />
                  <button
                    title={s.active ? "Auto-relisting is on" : "Auto-relisting is off"}
                    className={`flex h-5 w-9 items-center rounded-full px-0.5 transition ${
                      s.active ? "justify-end bg-emerald-500" : "justify-start bg-slate-300"
                    }`}
                  >
                    <span className="h-4 w-4 rounded-full bg-white shadow" />
                  </button>
                </form>
                <a
                  href={`https://www.ebay.com/itm/${s.ebay_item_id}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={`flex-1 text-sm font-medium leading-snug hover:underline ${
                    s.active ? "text-slate-900" : "text-slate-500"
                  }`}
                >
                  {s.label}
                </a>
                {/* Ask eBay if this would work, right now, without listing it.
                    Waiting until 8:30 to find out is not a test. */}
                <form action={testSlotAction} className="shrink-0">
                  <input type="hidden" name="id" value={s.id} />
                  <button
                    title="Ask eBay whether this listing would go up — nothing is listed"
                    className="text-xs font-medium text-slate-500 underline hover:text-slate-800"
                  >
                    Test
                  </button>
                </form>
                <a className="shrink-0 text-xs font-medium text-sky-700 underline" href={`/admin/ebay?edit=${s.id}`}>
                  Edit
                </a>
              </div>

              <p className="text-[11px] leading-snug text-slate-500">
                {schedule(s)} · start ${s.start_price ?? "—"} · {s.model_number}
                {s.promo_campaign_id && s.promo_percent ? (
                  <span className="font-medium text-emerald-700"> · promoted {s.promo_percent}%</span>
                ) : (
                  <span className="text-slate-400"> · not promoted</span>
                )}
              </p>

              <div className="flex items-end gap-4 border-t border-slate-100 pt-1.5">
                <div>
                  <span className={`text-sm font-semibold tabular-nums ${nowLive >= s.running ? "text-emerald-700" : "text-amber-700"}`}>
                    {nowLive}/{s.running}
                  </span>
                  <span className={`ml-1 text-[11px] ${l.bid > 0 ? "font-semibold text-emerald-700" : "text-slate-400"}`}>
                    {nowLive === 0 ? "live" : l.bid > 0 ? `· ${l.bid} bid on` : "· no bids"}
                  </span>
                </div>
                <div>
                  <span className={`text-sm font-semibold tabular-nums ${short ? "text-red-700" : "text-slate-800"}`}>
                    {st.available}
                  </span>
                  <span className={`ml-1 text-[11px] ${short ? "text-red-600" : "text-slate-400"}`}>
                    {short ? `free · under ${s.min_stock}` : `free · min ${s.min_stock}`}
                    {st.reserved > 0 ? ` · ${st.reserved} held` : ""}
                  </span>
                </div>

                <div className="ml-auto">
                  {/* Only where the rules would otherwise hold it back. */}
                  {short && s.active ? (
                    s.relist_today === today ? (
                      <form action={cancelTodayAction}>
                        <input type="hidden" name="id" value={s.id} />
                        <button
                          title={`Queued to go up tonight at ${clock(s.start_time)}`}
                          className="whitespace-nowrap rounded bg-emerald-600 px-2 py-1 text-[11px] font-semibold text-white"
                        >
                          Queued {clock(s.start_time)} ✕
                        </button>
                      </form>
                    ) : (
                      <form action={relistTodayAction}>
                        <input type="hidden" name="id" value={s.id} />
                        <button
                          title="Go up tonight at the scheduled time, despite being under the minimum"
                          className="whitespace-nowrap rounded border border-sky-600 px-2 py-1 text-[11px] font-semibold text-sky-700 hover:bg-sky-50"
                        >
                          Relist today
                        </button>
                      </form>
                    )
                  ) : null}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* The reservations themselves — the machines this page has taken out of
          circulation. Kept on this page because it is the same fact as the counts
          above, read one row at a time rather than totalled. */}
      {reserved.length > 0 && (
        <section className="flex flex-col gap-2">
          <h2 className="text-sm font-bold uppercase tracking-wide text-slate-500">
            Reserved for auction
            <span className="ml-2 text-xs font-normal normal-case tracking-normal text-slate-400">
              {reserved.length} machine{reserved.length === 1 ? "" : "s"} · still on the shelf, not available to any
              other channel
            </span>
          </h2>
          <div className="overflow-hidden rounded-lg border border-slate-200 bg-white shadow-sm">
            {reserved.map((r, i) => (
              <div
                key={r.serial}
                className={`flex flex-wrap items-center gap-x-4 gap-y-1 px-3 py-2 text-sm ${
                  i > 0 ? "border-t border-slate-100" : ""
                }`}
              >
                <span className="font-mono text-xs text-slate-700">{r.serial}</span>
                <span className="text-xs text-slate-500">{r.model_number}</span>
                <a
                  href={`https://www.ebay.com/itm/${r.ebay_item_id}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-xs text-sky-700 underline"
                >
                  {r.ebay_item_id}
                </a>
                <span
                  className={`rounded px-1.5 py-0.5 text-[11px] font-semibold ${
                    r.status === "sold" ? "bg-emerald-100 text-emerald-800" : "bg-sky-100 text-sky-800"
                  }`}
                >
                  {r.status === "sold" ? "sold — waiting to be packed" : r.bid_count > 0 ? `${r.bid_count} bids` : "no bids"}
                </span>
                <span className="text-[11px] text-slate-400">was {stateLabel(r.state)}</span>
                <form action={releaseAuctionAction} className="ml-auto">
                  <input type="hidden" name="id" value={r.id} />
                  <button
                    title="The buyer cancelled — put this machine back into stock"
                    className="rounded border border-slate-300 px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-50"
                  >
                    Buyer cancelled — release
                  </button>
                </form>
              </div>
            ))}
          </div>
        </section>
      )}

      {slots.length === 0 && (
        <div className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-500 shadow-sm">
          No listings yet. Add the first one below — you will need its eBay item id.
        </div>
      )}

      <details open={Boolean(editing || add)} className="rounded-xl border border-slate-200 bg-white shadow-sm">
        <summary className="cursor-pointer select-none px-4 py-3 text-sm font-semibold text-sky-700">
          {editing ? `Edit — ${editing.label}` : "+ Add a listing"}
        </summary>
        <form action={saveSlotAction} className="flex flex-col gap-4 border-t border-slate-100 p-4">
          {editing && <input type="hidden" name="id" value={editing.id} />}

          <label className="flex flex-col gap-1">
            <span className="text-xs font-medium text-slate-500">
              Listing name — use the eBay title, so it reads the same here as it does there
            </span>
            <input name="label" defaultValue={f.label ?? ""} placeholder="De'Longhi La Specialista Opera Espresso Machine" required className={inputCls} />
          </label>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-slate-500">Model number</span>
              <input name="model_number" defaultValue={f.model_number ?? ""} placeholder="EC9555M" required className={inputCls} />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-slate-500">eBay item id</span>
              <input name="ebay_item_id" defaultValue={f.ebay_item_id ?? ""} placeholder="278269134219" required className={inputCls} />
            </label>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-slate-500">Start price</span>
              <input name="start_price" type="number" step="0.01" min="0.01" defaultValue={f.start_price ?? ""} required className={inputCls} />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-slate-500">Duration (days)</span>
              <input name="duration_days" type="number" min="1" max="10" defaultValue={f.duration_days ?? 1} className={inputCls} />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-slate-500">How many at a time</span>
              <input name="running" type="number" min="1" max="20" defaultValue={f.running ?? 1} className={inputCls} />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-slate-500">Starts at (NY)</span>
              <input name="start_time" defaultValue={f.start_time ?? "19:15"} placeholder="19:15" className={inputCls} />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-slate-500">Every N days</span>
              <input name="every_days" type="number" min="1" max="30" defaultValue={f.every_days ?? 1} className={inputCls} />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-slate-500">Minimum stock</span>
              <input name="min_stock" type="number" min="0" max="500" defaultValue={f.min_stock ?? 5} className={inputCls} />
            </label>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <label className="flex flex-col gap-1 sm:col-span-2">
              <span className="text-xs font-medium text-slate-500">
                Promoted Listings campaign id — leave blank not to promote
              </span>
              <input name="promo_campaign_id" defaultValue={f.promo_campaign_id ?? ""} placeholder="13886011018" className={inputCls} />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-slate-500">Promotion %</span>
              <input name="promo_percent" type="number" step="0.1" min="0" max="100" defaultValue={f.promo_percent ?? ""} placeholder="7" className={inputCls} />
            </label>
          </div>

          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="active" defaultChecked={(f.active ?? 1) === 1} className="h-4 w-4" />
            <span>Relist this automatically</span>
          </label>

          <div className="flex items-center gap-3">
            <button className={btnCls}>{editing ? "Save changes" : "Add listing"}</button>
            {editing && <a className="text-xs text-slate-500 underline" href="/admin/ebay">Cancel</a>}
          </div>
        </form>
      </details>
    </div>
  );
}

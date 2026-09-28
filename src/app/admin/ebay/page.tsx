import { canManageInventory, requireView } from "@/lib/auth";
import { db } from "@/lib/db";
import { InventoryTabs } from "@/components/InventoryTabs";
import { inputCls, btnCls, stateLabel } from "@/components/ui";
import { saveSlotAction, toggleSlotAction, endAuctionAction } from "./actions";
import SlotCard from "./SlotCard";
import { reservedUnits, sellableByModel, shippedAuctions } from "@/lib/reserved";
import { allWarehouses, currentWarehouse, sellsOnEbay, EBAY_WAREHOUSE_ID } from "@/lib/warehouse";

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
  /** "With box", "No box", "Machine only" — the one thing that separates two
      listings of the same model. */
  variant: string | null;
  condition_code: string | null;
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
  /** v97 — 1: keeps going past cleaned stock, tested then untested. */
  sell_uncleaned: number | null;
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
  return `${cadence} at ${clock(s.start_time)} · ${run}`;
}

export default async function EbayRelistingPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; msg?: string; edit?: string; add?: string }>;
}) {
  /* Admin, manager and partner may all read this page. Only admins and managers
     may change anything — a partner sees exactly what is being sold and at what
     price, and the controls are not rendered for them at all. Hiding a button is
     not a rule, so every action guards itself again on the server. */
  const me = await requireView();
  const writable = canManageInventory(me);

  /* **eBay is Groveland's, and this page must say which building it is showing.**
     It used to answer that question by not asking it: every query below defaults
     to Groveland, so switching to New York redrew Groveland's listings, free
     stock and reserved machines under a New York header. Nothing was stored
     wrong; it simply read as though New York had machines on auction. */
  const here = await currentWarehouse(me);
  const ebayHome =
    (await allWarehouses()).find((w) => w.id === EBAY_WAREHOUSE_ID)?.name ?? "The eBay warehouse";
  if (!sellsOnEbay(here)) {
    return (
      <div className="flex flex-col gap-5">
        <InventoryTabs active="ebay" isAdmin />
        <div className="pane px-4 py-10 text-center">
          <p className="text-sm font-semibold text-slate-900">No eBay listings for {here.name}.</p>
          {/* The building is looked up from `EBAY_WAREHOUSE_ID`, which is what
              the guard above keys on. The copy briefly said "Groveland" as a
              literal, which would have started lying the day that id moved. */}
          <p className="mt-1 text-sm text-slate-500">
            {ebayHome} is where eBay selling runs from. Switch the warehouse in the header to see it.
          </p>
        </div>
      </div>
    );
  }
  const { error, msg, edit, add } = await searchParams;
  const conn = await db();

  /* The name comes from the catalog, so a listing reads the same here as the
     machine does in inventory. */
  const slots = await conn.all<Slot & { item_name: string | null }>(
    `SELECT s.*, c.item_name
       FROM auction_slots s LEFT JOIN catalog c ON c.model_number = s.model_number
      ORDER BY c.item_name, s.variant`
  );

  /* **Free means free to ship, not free in the building.** This read every
     machine on site, so a listing with 92 untested Dedicas and nothing cleaned
     said "92 free" and could be switched on — offering a machine nobody had
     finished. Two shelves, because a used listing sells from cleaned stock and a
     new-in-box listing from sealed, which is exactly how the runner picks. */
  /* Passed explicitly, never left to the default. A default that happens to be
     right is indistinguishable from a bug until the day it is wrong. */
  const cleanedStock = await sellableByModel("CLEANED", here.id);
  const newStock = await sellableByModel("NEW", here.id);
  /* v97 — a listing that keeps going past its cleaned machines counts these too. */
  const testedStock = await sellableByModel("REPAIRED", here.id);
  const untestedStock = await sellableByModel("UNPROCESSED", here.id);
  const reserved = await reservedUnits(here.id);
  const shipped = await shippedAuctions(here.id);

  /* Bids alongside the count, because "two live" and "two live, neither bid on"
     are very different evenings and the owner asked to see which. */
  const liveRows = await conn.all<{ model_number: string; n: number; bid: number }>(
    `SELECT a.model_number, COUNT(*) AS n,
            SUM(CASE WHEN a.bid_count > 0 THEN 1 ELSE 0 END) AS bid
       FROM auction_listings a JOIN units u ON u.serial = a.serial
      WHERE a.status = 'live' AND u.warehouse_id = ?
      GROUP BY a.model_number`,
    [EBAY_WAREHOUSE_ID]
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

      {/* The two counts read as figures now rather than as the first words of
          two sentences. On a phone the three paragraphs wrapped into a grey
          block where nothing stood out, and "how many are live tonight" is the
          one thing this page is opened to answer. */}
      <div className="pane flex flex-wrap items-center gap-x-6 gap-y-3 px-4 py-3">
        <div>
          <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
            Relist automatically
          </div>
          <div className="text-xl font-bold leading-tight tabular-nums text-slate-900">
            {onCount}
            <span className="ml-1 text-sm font-medium text-slate-400">of {slots.length}</span>
          </div>
        </div>
        <div>
          <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
            On auction now
          </div>
          <div className="flex items-baseline gap-1.5 text-xl font-bold leading-tight tabular-nums text-slate-900">
            <span
              className={`h-2 w-2 shrink-0 self-center rounded-full ${
                liveTotal > 0 ? "bg-emerald-500" : "bg-slate-300"
              }`}
              aria-hidden
            />
            {liveTotal}
          </div>
        </div>
        <p className="min-w-0 flex-1 text-xs text-slate-500 sm:max-w-md">
          Stock is what is <strong className="text-slate-700">ready to ship</strong>: cleaned or new
          in box, and not already on an auction. A listing marked{" "}
          <strong className="text-amber-800">Uncleaned too</strong> also sells tested and untested
          machines, and stops when none are left.
        </p>
      </div>

      {/* Three collapsible sections, in the order the evening runs: what is set
          up, what is spoken for, what has gone. Open by default because this is
          the working list; the two below it are reference. */}
      <details open className="pane">
        <summary className="press cursor-pointer select-none rounded-xl px-4 py-3 text-sm font-bold uppercase tracking-wide text-slate-600 hover:bg-sky-50/60">
          Listings
          <span className="ml-2 text-xs font-normal normal-case tracking-normal text-slate-400">
            {onCount} of {slots.length} relist automatically
          </span>
        </summary>
        <div className="grid gap-2 border-t border-pane-edge p-3 lg:grid-cols-2 2xl:grid-cols-3">
        {slots.map((s) => {
          const shelf = s.condition_code === "NEW" ? newStock : cleanedStock;
          const key = s.model_number.toUpperCase();
          const st = shelf.get(key) ?? { onHand: 0, reserved: 0, available: 0 };
          /* Past cleaned stock only on a used listing the owner switched over. */
          const pastCleaned = s.condition_code !== "NEW" && Number(s.sell_uncleaned ?? 0) === 1;
          const tested = pastCleaned ? (testedStock.get(key)?.available ?? 0) : 0;
          const untested = pastCleaned ? (untestedStock.get(key)?.available ?? 0) : 0;
          const heldPast = pastCleaned ? (testedStock.get(key)?.reserved ?? 0) + (untestedStock.get(key)?.reserved ?? 0) : 0;
          const l = live.get(s.model_number.toUpperCase()) ?? { n: 0, bid: 0 };
          return (
            <SlotCard
              key={s.id}
              save={saveSlotAction}
              toggle={toggleSlotAction}
              writable={writable}
              slot={{
                id: s.id,
                model_number: s.model_number,
                itemName: s.item_name ?? s.model_number,
                variant: s.variant,
                conditionCode: s.condition_code,
                ebay_item_id: s.ebay_item_id,
                start_price: s.start_price,
                duration_days: s.duration_days,
                running: s.running,
                start_time: s.start_time,
                every_days: s.every_days,
                min_stock: s.min_stock,
                promo_percent: s.promo_percent,
                active: s.active,
                liveNow: l.n,
                withBids: l.bid,
                free: st.available + tested + untested,
                reserved: st.reserved + heldPast,
                sellUncleaned: pastCleaned,
                freeCleaned: st.available,
                freeTested: tested,
                freeUntested: untested,
              }}
            />
          );
        })}
        </div>
      </details>

      {/* What is spoken for. No buttons: a cancelled sale, an auction that ends
          unsold, a listing pulled on eBay's own site — the watcher sees all of
          them within fifteen minutes and puts the machine back by itself. A
          person pressing "release" was a step that existed because nothing was
          watching, and something is watching now. */}
      {reserved.length > 0 && (
        <details className="pane">
          <summary className="press cursor-pointer select-none rounded-xl px-4 py-3 text-sm font-bold uppercase tracking-wide text-slate-600 hover:bg-sky-50/60">
            Reserved for auction
            <span className="ml-2 text-xs font-normal normal-case tracking-normal text-slate-400">
              {reserved.length} machine{reserved.length === 1 ? "" : "s"} · still on the shelf, released automatically
              when the auction ends, a buyer cancels, or eBay says it shipped
            </span>
          </summary>
          <div className="overflow-hidden border-t border-pane-edge">
            {reserved.map((r, i) => (
              <div
                key={r.serial}
                className={`flex flex-wrap items-center gap-x-4 gap-y-1 px-3 py-2 text-sm hover:bg-sky-50/60 ${
                  i > 0 ? "border-t border-slate-100" : ""
                }`}
              >
                <span className="text-xs font-medium text-slate-700">{r.model_number}</span>
                <span className="text-[11px] text-slate-400">{stateLabel(r.state)}</span>
                <a
                  href={`https://www.ebay.com/itm/${r.ebay_item_id}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="press text-xs font-medium text-sky-700 underline underline-offset-2"
                >
                  view on eBay
                </a>
                <span
                  className={`ml-auto rounded px-1.5 py-0.5 text-[11px] font-semibold ${
                    r.status === "sold" ? "bg-emerald-100 text-emerald-800" : "bg-sky-100 text-sky-800"
                  }`}
                >
                  {r.status === "sold"
                    ? "sold — waiting to be packed"
                    : r.bid_count > 0
                      ? `${r.bid_count} bid${r.bid_count === 1 ? "" : "s"}`
                      : "no bids yet"}
                </span>
                {/* Pull it back. Ends the listing on eBay first — a machine freed
                    while its auction is still running is one that can be sold
                    twice — and only then puts the machine back in stock. */}
                {writable && r.status === "live" && (
                  <form action={endAuctionAction}>
                    <input type="hidden" name="id" value={r.id} />
                    <button
                      title="End this auction on eBay and put the machine back in stock"
                      className="press whitespace-nowrap rounded-md border border-red-300 bg-white px-2 py-1 text-[11px] font-semibold text-red-700 hover:bg-red-50"
                    >
                      End auction
                    </button>
                  </form>
                )}
              </div>
            ))}
          </div>
        </details>
      )}

      {/* What has gone. Nothing here holds a machine — eBay confirmed the parcel
          is moving, the reservation ended, and the machine itself left on the
          packer's scan like any other order. A record, not a queue.

          The serial shown is the one that ACTUALLY shipped where we know it,
          which is usually not the one the auction reserved: the packer takes
          whichever of that model is finished. "not matched" means no unclaimed
          scan was found for that day, which is worth seeing — it is the one case
          where a parcel may have left without being scanned. */}
      {shipped.length > 0 && (
        <details className="pane">
          <summary className="press cursor-pointer select-none rounded-xl px-4 py-3 text-sm font-bold uppercase tracking-wide text-slate-600 hover:bg-sky-50/60">
            Sold and shipped
            <span className="ml-2 text-xs font-normal normal-case tracking-normal text-slate-400">
              {shipped.length} auction{shipped.length === 1 ? "" : "s"} · already out of the building, holding nothing
            </span>
          </summary>
          <div className="overflow-x-auto border-t border-pane-edge">
            <table className="w-full min-w-[640px] text-sm">
              <thead>
                <tr className="border-b border-pane-edge bg-app/70 text-left text-[11px] uppercase tracking-wide text-slate-500">
                  <th className="px-3 py-2 font-medium">Model</th>
                  <th className="px-3 py-2 font-medium">Shipped</th>
                  <th className="px-3 py-2 font-medium">Machine that went out</th>
                  <th className="px-3 py-2 font-medium">Tracking</th>
                  <th className="px-3 py-2 text-right font-medium">Sold for</th>
                  <th className="px-3 py-2 font-medium"></th>
                </tr>
              </thead>
              <tbody>
                {shipped.map((r, i) => (
                  <tr key={r.id} className={`hover:bg-sky-50/60 ${i > 0 ? "border-t border-slate-100" : ""}`}>
                    <td className="px-3 py-2 text-xs font-medium text-slate-700">{r.model_number}</td>
                    <td className="px-3 py-2 text-xs tabular-nums text-slate-500">
                      {r.shipped_at ? r.shipped_at.slice(0, 10) : "—"}
                    </td>
                    <td className="px-3 py-2 font-mono text-[11px] text-slate-600">
                      {r.shipped_serial ?? <span className="font-sans italic text-slate-400">not matched</span>}
                    </td>
                    <td className="px-3 py-2 font-mono text-[11px] text-slate-500">
                      {r.tracking_number ?? "—"}
                    </td>
                    <td className="px-3 py-2 text-right text-xs tabular-nums text-slate-700">
                      {r.sold_price != null ? `$${r.sold_price.toFixed(2)}` : "—"}
                    </td>
                    <td className="px-3 py-2">
                      <a
                        href={`https://www.ebay.com/itm/${r.ebay_item_id}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="press whitespace-nowrap text-xs font-medium text-sky-700 underline underline-offset-2"
                      >
                        view on eBay
                      </a>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}

      {slots.length === 0 && (
        <div className="pane p-10 text-center">
          <p className="text-sm font-semibold text-slate-900">No listings yet.</p>
          <p className="mt-1 text-sm text-slate-500">
            Add the first one below. You will need its eBay item id.
          </p>
        </div>
      )}

      {/* Adding is the only time the model and the eBay item are chosen. After
          that they are fixed — everything else is edited on the card itself. */}
      {writable && (
      <details open={Boolean(add)} className="pane">
        <summary className="press cursor-pointer select-none rounded-xl px-4 py-3 text-sm font-semibold text-sky-700 hover:bg-sky-50/60">
          + Add a listing
        </summary>
        <form action={saveSlotAction} className="flex flex-col gap-4 border-t border-pane-edge p-4">
          <p className="text-xs text-slate-500">
            The name comes from the catalogue, so it reads the same here as it does in inventory. If two
            listings share a model, tell them apart with <strong>Which one</strong>.
          </p>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-slate-500">Model number</span>
              <input name="model_number" placeholder="EC9555M" required className={inputCls} />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-slate-500">
                eBay item id — <strong>cannot be changed later</strong>
              </span>
              <input name="ebay_item_id" placeholder="278269134219" required className={inputCls} />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-slate-500">Which one</span>
              <select name="variant" defaultValue="" className={inputCls}>
                <option value="">— not specified —</option>
                <option>With box</option>
                <option>No box</option>
                <option>Machine only</option>
                <option>For parts</option>
              </select>
            </label>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-slate-500">Start price</span>
              <input name="start_price" type="number" step="0.01" min="0.01" required className={inputCls} />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-slate-500">Auction length</span>
              <input name="duration_days" type="number" min="1" max="10" defaultValue={1} className={inputCls} />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-slate-500">How many at once</span>
              <input name="running" type="number" min="1" max="20" defaultValue={1} className={inputCls} />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-slate-500">Goes up at</span>
              <input name="start_time" type="time" defaultValue="19:15" className={inputCls} />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-slate-500">Repeat every (days)</span>
              <input name="every_days" type="number" min="1" max="30" defaultValue={1} className={inputCls} />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-slate-500">Keep at least</span>
              <input name="min_stock" type="number" min="0" max="500" defaultValue={5} className={inputCls} />
            </label>
          </div>

          <label className="flex w-40 flex-col gap-1">
            <span className="text-xs font-medium text-slate-500">Promote %</span>
            <input name="promo_percent" type="number" step="0.1" min="0" max="100" defaultValue={7} className={inputCls} />
          </label>

          <p className="text-xs text-slate-500">
            It is added switched <strong>off</strong>. Turn it on when you are ready for it to relist.
          </p>
          <button className={`${btnCls} press self-start`}>Add listing</button>
        </form>
      </details>
      )}
    </div>
  );
}
"use client";

import { useOptimistic, useState, useTransition } from "react";
import { inputCls } from "@/components/ui";

/**
 * One listing, readable at a glance and editable in place.
 *
 * The old card wrote everything as a sentence — "Every day at 7:15 PM · 1-day
 * auction · start $299" — which reads well once and is useless
 * when you want to change the time. Nothing was editable without opening a
 * separate form below the list, and the form let you retype the eBay item id,
 * which is the one field that must never be retyped: a typo there points the
 * listing at somebody else's auction.
 *
 * So: the numbers are boxes, the boxes are the actual settings, and Save is
 * right there. The item id is shown and not editable.
 *
 * The **name comes from the catalog**, not from a label typed into this page, so
 * a listing reads the same here as the machine does in inventory. The one thing
 * that differs between two listings of the same model — with box, no box,
 * machine only — is its own field and is shown as a badge, because that is the
 * only thing distinguishing them and it used to be buried in free text.
 */

export type SlotView = {
  id: number;
  model_number: string;
  itemName: string;
  variant: string | null;
  /** "UVG" or "NEW" — what this listing sells. Drives the SKU. */
  conditionCode: string | null;
  ebay_item_id: string;
  start_price: number | null;
  duration_days: number;
  running: number;
  start_time: string;
  every_days: number;
  min_stock: number;
  promo_percent: number | null;
  active: number;
  liveNow: number;
  withBids: number;
  free: number;
  reserved: number;
  /** v97 — this used listing keeps going past cleaned stock. */
  sellUncleaned: boolean;
  freeCleaned: number;
  freeTested: number;
  freeUntested: number;
};

const VARIANTS = ["With box", "No box", "Machine only", "For parts"];

export default function SlotCard({
  slot,
  save,
  toggle,
  writable,
}: {
  slot: SlotView;
  save: (fd: FormData) => void;
  toggle: (fd: FormData) => Promise<{ error?: string }>;
  /** A partner reads this page and changes nothing. */
  writable: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const [problem, setProblem] = useState<string | null>(null);
  /* The switch moves the moment it is clicked, and only moves back if the server
     disagrees. Waiting for a round trip to show a change the user has already
     decided on is what made this feel slow — the work is 140ms, the wait was the
     page reloading itself around it. */
  const [on, setOn] = useOptimistic(slot.active === 1);

  const flip = () => {
    setProblem(null);
    const fd = new FormData();
    fd.set("id", String(slot.id));
    startTransition(async () => {
      setOn(!on);
      const res = await toggle(fd);
      if (res?.error) setProblem(res.error);
    });
  };

  const short = slot.free < slot.min_stock;
  /* **Nothing finished to sell, so the switch will not move — on or off.**
     It used to only lock when the slot was already off, which meant a listing
     could be left running against a shelf that had emptied. And "free" counted
     every machine in the building, so a slot with 92 untested and nothing
     cleaned read 92 and switched on happily.

     A listing already up is not touched: an auction that is running has a
     machine behind it and finishes normally. This is about starting new ones. */
  const nothingToSell = slot.free === 0;
  /* A partner sees the switch in its real position and cannot move it. Shown
     rather than hidden: what is switched on is exactly what they are here to
     read. */
  const locked = !writable;

  /* On is raised, off is sunk into the ground. These cards sit inside a `pane`,
     so an off card painted grey read as a third surface colour; tinting it with
     the page ground instead makes "off" look like a hole in the pane rather than
     a different kind of card. */
  const shell = on ? "border-pane-edge bg-white" : "border-pane-edge bg-app/60";

  return (
    <div className={`flex flex-col rounded-lg border shadow-sm transition-colors ${shell}`}>
      {/* ---- the line you read ---- */}
      <div className="flex items-start gap-2 p-3">
        <div className="shrink-0 pt-0.5">
          <button
            onClick={flip}
            disabled={nothingToSell || locked}
            title={
              locked
                ? "Read only — ask an admin or manager to change this"
                : nothingToSell
                ? slot.sellUncleaned
                  ? `No ${slot.model_number} is left in the building, so this cannot be switched on. Auctions already running are unaffected.`
                  : `Nothing ${slot.conditionCode === "NEW" ? "new in box" : "cleaned"} — no ${slot.model_number} is ready to ship, so this cannot be switched on. Auctions already running are unaffected.`
                : on
                  ? "Relisting automatically — click to stop"
                  : "Not relisting — click to start"
            }
            className={`press flex h-5 w-9 items-center rounded-full px-0.5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-600 ${
              on ? "justify-end bg-emerald-500" : "justify-start bg-slate-300"
            } ${nothingToSell || locked ? "cursor-not-allowed opacity-40" : ""} ${pending ? "opacity-70" : ""}`}
          >
            <span className="h-4 w-4 rounded-full bg-white shadow" />
          </button>
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
            <span className={`text-sm font-semibold leading-tight ${on ? "text-slate-900" : "text-slate-500"}`}>
              {slot.itemName}
            </span>
            {/* The only thing that separates two listings of one model. */}
            {slot.variant && (
              <span className="rounded bg-violet-100 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-violet-800">
                {slot.variant}
              </span>
            )}
            {/* Said on the card, not only in Settings: this listing will put a
                machine nobody has finished up for sale. */}
            {slot.sellUncleaned && (
              <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-amber-800">
                Uncleaned too
              </span>
            )}
          </div>
          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] text-slate-400">
            <span className="font-mono">{slot.model_number}</span>
            <span className="font-mono">{(slot.conditionCode === "NEW" ? "NEW" : "UVG") + "-" + slot.model_number}</span>
            {/* **Only a live auction gets a link.** The id here is whatever the
                last relist produced, and once that auction ends eBay stops
                serving the page — after a while the url lands on a search or on
                somebody else's item entirely, which is what a dead link looks
                like from the outside. An ended listing is shown as a number. */}
            {slot.liveNow > 0 ? (
              <a
                href={`https://www.ebay.com/itm/${slot.ebay_item_id}`}
                target="_blank"
                rel="noopener noreferrer"
                className="press font-mono text-sky-700 hover:underline"
              >
                {slot.ebay_item_id}
              </a>
            ) : (
              <span className="font-mono text-slate-400" title="Last listing has ended — eBay no longer serves this page">
                {slot.ebay_item_id} · ended
              </span>
            )}
          </div>
        </div>

        {writable && (
        <button
          onClick={() => setOpen((v) => !v)}
          className="press shrink-0 rounded-md border border-slate-300 bg-white px-2 py-1 text-[11px] font-semibold text-slate-600 hover:border-slate-400 hover:bg-slate-50"
        >
          {open ? "Close" : "Settings"}
        </button>
        )}
      </div>

      {/* ---- the numbers that matter, always visible ---- */}
      <div className="flex flex-wrap items-center gap-x-5 gap-y-1 border-t border-pane-edge px-3 py-2 text-[11px] tabular-nums">
        <span>
          <b className={`text-sm ${slot.liveNow >= 1 ? "text-emerald-700" : "text-amber-700"}`}>
            {slot.liveNow}/1
          </b>{" "}
          <span className="text-slate-400">live</span>
          {slot.withBids > 0 && <span className="ml-1 font-semibold text-emerald-700">· {slot.withBids} bid on</span>}
        </span>
        <span>
          <b className={`text-sm ${slot.free === 0 ? "text-red-700" : short ? "text-amber-700" : "text-slate-800"}`}>
            {slot.free}
          </b>{" "}
          <span className={slot.free === 0 ? "font-semibold text-red-700" : short ? "text-amber-700" : "text-slate-400"}>
            {slot.free === 0 ? "free · none to sell" : short ? `free · under ${slot.min_stock}` : "free"}
          </span>
          {/* Where the free machines are, when some of them are unfinished. */}
          {slot.sellUncleaned && slot.free > 0 && (
            <span className="ml-1 text-slate-400">
              ({[
                slot.freeCleaned ? `${slot.freeCleaned} cleaned` : null,
                slot.freeTested ? `${slot.freeTested} tested` : null,
                slot.freeUntested ? `${slot.freeUntested} untested` : null,
              ].filter(Boolean).join(", ")})
            </span>
          )}
        </span>
        {slot.reserved > 0 && <span className="text-slate-400">{slot.reserved} held</span>}

        {/* **No "Relist today".** It queued a listing to go up despite being
            under its stock minimum, which is the one rule that stops a machine
            being sold before it exists. An override for a safety rail is a
            safety rail nobody trusts. */}
        <span className="text-slate-400">
          {slot.every_days === 1 ? "daily" : `every ${slot.every_days}d`} at <b className="text-slate-700">{hhmmTo12(slot.start_time)}</b>
        </span>
        <span className="text-slate-400">
          {slot.duration_days}-day · <b className="text-slate-700">${slot.start_price ?? "—"}</b>
        </span>
        <span className={slot.promo_percent ? "font-medium text-emerald-700" : "text-slate-300"}>
          {slot.promo_percent ? `promoted ${slot.promo_percent}%` : "not promoted"}
        </span>
      </div>

      {nothingToSell && (
        <p className="border-t border-amber-200 bg-amber-50 px-3 py-1.5 text-[11px] font-semibold text-amber-900">
          {slot.sellUncleaned
            ? `No ${slot.model_number} is left in the building. This cannot go up until one comes in.`
            : `Nothing ${slot.conditionCode === "NEW" ? "new in box" : "cleaned"}. This cannot go up until a ${slot.model_number} is finished.`}
          {on && " Anything already on auction runs to its end."}
        </p>
      )}

      {problem && (
        <p className="border-t border-red-100 bg-red-50 px-3 py-1.5 text-[11px] font-medium text-red-700">
          {problem}
        </p>
      )}

      {/* ---- change anything, in place ---- */}
      {open && (
        <form action={save} className="flex flex-col gap-3 border-t border-pane-edge bg-app/50 p-3">
          <input type="hidden" name="id" value={slot.id} />
          {/* Shown, never editable. A typo here points the listing at a stranger's
              auction, and there is no undo for that. */}
          <p className="text-[11px] text-slate-500">
            eBay item <span className="font-mono text-slate-700">{slot.ebay_item_id}</span> cannot be changed.
            To list a different item, add a new listing.
          </p>

          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {/* Drives the SKU an order comes back on, so it is shown as the SKU
                itself rather than as jargon. */}
            <Field label={`Sells as — SKU ${slot.conditionCode === "NEW" ? "NEW" : "UVG"}-${slot.model_number}`}>
              <select name="condition_code" defaultValue={slot.conditionCode ?? "UVG"} className={inputCls}>
                <option value="UVG">Used — very good (UVG)</option>
                <option value="NEW">New in box (NEW)</option>
              </select>
            </Field>
            <Field label="Which one">
              <select name="variant" defaultValue={slot.variant ?? ""} className={inputCls}>
                <option value="">— not specified —</option>
                {VARIANTS.map((v) => (
                  <option key={v} value={v}>{v}</option>
                ))}
              </select>
            </Field>
            <Field label="Goes up at">
              <input name="start_time" type="time" defaultValue={slot.start_time} className={inputCls} />
            </Field>
            <Field label="Start price">
              <input name="start_price" type="number" step="0.01" min="0.01" defaultValue={slot.start_price ?? ""} className={inputCls} />
            </Field>
            <Field label="Auction length (days)">
              <input name="duration_days" type="number" min="1" max="10" defaultValue={slot.duration_days} className={inputCls} />
            </Field>
{/* "How many at once" was here and is gone. A slot relists one eBay listing,
    and a listing cannot be live twice, so the only answer it ever had was one.
    Set to two it did not run two auctions — it ran none, because every evening
    it tried to relist the item that was still up and eBay refused. The field is
    absent rather than fixed at 1 so the form posts nothing, which is read as
    one, so any slot still carrying an old value corrects itself when saved.
    Two auctions of a model at once is two listings, which is two slots. */}
            <Field label="Repeat every (days)">
              <input name="every_days" type="number" min="1" max="30" defaultValue={slot.every_days} className={inputCls} />
            </Field>
            <Field label="Keep at least (stock)">
              <input name="min_stock" type="number" min="0" max="500" defaultValue={slot.min_stock} className={inputCls} />
            </Field>
            <Field label="Promote %">
              <input name="promo_percent" type="number" step="0.1" min="0" max="100" defaultValue={slot.promo_percent ?? ""} placeholder="7" className={inputCls} />
            </Field>
          </div>

          {/* v97 — owner, 28 Sep 2026: list everything in inventory, cleaned or
              not, tested or not, and stop only when there are none. */}
          <label className="flex items-start gap-2 text-xs text-slate-700">
            <input
              type="checkbox"
              name="sell_uncleaned"
              value="1"
              defaultChecked={slot.sellUncleaned}
              className="mt-0.5 h-4 w-4 rounded border-slate-300"
            />
            <span>
              <b>Keep going when cleaned ones run out.</b>{" "}
              <span className="text-slate-500">
                Lists tested machines next, then untested, until none of this model is left. Used listings only.
              </span>
            </span>
          </label>

          <div className="flex items-center gap-3">
            <button className="press rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800">
              Save
            </button>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="press rounded-md px-1.5 py-0.5 text-xs font-medium text-slate-500 underline underline-offset-2 hover:bg-slate-100"
            >
              Cancel
            </button>
          </div>
        </form>
      )}
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-[10px] font-medium uppercase tracking-wide text-slate-500">{label}</span>
      {children}
    </label>
  );
}

/** "19:15" -> "7:15 PM". The floor does not read 24-hour time. */
function hhmmTo12(hhmm: string): string {
  const [h, m] = hhmm.split(":").map(Number);
  const period = h >= 12 ? "PM" : "AM";
  const hour = h % 12 === 0 ? 12 : h % 12;
  return `${hour}:${String(m).padStart(2, "0")} ${period}`;
}

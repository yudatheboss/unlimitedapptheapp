"use client";

import { useOptimistic, useState, useTransition } from "react";

/**
 * One building's Goflow connection, read top to bottom: is it plugged in, is it
 * switched on, when did it last send, and what would it send right now.
 *
 * The switch moves the moment it is clicked and only moves back if the server
 * disagrees — same as the eBay slot cards, for the same reason.
 */

export type WarehouseView = {
  id: number;
  code: string;
  name: string;
  goflowWarehouseId: string | null;
  enabled: boolean;
  skuCount: number;
  onHand: number;
  held: number;
  available: number;
  lastRun: string | null;
  /** A big move since the last push. Reported, never blocking. */
  notice: string | null;
  unresolved: string[];
  tokenSet: boolean;
  /** Drawn from the cached map — this page never calls Goflow to render. */
  fromCache: boolean;
  /** Only the SKUs where an auction changes the number — the interesting ones. */
  heldLines: { sku: string; onHand: number; available: number }[];
  topLines: { sku: string; itemName: string | null; available: number; resolved: boolean }[];
  writable: boolean;
};

export default function WarehouseCard({
  w,
  toggle,
}: {
  w: WarehouseView;
  toggle: (fd: FormData) => Promise<{ error?: string }>;
}) {
  const [pending, startTransition] = useTransition();
  const [problem, setProblem] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [on, setOn] = useOptimistic(w.enabled);

  const connected = Boolean(w.goflowWarehouseId);
  /* Three things must be true before a number reaches a channel. Saying which
     one is false is the whole point of this page. */
  const live = connected && on && w.tokenSet;

  const flip = () => {
    setProblem(null);
    const fd = new FormData();
    fd.set("id", String(w.id));
    fd.set("on", on ? "0" : "1");
    startTransition(async () => {
      setOn(!on);
      const res = await toggle(fd);
      if (res?.error) setProblem(res.error);
    });
  };

  return (
    /* Live is a pane; off is the page ground showing through. Grey was a third
       surface colour on a blue page and read as disabled rather than as off. */
    <div className={`flex flex-col rounded-xl border shadow-sm ${live ? "border-emerald-300 bg-pane" : "border-pane-edge bg-app/60"}`}>
      <div className="flex items-start gap-3 border-b border-pane-edge p-4">
        <div className="shrink-0 pt-1">
          <button
            onClick={flip}
            disabled={!w.writable || !connected}
            title={
              !w.writable
                ? "Read only — ask an admin or manager"
                : !connected
                  ? `${w.name} has no Goflow warehouse yet`
                  : on
                    ? "Sending stock to Goflow — click to stop"
                    : "Not sending — click to start"
            }
            className={`press flex h-6 w-11 items-center rounded-full px-0.5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-600 ${
              on ? "justify-end bg-emerald-500" : "justify-start bg-slate-300"
            } ${!w.writable || !connected ? "cursor-not-allowed opacity-40" : ""} ${pending ? "opacity-70" : ""}`}
          >
            <span className="h-5 w-5 rounded-full bg-white shadow" />
          </button>
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline gap-x-2">
            <h3 className="text-base font-bold text-slate-900">{w.name}</h3>
            <span
              className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide ${
                live ? "bg-emerald-100 text-emerald-800" : "bg-slate-200 text-slate-600"
              }`}
            >
              {live ? "Sending" : "Not sending"}
            </span>
          </div>
          <p className="mt-1 text-[11px] text-slate-500">
            {connected ? (
              <>Goflow warehouse <span className="font-mono text-slate-600">{w.goflowWarehouseId}</span></>
            ) : (
              <span className="font-medium text-amber-800">
                No Goflow warehouse yet — create one there with this building&apos;s real address, because that
                address is what sets its shipping rates.
              </span>
            )}
          </p>
        </div>
      </div>

      {/* ---- what it would send ---- */}
      <div className="grid grid-cols-2 gap-x-4 gap-y-3 p-4 sm:grid-cols-4">
        <Stat label="Sellable SKUs" value={w.skuCount} />
        <Stat label="On the shelf" value={w.onHand} />
        <Stat label="Held by eBay" value={w.held} tone={w.held ? "amber" : "quiet"} />
        <Stat label="Would send" value={w.available} tone="strong" />
      </div>

      <div className="border-t border-pane-edge px-4 py-2 text-[11px] text-slate-500">
        Last push:{" "}
        <b className="text-slate-800">
          {w.lastRun ? new Date(w.lastRun).toLocaleString("en-US") : "never"}
        </b>
        {!w.tokenSet && (
          <span className="ml-2 font-semibold text-red-700">
            · no API token, so nothing here has been checked against Goflow yet
          </span>
        )}
      </div>

      {w.notice && (
        <p className="border-t border-sky-100 bg-sky-50 px-4 py-2 text-[11px] font-medium text-sky-900">
          {w.notice}
        </p>
      )}

      {problem && (
        <p className="border-t border-red-100 bg-red-50 px-4 py-2 text-[11px] font-medium text-red-700">{problem}</p>
      )}

      {/* Only when there is a token to check with. Without one nothing resolves,
          and reporting "79 SKUs have no product in Goflow" when the truth is
          "we could not ask" is the kind of false alarm that makes a page not
          worth reading. */}
      {w.tokenSet && w.unresolved.length > 0 && (
        <p className="border-t border-amber-100 bg-amber-50 px-4 py-2 text-[11px] text-amber-900">
          <b>{w.unresolved.length}</b> SKU{w.unresolved.length === 1 ? "" : "s"}{" "}
          {w.fromCache
            ? "have not been matched to a Goflow product yet. The scheduled run matches up to 40 each time and remembers them, so this clears itself within an hour."
            : "have no product in Goflow and would be skipped, never guessed at."}{" "}
          <span className="font-mono">{w.unresolved.slice(0, 12).join(", ")}</span>
          {w.unresolved.length > 12 && <span> and {w.unresolved.length - 12} more</span>}
        </p>
      )}

      {w.heldLines.length > 0 && (
        <div className="border-t border-pane-edge px-4 py-3">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
            Where an eBay auction changes the number
          </p>
          <ul className="mt-1.5 flex flex-col gap-1">
            {w.heldLines.map((l) => (
              <li key={l.sku} className="flex items-baseline gap-2 text-[11px]">
                <span className="font-mono text-slate-700">{l.sku}</span>
                <span className="text-slate-400">
                  {l.onHand} on the shelf → send <b className="text-slate-800">{l.available}</b>
                </span>
              </li>
            ))}
          </ul>
          <p className="mt-1.5 text-[10px] text-slate-400">
            Goflow subtracts its own orders. It does not run these auctions and cannot see them, so we subtract
            them here.
          </p>
        </div>
      )}

      {w.topLines.length > 0 && (
        <div className="border-t border-pane-edge px-4 py-3">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
            What would go{showAll ? ` — all ${w.skuCount}` : ", biggest first"}
          </p>
          <ul className="mt-1.5 flex flex-col gap-0.5">
            {(showAll ? w.topLines : w.topLines.slice(0, 8)).map((l) => (
              <li key={l.sku} className="flex items-baseline justify-between gap-2 text-[11px]">
                <span className="min-w-0 truncate">
                  <span className="font-mono text-slate-500">{l.sku}</span>
                  {l.itemName && <span className="ml-2 text-slate-400">{l.itemName}</span>}
                  {/* "Not matched yet" and "not there" are different sentences,
                      and only a real run can tell them apart. */}
                  {w.tokenSet && !l.resolved && (
                    <span className="ml-2 font-semibold text-amber-700">
                      {w.fromCache ? "not matched yet" : "not in Goflow"}
                    </span>
                  )}
                </span>
                <b className="shrink-0 tabular-nums text-slate-800">{l.available}</b>
              </li>
            ))}
          </ul>
          {w.topLines.length > 8 && (
            <button
              onClick={() => setShowAll((v) => !v)}
              className="press mt-2 rounded-md px-1 py-0.5 text-[11px] font-semibold text-sky-700 underline underline-offset-2 hover:bg-sky-50"
            >
              {showAll ? "Show fewer" : `Show all ${w.topLines.length}`}
            </button>
          )}
        </div>
      )}

      {w.skuCount === 0 && (
        <p className="border-t border-pane-edge px-4 py-3 text-[11px] text-slate-500">
          Nothing cleaned or new-in-box in this building yet, so there is nothing to send.
        </p>
      )}
    </div>
  );
}

function Stat({ label, value, tone = "normal" }: { label: string; value: number; tone?: "normal" | "quiet" | "amber" | "strong" }) {
  const cls =
    tone === "strong" ? "text-slate-900" : tone === "amber" ? "text-amber-700" : tone === "quiet" ? "text-slate-300" : "text-slate-800";
  return (
    <div>
      <div className={`text-xl font-bold tabular-nums ${cls}`}>{value}</div>
      <div className="text-[10px] uppercase tracking-wide text-slate-500">{label}</div>
    </div>
  );
}

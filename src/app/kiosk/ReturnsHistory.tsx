"use client";

import { useEffect, useState } from "react";
import { kioskReturnsAction, type KioskReturn } from "./actions";

/**
 * Returns taken in, newest first — **listed by machine, not by batch.**
 *
 * The batch list could not answer this. A return arriving on the sticker it
 * left with creates no batch: the machine already exists and stays in whichever
 * batch first labelled it, so a history built from batches never saw it. A
 * Pixie went in and vanished from the one screen whose job is to show what went
 * in.
 *
 * Listing the machines instead covers both routes, and shows the two facts the
 * bench actually wants afterwards: what it was matched to, and where it went.
 */
export function ReturnsHistory({ refreshKey }: { refreshKey: number }) {
  const [rows, setRows] = useState<KioskReturn[] | null>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    let alive = true;
    kioskReturnsAction().then((r) => {
      if (alive) setRows(r);
    });
    return () => {
      alive = false;
    };
  }, [refreshKey]);

  if (!rows || rows.length === 0) return null;

  const today = new Date().toDateString();
  const isToday = (iso: string) => new Date(iso).toDateString() === today;
  const todays = rows.filter((r) => isToday(r.returnedAt));
  const older = rows.filter((r) => !isToday(r.returnedAt));

  const row = (r: KioskReturn) => {
    const body = (
      <>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium">{r.itemName ?? r.serial}</span>
          <span className="block truncate font-mono text-[10px] text-slate-400">{r.serial}</span>
          <span className="block text-[11px] text-slate-400">
            {new Date(r.returnedAt).toLocaleTimeString(undefined, {
              hour: "numeric",
              minute: "2-digit",
            })}
            {!isToday(r.returnedAt) &&
              ` · ${new Date(r.returnedAt).toLocaleDateString(undefined, {
                month: "short",
                day: "numeric",
              })}`}
            {r.orderId && ` · order ${r.orderId}`}
            {!r.orderId && r.reference && ` · ${r.reference}`}
          </span>
        </span>
        <span
          className={`shrink-0 rounded px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${
            r.state === "TRASH" ? "bg-red-100 text-red-800" : "bg-slate-100 text-slate-600"
          }`}
        >
          {r.state}
        </span>
        {/* Only the ones we printed a sheet for can be reprinted; a machine that
            came back on its own sticker has nothing to print. */}
        {r.batchId && <span className="shrink-0 text-xs font-semibold text-sky-700">reprint</span>}
      </>
    );
    return r.batchId ? (
      <a
        key={r.serial}
        href={`/kiosk/print/${r.batchId}`}
        target="_blank"
        rel="noreferrer"
        className="press flex items-center gap-3 border-b border-slate-100 px-3 py-2 last:border-0 hover:bg-sky-50"
      >
        {body}
      </a>
    ) : (
      <div
        key={r.serial}
        className="flex items-center gap-3 border-b border-slate-100 px-3 py-2 last:border-0"
      >
        {body}
      </div>
    );
  };

  return (
    <div className="pane mt-2">
      <div className="border-b border-[var(--color-pane-edge)] px-3 py-2 text-xs font-semibold uppercase tracking-wider text-slate-500">
        Returns today · {todays.length}
      </div>
      {todays.length > 0 ? (
        todays.map(row)
      ) : (
        <p className="px-3 py-3 text-sm text-slate-400">Nothing yet today.</p>
      )}

      {older.length > 0 && (
        <>
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            className="press w-full border-t border-[var(--color-pane-edge)] px-3 py-2 text-left text-xs font-semibold text-sky-700 hover:bg-slate-50"
          >
            {open ? "Hide" : "Show"} everything before today · {older.length}
          </button>
          {open && older.map(row)}
        </>
      )}
    </div>
  );
}

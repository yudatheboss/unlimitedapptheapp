"use client";

import { useEffect, useState } from "react";
import { kioskBatchesAction, type KioskBatch } from "./actions";

/**
 * Everything this station has printed for this mode, newest first.
 *
 * A sheet jams, a label peels, somebody closes the tab — and without this the
 * run is gone, because the only link to it was the tab that opened when it
 * printed. Today is expanded because that is what gets reprinted; everything
 * older is one click away rather than absent.
 *
 * Folded by default: at six thousand machines this list is long, and the
 * station's job is the box in front of you, not the ones behind.
 */
export function BatchHistory({ kind, refreshKey }: { kind: string; refreshKey: number }) {
  const [batches, setBatches] = useState<KioskBatch[] | null>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    let alive = true;
    kioskBatchesAction(kind).then((b) => {
      if (alive) setBatches(b);
    });
    return () => {
      alive = false;
    };
  }, [kind, refreshKey]);

  if (!batches || batches.length === 0) return null;

  const today = new Date().toDateString();
  const isToday = (iso: string) => new Date(iso).toDateString() === today;
  const todays = batches.filter((b) => isToday(b.createdAt));
  const older = batches.filter((b) => !isToday(b.createdAt));

  const row = (b: KioskBatch) => (
    <a
      key={b.id}
      href={`/kiosk/print/${b.id}`}
      target="_blank"
      rel="noreferrer"
      className="press flex items-center justify-between gap-3 border-b border-slate-100 px-3 py-2 last:border-0 hover:bg-sky-50"
    >
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">{b.name}</span>
        <span className="block text-[11px] text-slate-400">
          {new Date(b.createdAt).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}
          {!isToday(b.createdAt) &&
            ` · ${new Date(b.createdAt).toLocaleDateString(undefined, { month: "short", day: "numeric" })}`}
        </span>
      </span>
      <span className="shrink-0 text-sm font-bold tabular-nums">{b.units}</span>
      <span className="shrink-0 text-xs font-semibold text-sky-700">reprint</span>
    </a>
  );

  return (
    <div className="pane mt-2">
      <div className="border-b border-[var(--color-pane-edge)] px-3 py-2 text-xs font-semibold uppercase tracking-wider text-slate-500">
        Printed today · {todays.length}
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

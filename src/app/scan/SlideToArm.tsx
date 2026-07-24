"use client";

import { useCallback, useRef, useState } from "react";

/**
 * Slide-to-confirm, the phone gesture everyone already knows.
 *
 * Throwing a machine out is rare and permanent, so it should take a deliberate
 * motion rather than a tap — but the motion has to announce itself. A hold does
 * not: nothing on screen says "keep pressing". A track with a handle at one end
 * and an arrow pointing at the other explains itself without instructions.
 *
 * Let go early and it springs back, so an abandoned gesture is obviously
 * abandoned.
 */
export default function SlideToArm({
  label,
  onArm,
  icon = "🗑",
  tone = "red",
}: {
  label: string;
  onArm: () => void;
  /** The handle glyph — trash for scrapping, something else for other arms. */
  icon?: string;
  /** Fill color as the handle travels: matches what the slide arms. */
  tone?: "red" | "sky";
}) {
  const trackRef = useRef<HTMLDivElement>(null);
  const [x, setX] = useState(0);
  const [dragging, setDragging] = useState(false);
  const startRef = useRef(0);
  const armedRef = useRef(false);

  const KNOB = 52; // px, matches the handle below

  const maxTravel = () => {
    const w = trackRef.current?.clientWidth ?? 0;
    return Math.max(0, w - KNOB - 8);
  };

  const onDown = useCallback((e: React.PointerEvent) => {
    armedRef.current = false;
    startRef.current = e.clientX - x;
    setDragging(true);
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
  }, [x]);

  const onMove = useCallback(
    (e: React.PointerEvent) => {
      if (!dragging || armedRef.current) return;
      const max = maxTravel();
      const next = Math.min(max, Math.max(0, e.clientX - startRef.current));
      setX(next);
      // Reaching the end is the commitment — no separate confirm.
      if (max > 0 && next >= max - 2) {
        armedRef.current = true;
        setDragging(false);
        setX(0);
        if (navigator.vibrate) navigator.vibrate(30);
        onArm();
      }
    },
    [dragging, onArm]
  );

  const onUp = useCallback(() => {
    setDragging(false);
    if (!armedRef.current) setX(0); // let go early: springs back
  }, []);

  const max = maxTravel();
  const progress = max > 0 ? x / max : 0;

  return (
    <div
      ref={trackRef}
      className="relative h-[60px] w-full select-none overflow-hidden rounded-xl border border-slate-700 bg-slate-950"
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={onUp}
      onPointerLeave={onUp}
    >
      {/* fill grows behind the handle as it travels */}
      <div
        className={`pointer-events-none absolute inset-y-0 left-0 ${tone === "sky" ? "bg-sky-600/30" : "bg-red-600/30"}`}
        style={{
          width: `${x + KNOB}px`,
          transition: dragging ? "none" : "width 180ms ease-out",
        }}
      />

      <div
        className="pointer-events-none absolute inset-0 flex items-center justify-center gap-2 pl-10 text-sm font-semibold text-slate-400"
        style={{ opacity: 1 - progress * 1.4 }}
      >
        {label}
        <span aria-hidden="true" className="text-slate-600">›››</span>
      </div>

      <div
        role="button"
        aria-label={label}
        /**
         * Deliberately not focusable and with no key handler: the gesture is the
         * whole protection, so there is no keyboard path around it.
         */
        onPointerDown={onDown}
        className="absolute top-1 flex h-[52px] w-[52px] cursor-grab touch-none items-center justify-center rounded-lg bg-slate-700 text-2xl active:cursor-grabbing"
        style={{
          left: 4 + x,
          transition: dragging ? "none" : "left 180ms ease-out",
        }}
      >
        {icon}
      </div>
    </div>
  );
}

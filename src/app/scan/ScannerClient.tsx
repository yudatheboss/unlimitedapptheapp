"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Dict } from "@/lib/i18n";
import type { ScanResult, Station } from "@/lib/types";

interface Props {
  dict: Dict;
  station: Station | null;
  isAdmin: boolean;
  trashReasons: { id: number; label: string }[];
}

interface RecentScan {
  serial: string;
  ok: boolean;
  text: string;
  at: string;
}

function localize(dict: Dict, r: ScanResult): string {
  const stateName = (s?: string) => (s ? dict[`state_${s}`] ?? s : "");
  if (r.accepted) {
    return `${r.itemName} — ${stateName(r.toState)}`;
  }
  switch (r.code) {
    case "UNKNOWN_CODE":
      return dict.r_UNKNOWN_CODE;
    case "NOT_ADDED":
      return dict.r_NOT_ADDED;
    case "NEEDS_TESTING":
      return dict.r_NEEDS_TESTING;
    case "TRASH_REASON_REQUIRED":
      return dict.r_TRASH_REASON_REQUIRED;
    case "TRASH_NOT_ALLOWED":
      return dict.r_TRASH_NOT_ALLOWED;
    case "NO_STATION":
      return dict.r_NO_STATION;
    case "WRONG_TRACK":
      return dict.r_WRONG_TRACK.replace("{track}", r.message.includes("RETURNS") ? "returns" : "main");
    case "ALREADY_PAST":
      return dict.r_ALREADY_PAST
        .replace("{state}", stateName(r.state))
        .replace("{section}", dict[`section_${r.state}`] ?? r.state ?? "");
    case "NOT_READY":
      return dict.r_NOT_READY.replace("{state}", stateName(r.state));
    default:
      return r.message;
  }
}

export default function ScannerClient({ dict, station, isAdmin, trashReasons }: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const controlsRef = useRef<{ stop: () => void } | null>(null);
  const [cameraOn, setCameraOn] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [manual, setManual] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; title: string; sub: string } | null>(null);
  const [recent, setRecent] = useState<RecentScan[]>([]);
  const [trashMode, setTrashMode] = useState(false);
  const [trashReasonId, setTrashReasonId] = useState<number | "">("");
  const [adminStation, setAdminStation] = useState<Station>("tester");
  const lastScanRef = useRef<{ code: string; at: number }>({ code: "", at: 0 });
  const inputRef = useRef<HTMLInputElement>(null);

  const effectiveStation = isAdmin ? adminStation : station;
  const canTrash = effectiveStation === "tester" || effectiveStation === "returns";

  const submitSerial = useCallback(
    async (serial: string) => {
      const s = serial.trim();
      if (!s || busy) return;
      // Ignore repeat camera reads of the same code within 3s
      const now = Date.now();
      if (lastScanRef.current.code === s && now - lastScanRef.current.at < 3000) return;
      lastScanRef.current = { code: s, at: now };

      if (trashMode && !trashReasonId) {
        setResult({ ok: false, title: dict.select_reason, sub: "" });
        return;
      }

      setBusy(true);
      try {
        const res = await fetch("/api/scan", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            serial: s,
            trashMode,
            trashReasonId: trashMode ? trashReasonId : null,
            stationOverride: isAdmin ? adminStation : null,
          }),
        });
        const r: ScanResult = await res.json();
        const text = localize(dict, r);
        setResult({
          ok: r.accepted,
          title: r.accepted ? (r.itemName ?? s) : text,
          sub: r.accepted ? text : s,
        });
        setRecent((prev) =>
          [{ serial: s, ok: r.accepted, text, at: new Date().toLocaleTimeString() }, ...prev].slice(0, 8)
        );
        if (navigator.vibrate) navigator.vibrate(r.accepted ? 80 : [80, 60, 80]);
      } catch {
        setResult({ ok: false, title: "Network error", sub: "" });
      } finally {
        setBusy(false);
        setManual("");
        setTimeout(() => setResult(null), 2600);
        inputRef.current?.focus();
      }
    },
    [busy, trashMode, trashReasonId, isAdmin, adminStation, dict]
  );

  const startCamera = useCallback(async () => {
    setCameraError(null);
    try {
      const { BrowserQRCodeReader } = await import("@zxing/browser");
      const reader = new BrowserQRCodeReader();
      const controls = await reader.decodeFromVideoDevice(
        undefined,
        videoRef.current!,
        (res) => {
          if (res) submitSerial(res.getText());
        }
      );
      controlsRef.current = controls;
      setCameraOn(true);
    } catch {
      setCameraError(dict.camera_error);
      setCameraOn(false);
    }
  }, [submitSerial, dict]);

  const stopCamera = useCallback(() => {
    controlsRef.current?.stop();
    controlsRef.current = null;
    setCameraOn(false);
  }, []);

  useEffect(() => () => controlsRef.current?.stop(), []);

  return (
    <div className="flex flex-1 flex-col gap-4 p-4 max-w-lg w-full mx-auto">
      {isAdmin && (
        <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3">
          <div className="text-xs font-semibold text-amber-300 mb-1">
            Admin test mode — scan as station:
          </div>
          <div className="flex gap-2 flex-wrap">
            {(["tester", "cleaner", "fulfiller", "returns"] as Station[]).map((st) => (
              <button
                key={st}
                onClick={() => setAdminStation(st)}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium ${
                  adminStation === st
                    ? "bg-amber-400 text-slate-900"
                    : "bg-slate-800 text-slate-300"
                }`}
              >
                {st}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Camera */}
      <div className="relative overflow-hidden rounded-2xl bg-black aspect-[4/3]">
        <video ref={videoRef} className="h-full w-full object-cover" muted playsInline />
        {!cameraOn && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-4 text-center">
            <p className="text-sm text-slate-400">{dict.point_camera}</p>
            <button
              onClick={startCamera}
              className="rounded-xl bg-sky-600 px-6 py-3 text-base font-semibold text-white active:bg-sky-800"
            >
              {dict.start_camera}
            </button>
            {cameraError && <p className="text-xs text-red-400">{cameraError}</p>}
          </div>
        )}
        {cameraOn && (
          <>
            <div className="absolute inset-8 rounded-xl border-2 border-sky-400/60 pointer-events-none" />
            <button
              onClick={stopCamera}
              className="absolute bottom-2 right-2 rounded-lg bg-slate-900/80 px-3 py-1.5 text-xs text-slate-300"
            >
              {dict.stop_camera}
            </button>
          </>
        )}

        {/* Result overlay */}
        {result && (
          <div
            className={`absolute inset-0 flex flex-col items-center justify-center gap-1 p-6 text-center ${
              result.ok ? "bg-green-600/95" : "bg-red-600/95"
            }`}
          >
            <div className="text-5xl">{result.ok ? "✓" : "✕"}</div>
            <div className="text-xl font-bold leading-tight">{result.title}</div>
            {result.sub && <div className="text-sm opacity-90">{result.sub}</div>}
          </div>
        )}
      </div>

      {/* Trash mode */}
      {canTrash && (
        <div
          className={`rounded-xl border p-3 ${
            trashMode ? "border-red-500 bg-red-500/10" : "border-slate-800 bg-slate-900"
          }`}
        >
          <label className="flex items-center gap-3">
            <input
              type="checkbox"
              checked={trashMode}
              onChange={(e) => setTrashMode(e.target.checked)}
              className="h-5 w-5 accent-red-500"
            />
            <span className={`text-sm font-semibold ${trashMode ? "text-red-300" : "text-slate-300"}`}>
              {trashMode ? dict.trash_mode_on : dict.trash_mode}
            </span>
          </label>
          {trashMode && (
            <select
              value={trashReasonId}
              onChange={(e) => setTrashReasonId(e.target.value ? Number(e.target.value) : "")}
              className="mt-2 w-full rounded-lg border border-red-400/50 bg-slate-950 px-3 py-2.5 text-base text-white"
            >
              <option value="">{dict.reason}…</option>
              {trashReasons.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.label}
                </option>
              ))}
            </select>
          )}
        </div>
      )}

      {/* Manual / hardware scanner input */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          submitSerial(manual);
        }}
        className="flex gap-2"
      >
        <input
          ref={inputRef}
          value={manual}
          onChange={(e) => setManual(e.target.value)}
          placeholder={dict.enter_code}
          autoCapitalize="characters"
          autoComplete="off"
          className="flex-1 rounded-xl border border-slate-700 bg-slate-900 px-3 py-3 text-base text-white placeholder:text-slate-500 focus:border-sky-500 focus:outline-none font-mono"
        />
        <button
          type="submit"
          disabled={busy}
          className="rounded-xl bg-slate-700 px-4 py-3 text-sm font-semibold text-white disabled:opacity-50"
        >
          {dict.submit}
        </button>
      </form>

      {/* Recent scans */}
      {recent.length > 0 && (
        <div className="rounded-xl border border-slate-800 bg-slate-900 p-3">
          <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
            {dict.recent_scans}
          </div>
          <ul className="flex flex-col gap-1.5">
            {recent.map((r, i) => (
              <li key={i} className="flex items-start gap-2 text-sm">
                <span className={r.ok ? "text-green-400" : "text-red-400"}>
                  {r.ok ? "✓" : "✕"}
                </span>
                <span className="flex-1 text-slate-300">
                  <span className="font-mono text-xs text-slate-500">{r.serial}</span>{" "}
                  {r.text}
                </span>
                <span className="text-xs text-slate-600">{r.at}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

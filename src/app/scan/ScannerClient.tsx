"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Dict } from "@/lib/i18n";
import { STATIONS, STATION_EMOJI, type ScanResult, type Station } from "@/lib/types";
import SlideToArm from "./SlideToArm";

interface Props {
  dict: Dict;
  station: Station | null;
  /** Every station this worker may work. More than one means they must choose. */
  myStations: Station[];
  isAdmin: boolean;
  /** Admin holding a station: may switch out of verify-only into live scanning. */
  canGoLive?: boolean;
  trashReasons: { id: number; label: string }[];
}

const STATION_LABEL: Record<Station, string> =
  Object.fromEntries(STATIONS.map((s) => [s.value, s.label])) as Record<Station, string>;

/** What that station actually does to a machine — plain words, no jargon.
 *  Through the phrasebook, like everything else the worker reads. */
const stationDoes = (dict: Dict, st: Station): string => dict[`does_${st}`] ?? st;

interface RecentScan {
  serial: string;
  ok: boolean;
  text: string;
  at: string;
}

function stateName(dict: Dict, state?: string): string {
  return state ? dict[`state_${state}`] ?? state : "";
}

/** What the machine needs next, in words a person uses. */
function needName(dict: Dict, station?: Station | null): string {
  return station ? dict[`need_${station}`] ?? station : "";
}

function localize(dict: Dict, r: ScanResult): string {
  // The long state names carry their own "— ready to be X" tail, which reads as
  // a stutter next to a sentence that already says what is needed. Trim it.
  const stateName = (s?: string) =>
    s ? (dict[`state_${s}`] ?? s).split("—")[0].trim() : "";
  if (r.accepted) {
    return `${r.itemName} — ${stateName(r.toState)}`;
  }
  switch (r.code) {
    case "UNKNOWN_CODE":
      return dict.r_UNKNOWN_CODE;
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
      // Shipped, trashed or sold: nobody scans it again, so don't ask them to.
      return (r.nextStation ? dict.r_ALREADY_PAST : dict.r_ALREADY_DONE)
        .replace("{state}", stateName(r.state))
        .replace("{next}", needName(dict, r.nextStation));
    case "NOT_READY":
      return dict.r_NOT_READY
        .replace("{state}", stateName(r.state))
        .replace("{next}", needName(dict, r.nextStation));
    default:
      return r.message;
  }
}

export default function ScannerClient({ dict, station, myStations, isAdmin, canGoLive = false, trashReasons }: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const controlsRef = useRef<{ stop: () => void } | null>(null);
  const [cameraOn, setCameraOn] = useState(false);
  const [torch, setTorch] = useState(false);
  const [torchable, setTorchable] = useState(false);
  const [tapped, setTapped] = useState<{ x: number; y: number; at: number } | null>(null);
  const trackRef = useRef<MediaStreamTrack | null>(null);
  const startCameraRef = useRef<(() => void) | null>(null);
  const stopCameraRef = useRef<(() => void) | null>(null);
  /* Every rear lens the phone offers, and which one is in use. Automatic
     selection reads labels, and labels are inconsistent enough between makers
     that it will sometimes pick wrong — so the worker can cycle to the next one
     and the choice is remembered on that phone. A control beats a guess. */
  const [lenses, setLenses] = useState<MediaDeviceInfo[]>([]);
  const [lensIndex, setLensIndex] = useState(0);
  const [zoomable, setZoomable] = useState<{ min: number; max: number } | null>(null);
  const [frontFacing, setFrontFacing] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [manual, setManual] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{
    kind: "ok" | "bad" | "info";
    title: string;
    sub: string;
    lines?: string[];
    /** The code that was scanned — shown on every result, right or wrong. */
    serial?: string;
    /** Set when the machine needs a different station than the one in use. */
    fix?: { station: Station; serial: string; mine: boolean };
    /** Set when the worker just cleaned this and can still scrap it. */
    scrap?: { serial: string };
    /** Set when a packer must confirm a NEW unit before it ships. */
    confirmNew?: { serial: string };
    /** Remove mode armed, machine identified — now which reason. */
    choose?: { serial: string; choices: { id: number; label: string; note?: string }[] };
    /** Mark-new armed, machine read — one confirmation left. */
    markNew?: { serial: string };
  } | null>(null);
  /** A result with something to tap, as opposed to a verdict that fades. */
  const asking = Boolean(
    result && (result.choose || result.markNew || result.confirmNew || result.scrap || result.fix)
  );
  const [recent, setRecent] = useState<RecentScan[]>([]);
  const [trashMode, setTrashMode] = useState(false);
  // Cleaner "mark new in box" — armed by a slide, one shot, like trash.
  const [newMode, setNewMode] = useState(false);
  const [trashReasonId, setTrashReasonId] = useState<number | "">("");
  // Reason picked in the "you just cleaned this — trash it instead?" recovery.
  const [recoverReasonId, setRecoverReasonId] = useState<number | "">("");
  const [adminStation, setAdminStation] = useState<Station>("tester");
  // A worker who covers several stations must say which one before the camera
  // opens. One station: chosen already, nothing to ask.
  const multi = myStations.length > 1;
  const [workerStation, setWorkerStation] = useState<Station | null>(
    multi ? null : myStations[0] ?? station ?? null
  );
  /* Look-but-don't-touch, and whether it can be switched off.
     `isAdmin` here means "holds no usable station" — that stays locked, because
     there is nothing to switch to. `canGoLive` is the separate case: an admin
     who has been given a station deliberately. They open in verify-only anyway,
     because an admin at the scanner is usually checking where a machine is, and
     a scan meant to *look* must never advance a real unit. Going live is one
     switch and it says so on screen. */
  const [live, setLive] = useState(false);
  const verifyOnly = isAdmin || (canGoLive && !live);
  // The type-it-in box stays out of the way until a label won't scan.
  const [showManual, setShowManual] = useState(false);
  const lastScanRef = useRef<{ code: string; at: number }>({ code: "", at: 0 });
  const inputRef = useRef<HTMLInputElement>(null);
  /** The one live dismiss timer. Without this, an earlier scan's timer wipes a
   *  later result early — errors were being erased by a preceding success. */
  const clearTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);


  /* `isAdmin` here has always meant "locked to verify, nothing to switch to".
     `canGoLive` is the admin who DOES hold stations. Both drive the scan off
     `adminStation`, because both are steered by the panel at the top rather
     than by the worker's one-time station pick. A worker has neither flag set
     and reads exactly as before. */
  const usesAdminPanel = isAdmin || canGoLive;
  const effectiveStation = usesAdminPanel ? adminStation : workerStation;
  // Cleaners plug machines in, so they find dead ones too.
  const canTrash =
    !verifyOnly &&
    (effectiveStation === "tester" ||
      effectiveStation === "cleaner" ||
      effectiveStation === "returns");
  // Only cleaners separate new-in-box stock out of the untested batches.
  /* The technician sees sealed boxes on the same pallets the cleaner does, and
     is usually the first to open one. Packers and returns workers still do not
     get it — by their point the box has been handled. */
  const canMarkNew =
    !verifyOnly && (effectiveStation === "cleaner" || effectiveStation === "tester");

  const submitSerial = useCallback(
    /**
     * `asStation` is passed when switching station and retrying in one motion:
     * React has not re-rendered yet, so reading it from state here would send
     * the station the worker just left.
     */
    async (
      serial: string,
      asStation?: Station,
      trashReasonOverride?: number,
      extra?: { markNew?: boolean; confirmNew?: boolean; confirmMarkNew?: boolean }
    ) => {
      const s = serial.trim();
      if (!s || busy) return;
      const scanningAs = asStation ?? (usesAdminPanel ? adminStation : workerStation);
      // Ignore repeat camera reads of the same code within 3s
      const now = Date.now();
      if (lastScanRef.current.code === s && now - lastScanRef.current.at < 3000) return;
      lastScanRef.current = { code: s, at: now };

      // The scrap-recovery passes its reason straight in, since it forces a
      // trash without the armed trash-mode UI.
      const useTrash = trashReasonOverride != null || trashMode;
      const useReason = trashReasonOverride != null ? trashReasonOverride : trashReasonId;
      // Mark-new is armed by its slide; confirm comes straight from the
      // packer's ship-as-new dialog.
      const useMarkNew = !!extra?.markNew || (newMode && !useTrash);
      const confirmNew = !!extra?.confirmNew;
      const moves = useTrash || useMarkNew || confirmNew;

      /* No client-side reason check. There used to be one, from when the reason
         was picked *before* the scan — it survived the move and quietly broke
         the whole flow: it returned before the request was sent, so the server
         never got to ask, and the worker sat looking at "select a reason first"
         with no way to choose one. The scan is the question now. */

      setBusy(true);
      let lastKind: "ok" | "bad" | "info" = "ok";
      /* The scan that only asked "why". The removal is not finished, so remove
         mode must stay armed until it is answered or cancelled — the default
         state of the scanner is ordinary scanning, and it returns there on a
         completed removal or a cancel, never halfway through one. */
      let asked = false;
      try {
        // Verify only — a read. Nothing moves, nothing is logged. Any action
        // that actually moves a unit skips this even for an admin.
        if (verifyOnly && trashReasonOverride == null && !moves) {
          const res = await fetch("/api/verify", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ serial: s }),
          });
          const v = await res.json();
          if (v.found) {
            setResult({
              kind: (lastKind = "info"),
              title: v.itemName,
              sub: stateName(dict, v.state),
              lines: [
                v.condition === "NEW" ? dict.cond_new : dict.cond_refurb,
                v.shipment ? `Shipment: ${v.shipment}` : "",
                v.track === "returns" ? dict.returns_track : "",
                v.lastScanBy ? dict.last_moved_by.replace("{name}", v.lastScanBy) : dict.never_scanned,
                s,
              ].filter(Boolean),
            });
          } else {
            setResult({ kind: (lastKind = "bad"), title: dict.not_in_system, sub: s });
          }
          setRecent((prev) =>
            [{
              serial: s,
              ok: !!v.found,
              text: v.found ? `${v.itemName} — ${stateName(dict, v.state)}` : "unknown code",
              at: new Date().toLocaleTimeString(),
            }, ...prev].slice(0, 8)
          );
          if (navigator.vibrate) navigator.vibrate(60);
          return;
        }

        const res = await fetch("/api/scan", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            serial: s,
            trashMode: useTrash,
            trashReasonId: useTrash ? useReason : null,
            stationOverride: scanningAs,
            markNew: useMarkNew,
            confirmMarkNew: !!extra?.confirmMarkNew,
            confirmNew,
          }),
        });
        // A scan that never reaches the server is invisible in the scan log —
        // no row is written either way — so the worker must be told plainly
        // that NOTHING was saved and to scan again, not left thinking it went
        // through. The status code goes on screen so a failure can be diagnosed
        // from a photo of the phone instead of guesswork.
        if (!res.ok) {
          lastKind = "bad";
          setResult({
            kind: "bad",
            title: res.status === 401 ? dict.signed_out : dict.not_saved,
            sub: `${s} · error ${res.status}`,
            serial: s,
          });
          if (navigator.vibrate) navigator.vibrate([80, 60, 80]);
          return;
        }
        const r: ScanResult = await res.json();

        // A NEW unit needs the packer to confirm it before it ships — show the
        // ship-as-new prompt instead of a normal result.
        if (r.code === "CONFIRM_NEW") {
          lastKind = "info";
          setResult({
            kind: "info",
            title: r.itemName ?? s,
            sub: dict.confirm_new_title,
            serial: s,
            confirmNew: { serial: s },
          });
          if (navigator.vibrate) navigator.vibrate(60);
          return;
        }

        /* The scan asked the question rather than answering it: the machine is
           known and allowed, so the reasons that fit *this* machine come back
           with it. Nothing has been written. */
        if (r.code === "CHOOSE_REASON") {
          lastKind = "info";
          asked = true;
          setResult({
            kind: "info",
            title: r.itemName ?? s,
            sub: r.message,
            serial: s,
            choose: { serial: s, choices: r.choices ?? [] },
          });
          if (navigator.vibrate) navigator.vibrate(60);
          return;
        }

        /* Armed, machine read, nothing written — one tap left. The same shape
           as the removal question, because it is the same kind of moment. */
        if (r.code === "CONFIRM_MARK_NEW") {
          lastKind = "info";
          asked = true;
          setResult({
            kind: "info",
            title: r.itemName ?? s,
            sub: r.message,
            serial: s,
            markNew: { serial: s },
          });
          if (navigator.vibrate) navigator.vibrate(60);
          return;
        }

        const text = localize(dict, r);
        // A rejection where a *different* station would have taken it: say which
        // one, and if this person covers it, offer to switch and try again.
        const needs =
          !r.accepted && r.nextStation && r.nextStation !== scanningAs ? r.nextStation : null;
        setResult({
          kind: (lastKind = r.accepted ? "ok" : "bad"),
          title: r.accepted ? (r.itemName ?? s) : text,
          // On success the name is already the title — the subtitle carries the
          // stage, and the serial sits under both.
          sub: r.accepted ? stateName(dict, r.toState) : s,
          // Always name the machine. On a pallet of identical models this is
          // the only way to see that the camera took the sticker next door.
          serial: s,
          fix: needs
            ? { station: needs, serial: s, mine: isAdmin || myStations.includes(needs) }
            : undefined,
          scrap: r.canScrap ? { serial: s } : undefined,
        });
        setRecent((prev) =>
          [{ serial: s, ok: r.accepted, text, at: new Date().toLocaleTimeString() }, ...prev].slice(0, 8)
        );
        if (navigator.vibrate) navigator.vibrate(r.accepted ? 80 : [80, 60, 80]);
      } catch {
        // The phone never got an answer — usually signal dropping for a moment
        // in the warehouse. Nothing was recorded, so say so and say what to do.
        lastKind = "bad";
        setResult({
          kind: "bad",
          title: dict.no_connection,
          sub: `${s} · scan it again`,
          serial: s,
        });
        if (navigator.vibrate) navigator.vibrate([80, 60, 80]);
      } finally {
        // One arming, one scan — whatever the outcome. Disarming only on
        // success left it live after a rejection or a dropped connection, and
        // the next machine scanned would have been destroyed.
        if (trashMode && !asked) {
          setTrashMode(false);
          setTrashReasonId("");
        }
        if (newMode && !asked) setNewMode(false);
        setBusy(false);
        setManual("");
        // Long enough to actually read at arm's length. This costs no speed:
        // the next scan replaces the overlay the moment it lands. Anything the
        // worker must act on stays until they dismiss it.
        const linger = lastKind === "ok" ? 4200 : 7000;
        if (clearTimerRef.current) clearTimeout(clearTimerRef.current);
        clearTimerRef.current = setTimeout(
          () => setResult((r) => (r?.fix || r?.scrap || r?.confirmNew || r?.choose || r?.markNew ? r : null)),
          linger
        );
        // Only chase the cursor back to the box when the box is actually open —
        // otherwise every scan would pop the phone keyboard over the camera.
        if (showManual) inputRef.current?.focus();
      }
    },
    [busy, trashMode, trashReasonId, newMode, isAdmin, usesAdminPanel, adminStation, workerStation, myStations, dict, verifyOnly, showManual]
  );

  // The camera is started once and its decode callback lives for the whole
  // session, so it must NOT close over submitSerial directly — that would
  // freeze the arming state (trash / mark-new) at camera-start time, and a
  // slide armed later would never reach a camera scan. Call through a ref that
  // always points at the latest submitSerial instead.
  const submitSerialRef = useRef(submitSerial);
  useEffect(() => {
    submitSerialRef.current = submitSerial;
  }, [submitSerial]);

  /* The camera, asked for properly.
     It used to call `decodeFromVideoDevice(undefined, …)`, which hands zxing no
     constraints at all — so the phone picked for itself, and on Android that
     routinely meant 640x480 with **fixed focus**. A QR sticker at arm's length
     never came into focus, and workers reported spending longer scanning a
     machine than cleaning it.
     Three things are asked for now, each degrading on its own if the phone will
     not do it: the rear camera, a high resolution so a small sticker survives
     being sampled, and continuous autofocus. `advanced` is where focus lives —
     phones ignore keys they do not know rather than failing, which is why the
     same block is safe on iPhone, where focus is automatic anyway. */
  /* Runs after any successful start, including the fallback.
     Camera labels are only readable once permission has been granted, so the
     list is rebuilt here rather than only before the first request — otherwise
     the fallback path started a stream and left the switch list empty, hiding
     the one button that could rescue a phone stuck on its front camera. */
  const noteActiveCamera = useCallback(async (track: MediaStreamTrack) => {
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const all = devices.filter((d) => d.kind === "videoinput");
      setLenses(all);
      const id = track.getSettings?.().deviceId;
      const i = all.findIndex((d) => d.deviceId === id);
      if (i >= 0) setLensIndex(i);
      const facing = track.getSettings?.().facingMode;
      const label = all[i]?.label ?? "";
      const isFront = facing === "user" || /front|face|selfie/i.test(label);
      setFrontFacing(isFront);
      /* Remember what actually worked, not what was asked for. A restart then
         reuses the lens that was proven a moment ago instead of re-deriving one
         and possibly landing somewhere else. */
      if (!isFront && id) {
        try {
          localStorage.setItem("scanLens", id);
        } catch {
          // private mode
        }
      }
      /* Landed on the front camera anyway: climb off it once, without being
         asked. Only once — if the next one is also front-facing the banner and
         the button take over rather than the app cycling forever. */
      if (isFront && all.length > 1) {
        const rear = all.find((d) => d.label && !/front|face|selfie/i.test(d.label));
        if (rear && rear.deviceId !== id) {
          try {
            localStorage.setItem("scanLens", rear.deviceId);
          } catch {
            // private mode
          }
          stopCameraRef.current?.();
          setTimeout(() => startCameraRef.current?.(), 400);
        }
      }
    } catch {
      // labels unavailable — the button still cycles by index
    }
  }, []);

  const applyFocus = useCallback(async (track: MediaStreamTrack) => {
    try {
      const caps = track.getCapabilities?.() as Record<string, unknown> | undefined;
      const advanced: Record<string, unknown>[] = [];
      const modes = caps?.focusMode as string[] | undefined;
      if (Array.isArray(modes) && modes.includes("continuous")) {
        advanced.push({ focusMode: "continuous" });
      }
      if (advanced.length) {
        await track.applyConstraints({ advanced } as unknown as MediaTrackConstraints);
      }
      setTorchable(Boolean(caps && "torch" in caps));
      /* Zoom is the practical cure for "it will not focus close". Every camera
         has a minimum focus distance; getting nearer than it guarantees a blur.
         Zooming lets the code fill the frame from further back, which is inside
         the lens's happy range instead of under its nose. */
      const z = caps?.zoom as { min?: number; max?: number } | undefined;
      if (z && typeof z.max === "number" && typeof z.min === "number" && z.max > z.min) {
        setZoomable({ min: z.min, max: z.max });
      } else {
        setZoomable(null);
      }
    } catch {
      // The phone refused a hint. It still scans; it just focuses its own way.
    }
  }, []);

  /* Which lens, on a phone that has several.
     This is the iPhone fix. Asking for "the back camera" on a recent iPhone can
     hand you the **ultra-wide**, which physically cannot focus on something held
     at arm's length — it is built for landscapes, and a QR sticker inside its
     minimum focus distance stays soft no matter how long you wait. iOS labels
     its lenses ("Back Camera", "Back Ultra Wide Camera", "Back Dual Wide
     Camera"), so the plain back camera can be asked for by name.
     Labels are only readable after permission has been granted, so this returns
     nothing the very first time and the plain `facingMode` request is used —
     which is correct, and it improves on the second scan onward. */
  const pickRearLens = useCallback(async (): Promise<string | null> => {
    try {
      const saved = typeof localStorage !== "undefined" ? localStorage.getItem("scanLens") : null;
      const devices = await navigator.mediaDevices.enumerateDevices();
      /* **Every** camera goes in the switch list, front ones included.
         It used to list rear cameras only, which broke two ways. On an iPhone
         reporting one rear lens the button vanished entirely. And worse: when a
         request falls back to `facingMode: environment` — a *hint*, not a rule —
         a phone can hand back the front camera, and with no button there was no
         way off it. A technician got stuck exactly there.
         Automatic selection still prefers a rear lens; this list is only what
         the button cycles through, and it must be able to reach every camera the
         phone has, or it cannot rescue anybody. */
      const all = devices.filter((d) => d.kind === "videoinput");
      setLenses(all);
      if (saved && all.some((d) => d.deviceId === saved)) {
        setLensIndex(all.findIndex((d) => d.deviceId === saved));
        return saved;
      }
      const cams = devices.filter((d) => d.kind === "videoinput" && d.label);
      if (!cams.length) return null;
      const rear = cams.filter((d) => /back|rear|environment/i.test(d.label));
      const pool = rear.length ? rear : cams;
      /* Exclude **ultra**-wide, telephoto and depth — never plain "wide".
         The first version excluded anything matching /wide/, which on Android is
         usually the *main* camera ("Back Wide Camera"): it threw away the one
         lens that focuses close and fell through to whatever was first in the
         list, often the ultra-wide. That is the opposite of the intent and is
         why Android stayed soft. */
      const bad = /ultra[\s-]?wide|telephoto|tele\b|depth|monochrome|infrared/i;
      const plain = pool.find((d) => !bad.test(d.label));
      return (plain ?? pool[0]).deviceId;
    } catch {
      return null;
    }
  }, []);

  const startCamera = useCallback(async () => {
    setCameraError(null);
    try {
      const { BrowserQRCodeReader } = await import("@zxing/browser");
      const reader = new BrowserQRCodeReader();
      const lens = await pickRearLens();
      const controls = await reader.decodeFromConstraints(
        {
          video: {
            ...(lens ? { deviceId: { exact: lens } } : { facingMode: { ideal: "environment" } }),
            width: { ideal: 1920 },
            height: { ideal: 1080 },
            /* iOS honours neither of these and ignores them quietly; Android
               uses both. Kept in one block so there is one thing to read. */
            advanced: [{ focusMode: "continuous" }],
          } as unknown as MediaTrackConstraints,
        },
        videoRef.current!,
        (res) => {
          if (res) submitSerialRef.current(res.getText());
        }
      );
      controlsRef.current = controls;
      setCameraOn(true);
      const track = (videoRef.current?.srcObject as MediaStream | null)?.getVideoTracks?.()[0];
      if (track) {
        trackRef.current = track;
        await applyFocus(track);
        await noteActiveCamera(track);
      }
    } catch {
      /* A named lens can fail for reasons that have nothing to do with
         permission: the phone still considers it busy, or the id is stale after
         an app switch. Falling back to "any rear camera" means a bad choice can
         never strand the scanner — which it did: the retry button re-asked for
         the same dead device every time, and the only escape was reloading the
         page. The remembered lens is forgotten on the way out, so the next
         attempt starts clean. */
      try {
        localStorage.removeItem("scanLens");
      } catch {
        // private mode
      }
      try {
        const { BrowserQRCodeReader } = await import("@zxing/browser");
        const retry = new BrowserQRCodeReader();
        const controls = await retry.decodeFromConstraints(
          { video: { facingMode: { ideal: "environment" } } },
          videoRef.current!,
          (res) => {
            if (res) submitSerialRef.current(res.getText());
          }
        );
        controlsRef.current = controls;
        setCameraOn(true);
        const track = (videoRef.current?.srcObject as MediaStream | null)?.getVideoTracks?.()[0];
        if (track) {
          trackRef.current = track;
          await applyFocus(track);
          await noteActiveCamera(track);
        }
        return;
      } catch {
        // genuinely no camera, or permission refused
      }
      setCameraError(dict.camera_error);
      setCameraOn(false);
    }
  }, [dict, applyFocus, pickRearLens, noteActiveCamera]);
  startCameraRef.current = startCamera;

  /* Tap the picture to focus there.
     Continuous autofocus hunts for whatever is in the middle of the frame, and
     a sticker on the corner of a machine often is not. Android exposes a point
     of interest; iPhone does not, so there the tap still forces a refocus by
     bouncing the mode, which is enough to shake it off a wrong lock. */
  const focusAt = useCallback(async (e: React.MouseEvent<HTMLDivElement>) => {
    const track = trackRef.current;
    if (!track) return;
    const box = e.currentTarget.getBoundingClientRect();
    const x = Math.min(1, Math.max(0, (e.clientX - box.left) / box.width));
    const y = Math.min(1, Math.max(0, (e.clientY - box.top) / box.height));
    setTapped({ x: e.clientX - box.left, y: e.clientY - box.top, at: Date.now() });
    try {
      await track.applyConstraints({
        advanced: [{ pointsOfInterest: [{ x, y }], focusMode: "continuous" }],
      } as unknown as MediaTrackConstraints);
    } catch {
      try {
        await track.applyConstraints({ advanced: [{ focusMode: "manual" }] } as unknown as MediaTrackConstraints);
        await track.applyConstraints({ advanced: [{ focusMode: "continuous" }] } as unknown as MediaTrackConstraints);
      } catch {
        // nothing to do — the phone focuses how it likes
      }
    }
  }, []);

  const applyZoom = useCallback(async (v: number) => {
    const track = trackRef.current;
    if (!track) return;
    setZoom(v);
    try {
      await track.applyConstraints({ advanced: [{ zoom: v }] } as unknown as MediaTrackConstraints);
    } catch {
      setZoomable(null);
    }
  }, []);

  /** Move to the next rear lens and remember it on this phone. */
  const nextLens = useCallback(async () => {
    if (lenses.length < 2) return;
    const i = (lensIndex + 1) % lenses.length;
    setLensIndex(i);
    try {
      localStorage.setItem("scanLens", lenses[i].deviceId);
    } catch {
      // private mode — the choice just will not survive a reload
    }
    /* Release first, then give the phone a moment. 60ms was not enough on
       Android — the next request arrived while the old lens was still shutting
       down and was refused. */
    stopCameraRef.current?.();
    setTimeout(() => startCameraRef.current?.(), 400);
  }, [lenses, lensIndex]);

  /* A torch, because a warehouse is not a photo studio. Half the failures are
     a dark sticker, not a soft one. */
  const toggleTorch = useCallback(async () => {
    const track = trackRef.current;
    if (!track) return;
    const next = !torch;
    try {
      await track.applyConstraints({ advanced: [{ torch: next }] } as unknown as MediaTrackConstraints);
      setTorch(next);
    } catch {
      setTorchable(false);
    }
  }, [torch]);

  /* Releasing the camera properly.
     `controls.stop()` alone left the old track live on Android: the video
     element still held the stream, so asking for the next lens hit a camera the
     phone considered busy and threw. Every track is stopped by hand and the
     element detached, which is what actually frees the hardware. */
  const stopCamera = useCallback(() => {
    controlsRef.current?.stop();
    controlsRef.current = null;
    const el = videoRef.current;
    const stream = el?.srcObject as MediaStream | null;
    stream?.getTracks().forEach((t) => t.stop());
    if (el) el.srcObject = null;
    trackRef.current = null;
    setTorch(false);
    setCameraOn(false);
  }, []);
  stopCameraRef.current = stopCamera;

  // Open the camera as soon as the page loads. A worker should be able to pick
  // up the phone and scan — tapping "Start camera" every single time is a tax on
  // every machine that goes through the building.
  //
  // The phone still decides whether to ask permission. Once it is granted for
  // this site it is remembered, and the camera comes up silently from then on.
  // iOS Safari only remembers it for the installed app, so put the app on the
  // home screen (see the owner's manual) or it will ask once per visit.
  const autoStarted = useRef(false);
  useEffect(() => {
    // Nothing opens until we know what this scan means.
    if (!isAdmin && !workerStation) return;
    if (autoStarted.current) return;
    autoStarted.current = true;
    startCamera();
  }, [startCamera, isAdmin, workerStation]);

  useEffect(() => () => controlsRef.current?.stop(), []);

  /* Covers several stations and hasn't said which — ask, and show nothing else.
     The admin panel is skipped here on purpose: it already carries the station
     chips AND the verify/live switch, so asking first would be the same
     question twice and would open him on a live station before he chose to be
     on one. He lands in verify and switches when he means to, which is the
     whole ask. */
  if (!isAdmin && !canGoLive && multi && !workerStation) {
    return (
      <div className="flex flex-1 flex-col justify-center gap-4 p-5 max-w-lg w-full mx-auto">
        <div>
          <div className="text-2xl font-bold">{dict.pick_station_title}</div>
          <p className="mt-1 text-sm text-slate-400">{dict.pick_station_hint}</p>
        </div>
        <div className="flex flex-col gap-3">
          {myStations.map((st) => (
            <button
              key={st}
              onClick={() => setWorkerStation(st)}
              className="press flex items-center gap-4 rounded-2xl border-2 border-slate-700 bg-slate-900 p-5 text-left active:border-sky-500 active:bg-slate-800"
            >
              <span className="text-4xl leading-none" aria-hidden="true">
                {STATION_EMOJI[st]}
              </span>
              <span>
                <span className="block text-xl font-bold text-white">{STATION_LABEL[st]}</span>
                <span className="mt-1 block text-sm text-slate-400">{stationDoes(dict, st)}</span>
              </span>
            </button>
          ))}
        </div>
        <p className="text-center text-xs text-slate-500">{dict.pick_station_switch}</p>
      </div>
    );
  }

  return (
    <div className="flex flex-1 flex-col gap-4 p-4 max-w-lg w-full mx-auto">
      {/* An admin who holds a station: which station, and look-or-move.
          Both are on screen at all times and never inferred, because the whole
          risk of giving an owner a live scanner is a scan meant to check
          something quietly advancing a real machine. */}
      {canGoLive && (
        <div
          className={`rounded-xl border-2 p-3 ${
            live ? "border-red-500/70 bg-red-500/10" : "border-slate-700 bg-slate-900"
          }`}
        >
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                {live ? dict.live_moves : dict.verify_only_note}
              </div>
              <div className="mt-0.5 text-sm font-semibold text-white">
                {live ? dict.processing_as : dict.checking_as}
                <span className="uppercase">{adminStation}</span>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setLive((v) => !v)}
              aria-pressed={live}
              className={`press relative h-8 w-16 shrink-0 rounded-full transition ${
                live ? "bg-red-500" : "bg-slate-700"
              }`}
            >
              <span
                className={`absolute top-1 h-6 w-6 rounded-full bg-white transition-all ${
                  live ? "left-9" : "left-1"
                }`}
              />
            </button>
          </div>

          {/* Only the stations this account actually holds. The server checks
              this again — a phone claiming a station it was not given is
              refused there, so this picker is convenience, not permission. */}
          <div className="mt-3 flex flex-wrap gap-2">
            {myStations.map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setAdminStation(st)}
                className={`press rounded-lg border px-3 py-1.5 text-xs font-semibold transition ${
                  adminStation === st
                    ? "border-sky-400 bg-sky-500/20 text-white"
                    : "border-slate-700 text-slate-400 hover:border-slate-500"
                }`}
              >
                {STATION_EMOJI[st]} {st}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Which station this scan counts as — always on screen, never a guess. */}
      {!isAdmin && workerStation && (
        <div
          className={`flex items-center justify-between gap-3 rounded-xl border-2 p-3 ${
            workerStation === "cleaner"
              ? "border-emerald-500/60 bg-emerald-500/10"
              : workerStation === "fulfiller"
                ? "border-violet-500/60 bg-violet-500/10"
                : workerStation === "returns"
                  ? "border-amber-500/60 bg-amber-500/10"
                  : "border-sky-500/60 bg-sky-500/10"
          }`}
        >
          <div className="flex min-w-0 items-center gap-3">
            <span className="text-3xl leading-none" aria-hidden="true">
              {STATION_EMOJI[workerStation]}
            </span>
            <span className="min-w-0">
              <span className="block text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                {dict.you_are}
              </span>
              <span className="block truncate text-lg font-bold text-white">
                {STATION_LABEL[workerStation]}
              </span>
            </span>
          </div>
          {multi && (
            <button
              onClick={() => {
                stopCamera();
                autoStarted.current = false;
                setWorkerStation(null);
              }}
              className="press shrink-0 rounded-lg bg-slate-800 px-3 py-2 text-xs font-semibold text-slate-200"
            >
              {dict.change_station}
            </button>
          )}
        </div>
      )}

      {isAdmin && (
        <div className="rounded-xl border border-sky-500/50 bg-sky-500/10 p-3">
          <div className="mb-2 w-full rounded-lg bg-sky-400 px-3 py-2 text-center text-sm font-semibold text-slate-900">
            🔍 Verify only — nothing moves
          </div>
          <p className="text-xs text-sky-200">
            Reads the sticker and tells you the machine&apos;s position and status. It never moves a
            unit and records nothing — safe for checking a whole pallet. Only workers move machines.
          </p>
        </div>
      )}

      {/* Camera */}
      {/* The whole picture is the focus target — a worker holding a machine in
          one hand should not have to hit a small control. */}
      <div
        /* **A question grows the box; a verdict does not.** The box is a fixed
           4:3 so the camera has a shape, and on a narrow Android that is about
           246px tall. Three reason buttons, a title and a serial need more
           than that, and pinning the panel inside the box meant the answers
           were below the fold of a box that cannot scroll past its own edge.
           So while there is something to tap, the panel is in flow and sizes
           the box; the video, which the panel covers anyway, steps out of the
           way. A plain tick or cross keeps the box exactly as it was, because
           a box that jumps on every scan is worse than one that does not. */
        className={`relative overflow-hidden rounded-2xl bg-black ${asking ? "" : "aspect-[4/3]"}`}
        onClick={cameraOn ? focusAt : undefined}
      >
        <video
          ref={videoRef}
          className={`${asking ? "absolute inset-0" : ""} h-full w-full object-cover`}
          muted autoPlay playsInline
        />

        {cameraOn && (
          <>
            {/* Where to hold the sticker. Autofocus hunts the middle of the
                frame, so saying where the middle is saves the hunting. */}
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
              <div className="h-40 w-40 rounded-2xl border-2 border-white/70 shadow-[0_0_0_9999px_rgba(0,0,0,0.25)]" />
            </div>
            {/* Say it plainly when the phone has handed over the wrong camera.
                A technician sat on his front camera without realising why
                nothing would scan. */}
            {frontFacing && (
              <div className="pointer-events-none absolute inset-x-3 top-3 rounded-lg bg-red-600/90 px-3 py-2 text-center text-xs font-bold text-white">
                This is the front camera — press 🔄 to switch
              </div>
            )}
            <p className="pointer-events-none absolute inset-x-0 bottom-1 text-center text-[11px] font-medium text-white/80">
              Tap to focus{lenses.length > 1 ? " · 🔄 tries another camera" : ""}
              {zoomable ? " · zoom out and back if it stays blurry" : ""}
            </p>
            {/* The ring lands where they tapped, so a tap that did nothing is
                distinguishable from a tap that missed. */}
            {tapped && Date.now() - tapped.at < 1200 && (
              <span
                key={tapped.at}
                aria-hidden="true"
                className="pointer-events-none absolute h-16 w-16 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-amber-300 animate-[fadeIn_180ms_ease-out]"
                style={{ left: tapped.x, top: tapped.y }}
              />
            )}
            <div className="absolute right-3 top-3 flex flex-col gap-2">
              {torchable && (
                <button
                  type="button"
                  onClick={(e) => { e.stopPropagation(); toggleTorch(); }}
                  aria-pressed={torch}
                  className={`press rounded-full px-3 py-2 text-lg shadow-lg ${
                    torch ? "bg-amber-400 text-slate-900" : "bg-black/60 text-white"
                  }`}
                >
                  {torch ? "🔦" : "💡"}
                </button>
              )}
              {/* Automatic lens choice reads labels, and labels differ enough
                  between makers that it will sometimes pick wrong. Rather than
                  guess better, let them cycle — and remember the answer. */}
              {/* Always offered when the phone has more than one camera, and it
                  cycles through all of them. This is the way back from a phone
                  that handed over its front camera. */}
              {lenses.length > 1 && (
                <button
                  type="button"
                  onClick={(e) => { e.stopPropagation(); nextLens(); }}
                  className="press flex items-center gap-1 rounded-full bg-black/60 px-3 py-2 text-white shadow-lg"
                  title={dict.switch_camera}
                >
                  <span className="text-lg">🔄</span>
                  <span className="text-[10px] font-semibold">
                    {lensIndex + 1}/{lenses.length}
                  </span>
                </button>
              )}
            </div>

            {/* Zoom, where the phone offers it. This is the real cure for "it
                will not focus close": every lens has a minimum focus distance,
                and getting nearer than it guarantees blur. Zoom fills the frame
                from further back instead. */}
            {zoomable && (
              <div
                className="absolute inset-x-3 bottom-7 flex items-center gap-2"
                onClick={(e) => e.stopPropagation()}
              >
                <span className="text-xs font-semibold text-white/80">{dict.zoom}</span>
                <input
                  type="range"
                  min={zoomable.min}
                  max={zoomable.max}
                  step={(zoomable.max - zoomable.min) / 20 || 0.1}
                  value={zoom}
                  onChange={(e) => applyZoom(Number(e.target.value))}
                  className="h-1 flex-1 accent-amber-400"
                />
              </div>
            )}
          </>
        )}
        {!cameraOn && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-4 text-center">
            <p className="text-sm text-slate-400">{dict.point_camera}</p>
            <button
              onClick={startCamera}
              className="press rounded-xl bg-sky-600 px-6 py-3 text-base font-semibold text-white active:bg-sky-800"
            >
              {dict.start_camera}
            </button>
            {cameraError && <p className="text-xs text-red-400">{cameraError}</p>}
          </div>
        )}
        {/* An older overlay used to sit here: a second focus box, now
            duplicated by the guide box above, and a "stop camera" button in the
            bottom-right corner. Stopping and restarting is what flipped iPhones
            to the front camera — the restart re-ran lens selection from scratch
            and could fall through to `facingMode: ideal`, which a phone is free
            to answer with any camera it likes. There is no reason to stop the
            camera by hand, so the button is gone and the trap with it. */}

        {/* Result overlay */}
        {result && (
          /* **The panel scrolls; nothing inside it shrinks.**

             It used to be a centred flex column with the reason buttons in
             their own scroll box capped at 48% of the panel. On a narrow
             Android the 4:3 camera box is short, and when the icon, the title,
             the subtitle and the serial did not leave 48% free, flexbox took
             the height from the one child it is allowed to squash: the scroll
             box, whose minimum height is nothing. Iris, 14 Sep 2026, could see
             one pixel of the white confirm button and had never once thrown a
             machine out. Same CSS on an iPhone; the box there is tall enough
             that it never triggered.

             So the panel is the scroll container now, and the content sits in
             one block with auto margins: centred when it fits, scrolled from
             the top when it does not, never clipped and never squashed. */
          <div
            className={`${asking ? "relative min-h-[15rem]" : "absolute inset-0"} flex flex-col overflow-y-auto overscroll-contain p-6 text-center ${
              result.kind === "ok"
                ? "bg-green-600/95"
                : result.kind === "bad"
                  ? "bg-red-600/95"
                  : "bg-sky-700/95"
            }`}
          >
          <div className="m-auto flex w-full shrink-0 flex-col items-center gap-1">
            <div className="text-5xl">
              {result.kind === "ok" ? "✓" : result.kind === "bad" ? "✕" : "🔍"}
            </div>
            <div className="text-xl font-bold leading-tight">{result.title}</div>
            {result.sub && <div className="text-base font-semibold opacity-95">{result.sub}</div>}
            {result.serial && result.sub !== result.serial && (
              <div className="mt-1 rounded bg-black/25 px-2 py-0.5 font-mono text-sm tracking-wide">
                {result.serial}
              </div>
            )}
            {result.lines?.map((l) => (
              <div key={l} className="text-xs opacity-80">{l}</div>
            ))}

            {result.fix &&
              (result.fix.mine ? (
                <button
                  onClick={() => {
                    const { station, serial } = result.fix!;
                    setResult(null);
                    // Never carry an armed trash into a retry.
                    setTrashMode(false);
                    setTrashReasonId("");
                    lastScanRef.current = { code: "", at: 0 }; // let the same code through again
                    if (isAdmin) setAdminStation(station);
                    else setWorkerStation(station);
                    // Pass the station explicitly — state has not updated yet.
                    submitSerial(serial, station);
                  }}
                  className="press mt-3 rounded-xl bg-white px-5 py-3 text-base font-bold text-slate-900"
                >
                  {STATION_EMOJI[result.fix.station]}{" "}
                  {dict.switch_to.replace("{station}", STATION_LABEL[result.fix.station])}
                </button>
              ) : (
                <div className="mt-2 rounded-lg bg-black/25 px-3 py-1.5 text-sm font-semibold">
                  {STATION_EMOJI[result.fix.station]}{" "}
                  {dict.send_to.replace("{station}", STATION_LABEL[result.fix.station])}
                </div>
              ))}

            {result.fix && (
              <button
                onClick={() => setResult(null)}
                className="press mt-1 text-xs underline opacity-80"
              >
                {dict.dismiss}
              </button>
            )}

            {/* Undo an accidental clean: turn it into a trash, reason and all,
                without leaving the result overlay. */}
            {result.scrap && (
              <div className="mt-3 flex w-full max-w-xs flex-col gap-2">
                <div className="text-sm font-semibold">{dict.scrap_recover_title}</div>
                <select
                  value={recoverReasonId}
                  onChange={(e) => setRecoverReasonId(e.target.value ? Number(e.target.value) : "")}
                  className="w-full rounded-lg border border-white/40 bg-black/30 px-3 py-2.5 text-base text-white"
                >
                  <option value="">{dict.reason}…</option>
                  {trashReasons.map((r) => (
                    <option key={r.id} value={r.id} className="text-slate-900">
                      {r.label}
                    </option>
                  ))}
                </select>
                <button
                  disabled={!recoverReasonId || busy}
                  onClick={() => {
                    const { serial } = result.scrap!;
                    const reasonId = Number(recoverReasonId);
                    setResult(null);
                    setRecoverReasonId("");
                    lastScanRef.current = { code: "", at: 0 }; // same code, on purpose
                    submitSerial(serial, undefined, reasonId);
                  }}
                  className="press rounded-xl bg-white px-5 py-3 text-base font-bold text-red-700 disabled:opacity-50"
                >
                  🗑 {dict.scrap_recover_btn}
                </button>
                <button
                  onClick={() => {
                    setRecoverReasonId("");
                    setResult(null);
                  }}
                  className="press text-xs underline opacity-80"
                >
                  {dict.dismiss}
                </button>
              </div>
            )}

            {/* Packer confirms a NEW unit before it ships. One action only —
                confirm and ship. (A "not new — send back" cop-out used to sit
                here; it silently turned new stock into refurb when tapped by
                mistake, so it was removed.) */}
            {/* The one question, after the scan. Big targets, one tap, and the
                list already fits the machine — a Magnifica carries the option
                to strip it, an Aeroccino does not. */}
            {result.choose && (
              /* No cap and no scroll box of its own any more: the panel scrolls,
                 so a long list is reached by scrolling the panel and a short
                 one sits centred. The 48% cap this used to carry is what got
                 squashed to a pixel on Android; see the panel above. */
              <div className="mt-3 flex w-full max-w-xs shrink-0 flex-col gap-2">
                {result.choose.choices.map((c) => (
                  <button
                    key={c.id}
                    disabled={busy}
                    onClick={() => {
                      const { serial } = result.choose!;
                      setResult(null);
                      lastScanRef.current = { code: "", at: 0 }; // same code, on purpose
                      submitSerial(serial, undefined, c.id);
                    }}
                    className="press w-full rounded-xl bg-white px-4 py-3.5 text-left text-base font-bold text-slate-900 disabled:opacity-50"
                  >
                    {c.label}
                    {c.note && (
                      <span className="mt-0.5 block text-xs font-normal text-slate-500">{c.note}</span>
                    )}
                  </button>
                ))}
                <button
                  onClick={() => {
                    setResult(null);
                    setTrashMode(false);
                    setTrashReasonId("");
                  }}
                  className="press text-xs underline opacity-80"
                >
                  {dict.trash_off}
                </button>
              </div>
            )}

            {/* One option, because there is only one answer. Cancel puts the
                scanner back to ordinary scanning rather than leaving it armed. */}
            {result.markNew && (
              <div className="mt-3 flex w-full max-w-xs flex-col gap-2">
                <button
                  disabled={busy}
                  onClick={() => {
                    const { serial } = result.markNew!;
                    setResult(null);
                    setNewMode(false);
                    lastScanRef.current = { code: "", at: 0 }; // same code, on purpose
                    submitSerial(serial, undefined, undefined, {
                      markNew: true,
                      confirmMarkNew: true,
                    });
                  }}
                  className="press w-full rounded-xl bg-white px-4 py-3.5 text-base font-bold text-slate-900 disabled:opacity-50"
                >
                  🆕 {dict.mark_new_yes}
                </button>
                <button
                  onClick={() => {
                    setResult(null);
                    setNewMode(false);
                  }}
                  className="press text-xs underline opacity-80"
                >
                  {dict.new_off}
                </button>
              </div>
            )}

            {result.confirmNew && (
              <div className="mt-3 flex w-full max-w-xs flex-col items-center gap-2">
                <button
                  disabled={busy}
                  onClick={() => {
                    const { serial } = result.confirmNew!;
                    setResult(null);
                    lastScanRef.current = { code: "", at: 0 }; // same code, on purpose
                    submitSerial(serial, undefined, undefined, { confirmNew: true });
                  }}
                  className="press w-full rounded-xl bg-white px-5 py-3 text-base font-bold text-slate-900 disabled:opacity-50"
                >
                  ✓ {dict.confirm_new_yes}
                </button>
                <button onClick={() => setResult(null)} className="press text-xs underline opacity-70">
                  {dict.dismiss}
                </button>
              </div>
            )}
          </div>
          </div>
        )}
      </div>

      {/* Mark New in box — cleaners only, armed by a slide like trash. */}
      {canMarkNew && (
        <div
          className={`rounded-xl border p-3 ${
            newMode ? "border-sky-500 bg-sky-500/10" : "border-slate-800 bg-slate-900"
          }`}
        >
          {!newMode ? (
            <SlideToArm label={dict.new_slide} icon="🆕" tone="sky" onArm={() => setNewMode(true)} />
          ) : (
            <div className="flex items-center justify-between gap-3">
              <span className="text-base font-bold text-sky-300">🆕 {dict.new_ready}</span>
              <button
                onClick={() => setNewMode(false)}
                className="rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-200"
              >
                {dict.new_off}
              </button>
            </div>
          )}
        </div>
      )}

      {/* Trash mode — armed by holding, never by a stray tap. */}
      {canTrash && (
        <div
          className={`rounded-xl border p-3 ${
            trashMode ? "border-red-500 bg-red-500/10" : "border-slate-800 bg-slate-900"
          }`}
        >
          {!trashMode ? (
            <SlideToArm
              label={dict.trash_slide}
              onArm={() => setTrashMode(true)}
            />
          ) : (
            /* Armed, and that is all it needs. The reason is asked *after* the
               scan, because only then is the machine known — and only then can
               the list be the right one for it. Asking first meant asking blind:
               every option for every machine, chosen before anybody knew which
               machine it was. See HANDOFF §0c. */
            <>
              {/* One line. It used to carry a mode banner, an instruction and a
                  footnote — three sentences to say "scan it", on the screen
                  where space is scarcest. */}
              <div className="flex items-center justify-between gap-3">
                <span className="text-base font-bold text-red-300">{dict.trash_ready}</span>
                <button
                  onClick={() => {
                    setTrashMode(false);
                    setTrashReasonId("");
                  }}
                  className="rounded-lg bg-slate-800 px-3 py-2 text-xs font-semibold text-slate-200"
                >
                  {dict.trash_off}
                </button>
              </div>
            </>
          )}
        </div>
      )}

      {/*
        Typing the code by hand — the way out when a sticker is torn, smeared or
        peeling and the camera simply cannot read it. The serial is printed in
        plain text under every QR for exactly this.

        Hidden until asked for, so the normal screen is only the camera.
      */}
      {!showManual ? (
        <button
          onClick={() => {
            setShowManual(true);
            setTimeout(() => inputRef.current?.focus(), 50);
          }}
          className="press self-center text-sm text-slate-500 underline underline-offset-4"
        >
          {dict.cant_scan}
        </button>
      ) : (
        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">
              {dict.type_code_title}
            </span>
            <button
              onClick={() => {
                setShowManual(false);
                setManual("");
              }}
              className="press text-xs text-slate-500 underline"
            >
              {dict.hide}
            </button>
          </div>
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
              className="press rounded-xl bg-slate-700 px-4 py-3 text-sm font-semibold text-white disabled:opacity-50"
            >
              {dict.submit}
            </button>
          </form>
          <p className="text-xs text-slate-500">{dict.type_code_hint}</p>
        </div>
      )}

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

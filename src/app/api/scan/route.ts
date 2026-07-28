import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { processScan } from "@/lib/scan";
import { stationsOf, type Station } from "@/lib/types";

export async function POST(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  // One rule: your stations decide what you can move. Admins and partners never
  // hold one, so they can only look (they read position via /api/verify). A
  // manager holding a station scans exactly that station and nothing else — a
  // station-less account is caught below by NO_STATION, which explains itself.
  if (user.role === "admin" || user.role === "partner") {
    return NextResponse.json({ error: "Verify only — this account can't move machines." }, { status: 403 });
  }

  const body = await req.json().catch(() => null);
  if (!body?.serial || typeof body.serial !== "string") {
    return NextResponse.json({ error: "serial required" }, { status: 400 });
  }

  // A worker who covers more than one station says which one they are working
  // as. Only ever one they are actually assigned — the choice is checked here,
  // not trusted from the phone. (Only workers reach this point; admins and
  // managers were already turned away above.)
  const asked = body.stationOverride ? (String(body.stationOverride) as Station) : null;
  const allowed = stationsOf(user);
  const stationOverride = asked && allowed.includes(asked) ? asked : null;

  const result = await processScan(body.serial, user, {
    trashMode: Boolean(body.trashMode),
    trashReasonId: body.trashReasonId ? Number(body.trashReasonId) : null,
    stationOverride,
    markNew: Boolean(body.markNew),
    confirmNew: Boolean(body.confirmNew),
  });

  return NextResponse.json(result);
}

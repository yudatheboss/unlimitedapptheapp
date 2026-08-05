import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { processScan } from "@/lib/scan";
import { stationsOf, type Station } from "@/lib/types";

export async function POST(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  /* One rule, and now it really is one rule: **your stations decide what you can
     move.** Admin used to be a special case turned away here regardless of what
     it held, which meant the owner could not process a return on his own
     warehouse without borrowing a worker's login.

     Nothing was loosened to fix that. An account with no station still cannot
     move anything — `stationsOf` returns nothing, `stationOverride` stays null,
     and NO_STATION is raised downstream. An admin who holds no station therefore
     behaves exactly as before. To move machines an admin must be *given* the
     station deliberately, on the employee page, like anybody else.

     Partners are still never allowed to move a machine. */
  if (user.role === "partner") {
    return NextResponse.json({ error: "Verify only — this account can't move machines." }, { status: 403 });
  }

  const body = await req.json().catch(() => null);
  if (!body?.serial || typeof body.serial !== "string") {
    return NextResponse.json({ error: "serial required" }, { status: 400 });
  }

  // Whoever covers more than one station says which one they are working as.
  // Only ever one they are actually assigned: the choice is checked here against
  // the account, never trusted from the phone. This is the check that makes
  // letting admins through safe — a phone claiming "returns" gets nowhere unless
  // the account really holds Returns.
  const asked = body.stationOverride ? (String(body.stationOverride) as Station) : null;
  const allowed = stationsOf(user);
  const stationOverride = asked && allowed.includes(asked) ? asked : null;

  const result = await processScan(body.serial, user, {
    trashMode: Boolean(body.trashMode),
    trashReasonId: body.trashReasonId ? Number(body.trashReasonId) : null,
    stationOverride,
    markNew: Boolean(body.markNew),
    confirmMarkNew: Boolean(body.confirmMarkNew),
    confirmNew: Boolean(body.confirmNew),
  });

  return NextResponse.json(result);
}

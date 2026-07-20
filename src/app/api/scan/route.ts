import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { processScan } from "@/lib/scan";
import type { Station } from "@/lib/types";

export async function POST(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const body = await req.json().catch(() => null);
  if (!body?.serial || typeof body.serial !== "string") {
    return NextResponse.json({ error: "serial required" }, { status: 400 });
  }

  const result = await processScan(body.serial, user, {
    trashMode: Boolean(body.trashMode),
    trashReasonId: body.trashReasonId ? Number(body.trashReasonId) : null,
    stationOverride:
      user.role === "admin" && body.stationOverride
        ? (String(body.stationOverride) as Station)
        : null,
  });

  return NextResponse.json(result);
}

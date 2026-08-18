/* scope-ok: verify reads one serial and writes nothing. The cross-building
   refusal in processScan is what stops a scan reaching another warehouse; this
   only says what a sticker is. */
import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { db } from "@/lib/db";

/**
 * VERIFY ONLY — read-only lookup. Confirms a sticker scans and reports where
 * the machine currently sits. It writes NOTHING: no state change, and no row in
 * `scans`, so checking a thousand fresh stickers can't inflate anyone's numbers
 * or advance a single unit.
 */
export async function POST(req: NextRequest) {
  const user = await getCurrentUser();
  // Verify is the ONLY scanner action admins and managers get — read-only.
  if (!user || (user.role !== "admin" && user.role !== "manager")) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const body = await req.json().catch(() => null);
  const serial = String(body?.serial ?? "").trim().toUpperCase();
  if (!serial) return NextResponse.json({ error: "serial required" }, { status: 400 });

  const conn = await db();
  const unit = await conn.get<{
    serial: string;
    model_number: string;
    state: string;
    track: string;
    item_name: string | null;
    source_name: string | null;
    condition: string;
    created_at: string;
  }>(
    `SELECT u.serial, u.model_number, u.state, u.track, u.condition, u.created_at,
            c.item_name, src.name AS source_name
     FROM units u
     LEFT JOIN catalog c ON c.model_number = u.model_number
     LEFT JOIN sources src ON src.id = u.source_id
     WHERE u.serial = ?`,
    [serial]
  );

  if (!unit) {
    return NextResponse.json({
      found: false,
      serial,
      message: "Sticker scans, but this code is not in the system.",
    });
  }

  // Who touched it last — useful when a sticker turns up somewhere unexpected.
  const last = await conn.get<{ scanned_at: string; to_state: string | null; name: string }>(
    `SELECT s.scanned_at, s.to_state, e.name
     FROM scans s JOIN employees e ON e.id = s.employee_id
     -- work-ok: who touched this machine last — the note is part of that story
     WHERE s.serial = ? AND s.accepted = 1
     ORDER BY s.scanned_at DESC LIMIT 1`,
    [serial]
  );

  return NextResponse.json({
    found: true,
    serial: unit.serial,
    condition: unit.condition,
    itemName: unit.item_name ?? unit.model_number,
    modelNumber: unit.model_number,
    state: unit.state,
    track: unit.track,
    shipment: unit.source_name,
    lastScanBy: last?.name ?? null,
    lastScanAt: last?.scanned_at ?? null,
  });
}

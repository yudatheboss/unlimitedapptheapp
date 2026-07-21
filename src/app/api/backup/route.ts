import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";

export const dynamic = "force-dynamic";

/**
 * Full-database backup: dumps every table to one JSON file and stores it in
 * the private "backups" bucket in Supabase Storage.
 *
 * Runs automatically every night via Vercel Cron (see vercel.json), which
 * authenticates with `Authorization: Bearer ${CRON_SECRET}`. A logged-in
 * admin can also trigger it by opening /api/backup in the browser.
 */

/**
 * Every table that holds business truth.
 *
 * `sessions` and `password_resets` are deliberately absent: both are transient
 * and short-lived, and restoring them would restore stale logins. Everything
 * else must be here — a table added to the schema and forgotten here is data
 * that quietly stops being backed up.
 */
const TABLES = [
  "employees", "catalog", "catalog_prices", "sources", "units", "scans",
  "trash_reasons", "buyers", "bulk_moves", "expenses", "print_runs", "settings",
];

export async function GET(req: NextRequest) {
  const auth = req.headers.get("authorization");
  const cronOk = !!process.env.CRON_SECRET && auth === `Bearer ${process.env.CRON_SECRET}`;
  if (!cronOk) {
    const user = await getCurrentUser();
    if (user?.role !== "admin") {
      return NextResponse.json({ error: "unauthorized" }, { status: 401 });
    }
  }

  const conn = await db();
  const tables: Record<string, unknown[]> = {};
  let rowCount = 0;
  for (const t of TABLES) {
    tables[t] = await conn.all(`SELECT * FROM ${t}`);
    rowCount += tables[t].length;
  }
  const body = JSON.stringify({ takenAt: new Date().toISOString(), rowCount, tables });

  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!url || !key) {
    // No storage configured — return the dump as a downloadable file instead.
    return new NextResponse(body, {
      headers: {
        "Content-Type": "application/json",
        "Content-Disposition": `attachment; filename="backup-${Date.now()}.json"`,
      },
    });
  }

  const headers = { Authorization: `Bearer ${key}`, apikey: key };

  // Ensure the private bucket exists (409 = already there).
  await fetch(`${url}/storage/v1/bucket`, {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify({ id: "backups", name: "backups", public: false }),
  }).catch(() => {});

  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
  const filename = `backup-${stamp}.json`;
  const upload = await fetch(`${url}/storage/v1/object/backups/${filename}`, {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json" },
    body,
  });

  if (!upload.ok) {
    const detail = await upload.text();
    return NextResponse.json({ ok: false, error: detail }, { status: 500 });
  }
  return NextResponse.json({ ok: true, stored: filename, rows: rowCount, bytes: body.length });
}

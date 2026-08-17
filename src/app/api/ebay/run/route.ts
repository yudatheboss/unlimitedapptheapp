import { NextRequest, NextResponse } from "next/server";
import { runRelister } from "@/lib/relist";
import { getCurrentUser } from "@/lib/auth";
import { db, nowIso } from "@/lib/db";

/**
 * The relister's timer.
 *
 * **Dry run unless `EBAY_RELIST_ENABLED=true`.** This endpoint creates real
 * auctions on a live account and takes real machines out of stock; it stays a
 * rehearsal until somebody deliberately turns it on, exactly as the Goflow push
 * job was built read-only first. A dry run reports what it *would* do and writes
 * nothing to either system.
 *
 * Reachable two ways: Vercel Cron with the shared secret, or an admin in a
 * browser. Nobody else — a relist spends money and moves stock.
 */

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

/** Record what a run did, without inventing a table for it. */
async function stamp(key: string, payload: unknown) {
  try {
    const conn = await db();
    const value = JSON.stringify({ at: nowIso(), ...(payload as object) }).slice(0, 4000);
    const hit = await conn.run("UPDATE settings SET value = ? WHERE key = ?", [value, key]);
    if (!hit.changes) await conn.run("INSERT INTO settings (key, value) VALUES (?, ?)", [key, value]);
  } catch {
    /* Never let bookkeeping break the relist. A run that listed a machine and
       failed to write its own diary entry is still a successful run. */
  }
}

export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  const auth = req.headers.get("authorization");
  const fromCron = Boolean(secret) && auth === `Bearer ${secret}`;

  if (!fromCron) {
    const user = await getCurrentUser();
    if (!user || user.role !== "admin") {
      return NextResponse.json({ error: "admins only" }, { status: 403 });
    }
  }

  /* `EBAY_RELIST_ENABLED` is the only real switch. `?live=1` is a second step for
     a *human* opening this in a browser, so a stray link cannot start listing.

     **The cron does not pass `?live=1`, and must not have to.** Requiring it of
     the scheduler made the scheduled run — the only run that matters — a
     permanent rehearsal: it reported "would list" every ten minutes for four days
     and never listed a thing. Arriving with the shared secret IS the deliberate
     act; there is no stray link that carries it. */
  const enabled = process.env.EBAY_RELIST_ENABLED === "true";
  const asked = req.nextUrl.searchParams.get("live") === "1";
  const dryRun = !enabled || (!fromCron && !asked);

  try {
    /* A dry run ignores the clock on purpose: the point of looking is to see
       what tonight will do, and nobody is going to sit at the screen at 19:15 to
       find out. A live run never ignores it. */
    const results = await runRelister({ dryRun, ignoreClock: dryRun });
    const listed = results.filter((r) => r.action === "listed").length;
    const failed = results.filter((r) => r.action === "failed").length;

    /* Every run leaves a mark. This whole failure was invisible because the cron
       throws the response away: a relist could fail nightly and the only trace
       would be a machine that never went up. Two lines in `settings` — the last
       run, and the last run that actually did something — are enough to answer
       "is it alive?" and "when did it last work?" without a schema change. */
    await stamp("ebay_relist_last_run", { dryRun, listed, failed, results });
    if (listed > 0 || failed > 0) {
      await stamp("ebay_relist_last_action", { dryRun, listed, failed, results });
    }

    return NextResponse.json({
      mode: dryRun ? "dry run — nothing was written" : "live",
      enabled_in_env: enabled,
      listed,
      failed,
      results,
    });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "the relister failed to run" },
      { status: 500 }
    );
  }
}

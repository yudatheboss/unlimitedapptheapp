import { NextRequest, NextResponse } from "next/server";
import { runRelister } from "@/lib/relist";
import { getCurrentUser } from "@/lib/auth";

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

  /* `?live=1` is honoured only when the environment already allows writing, so a
     stray link cannot start listing on a machine that was never meant to. */
  const enabled = process.env.EBAY_RELIST_ENABLED === "true";
  const asked = req.nextUrl.searchParams.get("live") === "1";
  const dryRun = !(enabled && asked);

  try {
    /* A dry run ignores the clock on purpose: the point of looking is to see
       what tonight will do, and nobody is going to sit at the screen at 19:15 to
       find out. A live run never ignores it. */
    const results = await runRelister({ dryRun, ignoreClock: dryRun });
    const listed = results.filter((r) => r.action === "listed").length;
    const failed = results.filter((r) => r.action === "failed").length;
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

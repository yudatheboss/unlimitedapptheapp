import { NextRequest, NextResponse } from "next/server";
import { pollAuctions } from "@/lib/auction-poll";
import { reconcileAuctionOrders } from "@/lib/auction-orders";
import { getCurrentUser } from "@/lib/auth";

/**
 * The auction watcher's timer.
 *
 * Unlike the relister, this **writes by default**. It creates nothing and sells
 * nothing — it only records what eBay has already done: a bid that was placed, an
 * auction that ended, a machine that sold. Holding that back behind a switch
 * would mean the screen knowingly showing stale facts, which is worse than the
 * risk it avoids. `?dry=1` is there for looking without touching.
 *
 * Cron or an admin. Nobody else — it reads which machines are spoken for.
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

  const dryRun = req.nextUrl.searchParams.get("dry") === "1";

  try {
    const results = await pollAuctions({ dryRun });
    /* Straight after, because a machine that has just been marked sold is exactly
       the one whose order we want to find — and whose cancellation would free it
       again. Running them apart would leave a machine reserved for a sale that no
       longer exists until the next tick. */
    const orders = await reconcileAuctionOrders({ dryRun });
    return NextResponse.json({
      mode: dryRun ? "dry run — nothing was written" : "live",
      checked: results.length,
      linked: orders.filter((o) => o.action === "linked").length,
      released: orders.filter((o) => o.action === "released").length,
      orders,
      sold: results.filter((r) => r.action === "sold").length,
      unsold: results.filter((r) => r.action === "unsold").length,
      unreadable: results.filter((r) => r.action === "unreadable").length,
      results,
    });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "the poller failed to run" },
      { status: 500 }
    );
  }
}

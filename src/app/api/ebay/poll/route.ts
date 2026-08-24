import { NextRequest, NextResponse } from "next/server";
import { pollAuctions } from "@/lib/auction-poll";
import { reconcileAuctionOrders } from "@/lib/auction-orders";
import { attributeShippedAuctions } from "@/lib/auction-attribution";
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
    /* Last, because it can only act on auctions the step above has just marked
       shipped. Names the machine that actually went out, and says plainly when
       it cannot find one rather than picking something.

       **Never allowed to fail the run.** Attribution is a nicety: it tells us
       which serial went to which buyer, which matters when one comes back as a
       return. The count does not depend on it — the machine left when the packer
       scanned it, exactly as on any other channel. So if this throws, the poll
       still reports the bid, the sale and the release, and the failure is
       reported beside them rather than taking the whole thing down. One stale
       order number doing precisely that is what stopped thirteen machines being
       released for three days. */
    let attributed: Awaited<ReturnType<typeof attributeShippedAuctions>> = [];
    let attributionError: string | null = null;
    try {
      attributed = await attributeShippedAuctions({ dryRun });
    } catch (e) {
      attributionError = e instanceof Error ? e.message : "attribution failed";
    }
    return NextResponse.json({
      mode: dryRun ? "dry run — nothing was written" : "live",
      checked: results.length,
      linked: orders.filter((o) => o.action === "linked").length,
      released: orders.filter((o) => o.action === "released").length,
      orders,
      attributed: attributed.filter((a) => a.action === "attributed").length,
      unscanned: attributed.filter((a) => a.action === "no scan that day").length,
      attribution: attributed,
      attributionError,
      shipped: orders.filter((o) => o.action === "shipped").length,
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

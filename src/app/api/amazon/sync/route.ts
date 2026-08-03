import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { linkFulfilments } from "@/lib/order-linking";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * Pair shipped machines to the Amazon orders they were sold against.
 *
 * This used to do three things: link fulfilments, import a queue of pending
 * returns from Airbyte, and poll the SP-API for more. The returns half is gone.
 * Amazon's returns API told us a box was *coming*, which is not a fact the floor
 * can act on — the box either turns up or it does not, and when it does somebody
 * scans it in. Waiting on a notification about it was work that produced nothing.
 * Returns are now an ordinary intake batch.
 *
 * The refund **money** still comes from Amazon and is untouched:
 * `refundsByReason` and `returnLabelCosts` read Airbyte's copy of Amazon's
 * returns report directly, never the queue. Dropping the queue changed no figure
 * on the finance page.
 *
 * Runs on a schedule (Vercel Cron, authenticated with CRON_SECRET) and can be
 * triggered by an admin. It reads the `amazon` schema Airbyte fills, never the
 * SP-API, so it needs no Amazon credentials of ours. Purely additive: it only
 * inserts links for machines that have none, and never touches `units`.
 */
export async function GET(req: NextRequest) {
  const auth = req.headers.get("authorization");
  const cronOk = !!process.env.CRON_SECRET && auth === `Bearer ${process.env.CRON_SECRET}`;
  if (!cronOk) {
    const user = await getCurrentUser();
    if (user?.role !== "admin" && user?.role !== "manager") {
      return NextResponse.json({ error: "unauthorized" }, { status: 401 });
    }
  }

  try {
    const linking = await linkFulfilments();
    return NextResponse.json({ ok: true, linking });
  } catch (e) {
    // A failure here must never take a page down.
    return NextResponse.json(
      { ok: false, message: e instanceof Error ? e.message : "Linking failed." },
      { status: 200 }
    );
  }
}

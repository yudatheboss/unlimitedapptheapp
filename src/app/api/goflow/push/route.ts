import { NextResponse, type NextRequest } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { planAll } from "@/lib/goflow-sync";

export const dynamic = "force-dynamic";

/**
 * The scheduled push. Every 15 minutes, per building.
 *
 * It is wired and it runs; it sends nothing while the switches are off, which is
 * how it is meant to sit until the channel listing mappings have been reviewed
 * by hand. `planAll(true)` asks each building to send and each one refuses for a
 * stated reason — no token, no Goflow warehouse, switched off, or a swing too
 * big to trust. The reason comes back in the response and is what the status
 * page would show. A big swing is reported alongside, never a reason to stop.
 *
 * `absolute` adjustments are idempotent: a line matching what Goflow already
 * holds is ignored. That is what makes a timer safe here — a run that changes
 * nothing costs nothing and writes no document.
 */
export async function GET(req: NextRequest) {
  /* Every other scheduled route here checks this and this one did not, which
     left an open URL that could push stock to twenty channels. The scheduler
     arrives with the shared secret; a person has to be an admin. */
  const secret = process.env.CRON_SECRET;
  const fromCron = Boolean(secret) && req.headers.get("authorization") === `Bearer ${secret}`;
  if (!fromCron) {
    const user = await getCurrentUser();
    if (!user || user.role !== "admin") {
      return NextResponse.json({ error: "admins only" }, { status: 403 });
    }
  }

  const url = new URL(req.url);
  /* A cron cannot pass a body and discards the response, so a run stamp is
     written per building inside planAll. `?dry=1` is for looking without any
     chance of sending, whatever the switches say. */
  const dry = url.searchParams.get("dry") === "1";

  try {
    const plans = await planAll(!dry);
    return NextResponse.json({
      ok: true,
      dry,
      at: new Date().toISOString(),
      warehouses: plans.map((p) => ({
        code: p.code,
        connected: Boolean(p.goflowWarehouseId),
        enabled: p.enabled,
        skus: p.lines.length,
        onHand: p.lines.reduce((a, l) => a + l.onHand, 0),
        heldByEbay: p.lines.reduce((a, l) => a + l.held, 0),
        sent: p.blocked ? 0 : p.totalAvailable,
        unresolved: p.unresolved,
        blocked: p.blocked,
        notice: p.notice,
        lastRun: p.lastRun,
      })),
    });
  } catch (e) {
    return NextResponse.json({ ok: false, error: String(e) }, { status: 500 });
  }
}

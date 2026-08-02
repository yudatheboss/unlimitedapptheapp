import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { amazonConfigured } from "@/lib/amazon";
import { syncAmazonReturns } from "@/lib/returns-sync";
import { linkFulfilments } from "@/lib/order-linking";

export const dynamic = "force-dynamic";
/** The report can take a couple of minutes to build; don't get cut off mid-poll. */
export const maxDuration = 300;

/**
 * Pull Amazon returns into the queue.
 *
 * Runs on a schedule (Vercel Cron, authenticated with CRON_SECRET) and can also
 * be triggered by an admin from the Returns page. Read-only against Amazon: it
 * requests a report and reads it, and cannot change anything in the account.
 */
export async function GET(req: NextRequest) {
  const auth = req.headers.get("authorization");
  const cronOk = !!process.env.CRON_SECRET && auth === `Bearer ${process.env.CRON_SECRET}`;
  if (!cronOk) {
    const user = await getCurrentUser();
    // Managers run the returns desk, so they may refresh it; only admins and
    // managers, never a worker or a partner.
    if (user?.role !== "admin" && user?.role !== "manager") {
      return NextResponse.json({ error: "unauthorized" }, { status: 401 });
    }
  }

  // Linking runs first and always. It reads the `amazon` schema that Airbyte
  // fills, not the SP-API, so it works whether or not our own Amazon
  // credentials are configured. Purely additive: it only ever inserts links for
  // machines that have none, and never touches `units`.
  let linking: Awaited<ReturnType<typeof linkFulfilments>> | { error: string };
  try {
    linking = await linkFulfilments();
  } catch (e) {
    // A linking failure must not stop the returns pull, or take the page down.
    linking = { error: e instanceof Error ? e.message : "Linking failed." };
  }

  if (!amazonConfigured()) {
    return NextResponse.json(
      {
        ok: true,
        status: "NOT_CONNECTED",
        message: "Amazon SP-API is not connected; linked orders from the Airbyte data instead.",
        linking,
      },
      { status: 200 }
    );
  }

  try {
    const result = await syncAmazonReturns();
    return NextResponse.json({ ...result, linking });
  } catch (e) {
    // A failed pull must never take the page down — the queue keeps whatever it
    // already has and simply says the refresh failed.
    return NextResponse.json(
      { ok: false, status: "ERROR", message: e instanceof Error ? e.message : "Sync failed." },
      { status: 200 }
    );
  }
}

import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { accessToken, amazonConfigured } from "@/lib/amazon";

export const dynamic = "force-dynamic";

/**
 * "Is Amazon connected?" — exchanges the refresh token for an access token and
 * reports what happened, in words rather than a status code.
 *
 * Deliberately does not touch any business endpoint: it answers the credentials
 * question on its own, so a failure here is unambiguously an auth problem and
 * not a permissions or report problem.
 */
export async function GET() {
  await requireAdmin();

  if (!amazonConfigured()) {
    const missing = [
      !process.env.SPAPI_CLIENT_ID && "SPAPI_CLIENT_ID",
      !process.env.SPAPI_CLIENT_SECRET && "SPAPI_CLIENT_SECRET",
      !process.env.SPAPI_REFRESH_TOKEN && "SPAPI_REFRESH_TOKEN",
    ].filter(Boolean);
    return NextResponse.json({
      connected: false,
      message: `Not connected. Still needed: ${missing.join(", ")}.`,
    });
  }

  try {
    await accessToken();
    return NextResponse.json({
      connected: true,
      message: "Connected — Amazon accepted the credentials.",
    });
  } catch (e) {
    return NextResponse.json({
      connected: false,
      message: e instanceof Error ? e.message : "Could not reach Amazon.",
    });
  }
}

import { NextRequest, NextResponse } from "next/server";
import { createHash } from "crypto";

/**
 * eBay's marketplace account deletion/closure endpoint.
 *
 * eBay will not hand out production API access until this exists and passes
 * their validation, so it is a gate on the whole eBay auto-relister — not a
 * nicety. It is the one route in this app that is **deliberately public**: eBay
 * calls it with no credentials of ours, so there is no auth check here. It also
 * reads nothing and writes nothing, so there is nothing behind it to protect.
 *
 * Two different jobs on one URL:
 *
 *   GET  ?challenge_code=…   eBay proving we own this endpoint
 *   POST                     an actual account-deletion notification
 *
 * **The hash order is the thing everyone gets wrong.** It is
 * `challengeCode + verificationToken + endpoint`, in that order, SHA-256,
 * hex. Any other order returns a perfectly valid-looking hash that eBay
 * rejects, and the error it gives back says only "validation failed".
 *
 * **The endpoint string must match what is registered with eBay byte for byte** —
 * scheme, host, path, no trailing slash unless it was registered with one. It is
 * taken from `EBAY_NOTIFICATION_ENDPOINT` rather than rebuilt from the request,
 * because Vercel sits behind a proxy and the host/proto we would reconstruct is
 * not reliably the one eBay called.
 */

// Never cached: a cached challenge response is a wrong challenge response, and
// it would fail every validation after the first.
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const ENDPOINT =
  process.env.EBAY_NOTIFICATION_ENDPOINT ??
  "https://unlimitedapp.net/api/ebay/notifications";

export async function GET(req: NextRequest) {
  const challengeCode = req.nextUrl.searchParams.get("challenge_code");
  const token = process.env.EBAY_VERIFICATION_TOKEN;

  // No challenge code means a person or a health check, not eBay.
  if (!challengeCode) {
    return NextResponse.json(
      { ok: true, message: "eBay marketplace account deletion endpoint." },
      { status: 200 }
    );
  }

  /* A missing token is a deployment mistake, and it must be loud. Answering the
     challenge with a hash of "undefined" would produce a confident wrong answer
     that eBay rejects with no clue why. */
  if (!token) {
    console.error("[ebay] EBAY_VERIFICATION_TOKEN is not set — cannot answer the challenge");
    return NextResponse.json({ error: "endpoint not configured" }, { status: 500 });
  }

  const challengeResponse = createHash("sha256")
    .update(challengeCode)
    .update(token)
    .update(ENDPOINT)
    .digest("hex");

  return NextResponse.json({ challengeResponse }, { status: 200 });
}

export async function POST(req: NextRequest) {
  /* An account deletion. We hold no eBay user data — this system stores
     machines, their serials and our own staff, and an eBay buyer never appears
     in it — so there is nothing to erase and acknowledging is the honest and
     complete response.

     It is logged rather than dropped so that if eBay ever asks what we did with
     a given notification, there is an answer in the Vercel logs. Deliberately
     not written to the database: that would create a table of deleted users'
     identifiers, which is the opposite of what the notification is asking for. */
  let body: unknown = null;
  try {
    body = await req.json();
  } catch {
    // A malformed body is still a delivery; acknowledge it rather than making
    // eBay retry something that will never parse.
  }

  const username =
    (body as { notification?: { data?: { username?: string } } } | null)?.notification?.data
      ?.username ?? "unknown";
  console.log(`[ebay] account deletion notification received for ${username}; no data held`);

  // eBay wants a prompt 2xx. Anything else and it retries, then eventually
  // disables the keyset.
  return new NextResponse(null, { status: 204 });
}

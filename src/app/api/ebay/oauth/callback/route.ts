import { NextRequest, NextResponse } from "next/server";

/**
 * Where eBay sends the seller back after they consent.
 *
 * This exists because a RuName cannot be created without an accept URL that
 * really responds, and no RuName means no OAuth, which means no Inventory API,
 * which means no auction can ever be created. It is the first domino.
 *
 * It runs **once**, by hand, when a refresh token is needed — not on a timer and
 * not by the relister. eBay hands over a short-lived authorization code; this
 * trades it for the refresh token that everything afterwards is built on.
 *
 * **The refresh token is shown on screen and deliberately not stored.** Writing
 * it to the database would put a credential in a table that gets backed up to a
 * git repository twice a day. It belongs in Vercel's environment, pasted by a
 * person, exactly like every other secret here.
 */

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const TOKEN_URL = "https://api.ebay.com/identity/v1/oauth2/token";

function page(title: string, body: string, tone: "ok" | "bad" = "ok") {
  const edge = tone === "ok" ? "#0F5F52" : "#A8471C";
  return new NextResponse(
    `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
     <title>${title}</title>
     <body style="margin:0;background:#F4F6F5;color:#131816;font:16px/1.6 ui-sans-serif,-apple-system,'Segoe UI',sans-serif">
       <main style="max-width:760px;margin:0 auto;padding:56px 20px">
         <div style="border-left:3px solid ${edge};padding-left:18px">
           <h1 style="margin:0 0 12px;font-size:26px;letter-spacing:-.01em">${title}</h1>
           ${body}
         </div>
       </main>
     </body>`,
    { status: 200, headers: { "content-type": "text/html; charset=utf-8" } }
  );
}

export async function GET(req: NextRequest) {
  const code = req.nextUrl.searchParams.get("code");
  const error = req.nextUrl.searchParams.get("error");

  if (error) {
    return page(
      "eBay returned an error",
      `<p>eBay said: <code>${error}</code>. Nothing was saved. Start the consent link again.</p>`,
      "bad"
    );
  }
  if (!code) {
    return page(
      "eBay OAuth callback",
      `<p>This is the address eBay returns to after a seller consents. There is nothing
        to do here by hand — it only does something when eBay sends an authorization
        code with it.</p>`
    );
  }

  const id = process.env.EBAY_CLIENT_ID;
  const secret = process.env.EBAY_CLIENT_SECRET;
  const ruName = process.env.EBAY_RUNAME;
  if (!id || !secret || !ruName) {
    return page(
      "Not configured",
      `<p>One of <code>EBAY_CLIENT_ID</code>, <code>EBAY_CLIENT_SECRET</code> or
        <code>EBAY_RUNAME</code> is missing from the environment. The code eBay just
        sent expires in minutes, so set them and run the consent link again.</p>`,
      "bad"
    );
  }

  /* The redirect_uri sent here must be the **RuName**, not a URL. eBay is unusual
     in this and returns an opaque invalid_grant if a URL is sent instead. */
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Authorization: `Basic ${Buffer.from(`${id}:${secret}`).toString("base64")}`,
    },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: ruName,
    }),
  });

  const data = (await res.json()) as {
    refresh_token?: string;
    refresh_token_expires_in?: number;
    error_description?: string;
  };

  if (!res.ok || !data.refresh_token) {
    return page(
      "eBay would not exchange the code",
      `<p>${data.error_description ?? "No refresh token came back."}</p>
       <p>The usual cause is <code>EBAY_RUNAME</code> not matching the RuName the
       consent link was built with, or the code already being used — they are
       single-use and expire in minutes.</p>`,
      "bad"
    );
  }

  const days = Math.round((data.refresh_token_expires_in ?? 0) / 86400);
  return page(
    "Consent granted",
    `<p>Copy this into Vercel as <code>EBAY_REFRESH_TOKEN</code>, then redeploy.
      <strong>It is shown once and is not stored anywhere.</strong></p>
     <textarea readonly rows="4" onclick="this.select()" style="width:100%;font:13px ui-monospace,Menlo,monospace;padding:12px;border:1px solid #DBE0DD;border-radius:4px">${data.refresh_token}</textarea>
     <p style="color:#5C6663;font-size:14px">Valid for about ${days} days. Diarise the
      renewal — when it lapses the relister stops, quietly.</p>`
  );
}

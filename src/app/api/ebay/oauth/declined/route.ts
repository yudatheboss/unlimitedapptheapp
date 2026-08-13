import { NextResponse } from "next/server";

/**
 * Where eBay sends the seller if they decline consent.
 *
 * It exists because a RuName cannot be created without a decline URL that really
 * responds — eBay checks. Nothing happened, so it says so and stops.
 */

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  return new NextResponse(
    `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
     <title>Consent declined</title>
     <body style="margin:0;background:#F4F6F5;color:#131816;font:16px/1.6 ui-sans-serif,-apple-system,'Segoe UI',sans-serif">
       <main style="max-width:760px;margin:0 auto;padding:56px 20px">
         <div style="border-left:3px solid #A8471C;padding-left:18px">
           <h1 style="margin:0 0 12px;font-size:26px;letter-spacing:-.01em">Consent declined</h1>
           <p>Nothing was granted and nothing was changed. The relister cannot list
             on eBay without this, so run the consent link again when you are ready.</p>
         </div>
       </main>
     </body>`,
    { status: 200, headers: { "content-type": "text/html; charset=utf-8" } }
  );
}

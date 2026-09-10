import { NextRequest, NextResponse } from "next/server";
import { canSeeFinance, getCurrentUser } from "@/lib/auth";
import { getConsignmentFile } from "@/lib/consignment";
import { signedUrl } from "@/lib/storage";

export const dynamic = "force-dynamic";

/**
 * A filed document, served from our own origin.
 *
 * **It used to redirect to the storage bucket, and that is why the viewer went
 * blank.** Owner, 10 Sep 2026: *"when I choose the manifests, nothing actually,
 * I can't see anything. The viewer's a little fucked in that sense."*
 *
 * The file was never the problem. Every manifest fetches as a valid PDF, the
 * right content type, no framing headers. What broke was the shape of the
 * answer: a 307 to `supabase.co`, which makes the document cross-origin to the
 * page holding it, and Chrome will not run its PDF viewer inside an iframe that
 * lands on another origin. The request succeeded, the redirect was followed,
 * and the frame stayed white — a failure with no error anywhere to find.
 *
 * So the bytes come through here instead. The frame is now same-origin and
 * renders, and three other things fall out of it:
 *
 * - **The signed URL never reaches the browser.** It was in the address bar, in
 *   history, and in any referrer; anyone it was pasted to could read the
 *   document for five minutes without an account.
 * - **No expiry to trip over.** A tab left open past the five-minute window
 *   used to show nothing on the next scroll.
 * - **`Content-Disposition: inline`** is stated rather than inferred, so the
 *   browser shows the paper instead of offering to save it.
 *
 * The cost is that the file passes through the server. These are invoices and
 * manifests of a few hundred kilobytes, and the alternative is a viewer that
 * does not view.
 */
export async function GET(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user || !canSeeFinance(user)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const { id } = await ctx.params;
  const file = await getConsignmentFile(Number(id));
  if (!file) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }

  const url = await signedUrl(file.storage_path);
  if (!url) {
    return NextResponse.json({ error: "file storage is unavailable" }, { status: 503 });
  }

  const upstream = await fetch(url);
  if (!upstream.ok || !upstream.body) {
    return NextResponse.json({ error: "the document could not be read" }, { status: 502 });
  }

  /* **The filename has to survive being put in a header, and these do not
     survive it plainly.** A manifest here is called
     `2026-08-27 — Consignment Order #10.pdf`, and that em-dash is U+2014: a
     header value is a ByteString, so handing it over raw threw
     `Cannot convert argument to a ByteString because the character at index 29
     has a value of 8212`, and the document 500'd rather than opening.

     RFC 5987 is the answer and it is why `filename*` exists. The plain
     `filename` keeps an ASCII-only version for anything old, and `filename*`
     carries the real one percent-encoded as UTF-8. Quotes, backslashes and line
     breaks come out of the fallback because they would end the quoted string
     early. */
  const ascii = file.filename.replace(/["\\\r\n]/g, "_").replace(/[^\x20-\x7E]/g, "_");
  const utf8 = encodeURIComponent(file.filename);
  return new NextResponse(upstream.body, {
    status: 200,
    headers: {
      "Content-Type": upstream.headers.get("content-type") ?? "application/octet-stream",
      "Content-Disposition": `inline; filename="${ascii}"; filename*=UTF-8''${utf8}`,
      /* Private: it is one person's signed-in view of a document, and a shared
         cache holding it would serve it to the next person through. */
      "Cache-Control": "private, max-age=60",
      ...(upstream.headers.get("content-length")
        ? { "Content-Length": upstream.headers.get("content-length")! }
        : {}),
    },
  });
}

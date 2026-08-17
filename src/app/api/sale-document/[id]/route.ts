import { NextResponse } from "next/server";
import { canSeeFinance, requireView } from "@/lib/auth";
import { generateDocument, storedDocument } from "@/lib/sale-document";
import { signedUrl } from "@/lib/storage";

/** A readable sentence, not a stack trace — this opens in the client's browser tab. */
function text(message: string, status: number) {
  return new NextResponse(message, {
    status,
    headers: { "content-type": "text/plain; charset=utf-8" },
  });
}

/**
 * The document for a client sale — the **stored** one.
 *
 * An invoice is set in stone when it is generated. This serves what was written
 * at the time, never a fresh render, so a later correction to a client's address
 * cannot rewrite paperwork somebody already holds.
 *
 * A sale made before documents existed has none. Rather than 404 at somebody who
 * clicked a link, the first request generates and stores one — after which that
 * copy is the document, and only an explicit regenerate replaces it.
 */
export const runtime = "nodejs";
/* Building a PDF and uploading it is slower than a page render, and the first
   click on an old sale does both. The default budget is generous for a query
   and tight for this. */
export const maxDuration = 60;

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const me = await requireView();
  if (!canSeeFinance(me)) return new NextResponse("Not permitted", { status: 403 });

  const { id } = await params;
  const anchor = Number(id);
  if (!Number.isFinite(anchor)) return new NextResponse("No such sale", { status: 404 });

  /* Every failure below used to surface as the framework's error page, which
     tells whoever clicked nothing at all — the consignment agreement "went to an
     error page" and there was no way to find out why without a database. Each
     one now says what happened in a sentence. */
  try {
    let doc = await storedDocument(anchor);
    if (!doc) {
      const made = await generateDocument(anchor, me.id);
      if ("error" in made) return text(`This document could not be made: ${made.error}`, 400);
      doc = await storedDocument(anchor);
    }
    if (!doc) return text("There is no sale with that number.", 404);

    /* Served from the private bucket by a link that expires. The bucket is
       private so that a URL which leaks stops being useful; handing out a
       permanent one would give that away. */
    const url = await signedUrl(doc.storage_path, 300);
    if (!url) {
      return text(
        "The document exists but file storage did not answer, so it cannot be handed over right now. Try again in a moment.",
        503
      );
    }
    return NextResponse.redirect(url);
  } catch (e) {
    return text(
      `The document could not be produced: ${e instanceof Error ? e.message : "unknown error"}`,
      500
    );
  }
}

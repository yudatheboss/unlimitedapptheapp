import { NextResponse } from "next/server";
import { canSeeFinance, requireView } from "@/lib/auth";
import { generateDocument, storedDocument } from "@/lib/sale-document";
import { signedUrl } from "@/lib/storage";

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
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const me = await requireView();
  if (!canSeeFinance(me)) return new NextResponse("Not permitted", { status: 403 });

  const { id } = await params;
  const anchor = Number(id);
  if (!Number.isFinite(anchor)) return new NextResponse("No such sale", { status: 404 });

  let doc = await storedDocument(anchor);
  if (!doc) {
    const made = await generateDocument(anchor, me.id);
    if ("error" in made) return new NextResponse(made.error, { status: 400 });
    doc = await storedDocument(anchor);
  }
  if (!doc) return new NextResponse("No such sale", { status: 404 });

  /* Served from the private bucket by a link that expires. The bucket is private
     so that a URL which leaks stops being useful; handing out a permanent one
     would give that away. */
  const url = await signedUrl(doc.storage_path, 300);
  if (!url) return new NextResponse("Storage is not configured.", { status: 500 });
  return NextResponse.redirect(url);
}

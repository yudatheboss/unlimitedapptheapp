import { NextResponse } from "next/server";
import { canSeeFinance, getCurrentUser } from "@/lib/auth";
import { consignmentSeller } from "@/lib/consignment";
import { exportSide, isExportSide } from "@/lib/consignment-export";
import { etToday } from "@/lib/format";
import { currentView, currentWarehouse } from "@/lib/warehouse";

/**
 * Every document on one side of the consignment book, as a zip.
 *
 * **The building comes from the signed-in user, never from the request.** A
 * scope in the query string would let anybody who can reach this route ask for
 * the other warehouse's paperwork by editing a number. It is read the same way
 * every page reads it, so the download matches the tab that offered it.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/* Downloading thirty-odd documents and packing them is slower than a page
   render and nowhere near the default budget. */
export const maxDuration = 120;

function text(message: string, status: number) {
  return new NextResponse(message, {
    status,
    headers: { "content-type": "text/plain; charset=utf-8" },
  });
}

export async function GET(_req: Request, ctx: { params: Promise<{ side: string }> }) {
  const user = await getCurrentUser();
  /* These are money documents, so it is the finance guard, the same one the
     consignment tab itself passes. */
  if (!user || !canSeeFinance(user)) return text("Not permitted.", 403);

  const { side } = await ctx.params;
  if (!isExportSide(side)) return text("There is nothing to export by that name.", 404);

  try {
    const here = await currentWarehouse(user);
    const view = await currentView(user);
    const scope = view.all ? 0 : here.id;
    const seller = await consignmentSeller();
    if (!seller) return text("There is no consignment book to export yet.", 404);

    const out = await exportSide(side, scope, seller.id, etToday());
    /* **An empty archive has two causes and they are not the same problem.**
       Nothing filed is a fact about the book; nothing fetched is file storage
       being unreachable, which on the local sandbox is every time. Returning
       "no documents" for the second sent somebody looking in the wrong place. */
    if (out.added === 0 && out.missing > 0) {
      return text(
        `File storage did not hand over any of the ${out.missing} documents on this side. ` +
        "They are still filed. Try again in a moment.",
        503
      );
    }
    if (out.added === 0) {
      return text("There are no documents filed on this side yet.", 404);
    }

    return new NextResponse(new Uint8Array(out.zip), {
      headers: {
        "content-type": "application/zip",
        /* attachment, so the browser saves it rather than trying to show it. */
        "content-disposition": `attachment; filename="${out.filename}"`,
        "content-length": String(out.zip.length),
        /* Said in a header rather than swallowed: a file the bucket would not
           hand over is one the archive does not contain, and somebody counting
           documents afterwards deserves to know. */
        "x-documents": String(out.added),
        "x-missing": String(out.missing),
        "cache-control": "private, no-store",
      },
    });
  } catch (e) {
    return text(
      `The export could not be built: ${e instanceof Error ? e.message : "unknown error"}`,
      500
    );
  }
}

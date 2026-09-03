import { NextResponse } from "next/server";
import { canSeeFinance, getCurrentUser } from "@/lib/auth";
import { buildReceiptPdf } from "@/lib/pdf";
import { etToday } from "@/lib/format";
import { receiptFor, receiptNumber } from "@/lib/receipt";

/**
 * The receipt for one payment, as a PDF.
 *
 * **Rendered on the way out, not fetched from storage.** Every fact on it lives
 * on the payment's own row, so there is nothing to generate-and-keep and nothing
 * that can fall out of step with the record. See `src/lib/receipt.ts` for why
 * this differs from the client invoice, which is stored precisely because it
 * quotes things that change.
 *
 * It is served inline so a click opens it in the tab rather than dropping a file
 * in Downloads. Saving it and sending it on is then the browser's own Save
 * button, which is a thing everybody already knows how to do.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** A readable sentence, not a stack trace. This opens in somebody's browser. */
function text(message: string, status: number) {
  return new NextResponse(message, {
    status,
    headers: { "content-type": "text/plain; charset=utf-8" },
  });
}

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  /* The same guard the consignment tab itself passes. A receipt states an
     amount of money, so it is finance, not general admin. */
  if (!user || !canSeeFinance(user)) return text("Not permitted.", 403);

  const { id } = await ctx.params;
  const wireId = Number(id);
  if (!Number.isFinite(wireId)) return text("There is no payment with that number.", 404);

  try {
    /* The person asking is the person the receipt names as having issued it,
       and the day they ask is its issue date. Both are facts about this copy,
       not about the payment, which is why neither is stored. */
    const r = await receiptFor(
      wireId,
      { name: user.name, title: user.title ?? null },
      etToday()
    );
    /* **A refusal is a sentence, not a 500.** The one that matters says the
       payment has no deposit account, and it names the fix, because whoever
       clicked is the person who can make it. */
    if (!r.ok) return text(r.reason, 409);

    const pdf = await buildReceiptPdf(r.receipt);
    return new NextResponse(new Uint8Array(pdf), {
      headers: {
        "content-type": "application/pdf",
        "content-disposition": `inline; filename="${receiptNumber(wireId)}.pdf"`,
        /* Derived from a row that can be corrected, so it is never cached. */
        "cache-control": "private, no-store",
      },
    });
  } catch (e) {
    return text(
      `The receipt could not be produced: ${e instanceof Error ? e.message : "unknown error"}`,
      500
    );
  }
}

import { NextRequest, NextResponse } from "next/server";
import { canSeeFinance, getCurrentUser } from "@/lib/auth";
import { getInvoice } from "@/lib/invoices";
import { signedUrl } from "@/lib/storage";

export const dynamic = "force-dynamic";

/**
 * Hand back a short-lived link to one invoice.
 *
 * The bucket is private, so this is the only way in — and the check happens
 * here, on every request, rather than being baked into a URL that keeps working
 * once it has been shared. Anyone who may see money may read the invoices behind
 * it; a manager may not, which is the same rule the Finance page already
 * follows.
 */
export async function GET(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user || !canSeeFinance(user)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const { id } = await ctx.params;
  const invoice = await getInvoice(Number(id));
  if (!invoice) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }

  const url = await signedUrl(invoice.storagePath);
  if (!url) {
    return NextResponse.json({ error: "file storage is unavailable" }, { status: 503 });
  }
  return NextResponse.redirect(url);
}

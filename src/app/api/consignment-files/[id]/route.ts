import { NextRequest, NextResponse } from "next/server";
import { canSeeFinance, getCurrentUser } from "@/lib/auth";
import { getConsignmentFile } from "@/lib/consignment";
import { signedUrl } from "@/lib/storage";

export const dynamic = "force-dynamic";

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
  return NextResponse.redirect(url);
}

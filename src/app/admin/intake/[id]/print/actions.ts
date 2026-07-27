"use server";

import { getCurrentUser } from "@/lib/auth";
import { logPrintRun } from "@/lib/prints";

/**
 * Record a paper sticker run. Called by the Print button — the browser's print
 * dialog is the only signal we get, so it is logged when the dialog is opened.
 * A run that was cancelled at the dialog is still worth knowing about: it
 * explains a gap in the roll.
 */
export async function logSheetPrintAction(input: {
  sourceId: number;
  modelNumber: string | null;
  since: string | null;
  all: boolean;
  page: number | null;
  serials: string[];
}) {
  const user = await getCurrentUser();
  if (!user || (user.role !== "admin" && user.role !== "partner" && user.role !== "manager")) return;
  await logPrintRun({
    sourceId: input.sourceId,
    modelNumber: input.modelNumber,
    format: "sheet",
    since: input.since,
    all: input.all,
    page: input.page,
    serials: input.serials,
    printedBy: user.id,
  });
}

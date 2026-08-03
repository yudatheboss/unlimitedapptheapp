import { redirect } from "next/navigation";

/**
 * Finance is one page again.
 *
 * This was the "what Amazon actually paid" page, built while the old
 * estimate-based Finance page still existed. They have been merged: Amazon's
 * ledger and our own costs now sit in one place, because two pages meant two
 * answers to the same question. Kept as a redirect so old links still work.
 */
export default async function AmazonFinanceRedirect({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const sp = await searchParams;
  const qs = new URLSearchParams(
    Object.entries(sp).filter(([, v]) => v != null) as [string, string][]
  ).toString();
  redirect(`/admin/finance${qs ? `?${qs}` : ""}`);
}

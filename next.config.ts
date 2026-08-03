import type { NextConfig } from "next";

/**
 * The warehouse is in Florida and the books are kept on East Coast time.
 * Vercel runs in UTC, which made "today" start at 8pm the previous evening.
 * Setting this before anything else means every Date the server builds — the
 * dashboard's day, the hours worked, the day a sale is filed under — is the
 * day the warehouse actually had.
 */
process.env.TZ = process.env.TZ || "America/New_York";

const nextConfig: NextConfig = {
  serverExternalPackages: ["better-sqlite3"],
  experimental: {
    serverActions: {
      /* Invoices go up through a server action, and those are capped at **1MB**
         by default — while every upload form on this app says 25MB. So a single
         scanned invoice, let alone two, was rejected before any of our code ran:
         no error message, no failed-save redirect, just a crashed page. That is
         what "it crashes when I click save" was.
         30mb, not 25: the limit counts the raw HTTP body, so multipart
         boundaries and field metadata ride on top of the files themselves. The
         headroom is that overhead plus room for several pages at once. */
      bodySizeLimit: "30mb",
    },
  },
};

export default nextConfig;

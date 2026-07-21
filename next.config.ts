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
};

export default nextConfig;

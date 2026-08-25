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
  /* **pdfkit must not be bundled.** It loads the metrics for the standard PDF
     fonts (Helvetica and friends) at runtime with `fs.readFileSync` off its own
     `__dirname`. Bundled by Next, that `__dirname` is rewritten and resolves to
     a path that does not exist, so every invoice died with
     `ENOENT ... /ROOT/node_modules/pdfkit/js/data/Helvetica.afm` — the same
     failure under `next start` as on the server, which is how it was mistaken
     for a local quirk. Left external, it is a plain `require` and finds its own
     files. `better-sqlite3` is here for the same class of reason: a native
     binding cannot be bundled at all. */
  serverExternalPackages: ["better-sqlite3", "pdfkit"],
  /* And make sure the font metrics actually ship. Marking the package external
     stops it being rewritten; this is what guarantees the `.afm` files are
     traced into the deployment, because nothing in the source `import`s them by
     path for the tracer to follow. Roughly 200KB, on every route, which is
     cheaper than an invoice that cannot be printed. */
  outputFileTracingIncludes: {
    "/*": ["./node_modules/pdfkit/js/data/**/*"],
  },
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

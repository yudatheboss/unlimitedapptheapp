import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* This app sits inside another repository that has its own lockfile. Pin
     the root so Next does not treat the parent as the workspace. */
  turbopack: { root: import.meta.dirname },
  outputFileTracingRoot: import.meta.dirname,
  /* A native binding cannot be bundled. */
  serverExternalPackages: ["better-sqlite3"],
};

export default nextConfig;

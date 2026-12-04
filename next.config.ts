import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // Required by @opennextjs/cloudflare, and what the Docker/Render image used.
  output: "standalone",
  // NOTE: `better-sqlite3` is deliberately NOT listed in serverExternalPackages.
  // The Node driver requires it through `createRequire` with a variable
  // specifier, so no bundler can resolve or trace it; listing it here made Next
  // copy the native addon into the traced standalone output, which then broke
  // the Cloudflare Worker build.
  // The SQLite schema is read at runtime by lib/db.ts; make sure the serverless
  // bundle ships the .sql files, not just the compiled code.
  outputFileTracingIncludes: {
    "/**": ["./db/*.sql"],
  },
  // `better-sqlite3` is a native addon used only by the Node driver in
  // lib/database/sqlite.ts. Cloudflare Workers use D1, so the module must never
  // be traced into the Worker bundle (it cannot load in workerd, and the
  // bundler cannot copy its binary).
  outputFileTracingExcludes: {
    "/**": ["node_modules/better-sqlite3/**"],
  },
  experimental: {
    serverActions: { bodySizeLimit: "30mb" },
  },
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
        ],
      },
    ];
  },
  async redirects() {
    return [
      {
        source: "/:path*",
        has: [{ type: "host", value: "www.oknotes.in" }],
        destination: "https://oknotes.in/:path*",
        permanent: true,
      },
    ];
  },
};

export default nextConfig;

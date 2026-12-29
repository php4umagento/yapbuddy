import type { NextConfig } from "next";

/** Server-side rewrites (Next → Core); not exposed to the browser. */
const CORE_HTTP = process.env.CORE_HTTP_URL || "http://localhost:8081";

const nextConfig: NextConfig = {
  output: "standalone",
  htmlLimitedBots: /.*/,
  transpilePackages: ["@yapbuddy/i18n", "@yapbuddy/protocol", "three"],
  async rewrites() {
    return [
      // Same-origin Better Auth cookies via web → Core
      { source: "/api/auth/:path*", destination: `${CORE_HTTP}/api/auth/:path*` },
    ];
  },
};

export default nextConfig;

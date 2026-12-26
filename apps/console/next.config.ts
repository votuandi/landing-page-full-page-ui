import type { NextConfig } from "next";

const config: NextConfig = {
  output: "standalone",
  transpilePackages: ["@solar/auth", "@solar/cms-ui", "@solar/db", "@solar/platform", "@solar/core", "@solar/ui", "@solar/themes", "@solar/tokens", "@solar/env"],
  serverExternalPackages: ["@prisma/client", "@prisma/adapter-pg", "pg", "ioredis"],
  poweredByHeader: false,
  agentRules: false,
  // Auth query strings contain bearer tokens, including in development.
  logging: { incomingRequests: { ignore: [/./] } },
  async headers() {
    return [{ source: "/:path*", headers: [
      { key: "Cache-Control", value: "private, no-store" },
      { key: "X-Robots-Tag", value: "noindex" },
      { key: "X-Frame-Options", value: "DENY" },
      // Keep form POST Origin intact without forwarding bearer-token paths as Referer.
      { key: "Referrer-Policy", value: "strict-origin" },
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
      ...(process.env.NODE_ENV === "production" ? [{ key: "Strict-Transport-Security", value: "max-age=31536000" }] : []),
    ] }];
  },
};
export default config;

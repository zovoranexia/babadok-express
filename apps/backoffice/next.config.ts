import type { NextConfig } from "next";

const config: NextConfig = {
  transpilePackages: ["@babadok/shared"],
  poweredByHeader: false,
  // Staff pages must never be cached by shared proxies or the browser's back/forward cache.
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "Cache-Control", value: "no-store" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "same-origin" },
        ],
      },
    ];
  },
};

export default config;

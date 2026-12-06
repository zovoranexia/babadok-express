import type { NextConfig } from "next";

const config: NextConfig = {
  transpilePackages: ["@babadok/shared"],
  poweredByHeader: false,
  images: { formats: ["image/avif", "image/webp"] },
  // the root layout sits under a dynamic [locale] segment, so unmatched URLs need their own 404 page (app/global-not-found.tsx)
  experimental: { globalNotFound: true },
};

export default config;

import type { NextConfig } from "next";

const config: NextConfig = {
  transpilePackages: ["@babadok/shared"],
  poweredByHeader: false,
  images: { formats: ["image/avif", "image/webp"] },
};

export default config;

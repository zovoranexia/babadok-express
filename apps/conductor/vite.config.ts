import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { VitePWA } from "vite-plugin-pwa";

/**
 * Offline-first PWA. `injectManifest` = we write our own service worker (src/sw.ts) so it can also run Background Sync
 * and flush the IndexedDB outbox; Workbox precaches the built app shell and injects the file list into it.
 */
export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      strategies: "injectManifest",
      srcDir: "src",
      filename: "sw.ts",
      registerType: "prompt", // never swap the app under a conductor mid-scan: ask, then reload
      injectRegister: false,
      injectManifest: { globPatterns: ["**/*.{js,css,html,svg,png,ico,webmanifest}"], maximumFileSizeToCacheInBytes: 3_000_000 },
      manifest: {
        name: "Babadok Express — Conductor",
        short_name: "Babadok",
        description: "Boarding, border tracking and live position for Babadok Express crews. Works offline.",
        lang: "en",
        start_url: "/",
        scope: "/",
        display: "standalone",
        orientation: "portrait",
        background_color: "#160c0c",
        theme_color: "#b3121c",
        categories: ["travel", "business"],
        icons: [
          { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
          { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
          { src: "/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
      },
      devOptions: { enabled: false },
    }),
  ],
  server: { port: 5273, strictPort: true },
  preview: { port: 4273, strictPort: true },
  build: { sourcemap: true, target: "es2022" },
});

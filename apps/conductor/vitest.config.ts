import { defineConfig } from "vitest/config";

// Kept apart from vite.config.ts: the unit tests need no plugins (and vitest bundles its own vite types).
export default defineConfig({ test: { environment: "node", include: ["src/**/*.test.ts"] } });

/// <reference lib="webworker" />
import { cleanupOutdatedCaches, createHandlerBoundToURL, precacheAndRoute } from "workbox-precaching";
import { NavigationRoute, registerRoute } from "workbox-routing";
import { flushOutbox } from "./lib/sync-core";

/**
 * Service worker.
 *  1. Precache the whole app shell (injected by vite-plugin-pwa) → the app opens with no network at all.
 *  2. Serve index.html for every navigation (single-page app).
 *  3. Background Sync: when connectivity returns — even if the conductor has closed the app — flush the IndexedDB outbox.
 *
 * API calls are deliberately NOT cached here: trip data lives in IndexedDB under the app's control (versioned, merged with
 * pending events), and a stale cached API response would be worse than none.
 */
declare const self: ServiceWorkerGlobalScope & { __WB_MANIFEST: Array<{ url: string; revision: string | null }> };

interface SyncEventLike extends ExtendableEvent {
  tag: string;
  lastChance?: boolean;
}

cleanupOutdatedCaches();
precacheAndRoute(self.__WB_MANIFEST);
registerRoute(new NavigationRoute(createHandlerBoundToURL("/index.html")));

self.addEventListener("message", (e) => {
  if ((e.data as { type?: string } | null)?.type === "SKIP_WAITING") void self.skipWaiting();
});

self.addEventListener("sync", (e) => {
  const ev = e as SyncEventLike;
  if (ev.tag !== "bb-flush") return;
  // If the flush ends "offline" the browser retries this tag later with back-off; any other outcome ends the job.
  ev.waitUntil(
    flushOutbox().then((r) => {
      if (r.status === "offline" || r.status === "error") throw new Error(`flush ${r.status}`);
    }),
  );
});

self.addEventListener("activate", (e) => {
  e.waitUntil(self.clients.claim());
});

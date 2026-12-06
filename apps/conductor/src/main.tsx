import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { registerSW } from "virtual:pwa-register";
import { App } from "./App";
import { AppProvider } from "./app/context";
import "./index.css";

// New versions are never forced on a conductor mid-trip: the update waits behind a banner until they tap Reload.
const updateSW = registerSW({
  onNeedRefresh() {
    window.dispatchEvent(new CustomEvent("bb:update", { detail: () => void updateSW(true) }));
  },
  onRegisteredSW(_url, reg) {
    // look for a new version whenever the app has signal, once an hour
    if (reg) setInterval(() => navigator.onLine && void reg.update().catch(() => undefined), 3_600_000);
  },
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <AppProvider ready>
      <App />
    </AppProvider>
  </StrictMode>,
);

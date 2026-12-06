import { useEffect, useState } from "react";
import { useApp } from "./app/context";
import { stopTracking } from "./lib/tracking-session";
import type { TripSummary } from "./lib/types";
import { Console } from "./ui/console";
import { Header } from "./ui/header";
import { Login } from "./ui/login";
import { Trips } from "./ui/trips";

export function App() {
  const { session, authExpired, logout, t } = useApp();
  const [trip, setTrip] = useState<TripSummary | null>(null);
  const [update, setUpdate] = useState<(() => void) | null>(null);

  useEffect(() => {
    const h = (e: Event) => setUpdate(() => (e as CustomEvent<() => void>).detail);
    window.addEventListener("bb:update", h);
    return () => window.removeEventListener("bb:update", h);
  }, []);

  if (!session) {
    return (
      <>
        <Header />
        <Login />
      </>
    );
  }

  return (
    <>
      <Header onSignOut={() => void logout().then((ok) => ok && (setTrip(null), void stopTracking()))} />
      {update ? (
        <p role="status" className="flex items-center justify-between gap-2 bg-flame-100 px-3 py-2 text-sm font-bold text-flame-700">
          {t("conductor.updateReady")}
          <button onClick={update} className="rounded-lg bg-flame-500 px-3 py-1 text-ink-950">{t("conductor.reload")}</button>
        </p>
      ) : null}
      {authExpired ? <Login expired /> : null}
      {trip ? <Console trip={trip} onBack={() => setTrip(null)} /> : <Trips onOpen={setTrip} />}
    </>
  );
}

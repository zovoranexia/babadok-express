import { useEffect, useState } from "react";
import { useApp } from "../app/context";
import { api } from "../lib/api";
import type { TrackerState } from "../lib/geo";
import { startTracking, stopTracking, subscribeTracking, trackingState } from "../lib/tracking-session";
import type { Eta } from "../lib/types";
import { cn, fmtDuration, localClock } from "../lib/util";
import type { ConsoleData } from "./console";

export function Tracking({ data }: { data: ConsoleData }) {
  const { t, online, bump } = useApp();
  const { trip } = data.manifest;
  const [state, setState] = useState<TrackerState>(trackingState());
  const [eta, setEta] = useState<Eta | null>(null);

  // the tracker outlives this tab; we only mirror its state (and nudge the pending counter when a fix is queued)
  useEffect(() => subscribeTracking((s) => { setState(s); bump(); }), [bump]);

  // live ETA from the server's view of the bus (needs a connection; the last answer is kept while offline)
  useEffect(() => {
    if (!online) return;
    const run = () => api.eta(trip.id).then(setEta).catch(() => undefined);
    void run();
    const id = setInterval(run, 60_000);
    return () => clearInterval(id);
  }, [online, trip.id, state.lastQueuedAt]);

  const err = state.error === "denied" || state.error === "unsupported" ? t("conductor.noLocation") : null;

  return (
    <div className="space-y-4 p-3">
      <h2 className="text-lg font-extrabold uppercase text-ink-950">{t("conductor.trackingTitle")}</h2>

      <div className={cn("rounded-2xl p-4 ring-1", state.running ? "bg-emerald-50 ring-emerald-200" : "bg-white ring-ink-900/10")}>
        <p className="text-sm font-bold">{state.running ? t("conductor.trackingOn") : t("conductor.trackingOff")}</p>
        {state.lastFixAt ? <p className="mt-1 text-xs font-semibold tabular-nums text-ink-500">{t("conductor.lastFix", { time: localClock(state.lastFixAt) })}{state.accuracyM != null ? ` · ±${state.accuracyM} m` : ""}{state.speedKmh != null ? ` · ${state.speedKmh} km/h` : ""}</p> : null}
        {err ? <p role="alert" className="mt-2 rounded-lg bg-crimson-50 p-2 text-sm font-bold text-crimson-700">{err}</p> : null}
        {state.running ? <p className="mt-2 text-xs font-semibold text-gold-700">{t("conductor.keepOpen")}</p> : null}
        <button onClick={() => void (state.running ? stopTracking() : startTracking(trip))} className={cn("mt-3 h-14 w-full rounded-xl text-base font-extrabold uppercase", state.running ? "bg-white text-crimson-700 ring-2 ring-crimson-600" : "bg-gold-500 text-ink-950")}>
          {state.running ? t("conductor.stopTracking") : t("conductor.startTracking")}
        </button>
      </div>

      {eta?.available ? (
        <div className="rounded-2xl bg-ink-950 p-4 text-cream-50">
          <p className="text-xs font-bold uppercase tracking-wider text-gold-400">{t("conductor.eta")}</p>
          <p className="text-4xl font-black tabular-nums">{eta.etaAt ? localClock(eta.etaAt) : "—"}</p>
          <p className="text-sm font-semibold text-cream-100/80">{eta.remainingMinutes != null ? t("conductor.etaMinutes", { time: fmtDuration(eta.remainingMinutes) }) : ""}{eta.nextStop ? ` · ${t("conductor.nextStop", { stop: eta.nextStop })}` : ""}</p>
          {eta.delayMinutes != null ? <p className={cn("mt-1 text-sm font-extrabold", eta.delayMinutes > 10 ? "text-orange-300" : "text-emerald-300")}>{Math.abs(eta.delayMinutes) <= 10 ? t("conductor.onTime") : eta.delayMinutes > 0 ? t("conductor.late", { minutes: eta.delayMinutes }) : t("conductor.early", { minutes: -eta.delayMinutes })}</p> : null}
          <div className="mt-3 h-2 overflow-hidden rounded-full bg-white/15"><div className="h-full bg-gold-500" style={{ width: `${eta.progressPct ?? 0}%` }} /></div>
        </div>
      ) : null}
    </div>
  );
}

import { busStageIndex, reconcile } from "@babadok/shared";
import { useEffect, useState } from "react";
import { useApp } from "../app/context";
import { api } from "../lib/api";
import type { Eta } from "../lib/types";
import { cn, fmtDuration, localClock } from "../lib/util";
import { stateOf, type PassengerState } from "../lib/view";
import type { ConsoleData } from "./console";

/**
 * The conductor's one-screen overview: who is on board, where the bus is in the border sequence, and when it arrives.
 * Everything here is derived from what the other tabs already know (snapshot + this phone's pending events), so it works offline;
 * only the arrival estimate needs a connection, and the last answer is kept while offline.
 */
export function Summary({ data, onOpen }: { data: ConsoleData; onOpen: (tab: "journey" | "status") => void }) {
  const { t, online } = useApp();
  const { trip } = data.manifest;
  const view = data.view;
  const [eta, setEta] = useState<Eta | null>(null);

  useEffect(() => {
    if (!online) return;
    const run = () => api.eta(trip.id).then(setEta).catch(() => undefined);
    void run();
    const id = setInterval(run, 60_000);
    return () => clearInterval(id);
  }, [online, trip.id]);

  // an estimate built from a position older than half an hour says nothing about where the bus is now
  const etaFresh = !!eta?.available && (eta.positionAgeSeconds == null || eta.positionAgeSeconds < 1800);

  const total = view.length;
  const count = (s: PassengerState) => view.filter((p) => stateOf(p) === s).length;
  const boarded = count("BOARDED");
  const pct = total ? Math.round((boarded / total) * 100) : 0;
  const passportsPending = view.filter((p) => p.passport !== "VERIFIED" && stateOf(p) !== "NO_SHOW").length;

  const stages = trip.stages;
  const busStage = busStageIndex(view);
  const unaccounted = busStage >= 0 ? reconcile(view, busStage).unaccounted.length : 0;
  const stageName = (i: number) => t(`conductor.stage.${stages[i]}` as never);
  const next = busStage + 1 < stages.length ? busStage + 1 : null;

  const tiles: Array<{ label: string; value: number; tone: string }> = [
    { label: t("conductor.stBoarded"), value: boarded, tone: "text-emerald-600" },
    { label: t("conductor.stNotBoarded"), value: count("NOT_BOARDED"), tone: "text-ink-700" },
    { label: t("conductor.stHeld"), value: count("HELD"), tone: "text-orange-600" },
    { label: t("conductor.stNoShow"), value: count("NO_SHOW"), tone: "text-danger-600" },
  ];

  return (
    <div className="space-y-4 p-3">
      <h2 className="text-lg font-extrabold uppercase text-ink-950">{t("conductor.summaryTitle")}</h2>

      {/* who is on board */}
      <section className="overflow-hidden rounded-2xl bg-gradient-to-br from-brand-700 to-brand-950 p-4 text-white shadow-md">
        <div className="flex items-center gap-4">
          <div className="relative h-24 w-24 shrink-0" role="img" aria-label={t("conductor.boardedCount", { boarded, total })}>
            <svg viewBox="0 0 100 100" className="h-full w-full -rotate-90">
              <circle cx="50" cy="50" r="42" fill="none" stroke="rgb(255 255 255 / 0.15)" strokeWidth="9" />
              <circle cx="50" cy="50" r="42" fill="none" stroke="#ff944b" strokeWidth="9" strokeLinecap="round" pathLength={100} strokeDasharray={`${pct} 100`} className="transition-[stroke-dasharray] duration-700" />
            </svg>
            <div className="absolute inset-0 flex flex-col items-center justify-center">
              <span className="text-2xl font-black tabular-nums leading-none">{boarded}</span>
              <span className="text-[11px] font-bold tabular-nums text-brand-100/80">/ {total}</span>
            </div>
          </div>
          <div className="min-w-0">
            <p className="truncate text-xs font-bold uppercase tracking-wider text-flame-300">{trip.from.city} → {trip.to.city}</p>
            <p className="mt-1 text-sm font-bold text-brand-100">{t("conductor.boardedCount", { boarded, total })}</p>
            <p className="mt-1 text-3xl font-black tabular-nums leading-none">{pct}%</p>
          </div>
        </div>
        <ul className="mt-4 grid grid-cols-4 gap-2">
          {tiles.map((x) => (
            <li key={x.label} className="rounded-xl bg-white px-1.5 py-2 text-center">
              <p className={cn("text-xl font-black tabular-nums leading-none", x.tone)}>{x.value}</p>
              <p className="mt-1 text-[10px] font-bold uppercase leading-tight text-ink-500">{x.label}</p>
            </li>
          ))}
        </ul>
        {passportsPending > 0 ? (
          <p role="status" className="mt-3 rounded-lg bg-orange-400/20 px-3 py-2 text-xs font-bold text-orange-200 ring-1 ring-orange-300/40">
            {t("conductor.passportPending")}: {passportsPending}
          </p>
        ) : null}
      </section>

      {/* the border sequence */}
      <section className="rounded-2xl bg-white p-4 ring-1 ring-ink-900/10">
        <h3 className="text-sm font-extrabold uppercase text-ink-950">{t("conductor.tabJourney")}</h3>
        <ol className="mt-3 flex items-center" aria-hidden>
          {stages.map((s, i) => {
            const done = i <= busStage;
            const isNext = i === next;
            return (
              <li key={s} className="flex flex-1 items-center last:flex-none">
                <span className={cn("grid h-7 w-7 shrink-0 place-items-center rounded-full text-[11px] font-black", done ? "bg-emerald-600 text-white" : isNext ? "bg-flame-500 text-ink-950 ring-4 ring-flame-200" : "bg-ink-100 text-ink-500")}>{done ? "✓" : i + 1}</span>
                {i < stages.length - 1 ? <span className={cn("mx-1 h-1 flex-1 rounded-full", i < busStage ? "bg-emerald-500" : "bg-ink-100")} /> : null}
              </li>
            );
          })}
        </ol>
        <dl className="mt-3 space-y-1.5 text-sm">
          <div className="flex justify-between gap-3">
            <dt className="shrink-0 font-semibold text-ink-500">{t("conductor.sumLastStage")}</dt>
            <dd className="text-right font-bold">{busStage >= 0 ? stageName(busStage) : t("conductor.sumNoStage")}</dd>
          </div>
          {next != null ? (
            <div className="flex justify-between gap-3">
              <dt className="shrink-0 font-semibold text-ink-500">{t("conductor.sumNextStage")}</dt>
              <dd className="text-right font-bold text-flame-700">{stageName(next)}</dd>
            </div>
          ) : null}
        </dl>
        {unaccounted > 0 ? (
          <p role="alert" className="mt-3 rounded-lg bg-orange-100 p-2.5 text-sm font-bold text-orange-800">{t("conductor.unaccountedWarn", { count: unaccounted })}</p>
        ) : busStage >= 0 && count("HELD") === 0 ? (
          <p className="mt-3 rounded-lg bg-emerald-50 p-2.5 text-sm font-bold text-emerald-800">{t("conductor.allAccounted")}</p>
        ) : null}
        <button onClick={() => onOpen("journey")} className="mt-3 h-11 w-full rounded-xl bg-ink-100 text-sm font-extrabold uppercase text-ink-800">{t("conductor.sumOpenBorder")}</button>
      </section>

      {/* arrival estimate */}
      {etaFresh ? (
        <section className="rounded-2xl bg-ink-950 p-4 text-mist-50">
          <p className="text-xs font-bold uppercase tracking-wider text-flame-400">{t("conductor.eta")}</p>
          <p className="text-4xl font-black tabular-nums">{eta?.etaAt ? localClock(eta.etaAt) : "—"}</p>
          <p className="text-sm font-semibold text-mist-100/80">
            {eta.remainingMinutes != null ? t("conductor.etaMinutes", { time: fmtDuration(eta.remainingMinutes) }) : ""}
            {eta.nextStop ? ` · ${t("conductor.nextStop", { stop: eta.nextStop })}` : ""}
          </p>
          {eta.delayMinutes != null ? (
            <p className={cn("mt-1 text-sm font-extrabold", eta.delayMinutes > 10 ? "text-orange-300" : "text-emerald-300")}>
              {Math.abs(eta.delayMinutes) <= 10 ? t("conductor.onTime") : eta.delayMinutes > 0 ? t("conductor.late", { minutes: eta.delayMinutes }) : t("conductor.early", { minutes: -eta.delayMinutes })}
            </p>
          ) : null}
          <div className="mt-3 h-2 overflow-hidden rounded-full bg-white/15"><div className="h-full bg-flame-500" style={{ width: `${eta.progressPct ?? 0}%` }} /></div>
        </section>
      ) : (
        <section className="rounded-2xl bg-white p-4 ring-1 ring-ink-900/10">
          <p className="text-xs font-bold uppercase tracking-wider text-ink-500">{t("conductor.eta")}</p>
          <p className="mt-1 text-sm font-semibold text-ink-700">{t("conductor.sumTrackingHint")}</p>
          <button onClick={() => onOpen("status")} className="mt-3 h-11 w-full rounded-xl bg-flame-500 text-sm font-extrabold uppercase text-ink-950">{t("conductor.sumOpenTracking")}</button>
        </section>
      )}
    </div>
  );
}

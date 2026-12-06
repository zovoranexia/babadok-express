import { busStageIndex } from "@babadok/shared";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useApp } from "../app/context";
import { api } from "../lib/api";
import { outbox, snapshots } from "../lib/db";
import { resumeTracking } from "../lib/tracking-session";
import type { Manifest, StoredEvent, TripSummary } from "../lib/types";
import { cn } from "../lib/util";
import { buildView, stateOf, type ViewPassenger } from "../lib/view";
import { Journey } from "./journey";
import { Passengers } from "./passengers";
import { Scan } from "./scan";
import { Summary } from "./summary";
import { Tracking } from "./tracking";

type Tab = "summary" | "scan" | "passengers" | "journey" | "status";

export interface ConsoleData {
  manifest: Manifest;
  view: ViewPassenger[];
  pending: StoredEvent[];
  reload: () => Promise<void>;
}

export function Console({ trip, onBack }: { trip: TripSummary; onBack: () => void }) {
  const { t, online, tick, bump } = useApp();
  const [tab, setTab] = useState<Tab>("summary");
  const [manifest, setManifest] = useState<Manifest | null>(null);
  const [pending, setPending] = useState<StoredEvent[]>([]);

  const reload = useCallback(async () => {
    const snap = await snapshots.get(trip.id);
    if (snap) setManifest(snap);
    setPending(await outbox.forTrip(trip.id));
  }, [trip.id]);

  useEffect(() => void reload(), [reload, tick]);
  // after a page reload, carry on tracking if this trip was being tracked
  useEffect(() => void resumeTracking({ id: trip.id, busPlate: trip.busPlate }).catch(() => undefined), [trip.id, trip.busPlate]);
  useEffect(() => {
    const id = setInterval(() => void reload(), 1500);
    return () => clearInterval(id);
  }, [reload]);

  // while online and idle, quietly refresh the snapshot (someone else's boardings, passport approvals…)
  useEffect(() => {
    if (!online || pending.length > 0) return;
    const run = () => api.manifest(trip.id).then((m) => snapshots.save(m)).then(reload).catch(() => undefined);
    const id = setInterval(run, 60_000);
    return () => clearInterval(id);
  }, [online, pending.length, trip.id, reload]);

  const view = useMemo(() => (manifest ? buildView(manifest, pending) : []), [manifest, pending]);
  if (!manifest) return <p className="p-4 text-ink-500">{t("common.loading")}</p>;

  const boarded = view.filter((p) => stateOf(p) === "BOARDED").length;
  const stage = busStageIndex(view);
  const data: ConsoleData = { manifest, view, pending, reload: async () => { await reload(); bump(); } };

  const tabs: Array<[Tab, string]> = [["summary", t("conductor.tabSummary")], ["scan", t("conductor.tabScan")], ["passengers", t("conductor.tabPassengers")], ["journey", t("conductor.tabJourney")], ["status", t("conductor.tabStatus")]];

  return (
    <div className="flex min-h-[calc(100dvh-8rem)] flex-col">
      <div className="flex items-center gap-3 bg-white px-3 py-2.5 ring-1 ring-ink-900/5">
        <button onClick={onBack} aria-label={t("common.back")} className="grid h-10 w-10 place-items-center rounded-xl bg-ink-100 text-lg font-bold">‹</button>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-extrabold uppercase text-ink-950">{trip.from.city} → {trip.to.city} · {trip.busPlate}</p>
          <p className="text-xs font-bold tabular-nums text-ink-500">{t("conductor.boardedCount", { boarded, total: view.length })}{stage >= 0 ? ` · ${t(`conductor.stage.${trip.stages[stage]}` as never)}` : ""}</p>
        </div>
        <div className="h-2 w-16 overflow-hidden rounded-full bg-ink-100" aria-hidden><div className="h-full bg-emerald-500" style={{ width: `${view.length ? (boarded / view.length) * 100 : 0}%` }} /></div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {tab === "summary" ? <Summary data={data} onOpen={setTab} /> : null}
        {tab === "scan" ? <Scan data={data} /> : null}
        {tab === "passengers" ? <Passengers data={data} /> : null}
        {tab === "journey" ? <Journey data={data} /> : null}
        {tab === "status" ? <Tracking data={data} /> : null}
      </div>

      <nav aria-label="Trip" className="sticky bottom-0 grid grid-cols-5 border-t border-ink-900/10 bg-white pb-[env(safe-area-inset-bottom)]">
        {tabs.map(([k, label]) => (
          <button key={k} onClick={() => setTab(k)} aria-current={tab === k ? "page" : undefined} className={cn("h-14 px-0.5 text-[10.5px] font-extrabold uppercase", tab === k ? "border-t-4 border-brand-600 bg-brand-50 text-brand-700" : "border-t-4 border-transparent text-ink-500")}>
            {label}
          </button>
        ))}
      </nav>
    </div>
  );
}

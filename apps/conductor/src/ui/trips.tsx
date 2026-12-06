import { useCallback, useEffect, useState } from "react";
import { useApp } from "../app/context";
import { NetworkError, api } from "../lib/api";
import { outbox, snapshots, tripsStore } from "../lib/db";
import type { TripSummary } from "../lib/types";
import { clock, cn, fmtDuration } from "../lib/util";

interface Row {
  trip: TripSummary;
  savedAt?: string;
  pending: number;
}

export function Trips({ onOpen }: { onOpen: (t: TripSummary) => void }) {
  const { t, online, tick, bump } = useApp();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [stale, setStale] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    let trips: TripSummary[];
    try {
      trips = await api.trips();
      await tripsStore.replace(trips);
      setStale(false);
    } catch (e) {
      if (!(e instanceof NetworkError)) setError(t("common.error"));
      trips = await tripsStore.all(); // offline: show what this phone already knows
      setStale(true);
    }
    setRows(await Promise.all(trips.map(async (trip) => ({ trip, savedAt: (await snapshots.get(trip.id))?.savedAt, pending: (await outbox.forTrip(trip.id)).length }))));
  }, [t]);

  useEffect(() => void load(), [load, tick, online]);

  async function download(trip: TripSummary) {
    setBusy(trip.id);
    setError(null);
    try {
      await snapshots.save(await api.manifest(trip.id));
      await load();
    } catch {
      setError(t("common.error"));
    } finally {
      setBusy(null);
      bump();
    }
  }

  return (
    <main className="space-y-3 p-3">
      <div className="flex items-baseline justify-between">
        <h1 className="text-xl font-extrabold uppercase text-ink-950">{t("conductor.tripsTitle")}</h1>
        <button onClick={() => void load()} disabled={!online} className="rounded-lg bg-white px-3 py-1.5 text-xs font-bold ring-1 ring-ink-900/10 disabled:opacity-40">{t("conductor.refresh")}</button>
      </div>
      {error ? <p role="alert" className="rounded-lg bg-danger-50 p-3 text-sm font-semibold text-danger-700">{error}</p> : null}
      {rows === null ? <p className="text-ink-500">{t("common.loading")}</p> : null}
      {rows?.length === 0 ? <p className="rounded-xl bg-white p-6 text-center font-semibold text-ink-500 ring-1 ring-ink-900/5">{t("conductor.noTrips")}</p> : null}
      {stale && rows?.length ? <p className="text-xs font-semibold text-flame-700">{t("conductor.offline")}</p> : null}

      {rows?.map(({ trip, savedAt, pending }) => {
        const other = (z: "WITA" | "TLT") => (z === "WITA" ? "TLT" : "WITA");
        const ready = !!savedAt;
        return (
          <article key={trip.id} className="overflow-hidden rounded-2xl bg-white shadow-sm ring-1 ring-ink-900/5">
            <div className="flame-strip" aria-hidden />
            <div className="space-y-3 p-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-lg font-extrabold uppercase leading-tight text-ink-950">{trip.from.city} → {trip.to.city}</p>
                  <p className="text-sm font-semibold tabular-nums text-ink-700">
                    {clock(trip.departsAt, trip.from.zone)} {trip.from.zone} · {clock(trip.departsAt, other(trip.from.zone))} {other(trip.from.zone)}
                    <span className="text-ink-300"> → </span>
                    {clock(trip.arrivesAt, trip.to.zone)} {trip.to.zone}
                  </p>
                  <p className="text-xs font-medium text-ink-500">{trip.busPlate} · {trip.busClass.toLowerCase()} · {fmtDuration(Math.round((+new Date(trip.arrivesAt) - +new Date(trip.departsAt)) / 60000))}</p>
                </div>
                <span className={cn("shrink-0 rounded-full px-2.5 py-1 text-[11px] font-extrabold uppercase", ready ? "bg-emerald-100 text-emerald-800" : "bg-flame-100 text-flame-700")}>{ready ? t("conductor.readyOffline") : t("conductor.notDownloaded")}</span>
              </div>
              {pending > 0 ? <p className="text-xs font-bold text-brand-700">{t("conductor.pending", { count: pending })}</p> : null}
              {!ready ? <p className="text-xs font-medium text-ink-500">{t("conductor.downloadFirst")}</p> : null}
              <div className="flex gap-2">
                <button onClick={() => download(trip)} disabled={!online || busy === trip.id} className="h-12 flex-1 rounded-xl bg-white text-sm font-bold ring-2 ring-ink-900/15 disabled:opacity-40">
                  {busy === trip.id ? t("common.loading") : ready ? t("conductor.refresh") : t("conductor.download")}
                </button>
                <button onClick={() => onOpen(trip)} disabled={!ready} className="h-12 flex-1 rounded-xl bg-flame-500 text-sm font-extrabold uppercase text-ink-950 disabled:opacity-40">
                  {t("conductor.open")}
                </button>
              </div>
            </div>
          </article>
        );
      })}
    </main>
  );
}

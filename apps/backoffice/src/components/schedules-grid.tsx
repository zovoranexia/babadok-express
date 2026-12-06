"use client";

import { ArrowRight, Landmark, Loader2 } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useId, useState } from "react";
import { formatDateIn, formatDuration, formatTimeIn, localDateKey } from "@babadok/shared";
import { Badge, Card, Notice, PageTitle, inputCls } from "@/components/ui";
import { call, explain } from "@/lib/client";
import type { Bus, Crew, Role, TripRow } from "@/lib/types";
import { cn } from "@/lib/utils";

type Field = "busId" | "driverId" | "conductorId";

/**
 * Departures with the bus, driver and conductor assigned to each. The API refuses any assignment that would put a bus
 * or a person on two overlapping trips (or break turnaround / rest rules), and says exactly why.
 */
export function SchedulesGrid({ role }: { role: Role }) {
  const canEdit = role === "OPERATOR_ADMIN" || role === "SUPER_ADMIN";
  const [from, setFrom] = useState(() => localDateKey(new Date(), "WITA"));
  const [rows, setRows] = useState<TripRow[] | null>(null);
  const [fleet, setFleet] = useState<{ buses: Bus[]; crew: Crew[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState<string | null>(null);
  const [cellError, setCellError] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    try {
      const [t, f] = await Promise.all([call<TripRow[]>(`admin/trips?from=${from}&days=7`), call<{ buses: Bus[]; crew: Crew[] }>("admin/fleet")]);
      setRows(t);
      setFleet(f);
      setError(null);
    } catch (e) {
      setError(explain(e));
    }
  }, [from]);
  useEffect(() => { void load(); }, [load]);

  async function assign(tripId: string, field: Field, value: string) {
    const key = `${tripId}:${field}`;
    setSaving(key);
    setCellError(({ [key]: _drop, ...rest }) => rest);
    try {
      await call(`admin/trips/${tripId}/assignment`, { method: "PUT", json: { [field]: value || null } });
      await load();
    } catch (e) {
      setCellError((c) => ({ ...c, [key]: explain(e) })); // the select snaps back to the stored value on reload below
      await load();
    } finally {
      setSaving(null);
    }
  }

  const days = rows ? [...new Set(rows.map((r) => localDateKey(r.trip.departsAt, r.trip.from.zone)))] : [];

  return (
    <div>
      <PageTitle title="Schedules & crew" sub="Assign a bus, driver and conductor to every departure. Conflicts are blocked.">
        <div>
          <label htmlFor="from" className="mb-1 block text-xs font-bold uppercase tracking-wider text-ink-500">From date</label>
          <input id="from" type="date" value={from} onChange={(e) => e.target.value && setFrom(e.target.value)} className={cn(inputCls, "w-44")} />
        </div>
      </PageTitle>
      <p className="-mt-3 mb-5 text-sm font-medium text-ink-500">Need a different time, day or an extra departure? Change it in the <Link href="/timetable" className="font-bold text-brand-700 underline decoration-flame-400 underline-offset-4 hover:text-brand-600">Timetable</Link>.</p>
      {error ? <Notice tone="error">{error}</Notice> : null}
      {!rows || !fleet ? <p className="animate-pulse text-ink-500">Loading…</p> : null}

      {rows && fleet ? (
        <div className="space-y-8">
          {!canEdit ? <Notice tone="info">You can view assignments. Only Operations can change them.</Notice> : null}
          {days.map((day) => (
            <section key={day} aria-labelledby={`d-${day}`}>
              <h2 id={`d-${day}`} className="mb-3 font-display text-2xl font-extrabold text-ink-950">{formatDateIn(`${day}T04:00:00Z`, "WITA", "en-GB")}</h2>
              <div className="space-y-3">
                {rows.filter((r) => localDateKey(r.trip.departsAt, r.trip.from.zone) === day).map((r) => {
                  const t = r.trip;
                  const pct = Math.round(((r.occupancy.sold + r.occupancy.held) / r.occupancy.capacity) * 100);
                  return (
                    <Card key={t.id} className="p-4">
                      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1.6fr)]">
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                                                        {t.crossesBorder ? <Badge tone="amber"><Landmark className="h-3 w-3" aria-hidden />border</Badge> : null}
                            <span className="text-xs font-semibold text-ink-500">{t.operator.name}</span>
                          </div>
                          <p className="mt-2 font-display text-2xl font-extrabold leading-none">{t.from.city} <ArrowRight className="mx-1 inline h-4 w-4 text-flame-600" aria-hidden /> {t.to.city}</p>
                          <p className="mt-1 text-sm font-semibold tabular-nums text-ink-700">
                            {formatTimeIn(t.departsAt, t.from.zone)} {t.from.zone} · {formatTimeIn(t.departsAt, t.from.zone === "WITA" ? "TLT" : "WITA")} {t.from.zone === "WITA" ? "TLT" : "WITA"}
                            <span className="text-ink-300"> → </span>
                            {formatTimeIn(t.arrivesAt, t.to.zone)} {t.to.zone} <span className="text-ink-500">({formatDuration(t.durationMinutes)})</span>
                          </p>
                          <div className="mt-3 flex items-center gap-3" role="img" aria-label={`${r.occupancy.sold} sold, ${r.occupancy.held} held of ${r.occupancy.capacity}`}>
                            <div className="h-2.5 flex-1 overflow-hidden rounded-full bg-ink-100"><div className="flex h-full"><span className="bg-brand-600" style={{ width: `${(r.occupancy.sold / r.occupancy.capacity) * 100}%` }} /><span className="bg-flame-400" style={{ width: `${(r.occupancy.held / r.occupancy.capacity) * 100}%` }} /></div></div>
                            <span className="w-28 text-right text-xs font-bold tabular-nums text-ink-700">{r.occupancy.sold + r.occupancy.held}/{r.occupancy.capacity} · {pct}%</span>
                          </div>
                        </div>

                        <div className="grid gap-3 sm:grid-cols-3">
                          <Select label="Bus" disabled={!canEdit} saving={saving === `${t.id}:busId`} error={cellError[`${t.id}:busId`]} value={r.assignment.busIsDefault ? "" : r.assignment.bus?.id ?? ""} onChange={(v) => assign(t.id, "busId", v)}
                            first={`Default · ${r.assignment.bus?.plate ?? "—"}`}
                            options={fleet.buses.filter((b) => b.class === t.busClass).map((b) => ({ value: b.id, label: `${b.plate}${b.active ? "" : " (out of service)"}`, disabled: !b.active }))} />
                          <Select label="Driver · Sopir" disabled={!canEdit} saving={saving === `${t.id}:driverId`} error={cellError[`${t.id}:driverId`]} value={r.assignment.driver?.id ?? ""} onChange={(v) => assign(t.id, "driverId", v)} first="Unassigned"
                            options={fleet.crew.filter((c) => c.role === "DRIVER").map((c) => ({ value: c.id, label: c.name, disabled: !c.active }))} />
                          <Select label="Conductor · Kondektur" disabled={!canEdit} saving={saving === `${t.id}:conductorId`} error={cellError[`${t.id}:conductorId`]} value={r.assignment.conductor?.id ?? ""} onChange={(v) => assign(t.id, "conductorId", v)} first="Unassigned"
                            options={fleet.crew.filter((c) => c.role === "CONDUCTOR").map((c) => ({ value: c.id, label: c.name, disabled: !c.active }))} />
                        </div>
                      </div>
                      {!r.assignment.driver || !r.assignment.conductor ? <p className="mt-3 text-xs font-bold text-amber-700">⚠ Crew not fully assigned</p> : null}
                    </Card>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function Select({ label, value, first, options, onChange, disabled, saving, error }: { label: string; value: string; first: string; options: Array<{ value: string; label: string; disabled?: boolean }>; onChange: (v: string) => void; disabled?: boolean; saving?: boolean; error?: string }) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="mb-1 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-ink-500">{label}{saving ? <Loader2 className="h-3 w-3 animate-spin" aria-label="saving" /> : null}</label>
      <select id={id} value={value} disabled={disabled || saving} onChange={(e) => onChange(e.target.value)} aria-invalid={!!error} className={cn(inputCls, error && "border-danger-500")}>
        <option value="">{first}</option>
        {options.map((o) => <option key={o.value} value={o.value} disabled={o.disabled}>{o.label}</option>)}
      </select>
      {error ? <p role="alert" className="mt-1 text-xs font-semibold leading-snug text-danger-700">{error}</p> : null}
    </div>
  );
}

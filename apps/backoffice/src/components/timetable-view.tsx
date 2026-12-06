"use client";

import { ArrowRight, CalendarOff, Clock, Loader2, Pencil, Plus, Power, RotateCcw } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Badge, Button, Card, Notice, PageTitle, inputCls } from "@/components/ui";
import { call, explain } from "@/lib/client";
import type { Role, Timetable, TimetableDeparture } from "@/lib/types";
import { cn } from "@/lib/utils";

/**
 * Timetable: which departures run, at what time, on which days, with which coach — and the dates on which one is cancelled.
 * Every change is effective-dated: trips on earlier dates (and tickets already sold) keep their original time.
 */

const DAYS = [
  { bit: 1, label: "Mon" },
  { bit: 2, label: "Tue" },
  { bit: 3, label: "Wed" },
  { bit: 4, label: "Thu" },
  { bit: 5, label: "Fri" },
  { bit: 6, label: "Sat" },
  { bit: 0, label: "Sun" },
] as const;
const ALL = 127;

const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const fmtDay = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
const dirLabel = (d: "ID_TO_TL" | "TL_TO_ID") => (d === "ID_TO_TL" ? ["Kupang", "Dili"] : ["Dili", "Kupang"]);
const timeOfTrip = (id: string) => /-(\d{2})(\d{2})-[XE]$/.exec(id)?.slice(1, 3).join(":") ?? "";
const daysLabel = (mask: number) => (mask === ALL ? "Every day" : mask === 0b0111110 ? "Monday – Friday" : DAYS.filter((d) => mask & (1 << d.bit)).map((d) => d.label).join(", "));

function Direction({ d, className }: { d: "ID_TO_TL" | "TL_TO_ID"; className?: string }) {
  const [a, b] = dirLabel(d);
  return <span className={cn("inline-flex items-center gap-1.5", className)}>{a}<ArrowRight className="h-4 w-4 text-flame-500" aria-hidden />{b}</span>;
}

function WeekdayPicker({ value, onChange, disabled }: { value: number; onChange: (v: number) => void; disabled?: boolean }) {
  return (
    <div role="group" aria-label="Days of operation" className="flex flex-wrap gap-1.5">
      {DAYS.map(({ bit, label }) => {
        const on = (value & (1 << bit)) !== 0;
        return (
          <button key={bit} type="button" disabled={disabled} aria-pressed={on} onClick={() => onChange(on ? value & ~(1 << bit) : value | (1 << bit))} className={cn("h-9 min-w-12 rounded-lg px-2.5 text-xs font-extrabold transition", on ? "bg-brand-700 text-white shadow-sm" : "bg-mist-100 text-ink-500 hover:bg-mist-200", disabled && "opacity-60")}>
            {label}
          </button>
        );
      })}
    </div>
  );
}

function Field({ label, children, hint }: { label: string; children: React.ReactNode; hint?: string }) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-bold uppercase tracking-wider text-ink-500">{label}</span>
      {children}
      {hint ? <span className="mt-1 block text-xs font-medium text-ink-500">{hint}</span> : null}
    </label>
  );
}

type Run = (path: string, json: unknown, ok: string) => Promise<boolean>;

function DepartureCard({ d, tt, canEdit, run }: { d: TimetableDeparture; tt: Timetable; canEdit: boolean; run: Run }) {
  const [mode, setMode] = useState<"edit" | "skip" | "end" | null>(null);
  const [time, setTime] = useState(d.time);
  const [weekdays, setWeekdays] = useState(d.weekdays);
  const [busId, setBusId] = useState(d.busId ?? "");
  const [from, setFrom] = useState(d.state === "UPCOMING" && d.validFrom ? d.validFrom : addDays(tt.today, 1));
  const [skipDate, setSkipDate] = useState(addDays(tt.today, 1));
  const [reason, setReason] = useState("");
  const [lastDay, setLastDay] = useState(tt.today);
  const [busy, setBusy] = useState(false);

  const act = async (path: string, json: unknown, ok: string) => {
    setBusy(true);
    const done = await run(path, json, ok);
    setBusy(false);
    if (done) setMode(null);
  };
  const changed = time !== d.time || weekdays !== d.weekdays || (busId && busId !== d.busId);
  const [a] = dirLabel(d.direction);

  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-4 bg-gradient-to-r from-brand-800 to-brand-900 px-5 py-4 text-white">
        <div className="flex items-center gap-4">
          <span className="font-display text-4xl font-extrabold tabular-nums tracking-tight text-flame-300">{d.time}</span>
          <div>
            <p className="font-display text-lg font-extrabold"><Direction d={d.direction} /></p>
            <p className="text-xs font-medium text-brand-100">Leaves {a} at {d.time} local time</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone="gold">{d.plate}</Badge>
          {d.state === "UPCOMING" && d.validFrom ? <Badge tone="amber">Starts {fmtDay(d.validFrom)}</Badge> : d.validTo ? <Badge tone="amber">Ends {fmtDay(d.validTo)}</Badge> : <Badge tone="green">Running</Badge>}
        </div>
      </div>

      <div className="space-y-4 p-5">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm font-semibold text-ink-700">
          <span className="flex items-center gap-2"><Clock className="h-4 w-4 text-brand-600" aria-hidden />{daysLabel(d.weekdays)}</span>
          {d.validFrom && d.state !== "UPCOMING" ? <span className="text-ink-500">since {fmtDay(d.validFrom)}</span> : null}
        </div>

        {d.skips.length ? (
          <div>
            <p className="mb-2 text-xs font-bold uppercase tracking-wider text-ink-500">Cancelled dates</p>
            <ul className="flex flex-wrap gap-2">
              {d.skips.map((s) => (
                <li key={s.date} className="flex items-center gap-2 rounded-full bg-danger-50 py-1 pl-3 pr-1 text-sm font-bold text-danger-700">
                  <span>{fmtDay(s.date)}{s.reason ? <span className="font-medium"> · {s.reason}</span> : null}</span>
                  {canEdit ? (
                    <button type="button" aria-label={`Run the ${d.time} departure on ${fmtDay(s.date)} again`} title="Put this date back" onClick={() => void run(`admin/timetable/departures/${d.id}/unskip`, { date: s.date }, `${fmtDay(s.date)} is back on the timetable.`)} className="grid h-6 w-6 place-items-center rounded-full bg-white/70 text-danger-700 transition hover:bg-white">
                      <RotateCcw className="h-3.5 w-3.5" aria-hidden />
                    </button>
                  ) : null}
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        {canEdit && !mode ? (
          <div className="flex flex-wrap gap-2 border-t border-ink-100 pt-4">
            <Button variant="outline" size="sm" onClick={() => setMode("edit")}><Pencil className="h-4 w-4" aria-hidden />Edit time, days or coach</Button>
            <Button variant="outline" size="sm" onClick={() => setMode("skip")}><CalendarOff className="h-4 w-4" aria-hidden />Cancel a date</Button>
            <Button variant="ghost" size="sm" onClick={() => setMode("end")}><Power className="h-4 w-4" aria-hidden />End this departure</Button>
          </div>
        ) : null}

        {mode === "edit" ? (
          <form
            className="space-y-4 rounded-xl bg-mist-50 p-4 ring-1 ring-ink-900/5"
            onSubmit={(e) => {
              e.preventDefault();
              void act(`admin/timetable/departures/${d.id}`, { ...(time !== d.time ? { time } : {}), ...(weekdays !== d.weekdays ? { weekdays } : {}), ...(busId && busId !== d.busId ? { busId } : {}), effectiveFrom: from }, "Timetable updated.");
            }}
          >
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label="Departure time"><input type="time" required value={time} onChange={(e) => setTime(e.target.value)} className={cn(inputCls, "tabular-nums")} /></Field>
              <Field label="Coach">
                <select value={busId} onChange={(e) => setBusId(e.target.value)} className={inputCls}>
                  {tt.buses.map((x) => <option key={x.id} value={x.id}>{x.plate}</option>)}
                </select>
              </Field>
              <Field label="Applies from" hint={d.state === "UPCOMING" ? "This departure has not started yet." : "Earlier dates keep the old timetable."}>
                <input type="date" required min={tt.today} value={from} onChange={(e) => setFrom(e.target.value)} className={inputCls} />
              </Field>
            </div>
            <Field label="Days of operation"><WeekdayPicker value={weekdays} onChange={setWeekdays} /></Field>
            <div className="flex flex-wrap gap-2">
              <Button type="submit" disabled={busy || !changed}>{busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}Save timetable</Button>
              <Button type="button" variant="ghost" onClick={() => setMode(null)}>Cancel</Button>
            </div>
          </form>
        ) : null}

        {mode === "skip" ? (
          <form
            className="space-y-4 rounded-xl bg-mist-50 p-4 ring-1 ring-ink-900/5"
            onSubmit={(e) => {
              e.preventDefault();
              void act(`admin/timetable/departures/${d.id}/skip`, { date: skipDate, ...(reason.trim() ? { reason: reason.trim() } : {}) }, `The ${d.time} departure on ${fmtDay(skipDate)} is cancelled.`);
            }}
          >
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Date to cancel" hint="Dates with live bookings can't be cancelled here."><input type="date" required min={tt.today} value={skipDate} onChange={(e) => setSkipDate(e.target.value)} className={inputCls} /></Field>
              <Field label="Reason (optional)"><input type="text" maxLength={120} placeholder="Public holiday, maintenance…" value={reason} onChange={(e) => setReason(e.target.value)} className={inputCls} /></Field>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button type="submit" variant="crimson" disabled={busy}>{busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}Cancel this date</Button>
              <Button type="button" variant="ghost" onClick={() => setMode(null)}>Back</Button>
            </div>
          </form>
        ) : null}

        {mode === "end" ? (
          <form
            className="space-y-4 rounded-xl bg-danger-50/60 p-4 ring-1 ring-danger-600/10"
            onSubmit={(e) => {
              e.preventDefault();
              void act(`admin/timetable/departures/${d.id}/end`, { lastDay }, "That departure has been ended.");
            }}
          >
            <p className="text-sm font-semibold text-ink-700">The {d.time} departure stops running after the date below. Past trips and sold tickets are not affected.</p>
            <Field label="Last day it runs"><input type="date" required min={tt.today} value={lastDay} onChange={(e) => setLastDay(e.target.value)} className={cn(inputCls, "sm:max-w-56")} /></Field>
            <div className="flex flex-wrap gap-2">
              <Button type="submit" variant="crimson" disabled={busy}>{busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}End departure</Button>
              <Button type="button" variant="ghost" onClick={() => setMode(null)}>Back</Button>
            </div>
          </form>
        ) : null}
      </div>
    </Card>
  );
}

function AddDeparture({ tt, run }: { tt: Timetable; run: Run }) {
  const [open, setOpen] = useState(false);
  const [direction, setDirection] = useState<"ID_TO_TL" | "TL_TO_ID">("ID_TO_TL");
  const [time, setTime] = useState("13:00");
  const [weekdays, setWeekdays] = useState(ALL);
  const [busId, setBusId] = useState(tt.buses[0]?.id ?? "");
  const [from, setFrom] = useState(addDays(tt.today, 1));
  const [busy, setBusy] = useState(false);

  if (!open) return <Button variant="dark" onClick={() => setOpen(true)}><Plus className="h-4 w-4" aria-hidden />Add a departure</Button>;
  return (
    <Card className="p-5">
      <h2 className="font-display text-2xl font-extrabold">Add a departure</h2>
      <p className="text-sm text-ink-500">An extra daily or weekly service. The coach must be free for the whole trip plus 2 hours of turnaround.</p>
      <form
        className="mt-4 space-y-4"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          const ok = await run("admin/timetable/departures", { direction, time, weekdays, busId, effectiveFrom: from }, `New ${time} departure added.`);
          setBusy(false);
          if (ok) setOpen(false);
        }}
      >
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="Direction">
            <select value={direction} onChange={(e) => setDirection(e.target.value as typeof direction)} className={inputCls}>
              <option value="ID_TO_TL">Kupang → Dili</option>
              <option value="TL_TO_ID">Dili → Kupang</option>
            </select>
          </Field>
          <Field label="Departure time" hint="Local time where the trip starts."><input type="time" required value={time} onChange={(e) => setTime(e.target.value)} className={cn(inputCls, "tabular-nums")} /></Field>
          <Field label="Coach">
            <select value={busId} onChange={(e) => setBusId(e.target.value)} className={inputCls}>
              {tt.buses.map((x) => <option key={x.id} value={x.id}>{x.plate}</option>)}
            </select>
          </Field>
          <Field label="Starts on"><input type="date" required min={tt.today} value={from} onChange={(e) => setFrom(e.target.value)} className={inputCls} /></Field>
        </div>
        <Field label="Days of operation"><WeekdayPicker value={weekdays} onChange={setWeekdays} /></Field>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={busy || !busId}>{busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Plus className="h-4 w-4" aria-hidden />}Add departure</Button>
          <Button type="button" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
        </div>
      </form>
    </Card>
  );
}

export function TimetableView({ role }: { role: Role }) {
  const canEdit = role === "OPERATOR_ADMIN" || role === "SUPER_ADMIN";
  const [tt, setTt] = useState<Timetable | null>(null);
  const [msg, setMsg] = useState<{ tone: "ok" | "error"; text: string } | null>(null);

  const load = useCallback(() => call<Timetable>("admin/timetable").then(setTt).catch((e) => setMsg({ tone: "error", text: explain(e) })), []);
  useEffect(() => { void load(); }, [load]);

  const run: Run = async (path, json, ok) => {
    setMsg(null);
    try {
      setTt(await call<Timetable>(path, { method: "POST", json }));
      setMsg({ tone: "ok", text: ok });
      return true;
    } catch (e) {
      setMsg({ tone: "error", text: explain(e) });
      return false;
    }
  };

  if (!tt) return <div><PageTitle title="Timetable" />{msg ? <Notice tone="error">{msg.text}</Notice> : <p className="animate-pulse text-ink-500">Loading…</p>}</div>;

  const live = tt.templates.filter((t) => t.state !== "ENDED").sort((x, y) => x.direction.localeCompare(y.direction) || x.time.localeCompare(y.time));
  const ended = tt.templates.filter((t) => t.state === "ENDED");
  const byDate = new Map<string, Timetable["upcoming"]>();
  for (const t of tt.upcoming) byDate.set(t.date, [...(byDate.get(t.date) ?? []), t]);

  return (
    <div>
      <PageTitle title="Timetable" sub="When the coach leaves, on which days, and which dates are cancelled">
        {canEdit ? null : <Badge tone="gray">read-only for your role</Badge>}
      </PageTitle>
      <div className="mb-5 space-y-3">
        <Notice tone="info">Changes apply to future dates only. Trips already sold keep their original time, and a change that would remove a trip with live bookings is refused.</Notice>
        {msg ? <Notice tone={msg.tone}>{msg.text}</Notice> : null}
      </div>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
        <div className="space-y-6">
          {live.map((d) => <DepartureCard key={d.id} d={d} tt={tt} canEdit={canEdit} run={run} />)}
          {live.length === 0 ? <Card className="p-6 text-sm font-semibold text-ink-500">No departures are scheduled. Add one below.</Card> : null}
          {canEdit ? <AddDeparture tt={tt} run={run} /> : null}

          {ended.length ? (
            <details className="group rounded-2xl bg-white p-5 shadow-card ring-1 ring-ink-900/5">
              <summary className="cursor-pointer list-none font-display text-lg font-extrabold text-ink-700 marker:hidden">History · {ended.length} earlier timetable{ended.length === 1 ? "" : "s"}</summary>
              <ul className="mt-3 divide-y divide-ink-100 text-sm">
                {ended.map((d) => (
                  <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                    <span className="font-bold"><Direction d={d.direction} /> · <span className="tabular-nums">{d.time}</span></span>
                    <span className="font-medium text-ink-500">{daysLabel(d.weekdays)} · {d.validFrom ? fmtDay(d.validFrom) : "start"} – {d.validTo ? fmtDay(d.validTo) : ""} · {d.plate}</span>
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
        </div>

        <Card className="h-fit p-5">
          <h2 className="font-display text-2xl font-extrabold">Next 14 days</h2>
          <p className="text-sm text-ink-500">What customers can book, as the timetable stands now.</p>
          <ul className="mt-4 divide-y divide-ink-100">
            {[...byDate.entries()].map(([date, trips]) => (
              <li key={date} className="grid grid-cols-[5.5rem_1fr] items-start gap-3 py-2.5">
                <span className="text-sm font-extrabold text-ink-700">{fmtDay(date)}</span>
                <ul className="space-y-1">
                  {trips.map((t) => {
                    const [a, b] = dirLabel(t.direction);
                    return (
                      <li key={t.id} className="flex flex-wrap items-center gap-x-2 text-sm font-semibold">
                        <span className="font-display font-extrabold tabular-nums text-brand-700">{timeOfTrip(t.id)}</span>
                        <span className="text-ink-700">{a} → {b}</span>
                        <span className="text-xs font-bold text-ink-400">{t.plate}</span>
                      </li>
                    );
                  })}
                </ul>
              </li>
            ))}
          </ul>
          {byDate.size === 0 ? <p className="mt-4 text-sm font-semibold text-ink-500">No departures in the next two weeks.</p> : null}
        </Card>
      </div>
    </div>
  );
}

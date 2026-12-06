"use client";

import { Bus, Loader2, Pencil, Plus, Power, UserRound } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Badge, Button, Card, Notice, PageTitle, inputCls } from "@/components/ui";
import { call, explain } from "@/lib/client";
import type { Roster, RosterBus, RosterCrew } from "@/lib/types";
import { cn } from "@/lib/utils";

/**
 * Fleet & crew roster. Nothing is deleted — trips, manifests and the audit trail keep pointing at everyone who ever drove —
 * a coach or person is switched off instead, which is refused while they are still on a future trip.
 */

type Run = (path: string, json: unknown, ok: string) => Promise<boolean>;

function Field({ label, children, hint }: { label: string; children: React.ReactNode; hint?: string }) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-bold uppercase tracking-wider text-ink-500">{label}</span>
      {children}
      {hint ? <span className="mt-1 block text-xs font-medium text-ink-500">{hint}</span> : null}
    </label>
  );
}

function StatusBadge({ active }: { active: boolean }) {
  return active ? <Badge tone="green">Active</Badge> : <Badge tone="gray">Stopped</Badge>;
}

// ───────────────────────── crew ─────────────────────────

function CrewRow({ p, logins, run }: { p: RosterCrew; logins: Roster["logins"]; run: Run }) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(p.name);
  const [licence, setLicence] = useState(p.licenceNo ?? "");
  const [userId, setUserId] = useState(p.userId ?? "");
  const [busy, setBusy] = useState(false);

  const go = async (json: unknown, ok: string) => {
    setBusy(true);
    const done = await run(`admin/roster/crew/${p.id}`, json, ok);
    setBusy(false);
    return done;
  };

  return (
    <li className={cn("py-4", !p.active && "opacity-70")}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-brand-700 font-display text-sm font-extrabold text-white">{p.name.slice(0, 1)}</span>
          <div className="min-w-0">
            <p className="truncate font-display text-lg font-extrabold leading-tight">{p.name}</p>
            <p className="truncate text-xs font-semibold text-ink-500">
              {p.licenceNo ? `Licence ${p.licenceNo}` : "No licence number"}
              {p.loginEmail ? ` · app login ${p.loginEmail}` : ""}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {p.tripsAhead ? <Badge tone="gold">{p.tripsAhead} upcoming</Badge> : null}
          <StatusBadge active={p.active} />
          {!editing ? (
            <>
              <Button variant="outline" size="sm" onClick={() => setEditing(true)}><Pencil className="h-4 w-4" aria-hidden />Edit</Button>
              <Button variant="ghost" size="sm" disabled={busy} onClick={() => void go({ active: !p.active }, p.active ? `${p.name} is stopped and can't be chosen for new trips.` : `${p.name} is active again.`)}>
                {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Power className="h-4 w-4" aria-hidden />}
                {p.active ? "Stop" : "Reactivate"}
              </Button>
            </>
          ) : null}
        </div>
      </div>

      {editing ? (
        <form
          className="mt-4 space-y-4 rounded-xl bg-mist-50 p-4 ring-1 ring-ink-900/5"
          onSubmit={async (e) => {
            e.preventDefault();
            const done = await go({ name, licenceNo: licence.trim() || null, userId: userId || null }, "Saved.");
            if (done) setEditing(false);
          }}
        >
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Full name"><input required minLength={2} maxLength={80} value={name} onChange={(e) => setName(e.target.value)} className={inputCls} /></Field>
            <Field label="Licence number"><input maxLength={40} value={licence} onChange={(e) => setLicence(e.target.value)} className={inputCls} /></Field>
            <Field label="Conductor-app login" hint="Shows this person's trips in the Conductor app.">
              <select value={userId} onChange={(e) => setUserId(e.target.value)} className={inputCls}>
                <option value="">No login</option>
                {logins.map((l) => <option key={l.id} value={l.id}>{l.email}</option>)}
              </select>
            </Field>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={busy}>{busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}Save</Button>
            <Button type="button" variant="ghost" onClick={() => { setEditing(false); setName(p.name); setLicence(p.licenceNo ?? ""); setUserId(p.userId ?? ""); }}>Cancel</Button>
          </div>
        </form>
      ) : null}
    </li>
  );
}

function AddCrew({ role, run }: { role: "DRIVER" | "CONDUCTOR"; run: Run }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [licence, setLicence] = useState("");
  const [busy, setBusy] = useState(false);
  const noun = role === "DRIVER" ? "driver" : "conductor";

  if (!open) return <Button variant="dark" size="sm" onClick={() => setOpen(true)}><Plus className="h-4 w-4" aria-hidden />Add {noun}</Button>;
  return (
    <form
      className="space-y-4 rounded-xl bg-mist-50 p-4 ring-1 ring-ink-900/5"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        const ok = await run("admin/roster/crew", { name, role, ...(licence.trim() ? { licenceNo: licence.trim() } : {}) }, `${name.trim()} added.`);
        setBusy(false);
        if (ok) { setOpen(false); setName(""); setLicence(""); }
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Full name"><input required minLength={2} maxLength={80} autoFocus value={name} onChange={(e) => setName(e.target.value)} className={inputCls} /></Field>
        <Field label={role === "DRIVER" ? "Licence number" : "Licence number (optional)"}><input maxLength={40} value={licence} onChange={(e) => setLicence(e.target.value)} className={inputCls} /></Field>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={busy}>{busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Plus className="h-4 w-4" aria-hidden />}Add {noun}</Button>
        <Button type="button" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
      </div>
    </form>
  );
}

function CrewCard({ title, role, roster, run }: { title: string; role: "DRIVER" | "CONDUCTOR"; roster: Roster; run: Run }) {
  const people = roster.crew.filter((c) => c.role === role);
  return (
    <Card className="p-5">
      <h2 className="flex items-center gap-2 font-display text-2xl font-extrabold"><UserRound className="h-5 w-5 text-flame-600" aria-hidden />{title}<span className="text-base font-bold text-ink-400">{people.filter((p) => p.active).length}/{people.length}</span></h2>
      <ul className="mt-2 divide-y divide-ink-100">
        {people.map((p) => <CrewRow key={p.id} p={p} logins={roster.logins} run={run} />)}
      </ul>
      {people.length === 0 ? <p className="py-4 text-sm font-semibold text-ink-500">Nobody yet.</p> : null}
      <div className="mt-3"><AddCrew role={role} run={run} /></div>
    </Card>
  );
}

// ───────────────────────── coaches ─────────────────────────

function BusRow({ b, run }: { b: RosterBus; run: Run }) {
  const [editing, setEditing] = useState(false);
  const [plate, setPlate] = useState(b.plate);
  const [gps, setGps] = useState(b.gpsDeviceId ?? "");
  const [busy, setBusy] = useState(false);

  const go = async (json: unknown, ok: string) => {
    setBusy(true);
    const done = await run(`admin/roster/buses/${b.id}`, json, ok);
    setBusy(false);
    return done;
  };

  return (
    <li className={cn("py-4", !b.active && "opacity-70")}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-brand-800 text-flame-300"><Bus className="h-5 w-5" aria-hidden /></span>
          <div className="min-w-0">
            <p className="font-display text-lg font-extrabold leading-tight">{b.plate}</p>
            <p className="text-xs font-semibold text-ink-500">{b.capacity} seats{b.gpsDeviceId ? ` · ${b.gpsDeviceId}` : " · no GPS device"}</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {b.defaultFor ? <Badge tone="gold">default for {b.defaultFor} departure{b.defaultFor === 1 ? "" : "s"}</Badge> : null}
          {b.tripsAhead ? <Badge tone="gold">{b.tripsAhead} upcoming</Badge> : null}
          <StatusBadge active={b.active} />
          {!editing ? (
            <>
              <Button variant="outline" size="sm" onClick={() => setEditing(true)}><Pencil className="h-4 w-4" aria-hidden />Edit</Button>
              <Button variant="ghost" size="sm" disabled={busy} onClick={() => void go({ active: !b.active }, b.active ? `${b.plate} is out of service.` : `${b.plate} is back in service.`)}>
                {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Power className="h-4 w-4" aria-hidden />}
                {b.active ? "Take out of service" : "Put in service"}
              </Button>
            </>
          ) : null}
        </div>
      </div>
      {editing ? (
        <form
          className="mt-4 space-y-4 rounded-xl bg-mist-50 p-4 ring-1 ring-ink-900/5"
          onSubmit={async (e) => {
            e.preventDefault();
            const done = await go({ plate, gpsDeviceId: gps.trim() || null }, "Saved.");
            if (done) setEditing(false);
          }}
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Plate"><input required maxLength={12} value={plate} onChange={(e) => setPlate(e.target.value)} className={cn(inputCls, "uppercase")} /></Field>
            <Field label="GPS device ID" hint="Positions are matched to the bus by this ID."><input maxLength={40} value={gps} onChange={(e) => setGps(e.target.value)} className={inputCls} /></Field>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={busy}>{busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}Save</Button>
            <Button type="button" variant="ghost" onClick={() => { setEditing(false); setPlate(b.plate); setGps(b.gpsDeviceId ?? ""); }}>Cancel</Button>
          </div>
        </form>
      ) : null}
    </li>
  );
}

function AddBus({ run }: { run: Run }) {
  const [open, setOpen] = useState(false);
  const [plate, setPlate] = useState("");
  const [gps, setGps] = useState("");
  const [busy, setBusy] = useState(false);

  if (!open) return <Button variant="dark" size="sm" onClick={() => setOpen(true)}><Plus className="h-4 w-4" aria-hidden />Add coach</Button>;
  return (
    <form
      className="space-y-4 rounded-xl bg-mist-50 p-4 ring-1 ring-ink-900/5"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        const ok = await run("admin/roster/buses", { plate, ...(gps.trim() ? { gpsDeviceId: gps.trim() } : {}) }, `${plate.trim().toUpperCase()} added.`);
        setBusy(false);
        if (ok) { setOpen(false); setPlate(""); setGps(""); }
      }}
    >
      <p className="text-sm text-ink-500">New coaches are 33-seat Babadok coaches with the standard facilities, in service straight away.</p>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Plate"><input required maxLength={12} autoFocus placeholder="BDK-04" value={plate} onChange={(e) => setPlate(e.target.value)} className={cn(inputCls, "uppercase")} /></Field>
        <Field label="GPS device ID (optional)"><input maxLength={40} placeholder="GPS-BDK04" value={gps} onChange={(e) => setGps(e.target.value)} className={inputCls} /></Field>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={busy}>{busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Plus className="h-4 w-4" aria-hidden />}Add coach</Button>
        <Button type="button" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
      </div>
    </form>
  );
}

// ───────────────────────── page ─────────────────────────

export function FleetView() {
  const [roster, setRoster] = useState<Roster | null>(null);
  const [msg, setMsg] = useState<{ tone: "ok" | "error"; text: string } | null>(null);

  const load = useCallback(() => call<Roster>("admin/roster").then(setRoster).catch((e) => setMsg({ tone: "error", text: explain(e) })), []);
  useEffect(() => { void load(); }, [load]);

  const run: Run = async (path, json, ok) => {
    setMsg(null);
    try {
      setRoster(await call<Roster>(path, { method: "POST", json }));
      setMsg({ tone: "ok", text: ok });
      return true;
    } catch (e) {
      setMsg({ tone: "error", text: explain(e) });
      return false;
    }
  };

  if (!roster) return <div><PageTitle title="Fleet & crew" />{msg ? <Notice tone="error">{msg.text}</Notice> : <p className="animate-pulse text-ink-500">Loading…</p>}</div>;

  return (
    <div>
      <PageTitle title="Fleet & crew" sub="Coaches, drivers and conductors. Who drives which trip is set in Schedules & crew." />
      <div className="mb-5 space-y-3">
        <Notice tone="info">People and coaches are never deleted — trips, manifests and the audit log keep referring to them. Stop one instead; that is refused while they are on an upcoming trip.</Notice>
        {msg ? <Notice tone={msg.tone}>{msg.text}</Notice> : null}
      </div>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <div className="space-y-6">
          <Card className="p-5">
            <h2 className="flex items-center gap-2 font-display text-2xl font-extrabold"><Bus className="h-5 w-5 text-flame-600" aria-hidden />Coaches<span className="text-base font-bold text-ink-400">{roster.buses.filter((b) => b.active).length}/{roster.buses.length}</span></h2>
            <ul className="mt-2 divide-y divide-ink-100">
              {roster.buses.map((b) => <BusRow key={b.id} b={b} run={run} />)}
            </ul>
            <div className="mt-3"><AddBus run={run} /></div>
          </Card>
        </div>
        <div className="space-y-6">
          <CrewCard title="Drivers" role="DRIVER" roster={roster} run={run} />
          <CrewCard title="Conductors" role="CONDUCTOR" roster={roster} run={run} />
        </div>
      </div>
    </div>
  );
}

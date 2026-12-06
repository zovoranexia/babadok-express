"use client";

import { Activity, Banknote, Bus, Landmark, ShieldQuestion, Ticket } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { formatDualTime, formatTimeIn } from "@babadok/shared";
import { RouteMap, type MapBus } from "@/components/route-map";
import { Badge, Button, Card, Notice, PageTitle } from "@/components/ui";
import { ApiError, call, explain } from "@/lib/client";
import type { Dashboard, Network, Role } from "@/lib/types";
import { cn, idr, usd } from "@/lib/utils";

export function DashboardView({ role }: { role: Role }) {
  const [d, setD] = useState<Dashboard | null>(null);
  const [net, setNet] = useState<Network | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setD(await call<Dashboard>("admin/dashboard"));
      setError(null);
    } catch (e) {
      if (!(e instanceof ApiError && e.status === 401)) setError(explain(e));
    }
  }, []);

  useEffect(() => {
    void load();
    void call<Network>("admin/network").then(setNet).catch(() => undefined);
    const id = setInterval(load, 20_000);
    return () => clearInterval(id);
  }, [load]);

  async function simulate() {
    setBusy(true);
    try {
      await call("admin/dev/simulate-fleet", { method: "POST" });
      await load();
    } catch (e) {
      setError(explain(e));
    } finally {
      setBusy(false);
    }
  }

  const buses: MapBus[] = useMemo(
    () => (d?.fleet.buses ?? []).filter((b) => b.position && b.state !== "NO_SIGNAL").map((b) => ({ plate: b.bus.plate, lat: b.position!.lat, lng: b.position!.lng, state: b.state === "LIVE" ? "LIVE" : "STALE", speedKmh: b.position!.speedKmh })),
    [d],
  );
  const stops = useMemo(() => (net?.stops ?? []).map((s) => ({ code: s.code, name: s.name, lat: s.lat, lng: s.lng, kind: s.kind })), [net]);

  if (!d) return <div><PageTitle title="Dashboard" />{error ? <Notice tone="error">{error}</Notice> : <p className="animate-pulse text-ink-500">Loading…</p>}</div>;

  const max = Math.max(1, ...d.sales.perDay.map((x) => x.tickets));
  const busiest = Math.max(1, ...d.border.map((b) => b.next72h));

  return (
    <div>
      <PageTitle title="Dashboard" sub={`Live operations · updated ${formatTimeIn(d.generatedAt, "WITA")} WITA / ${formatTimeIn(d.generatedAt, "TLT")} TLT`} />
      {error ? <div className="mb-4"><Notice tone="error">{error}</Notice></div> : null}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi icon={Ticket} label="Tickets sold · 24 h" value={String(d.sales.tickets24h)} accent="crimson">
          <div className="mt-3 flex h-10 items-end gap-1" role="img" aria-label={`Tickets per day, last 7 days: ${d.sales.perDay.map((x) => x.tickets).join(", ")}`}>
            {d.sales.perDay.map((x) => (
              <span key={x.date} title={`${x.date}: ${x.tickets}`} style={{ height: `${Math.max(8, (x.tickets / max) * 100)}%` }} className={cn("flex-1 rounded-sm", x.tickets ? "bg-crimson-600" : "bg-ink-100")} />
            ))}
          </div>
        </Kpi>
        <Kpi icon={Banknote} label="Revenue · 24 h (net of refunds)" value={usd(d.sales.revenue24h.USD)} accent="gold" sub={idr(d.sales.revenue24h.IDR)} />
        <Kpi icon={Bus} label="Active trips" value={String(d.trips.activeCount)} accent="ink" sub={`${d.trips.departingNext24h} departing in 24 h · ${d.trips.crossingNext24h} crossing the border`} />
        <Link href="/manifests" className="block rounded-2xl focus-visible:outline-offset-4">
          <Kpi icon={ShieldQuestion} label="Passports pending review" value={String(d.passports.pendingReview)} accent={d.passports.pendingReview > 0 ? "crimson" : "green"} sub={`${d.passports.awaitingUpload} awaiting upload · ${d.passports.rejected} rejected · ${d.passports.verified} verified`} />
        </Link>
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
        <Card className="overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 p-4">
            <div>
              <h2 className="flex items-center gap-2 font-display text-2xl font-extrabold uppercase"><Activity className="h-5 w-5 text-crimson-600" aria-hidden />Fleet activity</h2>
              <p className="text-sm text-ink-500">{d.fleet.live} live · {d.fleet.stale} stale · {d.fleet.noSignal} no signal (of {d.fleet.total} buses)</p>
            </div>
            {role === "OPERATOR_ADMIN" || role === "SUPER_ADMIN" ? <Button variant="outline" size="sm" onClick={simulate} disabled={busy} title="Development only: place the fleet along the route">Simulate GPS (dev)</Button> : null}
          </div>
          <RouteMap stops={stops} buses={buses} height={360} label="Route map with live bus positions" />
          <ul className="grid gap-px bg-ink-100 sm:grid-cols-2 lg:grid-cols-3">
            {d.fleet.buses.map((b) => (
              <li key={b.bus.id} className="flex items-center justify-between gap-2 bg-white px-4 py-2.5 text-sm">
                <span className="font-bold">{b.bus.plate}</span>
                <Badge tone={b.state === "LIVE" ? "green" : b.state === "STALE" ? "amber" : "gray"}>{b.state === "LIVE" ? `live · ${b.position?.speedKmh ? Math.round(b.position.speedKmh) : 0} km/h` : b.state === "STALE" ? "stale" : b.bus.active ? "no signal" : "out of service"}</Badge>
              </li>
            ))}
          </ul>
        </Card>

        <div className="space-y-6">
          <Card className="p-5">
            <h2 className="flex items-center gap-2 font-display text-2xl font-extrabold uppercase"><Landmark className="h-5 w-5 text-gold-600" aria-hidden />Border volume</h2>
            <p className="text-sm text-ink-500">Confirmed passengers crossing, by gate (departures in the next 24 h / 72 h).</p>
            {d.border.length === 0 ? <p className="mt-4 text-sm font-semibold text-ink-300">No cross-border bookings in the next 72 hours.</p> : null}
            <ul className="mt-4 space-y-4">
              {d.border.map((g) => (
                <li key={g.gate}>
                  <div className="flex items-baseline justify-between text-sm"><span className="font-bold">{g.name}</span><span className="tabular-nums text-ink-500">{g.next24h} / {g.next72h}</span></div>
                  <div className="mt-1 h-3 overflow-hidden rounded-full bg-ink-100">
                    <div className="h-full bg-gold-300" style={{ width: `${(g.next72h / busiest) * 100}%` }}><div className="h-full bg-gold-600" style={{ width: `${g.next72h ? (g.next24h / g.next72h) * 100 : 0}%` }} /></div>
                  </div>
                </li>
              ))}
            </ul>
          </Card>

          <Card className="p-5">
            <h2 className="font-display text-2xl font-extrabold uppercase">On the road now</h2>
            {d.trips.active.length === 0 ? <p className="mt-3 text-sm font-semibold text-ink-300">No trips in progress.</p> : (
              <ul className="mt-3 space-y-2">
                {d.trips.active.map((t) => (
                  <li key={t.id} className="flex justify-between gap-3 text-sm"><span className="font-bold">{t.from} → {t.to}</span><span className="tabular-nums text-ink-500">left {formatDualTime(t.departsAt)}</span></li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}

const ACCENT = { crimson: "bg-crimson-600 text-white", gold: "bg-gold-500 text-ink-950", ink: "bg-ink-900 text-gold-400", green: "bg-emerald-600 text-white" } as const;
function Kpi({ icon: Icon, label, value, sub, accent, children }: { icon: typeof Ticket; label: string; value: string; sub?: string; accent: keyof typeof ACCENT; children?: React.ReactNode }) {
  return (
    <Card className="h-full p-5 transition hover:ring-gold-500/60">
      <div className="flex items-start justify-between gap-3">
        <p className="text-xs font-bold uppercase tracking-wider text-ink-500">{label}</p>
        <span className={cn("grid h-9 w-9 shrink-0 place-items-center rounded-lg", ACCENT[accent])}><Icon className="h-5 w-5" aria-hidden /></span>
      </div>
      <p className="mt-2 font-display text-5xl font-extrabold leading-none tabular-nums text-ink-950">{value}</p>
      {sub ? <p className="mt-2 text-sm font-semibold text-ink-500">{sub}</p> : null}
      {children}
    </Card>
  );
}

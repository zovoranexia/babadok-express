"use client";

import { Landmark, Loader2, Save } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { formatDuration } from "@babadok/shared";
import { RouteMap } from "@/components/route-map";
import { Badge, Button, Card, Notice, PageTitle, inputCls } from "@/components/ui";
import { call, explain } from "@/lib/client";
import type { Network, Role } from "@/lib/types";
import { cn, usd } from "@/lib/utils";

/**
 * Route & fare configurator: border-stop dwell (immigration/customs buffer), leg running times and full-route fares.
 * Changes apply to every FUTURE search and booking at once; bookings already made keep the price they were sold at.
 */
export function RouteEditor({ role }: { role: Role }) {
  const canEdit = role === "OPERATOR_ADMIN" || role === "SUPER_ADMIN";
  const [net, setNet] = useState<Network | null>(null);
  const [buffers, setBuffers] = useState<Record<string, number>>({});
  const [legs, setLegs] = useState<Record<number, number>>({});
  const [fares, setFares] = useState<{ ECONOMY: string; EXECUTIVE: string }>({ ECONOMY: "", EXECUTIVE: "" });
  const [msg, setMsg] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const apply = (n: Network) => {
    setNet(n);
    setBuffers(Object.fromEntries(n.stops.filter((s) => s.kind === "border").map((s) => [s.code, s.borderBufferMinutes])));
    setLegs(Object.fromEntries(n.legs.map((l) => [l.index, l.minutes])));
    setFares({ ECONOMY: (n.fares.ECONOMY / 100).toFixed(2), EXECUTIVE: (n.fares.EXECUTIVE / 100).toFixed(2) });
  };
  useEffect(() => { void call<Network>("admin/network").then(apply).catch((e) => setMsg({ tone: "error", text: explain(e) })); }, []);

  const preview = useMemo(() => {
    if (!net) return null;
    const run = Object.values(legs).reduce((a, b) => a + (Number.isFinite(b) ? b : 0), 0);
    const border = Object.values(buffers).reduce((a, b) => a + (Number.isFinite(b) ? b : 0), 0);
    return { run, border, total: run + border };
  }, [net, legs, buffers]);

  const dirty = useMemo(() => {
    if (!net) return false;
    return net.stops.some((s) => s.kind === "border" && buffers[s.code] !== s.borderBufferMinutes) || net.legs.some((l) => legs[l.index] !== l.minutes) || Math.round(Number(fares.EXECUTIVE) * 100) !== net.fares.EXECUTIVE;
  }, [net, buffers, legs, fares]);

  async function save() {
    if (!net) return;
    setBusy(true);
    setMsg(null);
    try {
      const res = await call<Network>("admin/network", {
        method: "PUT",
        json: {
          borderBuffers: Object.fromEntries(Object.entries(buffers).filter(([c, v]) => v !== net.stops.find((s) => s.code === c)?.borderBufferMinutes)),
          legMinutes: Object.fromEntries(Object.entries(legs).filter(([i, v]) => v !== net.legs[Number(i)]?.minutes)),
          // one coach type: the unused Economy fare simply follows the full fare
          fares: { ECONOMY: Math.round(Number(fares.EXECUTIVE) * 100), EXECUTIVE: Math.round(Number(fares.EXECUTIVE) * 100) },
        },
      });
      apply(res);
      setMsg({ tone: "ok", text: "Saved. New searches and bookings use these timings and fares immediately." });
    } catch (e) {
      setMsg({ tone: "error", text: explain(e) });
    } finally {
      setBusy(false);
    }
  }

  if (!net) return <div><PageTitle title="Routes & fares" />{msg ? <Notice tone="error">{msg.text}</Notice> : <p className="animate-pulse text-ink-500">Loading…</p>}</div>;
  const stopName = (code: string) => net.stops.find((s) => s.code === code)?.name ?? code;

  return (
    <div>
      <PageTitle title="Routes & fares" sub="Kupang ⇄ Atambua ⇄ Mota'ain (ID) ⇄ Batugade (TL) ⇄ Atabae ⇄ Liquiçá ⇄ Dili">
        {canEdit ? (
          <Button onClick={save} disabled={!dirty || busy}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}Save changes</Button>
        ) : <Badge tone="gray">read-only for your role</Badge>}
      </PageTitle>
      {msg ? <div className="mb-4"><Notice tone={msg.tone}>{msg.text}</Notice></div> : null}

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
        <Card className="overflow-hidden">
          <RouteMap stops={net.stops.map((s) => ({ code: s.code, name: s.name, lat: s.lat, lng: s.lng, kind: s.kind, note: s.kind === "border" ? `Border post · ${buffers[s.code] ?? s.borderBufferMinutes} min formalities` : s.city }))} height={460} label="Route map" />
          <div className="flex flex-wrap gap-4 p-4 text-xs font-bold text-ink-500">
            <span className="flex items-center gap-1.5"><i className="bb-pin terminal inline-block" />Terminal</span>
            <span className="flex items-center gap-1.5"><i className="bb-pin border inline-block" />Border post</span>
            <span className="flex items-center gap-1.5"><i className="bb-pin waypoint inline-block" />Waypoint</span>
            <span className="ml-auto font-medium">Stop positions are approximate (checked against OpenStreetMap).</span>
          </div>
        </Card>

        <div className="space-y-6">
          <Card className="p-5">
            <h2 className="font-display text-2xl font-extrabold">Trip time</h2>
            <dl className="mt-3 grid grid-cols-3 gap-3 text-center">
              <div className="rounded-xl bg-mist-100 p-3"><dt className="text-[11px] font-bold uppercase text-ink-500">Driving</dt><dd className="font-display text-2xl font-extrabold tabular-nums">{formatDuration(preview!.run)}</dd></div>
              <div className="rounded-xl bg-flame-100 p-3"><dt className="text-[11px] font-bold uppercase text-flame-700">Border</dt><dd className="font-display text-2xl font-extrabold tabular-nums text-flame-700">{formatDuration(preview!.border)}</dd></div>
              <div className="rounded-xl bg-brand-800 p-3 text-white"><dt className="text-[11px] font-bold uppercase text-flame-400">Door to door</dt><dd className="font-display text-2xl font-extrabold tabular-nums">{formatDuration(preview!.total)}</dd></div>
            </dl>
          </Card>

          <Card className="p-5">
            <h2 className="flex items-center gap-2 font-display text-2xl font-extrabold"><Landmark className="h-5 w-5 text-flame-600" aria-hidden />Border formalities</h2>
            <p className="text-sm text-ink-500">Time the bus waits for immigration and customs (typically 60–120 min). It is built into every arrival time.</p>
            <ul className="mt-4 space-y-3">
              {net.stops.filter((s) => s.kind === "border").map((s) => (
                <li key={s.code} className="grid grid-cols-[1fr_6rem] items-center gap-3">
                  <label htmlFor={`buf-${s.code}`} className="text-sm font-bold">{s.name}<span className="block text-xs font-medium text-ink-500">{s.country === "ID" ? "Imigrasi · Bea Cukai" : "Migração · Alfândega"}</span></label>
                  <div className="relative"><input id={`buf-${s.code}`} type="number" min={0} max={360} step={5} disabled={!canEdit} value={buffers[s.code] ?? 0} onChange={(e) => setBuffers((b) => ({ ...b, [s.code]: Number(e.target.value) }))} className={cn(inputCls, "pr-10 text-right tabular-nums")} /><span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs font-bold text-ink-500">min</span></div>
                </li>
              ))}
            </ul>
          </Card>

          <Card className="p-5">
            <h2 className="font-display text-2xl font-extrabold">Legs</h2>
            <ul className="mt-3 divide-y divide-ink-100">
              {net.legs.map((l) => (
                <li key={l.index} className="grid grid-cols-[1fr_6rem] items-center gap-3 py-2">
                  <label htmlFor={`leg-${l.index}`} className="text-sm font-semibold">{stopName(l.from)} → {stopName(l.to)}<span className="block text-xs font-medium text-ink-500">≈ {l.km} km straight-line</span></label>
                  <div className="relative"><input id={`leg-${l.index}`} type="number" min={5} max={1500} step={5} disabled={!canEdit} value={legs[l.index] ?? 0} onChange={(e) => setLegs((x) => ({ ...x, [l.index]: Number(e.target.value) }))} className={cn(inputCls, "pr-10 text-right tabular-nums")} /><span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs font-bold text-ink-500">min</span></div>
                </li>
              ))}
            </ul>
          </Card>

          <Card className="p-5">
            <h2 className="font-display text-2xl font-extrabold">Full-route fares</h2>
            <p className="text-sm text-ink-500">Kupang ⇄ Dili, per passenger, in US dollars. Shorter segments (e.g. Atambua → Dili) are pro-rated by driving time. IDR follows the exchange rate.</p>
            <div className="mt-4 grid grid-cols-2 gap-4">
              {(["EXECUTIVE"] as const).map((c) => (
                <div key={c}>
                  <label htmlFor={`fare-${c}`} className="mb-1 block text-xs font-bold uppercase tracking-wider text-ink-500">Full fare, Dili ⇄ Kupang (USD)</label>
                  <div className="relative"><span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 font-bold text-ink-500">$</span><input id={`fare-${c}`} type="number" min={5} max={500} step={0.5} disabled={!canEdit} value={fares[c]} onChange={(e) => setFares((f) => ({ ...f, [c]: e.target.value }))} className={cn(inputCls, "pl-7 tabular-nums")} /></div>
                  <p className="mt-1 text-xs font-medium text-ink-500">now {usd(net.fares[c])}</p>
                </div>
              ))}
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}

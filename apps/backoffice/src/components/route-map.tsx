"use client";

import "leaflet/dist/leaflet.css";
import type { LayerGroup, Map as LeafletMap } from "leaflet";
import { useEffect, useRef } from "react";
import { cn } from "@/lib/utils";

export interface MapStop {
  code: string;
  name: string;
  lat: number;
  lng: number;
  kind: "terminal" | "border" | "waypoint";
  note?: string;
}
export interface MapBus {
  plate: string;
  lat: number;
  lng: number;
  state: "LIVE" | "STALE";
  speedKmh?: number;
}

type Leaflet = typeof import("leaflet");

/** OpenStreetMap + Leaflet. Pins are CSS (divIcon), so there are no image assets to bundle. */
export function RouteMap({ stops, buses = [], height = 420, className, label }: { stops: MapStop[]; buses?: MapBus[]; height?: number; className?: string; label: string }) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<LeafletMap | null>(null);
  const layer = useRef<LayerGroup | null>(null);
  const lib = useRef<Leaflet | null>(null);
  const fitted = useRef(false);
  const latest = useRef({ stops, buses });
  latest.current = { stops, buses };

  const draw = () => {
    const L = lib.current;
    const m = map.current;
    const g = layer.current;
    if (!L || !m || !g) return;
    g.clearLayers();
    const { stops: s, buses: b } = latest.current;
    if (s.length > 1) L.polyline(s.map((x) => [x.lat, x.lng] as [number, number]), { color: "#174DB4", weight: 5, opacity: 0.85 }).addTo(g);
    for (const x of groupPins(s)) {
      L.marker([x.lat, x.lng], { icon: L.divIcon({ className: "", html: `<div class="bb-pin ${x.kind}"></div>`, iconSize: [18, 18], iconAnchor: [9, 9] }), title: x.title })
        .bindTooltip(`<b>${escapeHtml(x.title)}</b>${x.lines.map((l) => `<br>${escapeHtml(l)}`).join("")}`, { direction: "top", offset: [0, -8] })
        .addTo(g);
    }
    for (const x of b) {
      L.marker([x.lat, x.lng], { icon: L.divIcon({ className: "", html: `<div class="bb-bus ${x.state === "STALE" ? "stale" : ""}">${escapeHtml(x.plate)}</div>`, iconSize: [70, 20], iconAnchor: [35, 10] }), zIndexOffset: 500 })
        .bindTooltip(`${escapeHtml(x.plate)} · ${x.state === "LIVE" ? "live" : "last known"}${x.speedKmh != null ? ` · ${Math.round(x.speedKmh)} km/h` : ""}`)
        .addTo(g);
    }
    if (!fitted.current && s.length > 0) {
      m.fitBounds(L.latLngBounds(s.map((x) => [x.lat, x.lng] as [number, number])), { padding: [30, 30] });
      fitted.current = true;
    }
  };

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const mod = await import("leaflet");
      if (cancelled || !el.current) return;
      const L = ((mod as unknown as { default?: Leaflet }).default ?? mod) as Leaflet;
      lib.current = L;
      const m = L.map(el.current, { scrollWheelZoom: false, zoomControl: true }).setView([-9.3, 124.6], 8);
      L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 18, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' }).addTo(m);
      layer.current = L.layerGroup().addTo(m);
      map.current = m;
      draw();
    })();
    return () => {
      cancelled = true;
      map.current?.remove();
      map.current = null;
      fitted.current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(draw, [stops, buses]);

  return <div ref={el} role="img" aria-label={label} style={{ height }} className={cn("w-full bg-mist-100", className)} />;
}

/**
 * One pin per place. The two sides of a border crossing (Mota'ain and Batugade) are a few hundred metres apart, so on the
 * map they would sit on top of each other; they are drawn as a single border pin that lists both posts.
 */
const BORDER_MERGE_KM = 1.5;
function groupPins(stops: MapStop[]): Array<{ lat: number; lng: number; kind: MapStop["kind"]; title: string; lines: string[] }> {
  const km = (a: MapStop, b: MapStop) => {
    const k = 111.32;
    return Math.hypot((a.lat - b.lat) * 110.57, (a.lng - b.lng) * k * Math.cos(((a.lat + b.lat) / 2) * (Math.PI / 180)));
  };
  const out: ReturnType<typeof groupPins> = [];
  for (let i = 0; i < stops.length; i++) {
    const x = stops[i]!;
    const next = stops[i + 1];
    if (x.kind === "border" && next?.kind === "border" && km(x, next) < BORDER_MERGE_KM) {
      const city = x.name.replace(/^PLBN\s+/i, "").replace(/\s*border.*$/i, "").trim() || x.name;
      out.push({
        lat: (x.lat + next.lat) / 2,
        lng: (x.lng + next.lng) / 2,
        kind: "border",
        title: `${city} border`,
        lines: [x, next].map((p) => (p.note ? `${p.name} — ${p.note.replace(/^Border post · /, "")}` : p.name)),
      });
      i++;
    } else {
      out.push({ lat: x.lat, lng: x.lng, kind: x.kind, title: x.name, lines: x.note ? [x.note] : [] });
    }
  }
  return out;
}

/** Stop names come from an admin-editable catalogue; never inject them into HTML unescaped. */
const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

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
    const nudge = pinNudges(s);
    s.forEach((x, i) => {
      // pixel anchor shifted by `nudge` so the two sides of the border stay visible side by side at any zoom
      L.marker([x.lat, x.lng], { icon: L.divIcon({ className: "", html: `<div class="bb-pin ${x.kind}"></div>`, iconSize: [18, 18], iconAnchor: [9 - nudge[i]!, 9] }), title: x.name })
        .bindTooltip(`<b>${escapeHtml(x.name)}</b>${x.note ? `<br>${escapeHtml(x.note)}` : ""}`, { direction: "top", offset: [nudge[i]!, -8] })
        .addTo(g);
    });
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
 * The two border posts (Mota'ain on the Indonesian side, Batugade on the Timorese side) are a few hundred metres apart, so
 * their pins would sit on top of each other. When two border stops are that close, the western one is drawn 11 px to the
 * left and the eastern one 11 px to the right (a screen-pixel shift, so it holds at every zoom level).
 */
const NEAR_BORDER_KM = 1.5;
function pinNudges(stops: MapStop[]): number[] {
  const km = (a: MapStop, b: MapStop) => Math.hypot((a.lat - b.lat) * 110.57, (a.lng - b.lng) * 111.32 * Math.cos(((a.lat + b.lat) / 2) * (Math.PI / 180)));
  return stops.map((x, i) => {
    if (x.kind !== "border") return 0;
    const twin = stops.find((y, j) => j !== i && y.kind === "border" && km(x, y) < NEAR_BORDER_KM);
    return twin ? (x.lng < twin.lng ? -11 : 11) : 0;
  });
}

/** Stop names come from an admin-editable catalogue; never inject them into HTML unescaped. */
const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

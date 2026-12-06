import { haversineKm, stopByCode, type Direction } from "@babadok/shared";

/**
 * Live ETA from a GPS fix. The bus is projected onto the route's polyline (stop to stop), which gives how far along the
 * current leg it is; the remaining time is the remaining driving PLUS the border waits still ahead. A border wait is "done"
 * once the conductor has recorded the matching stage (so the ETA doesn't keep counting immigration time that has passed).
 */
export interface EtaInput {
  direction: Direction;
  /** Legs in ID → TL order (as in the catalog). */
  legs: ReadonlyArray<{ from: string; to: string; minutes: number }>;
  /** Border dwell by stop code, minutes. */
  borderBuffers: Record<string, number>;
  position: { lat: number; lng: number };
  /** Furthest bus-level progress stage index recorded so far (-1 = none). */
  doneStageIndex: number;
  now: Date;
  scheduledArrivalAt?: string;
}

export interface Eta {
  etaAt: string;
  remainingMinutes: number;
  /** 0–100, by driving time. */
  progressPct: number;
  nextStop: string;
  /** How far the fix is from the route line, km. Large = off route or a bad fix. */
  offRouteKm: number;
  /** Positive = later than scheduled. */
  delayMinutes: number | null;
}

type P = { lat: number; lng: number };

/** Nearest point on segment a→b (flat-earth projection; accurate enough at these distances). */
function project(p: P, a: P, b: P): { t: number; km: number } {
  const k = Math.cos(((a.lat + b.lat) / 2) * (Math.PI / 180));
  const ax = a.lng * k, ay = a.lat, bx = b.lng * k, by = b.lat, px = p.lng * k, py = p.lat;
  const dx = bx - ax, dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
  const q = { lat: a.lat + (b.lat - a.lat) * t, lng: a.lng + (b.lng - a.lng) * t };
  return { t, km: haversineKm(p, q) };
}

export function estimateEta(i: EtaInput): Eta {
  const legs = i.direction === "ID_TO_TL" ? [...i.legs] : [...i.legs].reverse().map((l) => ({ from: l.to, to: l.from, minutes: l.minutes }));
  const nodes = [legs[0]!.from, ...legs.map((l) => l.to)].map((c) => stopByCode(c)!);
  const borderNodeIdx = nodes.map((n, idx) => (n.kind === "border" ? idx : -1)).filter((idx) => idx >= 0);
  const borderDone = (idx: number) => i.doneStageIndex >= (borderNodeIdx.indexOf(idx) === 0 ? 1 : 2);

  // Nearest leg. On a near-tie (the fix is at a stop, which ends one leg and starts the next) prefer the leg AHEAD: the bus is
  // about to depart, not just arriving.
  let best = { leg: 0, t: 0, km: Infinity };
  legs.forEach((_, li) => {
    const pr = project(i.position, nodes[li]!, nodes[li + 1]!);
    if (pr.km <= best.km + 0.05) best = { leg: li, t: pr.t, km: Math.min(pr.km, best.km) };
  });

  const driving = legs.reduce((a, l) => a + l.minutes, 0);
  let remaining = (1 - best.t) * legs[best.leg]!.minutes;
  for (let j = best.leg + 1; j < legs.length; j++) remaining += legs[j]!.minutes;

  // border waits still ahead (the end of the current leg and everything after), plus one the bus is standing at right now
  for (const idx of borderNodeIdx) {
    const ahead = idx >= best.leg + 1;
    const standingAt = idx === best.leg && best.t < 0.05;
    if ((ahead || standingAt) && !borderDone(idx)) remaining += i.borderBuffers[nodes[idx]!.code] ?? 0;
  }

  const covered = driving - ((1 - best.t) * legs[best.leg]!.minutes + legs.slice(best.leg + 1).reduce((a, l) => a + l.minutes, 0));
  const etaAt = new Date(i.now.getTime() + remaining * 60_000);
  return {
    etaAt: etaAt.toISOString(),
    remainingMinutes: Math.round(remaining),
    progressPct: Math.round((covered / driving) * 100),
    nextStop: nodes[best.leg + 1]!.code,
    offRouteKm: Math.round(best.km * 10) / 10,
    delayMinutes: i.scheduledArrivalAt ? Math.round((etaAt.getTime() - new Date(i.scheduledArrivalAt).getTime()) / 60_000) : null,
  };
}

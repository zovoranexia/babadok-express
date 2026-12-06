import {
  layoutForClass,
  type LayoutId,
  seatIds,
  seatCount,
  stopByCode,
  zonedToUtc,
  localDateKey,
  type BusClass,
  type Stop,
} from "@babadok/shared";

/**
 * MOCK CATALOG — deterministic, stateless schedule generator that mirrors db/seed.sql.
 * It lets the customer portal be exercised end-to-end before Postgres is wired in.
 * Replace `searchDepartures` with a repository call; the response shape is the contract.
 *
 * Route: Kupang → Soe → Kefa → Atambua → PLBN Mota'ain ⇒ Batugade → Atabae → Liquiçá → Dili (the north-coast road; and back).
 * Babadok Express runs ONE coach type (33 seats), sold as the "EXECUTIVE" class; ECONOMY has no departures.
 */

export const OPERATORS = [{ id: "babadok", name: "Babadok Express" }] as const;

/** Running minutes between consecutive stops (ID → TL direction), excluding border dwell. */
export const LEGS: Array<{ from: string; to: string; minutes: number }> = [
  { from: "KPG", to: "SOE", minutes: 130 },
  { from: "SOE", to: "KEF", minutes: 85 },
  { from: "KEF", to: "ATB", minutes: 80 },
  { from: "ATB", to: "MOT", minutes: 60 },
  { from: "MOT", to: "BTG", minutes: 20 },
  { from: "BTG", to: "ATA", minutes: 90 },
  { from: "ATA", to: "LIQ", minutes: 115 },
  { from: "LIQ", to: "DIL", minutes: 80 },
]; // 660 min on the road + 150 min at the two border posts ≈ 13.5 h door to door (published: "12–15 hours")
/** Immigration / customs dwell at each border post, minutes (typical buffer 60–120). Editable in the back-office. */
export const BORDER_BUFFER_MIN: Record<string, number> = { MOT: 90, BTG: 60 };

/** Full-route fare, USD cents (Dili ⇄ Kupang, lunch included). Editable in the back-office; segment fares follow from it. */
export const FULL_FARE_USD_CENTS: Record<BusClass, number> = { ECONOMY: 4000, EXECUTIVE: 4000 };
const PUBLISHED_FULL_FARE = 4000;
/**
 * Published prices that are not a straight share of the driving time (from the current price list): Dili–Atambua $25 and
 * Kupang–Atambua Rp 350.000 (≈ $21). Scaled with the full fare, so editing the full fare moves them too.
 */
const PUBLISHED_SEGMENT_USD_CENTS: Record<string, number> = { "ATB-DIL": 2500, "ATB-KPG": 2100 };
const fullRunningMin = () => LEGS.reduce((a, l) => a + l.minutes, 0);

/**
 * The back-office edits the network at runtime (buffers, leg times, fares). Call after any change so the cached
 * paths are rebuilt. A bus plate resolver lets the fleet module override the template's default bus per trip.
 */
let pathsCache: { ID_TO_TL: PathNode[]; TL_TO_ID: PathNode[] } | null = null;
export const invalidateNetworkCache = () => {
  pathsCache = null;
};
const paths = () => (pathsCache ??= { ID_TO_TL: buildPath("ID_TO_TL"), TL_TO_ID: buildPath("TL_TO_ID") });

let plateResolver: (scheduleId: string, defaultPlate: string) => string = (_id, p) => p;
export const setPlateResolver = (fn: typeof plateResolver) => {
  plateResolver = fn;
};

interface PathNode {
  stop: Stop;
  /** minutes since trip start when the bus ARRIVES here */
  arriveMin: number;
  /** minutes since trip start when it DEPARTS (after any border dwell) */
  departMin: number;
}

function buildPath(direction: "ID_TO_TL" | "TL_TO_ID"): PathNode[] {
  const legs = direction === "ID_TO_TL" ? LEGS : [...LEGS].reverse().map((l) => ({ from: l.to, to: l.from, minutes: l.minutes }));
  const nodes: PathNode[] = [];
  let t = 0;
  const first = stopByCode(legs[0]!.from)!;
  nodes.push({ stop: first, arriveMin: 0, departMin: BORDER_BUFFER_MIN[first.code] ?? 0 });
  t = nodes[0]!.departMin;
  for (const leg of legs) {
    t += leg.minutes;
    const stop = stopByCode(leg.to)!;
    const dwell = BORDER_BUFFER_MIN[stop.code] ?? 0;
    nodes.push({ stop, arriveMin: t, departMin: t + dwell });
    t += dwell;
  }
  return nodes;
}

/**
 * A repeating departure at the trip origin, in the ORIGIN's local clock. The back-office edits these (timetable_templates);
 * every change is effective-dated (validFrom / validTo), so a trip id from the past still finds the template that ran it.
 */
export interface DepartureTemplate {
  id: string;
  direction: "ID_TO_TL" | "TL_TO_ID";
  time: string; // HH:MM, local at the first stop
  cls: BusClass;
  operator: { id: string; name: string };
  bus: string; // default bus plate
  weekdays: number; // bit 0 = Sunday … bit 6 = Saturday, 127 = every day
  validFrom: string | null; // first service day, YYYY-MM-DD (null = since the beginning)
  validTo: string | null; // last service day (null = open ended)
  skip: ReadonlySet<string>; // service days on which it does not run
}
export const ALL_WEEKDAYS = 127;

const DEFAULT_TEMPLATES: DepartureTemplate[] = [
  { id: "default-out", direction: "ID_TO_TL", time: "07:00", cls: "EXECUTIVE", operator: OPERATORS[0], bus: "BDK-01", weekdays: ALL_WEEKDAYS, validFrom: null, validTo: null, skip: new Set() },
  { id: "default-back", direction: "TL_TO_ID", time: "07:00", cls: "EXECUTIVE", operator: OPERATORS[0], bus: "BDK-02", weekdays: ALL_WEEKDAYS, validFrom: null, validTo: null, skip: new Set() },
];
/** The live timetable. Mutated in place by `setTemplates` so every importer sees the current list; defaults until Postgres is read. */
export const TEMPLATES: DepartureTemplate[] = [...DEFAULT_TEMPLATES];
export const setTemplates = (list: DepartureTemplate[]) => {
  TEMPLATES.splice(0, TEMPLATES.length, ...list);
};
export const resetTemplates = () => setTemplates(DEFAULT_TEMPLATES);

/** Weekday (0 = Sunday) of a calendar date; a service day is a plain date, so no time zone is involved. */
export const weekdayOf = (day: string): number => new Date(`${day}T00:00:00Z`).getUTCDay();

/** Does this template run on the service day `tripDay` (local calendar at the first stop)? */
export function templateRuns(t: DepartureTemplate, tripDay: string): boolean {
  if (t.validFrom && tripDay < t.validFrom) return false;
  if (t.validTo && tripDay > t.validTo) return false;
  if (t.skip.has(tripDay)) return false;
  return (t.weekdays & (1 << weekdayOf(tripDay))) !== 0;
}

/** The template behind a trip id (matched on direction, time, class and the service day). */
export function templateForTrip(direction: string, time: string, cls: BusClass, tripDay: string): DepartureTemplate | undefined {
  return TEMPLATES.find((t) => t.direction === direction && t.time === time && t.cls === cls && templateRuns(t, tripDay));
}

/** On board, in every departure (published facility list). */
export const COACH_FACILITIES = ["WIFI", "AC", "TOILET", "USB", "MOVIE", "FREEZER", "LUNCH"] as const;

export interface DepartureDto {
  id: string;
  routeCode: string;
  direction: "ID_TO_TL" | "TL_TO_ID";
  operator: { id: string; name: string };
  busPlate: string;
  busClass: BusClass;
  layout: LayoutId;
  capacity: number;
  seatsLeft: number;
  from: { code: string; name: string; city: string; zone: "WITA" | "TLT" };
  to: { code: string; name: string; city: string; zone: "WITA" | "TLT" };
  departsAt: string; // UTC ISO
  arrivesAt: string; // UTC ISO
  durationMinutes: number;
  crossesBorder: boolean;
  borderStops: Array<{ code: string; name: string; bufferMinutes: number }>;
  fareUsdCents: number;
  facilities: string[];
}

/** Stable pseudo-random so a given trip always shows the same "sold" seats between requests. */
export function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function mockSoldSeats(scheduleId: string, allSeats: string[]): string[] {
  const fill = 0.15 + (hashString(scheduleId) % 40) / 100; // 15–54 % sold
  return allSeats.filter((seat) => (hashString(`${scheduleId}:${seat}`) % 1000) / 1000 < fill);
}

export function scheduleIdFor(direction: string, dateKey: string, time: string, cls: BusClass): string {
  return `KPGDIL-${direction === "ID_TO_TL" ? "OUT" : "BACK"}-${dateKey.replaceAll("-", "")}-${time.replace(":", "")}-${cls === "EXECUTIVE" ? "X" : "E"}`;
}

/** Inverse of scheduleIdFor — lets the seat endpoints work without a DB. */
export function parseScheduleId(id: string): { direction: "ID_TO_TL" | "TL_TO_ID"; date: string; time: string; cls: BusClass } | null {
  const m = /^KPGDIL-(OUT|BACK)-(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})-(X|E)$/.exec(id);
  if (!m) return null;
  return {
    direction: m[1] === "OUT" ? "ID_TO_TL" : "TL_TO_ID",
    date: `${m[2]}-${m[3]}-${m[4]}`,
    time: `${m[5]}:${m[6]}`,
    cls: m[7] === "X" ? "EXECUTIVE" : "ECONOMY",
  };
}

export function segmentFareUsdCents(cls: BusClass, from: PathNode, to: PathNode, direction: "ID_TO_TL" | "TL_TO_ID"): number {
  const path = paths()[direction];
  const running = (n: PathNode) => {
    // pure running minutes up to node (excl. dwell)
    const dwellBefore = path.filter((p) => p.arriveMin < n.arriveMin).reduce((a, p) => a + (p.departMin - p.arriveMin), 0);
    return n.arriveMin - dwellBefore;
  };
  const share = (running(to) - running(from)) / fullRunningMin();
  const published = PUBLISHED_SEGMENT_USD_CENTS[[from.stop.code, to.stop.code].sort().join("-")];
  const raw = published != null ? (published * FULL_FARE_USD_CENTS[cls]) / PUBLISHED_FULL_FARE : FULL_FARE_USD_CENTS[cls] * share;
  return Math.max(500, Math.round(raw / 50) * 50); // min $5, nearest $0.50
}

/**
 * Look a trip up by its id (ignores the "no booking <30 min out" search rule).
 * `from`/`to` pick the traveller's segment of the through-route (e.g. Atambua → Dili); they default to the full route.
 * A trip that starts on day D may reach a later stop on D+1, so both dates are tried.
 */
export function findDeparture(id: string, from?: string, to?: string): DepartureDto | undefined {
  const p = parseScheduleId(id);
  if (!p) return undefined;
  const [f0, t0] = p.direction === "ID_TO_TL" ? ["KPG", "DIL"] : ["DIL", "KPG"];
  const [y, m, d] = p.date.split("-").map(Number) as [number, number, number];
  const nextDay = new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
  for (const date of [p.date, nextDay]) {
    const hit = searchDepartures({ from: from ?? f0!, to: to ?? t0!, date, busClass: p.cls }, new Date(0)).find((x) => x.id === id);
    if (hit) return hit;
  }
  return undefined;
}

export interface SearchParams {
  from: string; // stop code
  to: string;
  date: string; // YYYY-MM-DD, in the ORIGIN stop's local calendar
  busClass?: BusClass;
  operatorId?: string;
  passengers?: number;
}

export function searchDepartures(p: SearchParams, now = new Date()): DepartureDto[] {
  const origin = stopByCode(p.from);
  const dest = stopByCode(p.to);
  if (!origin || !dest || origin.code === dest.code) return [];

  const out: DepartureDto[] = [];
  for (const tpl of TEMPLATES) {
    const path = paths()[tpl.direction];
    const a = path.find((n) => n.stop.code === origin.code);
    const b = path.find((n) => n.stop.code === dest.code);
    if (!a || !b || a.arriveMin >= b.arriveMin) continue; // wrong direction for this template

    // Template time is local at the trip's FIRST stop; the traveller's date is local at THEIR origin.
    const tripOrigin = path[0]!.stop;
    // A trip that departs the first stop on day D may reach a later stop on D+1. Test the searched date and the day before.
    for (const dayShift of [0, -1]) {
      const [y, m, d] = p.date.split("-").map(Number) as [number, number, number];
      const tripDay = new Date(Date.UTC(y, m - 1, d + dayShift)).toISOString().slice(0, 10);
      if (!templateRuns(tpl, tripDay)) continue;
      const tripStart = zonedToUtc(tripDay, tpl.time, tripOrigin.zone);
      const departsAt = new Date(tripStart.getTime() + a.departMin * 60_000);
      if (localDateKey(departsAt, origin.zone) !== p.date) continue;
      if (departsAt.getTime() < now.getTime() + 30 * 60_000) continue; // can't book <30 min out

      const arrivesAt = new Date(tripStart.getTime() + b.arriveMin * 60_000);
      const id = scheduleIdFor(tpl.direction, tripDay, tpl.time, tpl.cls);
      const layout = layoutForClass(tpl.cls);
      const capacity = seatCount(layout);
      const seatsLeft = capacity - mockSoldSeats(id, allSeatIdsFor(tpl.cls)).length;
      const through = path.filter((n) => n.arriveMin > a.arriveMin && n.arriveMin < b.arriveMin && (BORDER_BUFFER_MIN[n.stop.code] ?? 0) > 0);
      const crossesBorder = origin.country !== dest.country;

      out.push({
        id,
        routeCode: "KPG-DIL",
        direction: tpl.direction,
        operator: { id: tpl.operator.id, name: tpl.operator.name },
        busPlate: plateResolver(id, tpl.bus),
        busClass: tpl.cls,
        layout: layout.id,
        capacity,
        seatsLeft,
        from: { code: origin.code, name: origin.name, city: origin.city, zone: origin.zone },
        to: { code: dest.code, name: dest.name, city: dest.city, zone: dest.zone },
        departsAt: departsAt.toISOString(),
        arrivesAt: arrivesAt.toISOString(),
        durationMinutes: Math.round((arrivesAt.getTime() - departsAt.getTime()) / 60_000),
        crossesBorder,
        borderStops: through.map((n) => ({ code: n.stop.code, name: n.stop.name, bufferMinutes: BORDER_BUFFER_MIN[n.stop.code]! })),
        fareUsdCents: segmentFareUsdCents(tpl.cls, a, b, tpl.direction),
        facilities: [...COACH_FACILITIES],
      });
    }
  }

  return out
    .filter((d) => !p.busClass || d.busClass === p.busClass)
    .filter((d) => !p.operatorId || d.operator.id === p.operatorId)
    .filter((d) => d.seatsLeft >= (p.passengers ?? 1))
    .sort((x, y) => x.departsAt.localeCompare(y.departsAt));
}

export const allSeatIdsFor = (cls: BusClass): string[] => seatIds(layoutForClass(cls));

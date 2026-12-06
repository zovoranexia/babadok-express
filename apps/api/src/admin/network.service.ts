import { BadRequestException, ConflictException, Injectable, NotFoundException, type OnModuleInit } from "@nestjs/common";
import { STOPS, haversineKm, localDateKey, stopByCode, type BusClass } from "@babadok/shared";
import { BORDER_BUFFER_MIN, FULL_FARE_USD_CENTS, LEGS, OPERATORS, findDeparture, setTemplates, invalidateNetworkCache, parseScheduleId, searchDepartures, setPlateResolver, templateForTrip, type DepartureDto } from "../catalog/catalog.data";
import { DbService, PG, isPgError } from "../db/db.service";
import { ensureSchedule } from "../db/schedules";

/**
 * Operational network: fleet, crew, who drives which departure, the editable route parameters, and GPS.
 *
 * Postgres is the source of truth (tables buses, crew_members, schedules, schedule_crew, route_stops, fares, bus_positions).
 * Because catalog searches are synchronous, assignments are also cached in memory (hydrated at start-up, updated on every
 * write) — single API instance; use a pub/sub invalidation if you run several.
 *
 * The "no double assignment" rule lives in two places on purpose: here, so the UI can say exactly why, and in the database
 * (EXCLUDE constraints on schedules / schedule_crew), which no code path can bypass.
 */

export interface Bus {
  id: string;
  plate: string;
  operatorId: string;
  class: BusClass;
  layout: string;
  capacity: number;
  facilities: string[];
  gpsDeviceId: string;
  active: boolean;
}
export interface CrewMember {
  id: string;
  name: string;
  role: "DRIVER" | "CONDUCTOR";
  operatorId: string;
  licenceNo?: string;
  active: boolean;
}
export interface Assignment {
  busId?: string;
  driverId?: string;
  conductorId?: string;
}

/** Minimum gap after a trip before the same asset/person can start another. Mirrors the triggers in db/migrations/001. */
export const BUS_TURNAROUND_MS = 2 * 3600_000;
export const CREW_REST_MS = 8 * 3600_000;

export interface BusPosition {
  busId: string;
  plate: string;
  lat: number;
  lng: number;
  speedKmh?: number;
  headingDeg?: number;
  accuracyM?: number;
  recordedAt: string;
  receivedAt: string;
}

const CONFLICT_WINDOW_DAYS = 3;
const ROUTE_CODE = "KPG-DIL";

@Injectable()
export class NetworkService implements OnModuleInit {
  buses: Bus[] = [];
  crew: CrewMember[] = [];
  private readonly assignments = new Map<string, Assignment>();

  constructor(private readonly db: DbService) {
    // Make every departure report the plate of the bus actually assigned to it (falls back to the template's default).
    setPlateResolver((scheduleId, def) => this.effectiveBus(scheduleId, def)?.plate ?? def);
  }

  async onModuleInit() {
    await this.init();
  }

  /** Load fleet, crew, assignments and the editable route parameters from Postgres. Safe to call again to re-sync. */
  async init() {
    const buses = await this.db.query<{ id: string; plate_no: string; code: string; class: BusClass; layout: string; capacity: number; facilities: string[]; gps_device_id: string; is_active: boolean }>(
      "SELECT b.*, o.code FROM buses b JOIN operators o ON o.id = b.operator_id ORDER BY b.plate_no",
    );
    this.buses = buses.map((b) => ({ id: b.id, plate: b.plate_no, operatorId: b.code, class: b.class, layout: b.layout, capacity: b.capacity, facilities: b.facilities, gpsDeviceId: b.gps_device_id, active: b.is_active }));

    const crew = await this.db.query<{ id: string; full_name: string; role: "DRIVER" | "CONDUCTOR"; code: string; licence_no: string | null; is_active: boolean }>(
      "SELECT c.*, o.code FROM crew_members c JOIN operators o ON o.id = c.operator_id ORDER BY c.role, c.full_name",
    );
    this.crew = crew.map((c) => ({ id: c.id, name: c.full_name, role: c.role, operatorId: c.code, licenceNo: c.licence_no ?? undefined, active: c.is_active }));

    this.assignments.clear();
    const asg = await this.db.query<{ id: string; bus_id: string; bus_is_default: boolean; driver: string | null; conductor: string | null }>(
      `SELECT s.id, s.bus_id, s.bus_is_default,
              max(CASE WHEN sc.role = 'DRIVER' THEN sc.crew_member_id::text END) AS driver,
              max(CASE WHEN sc.role = 'CONDUCTOR' THEN sc.crew_member_id::text END) AS conductor
       FROM schedules s LEFT JOIN schedule_crew sc ON sc.schedule_id = s.id GROUP BY s.id`,
    );
    for (const r of asg) this.assignments.set(r.id, { busId: r.bus_is_default ? undefined : r.bus_id, driverId: r.driver ?? undefined, conductorId: r.conductor ?? undefined });

    await this.loadNetwork();
    await this.loadTemplates();
  }

  /** Read the editable timetable (departure templates and their skipped days) into the catalog. */
  async loadTemplates() {
    const rows = await this.db.query<{ id: string; direction: "ID_TO_TL" | "TL_TO_ID"; time: string; weekdays: number; plate_no: string; bus_class: BusClass; valid_from: string | null; valid_to: string | null }>(
      `SELECT t.id, t.direction, to_char(t.depart_time, 'HH24:MI') AS time, t.weekdays, b.plate_no, t.bus_class,
              to_char(t.valid_from, 'YYYY-MM-DD') AS valid_from, to_char(t.valid_to, 'YYYY-MM-DD') AS valid_to
       FROM timetable_templates t JOIN buses b ON b.id = t.default_bus_id
       ORDER BY t.direction, t.depart_time, t.valid_from NULLS FIRST`,
    );
    const skips = await this.db.query<{ template_id: string; day: string }>("SELECT template_id, to_char(service_date, 'YYYY-MM-DD') AS day FROM timetable_exceptions");
    const byTemplate = new Map<string, Set<string>>();
    for (const s of skips) (byTemplate.get(s.template_id) ?? byTemplate.set(s.template_id, new Set()).get(s.template_id)!).add(s.day);
    setTemplates(
      rows.map((r) => ({
        id: r.id,
        direction: r.direction,
        time: r.time,
        cls: r.bus_class,
        operator: OPERATORS[0],
        bus: r.plate_no,
        weekdays: r.weekdays,
        validFrom: r.valid_from,
        validTo: r.valid_to,
        skip: byTemplate.get(r.id) ?? new Set<string>(),
      })),
    );
  }

  private async loadNetwork() {
    const stops = await this.db.query<{ code: string; minutes_from_origin: number; border_buffer_minutes: number }>(
      `SELECT s.code, rs.minutes_from_origin, rs.border_buffer_minutes FROM route_stops rs
       JOIN stops s ON s.id = rs.stop_id JOIN routes r ON r.id = rs.route_id WHERE r.code = $1 ORDER BY rs.seq`,
      [ROUTE_CODE],
    );
    if (stops.length > 1) {
      LEGS.splice(0, LEGS.length, ...stops.slice(1).map((s, i) => ({ from: stops[i]!.code, to: s.code, minutes: s.minutes_from_origin - stops[i]!.minutes_from_origin })));
      for (const k of Object.keys(BORDER_BUFFER_MIN)) delete BORDER_BUFFER_MIN[k];
      for (const s of stops) if (s.border_buffer_minutes > 0) BORDER_BUFFER_MIN[s.code] = s.border_buffer_minutes;
    }
    const fares = await this.db.query<{ class: BusClass; amount_usd_cents: number }>(
      `SELECT DISTINCT ON (f.class) f.class, f.amount_usd_cents FROM fares f
       JOIN routes r ON r.id = f.route_id JOIN stops a ON a.id = f.from_stop_id JOIN stops z ON z.id = f.to_stop_id
       WHERE r.code = $1 AND a.code = 'KPG' AND z.code = 'DIL' AND f.valid_from <= (now() AT TIME ZONE 'Asia/Makassar')::date
       ORDER BY f.class, f.valid_from DESC`,
      [ROUTE_CODE],
    );
    for (const f of fares) FULL_FARE_USD_CENTS[f.class] = f.amount_usd_cents;
    invalidateNetworkCache();
  }

  // ───────────────────────── fleet & crew ─────────────────────────

  private defaultBusFor(scheduleId: string): Bus | undefined {
    const p = parseScheduleId(scheduleId);
    if (!p) return undefined;
    const tpl = templateForTrip(p.direction, p.time, p.cls, p.date);
    return tpl ? this.buses.find((b) => b.plate === tpl.bus) : undefined;
  }

  effectiveBus(scheduleId: string, defaultPlate?: string): Bus | undefined {
    const a = this.assignments.get(scheduleId);
    if (a?.busId) return this.buses.find((b) => b.id === a.busId);
    return defaultPlate ? this.buses.find((b) => b.plate === defaultPlate) : this.defaultBusFor(scheduleId);
  }

  assignmentFor(scheduleId: string) {
    const a = this.assignments.get(scheduleId) ?? {};
    return {
      bus: this.effectiveBus(scheduleId) ?? null,
      busIsDefault: !a.busId,
      driver: this.crew.find((c) => c.id === a.driverId) ?? null,
      conductor: this.crew.find((c) => c.id === a.conductorId) ?? null,
    };
  }

  /** Full-route departures for `days` days starting at `startDate` (YYYY-MM-DD, WITA calendar). */
  fullRouteTrips(startDate: string, days: number): DepartureDto[] {
    const out: DepartureDto[] = [];
    const [y, m, d] = startDate.split("-").map(Number) as [number, number, number];
    for (let i = 0; i < days; i++) {
      const date = new Date(Date.UTC(y, m - 1, d + i)).toISOString().slice(0, 10);
      out.push(...searchDepartures({ from: "KPG", to: "DIL", date }, new Date(0)), ...searchDepartures({ from: "DIL", to: "KPG", date }, new Date(0)));
    }
    return out.sort((a, b) => a.departsAt.localeCompare(b.departsAt));
  }

  /**
   * Assign bus / driver / conductor to a departure. Rejects:
   *   – a bus or person who is on another trip in the same time window (incl. turnaround / rest),
   *   – a bus of the wrong class, an inactive bus or person, or a person in the wrong role.
   * Pass `null` to clear a field.
   */
  async assign(scheduleId: string, patch: { busId?: string | null; driverId?: string | null; conductorId?: string | null }) {
    const trip = findDeparture(scheduleId);
    if (!trip) throw new NotFoundException("unknown trip");

    const next: Assignment = { ...(this.assignments.get(scheduleId) ?? {}) };
    if (patch.busId !== undefined) next.busId = patch.busId ?? undefined;
    if (patch.driverId !== undefined) next.driverId = patch.driverId ?? undefined;
    if (patch.conductorId !== undefined) next.conductorId = patch.conductorId ?? undefined;

    const bus = next.busId ? this.buses.find((b) => b.id === next.busId) : undefined;
    if (next.busId && !bus) throw new BadRequestException({ code: "UNKNOWN_BUS" });
    if (bus && !bus.active) throw new BadRequestException({ code: "BUS_INACTIVE", plate: bus.plate });
    if (bus && bus.class !== trip.busClass) throw new BadRequestException({ code: "BUS_CLASS_MISMATCH", plate: bus.plate, need: trip.busClass });

    for (const [field, role] of [["driverId", "DRIVER"], ["conductorId", "CONDUCTOR"]] as const) {
      const id = next[field];
      if (!id) continue;
      const c = this.crew.find((x) => x.id === id);
      if (!c || c.role !== role) throw new BadRequestException({ code: "BAD_CREW_ROLE", field });
      if (!c.active) throw new BadRequestException({ code: "CREW_INACTIVE", name: c.name });
    }

    // Overlap check against every other departure in the window, using each one's EFFECTIVE assignment (so the implicit
    // default buses of un-materialised trips count too — the database only sees materialised ones).
    const start = localDateKey(new Date(new Date(trip.departsAt).getTime() - CONFLICT_WINDOW_DAYS * 86_400_000), "WITA");
    const neighbours = this.fullRouteTrips(start, CONFLICT_WINDOW_DAYS * 2 + 2).filter((t) => t.id !== scheduleId);
    const clash = (a: DepartureDto, b: DepartureDto, gapMs: number) => new Date(a.departsAt).getTime() < new Date(b.arrivesAt).getTime() + gapMs && new Date(b.departsAt).getTime() < new Date(a.arrivesAt).getTime() + gapMs;
    const mine = next.busId ?? this.defaultBusFor(scheduleId)?.id;

    for (const other of neighbours) {
      const oa = this.assignments.get(other.id) ?? {};
      const effBusId = oa.busId ?? this.defaultBusFor(other.id)?.id;
      if (mine && effBusId === mine && clash(trip, other, BUS_TURNAROUND_MS)) throw new ConflictException({ code: "BUS_CONFLICT", with: other.id, plate: this.buses.find((b) => b.id === mine)?.plate, departsAt: other.departsAt });
      if (next.driverId && oa.driverId === next.driverId && clash(trip, other, CREW_REST_MS)) throw new ConflictException({ code: "CREW_CONFLICT", role: "DRIVER", with: other.id, name: this.crew.find((c) => c.id === next.driverId)?.name, departsAt: other.departsAt });
      if (next.conductorId && oa.conductorId === next.conductorId && clash(trip, other, CREW_REST_MS)) throw new ConflictException({ code: "CREW_CONFLICT", role: "CONDUCTOR", with: other.id, name: this.crew.find((c) => c.id === next.conductorId)?.name, departsAt: other.departsAt });
    }

    try {
      await this.db.tx(async (c) => {
        await ensureSchedule(c, scheduleId);
        if (patch.busId !== undefined) {
          await c.query("UPDATE schedules SET bus_id = $2, bus_is_default = $3 WHERE id = $1", [scheduleId, next.busId ?? this.defaultBusFor(scheduleId)?.id, !next.busId]);
        }
        for (const [field, role] of [["driverId", "DRIVER"], ["conductorId", "CONDUCTOR"]] as const) {
          if (patch[field] === undefined) continue;
          if (next[field]) {
            await c.query(
              `INSERT INTO schedule_crew (schedule_id, crew_member_id, role) VALUES ($1,$2,$3::crew_role)
               ON CONFLICT (schedule_id, role) DO UPDATE SET crew_member_id = EXCLUDED.crew_member_id`,
              [scheduleId, next[field], role],
            );
          } else {
            await c.query("DELETE FROM schedule_crew WHERE schedule_id = $1 AND role = $2::crew_role", [scheduleId, role]);
          }
        }
      });
    } catch (e) {
      // Backstop: a concurrent assignment slipped past the check above and the database refused it.
      if (isPgError(e, PG.exclusionViolation)) throw new ConflictException({ code: e.constraint?.startsWith("schedules") ? "BUS_CONFLICT" : "CREW_CONFLICT" });
      throw e;
    }

    this.assignments.set(scheduleId, next);
    return this.assignmentFor(scheduleId);
  }

  // ───────────────────────── editable network ─────────────────────────

  network() {
    const order = [LEGS[0]!.from, ...LEGS.map((l) => l.to)];
    return {
      stops: order.map((code, i) => {
        const s = stopByCode(code)!;
        return { ...s, seq: i + 1, borderBufferMinutes: BORDER_BUFFER_MIN[code] ?? 0 };
      }),
      legs: LEGS.map((l, i) => ({ index: i, from: l.from, to: l.to, minutes: l.minutes, km: Math.round(haversineKm(stopByCode(l.from)!, stopByCode(l.to)!)) })),
      fares: { ...FULL_FARE_USD_CENTS },
      totalRunningMinutes: LEGS.reduce((a, l) => a + l.minutes, 0),
      totalBorderMinutes: Object.values(BORDER_BUFFER_MIN).reduce((a, b) => a + b, 0),
    };
  }

  async updateNetwork(patch: { borderBuffers?: Record<string, number>; legMinutes?: Record<string, number>; fares?: Partial<Record<BusClass, number>> }) {
    const borderCodes = STOPS.filter((s) => s.kind === "border").map((s) => s.code);
    for (const [code, mins] of Object.entries(patch.borderBuffers ?? {})) {
      if (!borderCodes.includes(code)) throw new BadRequestException({ code: "NOT_A_BORDER_POST", stop: code });
      if (!Number.isInteger(mins) || mins < 0 || mins > 360) throw new BadRequestException({ code: "BUFFER_OUT_OF_RANGE", stop: code, min: 0, max: 360 });
    }
    for (const [idx, mins] of Object.entries(patch.legMinutes ?? {})) {
      if (!LEGS[Number(idx)]) throw new BadRequestException({ code: "UNKNOWN_LEG", index: idx });
      if (!Number.isInteger(mins) || mins < 5 || mins > 1500) throw new BadRequestException({ code: "LEG_OUT_OF_RANGE", index: idx, min: 5, max: 1500 });
    }
    for (const [cls, cents] of Object.entries(patch.fares ?? {})) {
      if (cls !== "ECONOMY" && cls !== "EXECUTIVE") throw new BadRequestException({ code: "UNKNOWN_CLASS", class: cls });
      if (!Number.isInteger(cents) || cents < 500 || cents > 50_000) throw new BadRequestException({ code: "FARE_OUT_OF_RANGE", class: cls, min: 500, max: 50_000 });
    }

    const buffers = { ...BORDER_BUFFER_MIN, ...(patch.borderBuffers ?? {}) };
    const legs = LEGS.map((l, i) => ({ ...l, minutes: patch.legMinutes?.[String(i)] ?? l.minutes }));
    const order = [legs[0]!.from, ...legs.map((l) => l.to)];

    // Persist first; only change what the running API serves once the database has accepted it.
    await this.db.tx(async (c) => {
      const route = (await c.query<{ id: string }>("SELECT id FROM routes WHERE code = $1", [ROUTE_CODE])).rows[0]!.id;
      let cumulative = 0;
      for (const [i, code] of order.entries()) {
        if (i > 0) cumulative += legs[i - 1]!.minutes;
        await c.query(
          `UPDATE route_stops rs SET minutes_from_origin = $3, border_buffer_minutes = $4
           FROM stops s WHERE rs.route_id = $1 AND rs.stop_id = s.id AND s.code = $2`,
          [route, code, cumulative, buffers[code] ?? 0],
        );
      }
      for (const [cls, cents] of Object.entries(patch.fares ?? {})) {
        await c.query(
          `INSERT INTO fares (route_id, from_stop_id, to_stop_id, class, amount_usd_cents, valid_from)
           SELECT $1, f.id, t.id, $2::bus_class, $3, (now() AT TIME ZONE 'Asia/Makassar')::date FROM stops f, stops t WHERE f.code = 'KPG' AND t.code = 'DIL'
           ON CONFLICT (route_id, from_stop_id, to_stop_id, class, valid_from) DO UPDATE SET amount_usd_cents = EXCLUDED.amount_usd_cents`,
          [route, cls, cents],
        );
      }
    });
    await this.loadNetwork(); // re-read what was stored, so memory and database can't drift
    return this.network();
  }

  // ───────────────────────── telemetry ─────────────────────────

  async recordPosition(input: { plate: string; lat: number; lng: number; speedKmh?: number; headingDeg?: number; accuracyM?: number; recordedAt?: string }): Promise<BusPosition> {
    const bus = this.buses.find((b) => b.plate === input.plate);
    if (!bus) throw new NotFoundException("unknown bus");
    const recordedAt = input.recordedAt ?? new Date().toISOString();
    // A replayed offline point (same bus + timestamp) is ignored, so re-sending a buffer is always safe.
    await this.db.query(
      `INSERT INTO bus_positions (bus_id, location, speed_kmh, heading_deg, accuracy_m, recorded_at)
       VALUES ($1, ST_SetSRID(ST_MakePoint($3, $2), 4326)::geography, $4, $5, $6, $7)
       ON CONFLICT (bus_id, recorded_at) DO NOTHING`,
      [bus.id, input.lat, input.lng, input.speedKmh ?? null, input.headingDeg ?? null, input.accuracyM ?? null, recordedAt],
    );
    return { busId: bus.id, plate: bus.plate, lat: input.lat, lng: input.lng, speedKmh: input.speedKmh, headingDeg: input.headingDeg, accuracyM: input.accuracyM, recordedAt, receivedAt: new Date().toISOString() };
  }

  /** Last known position per bus. An old point replayed late can never become "latest" — we order by when it was recorded. */
  async fleetStatus(now = new Date()) {
    const rows = await this.db.query<{ bus_id: string; lat: number; lng: number; speed_kmh: number | null; heading_deg: number | null; accuracy_m: number | null; recorded_at: Date; received_at: Date }>(
      `SELECT DISTINCT ON (bus_id) bus_id, ST_Y(location::geometry) AS lat, ST_X(location::geometry) AS lng, speed_kmh, heading_deg, accuracy_m, recorded_at, received_at
       FROM bus_positions ORDER BY bus_id, recorded_at DESC`,
    );
    const byBus = new Map(rows.map((r) => [r.bus_id, r]));
    return this.buses.map((b) => {
      const r = byBus.get(b.id);
      const position: BusPosition | null = r
        ? { busId: b.id, plate: b.plate, lat: r.lat, lng: r.lng, speedKmh: r.speed_kmh ?? undefined, headingDeg: r.heading_deg ?? undefined, accuracyM: r.accuracy_m ?? undefined, recordedAt: new Date(r.recorded_at).toISOString(), receivedAt: new Date(r.received_at).toISOString() }
        : null;
      const ageSec = position ? Math.round((now.getTime() - new Date(position.recordedAt).getTime()) / 1000) : null;
      return { bus: b, position, ageSeconds: ageSec, state: ageSec === null ? "NO_SIGNAL" : ageSec <= 300 ? "LIVE" : "STALE" } as const;
    });
  }

  async trail(busId: string): Promise<BusPosition[]> {
    const rows = await this.db.query<{ lat: number; lng: number; speed_kmh: number | null; recorded_at: Date; received_at: Date }>(
      `SELECT ST_Y(location::geometry) AS lat, ST_X(location::geometry) AS lng, speed_kmh, recorded_at, received_at
       FROM bus_positions WHERE bus_id = $1 ORDER BY recorded_at DESC LIMIT 500`,
      [busId],
    );
    const plate = this.buses.find((b) => b.id === busId)?.plate ?? "";
    return rows.reverse().map((r) => ({ busId, plate, lat: r.lat, lng: r.lng, speedKmh: r.speed_kmh ?? undefined, recordedAt: new Date(r.recorded_at).toISOString(), receivedAt: new Date(r.received_at).toISOString() }));
  }

  /** DEV ONLY: scatter the fleet along the route so the map has something to show. */
  async simulateFleet() {
    const route = [LEGS[0]!.from, ...LEGS.map((l) => l.to)].map((c) => stopByCode(c)!);
    const active = this.buses.filter((b) => b.active);
    for (const [i, b] of active.entries()) {
      const t = ((i * 0.37 + 0.1) % 1) * (route.length - 1);
      const k = Math.min(route.length - 2, Math.floor(t));
      const f = t - k;
      await this.recordPosition({ plate: b.plate, lat: route[k]!.lat + (route[k + 1]!.lat - route[k]!.lat) * f, lng: route[k]!.lng + (route[k + 1]!.lng - route[k]!.lng) * f, speedKmh: 40 + i * 7, headingDeg: 90, accuracyM: 12 });
    }
    return this.fleetStatus();
  }
}

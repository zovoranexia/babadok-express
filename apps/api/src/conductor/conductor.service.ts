import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from "@nestjs/common";
import { createHash } from "node:crypto";
import { z } from "zod";
import { ALL_STAGES, PROGRESS_STAGES, busStageIndex, foldJourney, isProgressStage, localDateKey, type Direction, type JourneyStage } from "@babadok/shared";
import { NetworkService } from "../admin/network.service";
import type { StaffIdentity } from "../auth/staff.service";
import { BookingsService } from "../bookings/bookings.service";
import { BORDER_BUFFER_MIN, LEGS, findDeparture, type DepartureDto } from "../catalog/catalog.data";
import { DbService, PG, isPgError } from "../db/db.service";
import { ensureSchedule } from "../db/schedules";
import { verifyTicket } from "../security/ticket-code";
import { estimateEta } from "./eta";
import { JourneyStore } from "./journey.store";

export type CheckinResult = "CHECKED_IN" | "INVALID" | "NON_VERIFIED" | "DUPLICATE";

const iso = z.string().datetime({ offset: true });
const base = { id: z.string().uuid(), tripId: z.string().min(5).max(80) };
export const syncSchema = z.object({
  events: z
    .array(
      z.discriminatedUnion("type", [
        z.object({ ...base, type: z.literal("CHECKIN"), code: z.string().min(1).max(200), scannedAt: iso }),
        z.object({ ...base, type: z.literal("CHECKPOINT"), stage: z.enum(ALL_STAGES as unknown as [string, ...string[]]), passengerIds: z.array(z.string().uuid()).min(1).max(200), recordedAt: iso, note: z.string().max(200).optional(), lat: z.number().min(-90).max(90).optional(), lng: z.number().min(-180).max(180).optional() }),
        z.object({ ...base, type: z.literal("POSITION"), plate: z.string().min(3).max(20), lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180), speedKmh: z.number().min(0).max(200).optional(), headingDeg: z.number().min(0).max(360).optional(), accuracyM: z.number().min(0).max(5000).optional(), recordedAt: iso }),
      ]),
    )
    .min(1)
    .max(500),
});
type SyncEvent = z.infer<typeof syncSchema>["events"][number];

export interface EventResult {
  id: string;
  status: "APPLIED" | "ALREADY_APPLIED" | "REJECTED";
  result?: CheckinResult;
  passengerId?: string;
  reason?: string;
  rejected?: Array<{ passengerId: string; reason: string }>;
}

/** Deterministic UUID from (event, passenger) so a replayed batch maps to the same rows. */
const derivedId = (eventId: string, passengerId: string) => {
  const h = createHash("sha256").update(`${eventId}:${passengerId}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
};

/**
 * Server side of the Conductor app.
 *
 * Design: the phone records what happened (scans, checkpoints, GPS) in its own queue and replays it here whenever it has
 * signal. The SERVER is the authority: it re-verifies every ticket's signature, passport status and trip, decides the result
 * (CHECKED_IN / INVALID / NON_VERIFIED / DUPLICATE) and returns it, and applies events idempotently by client event id, so a
 * retry after a dropped connection can never double-board or double-count anyone. The phone then replaces its snapshot.
 */
@Injectable()
export class ConductorService {
  private readonly log = new Logger(ConductorService.name);

  constructor(
    private readonly db: DbService,
    private readonly bookings: BookingsService,
    private readonly network: NetworkService,
    private readonly journeys: JourneyStore,
  ) {}

  // ───────────────────────── access ─────────────────────────

  private isPrivileged = (s: StaffIdentity) => s.role === "OPERATOR_ADMIN" || s.role === "SUPER_ADMIN";

  /** Conductors may only work on trips they are assigned to; Operations/Super may open any (supervision, support). */
  async canAccess(staff: StaffIdentity, tripId: string): Promise<boolean> {
    if (this.isPrivileged(staff)) return !!findDeparture(tripId);
    const rows = await this.db.query(
      `SELECT 1 FROM schedule_crew sc JOIN crew_members c ON c.id = sc.crew_member_id WHERE sc.schedule_id = $1 AND c.user_id = $2`,
      [tripId, staff.id],
    );
    return rows.length > 0;
  }

  private async assertAccess(staff: StaffIdentity, tripId: string) {
    if (!(await this.canAccess(staff, tripId))) throw new ForbiddenException({ code: "NOT_ASSIGNED" });
  }

  /** May this person report GPS for this bus? (Conductors: only the bus of a trip assigned to them in the last/next 36 h.) */
  async plateAllowed(staff: StaffIdentity, plate: string): Promise<boolean> {
    if (staff.role !== "CONDUCTOR") return true;
    const trips = await this.assignedTripIds(staff, 36);
    return trips.some((id) => findDeparture(id)?.busPlate === plate);
  }

  private async assignedTripIds(staff: StaffIdentity, hours: number): Promise<string[]> {
    const rows = await this.db.query<{ id: string }>(
      `SELECT s.id FROM schedules s JOIN schedule_crew sc ON sc.schedule_id = s.id JOIN crew_members c ON c.id = sc.crew_member_id
       WHERE c.user_id = $1 AND s.status <> 'CANCELLED' AND s.arrives_at > now() - ($2 || ' hours')::interval AND s.departs_at < now() + ($2 || ' hours')::interval
       ORDER BY s.departs_at`,
      [staff.id, String(hours)],
    );
    return rows.map((r) => r.id);
  }

  // ───────────────────────── trips & manifest ─────────────────────────

  private summary(t: DepartureDto) {
    const dir = t.direction;
    return {
      id: t.id,
      direction: dir,
      from: t.from,
      to: t.to,
      departsAt: t.departsAt,
      arrivesAt: t.arrivesAt,
      busPlate: t.busPlate,
      busClass: t.busClass,
      capacity: t.capacity,
      borderStops: t.borderStops,
      stages: PROGRESS_STAGES[dir],
    };
  }

  async trips(staff: StaffIdentity) {
    const ids = this.isPrivileged(staff)
      ? this.network.fullRouteTrips(localDateKey(new Date(Date.now() - 86_400_000), "WITA"), 3).filter((t) => new Date(t.arrivesAt).getTime() > Date.now() - 18 * 3_600_000 && new Date(t.departsAt).getTime() < Date.now() + 40 * 3_600_000).map((t) => t.id)
      : await this.assignedTripIds(staff, 36);
    return ids.map((id) => findDeparture(id)).filter((t): t is DepartureDto => !!t).map((t) => this.summary(t));
  }

  /**
   * Everything the phone needs to work offline: who is on this departure, who may board, and each ticket's HASH.
   * Phones never receive passport numbers or the signing key — scanned codes are matched by hash, and the server re-verifies
   * the real signature when the scan syncs.
   */
  async manifest(staff: StaffIdentity, tripId: string) {
    await this.assertAccess(staff, tripId);
    const trip = findDeparture(tripId);
    if (!trip) throw new NotFoundException("unknown trip");
    const rows = await this.db.query<{ id: string; seat_no: string; full_name: string; nationality: string; passport_status: string; ticket_code: string; reference: string; from_code: string; to_code: string }>(
      `SELECT p.id, p.seat_no, p.full_name, p.nationality, p.passport_status, p.ticket_code, b.reference, b.from_code, b.to_code
       FROM passengers p JOIN bookings b ON b.id = p.booking_id
       WHERE b.schedule_id = $1 AND b.status = 'CONFIRMED' AND p.seat_active ORDER BY p.seat_no`,
      [tripId],
    );
    const states = await this.journeys.states(tripId, trip.direction);
    const passengers = rows
      .map((r) => {
        const j = states.get(r.id) ?? foldJourney(trip.direction, []);
        return { id: r.id, seat: r.seat_no, name: r.full_name, nationality: r.nationality.trim(), reference: r.reference, from: r.from_code, to: r.to_code, passport: r.passport_status, codeHash: createHash("sha256").update(r.ticket_code).digest("hex"), journey: j };
      })
      .sort((a, b) => parseInt(a.seat) - parseInt(b.seat) || a.seat.localeCompare(b.seat));
    return { trip: this.summary(trip), serverTime: new Date().toISOString(), passengers };
  }

  // ───────────────────────── sync ─────────────────────────

  async sync(staff: StaffIdentity, raw: unknown) {
    const parsed = syncSchema.safeParse(raw);
    if (!parsed.success) throw new BadRequestException(parsed.error.flatten());
    const when = (e: SyncEvent) => (e.type === "CHECKIN" ? e.scannedAt : e.recordedAt);
    const events = [...parsed.data.events].sort((a, b) => when(a).localeCompare(when(b))); // apply in the order things happened

    const accessCache = new Map<string, boolean>();
    const results: EventResult[] = [];
    const touched = new Set<string>();

    for (const e of events) {
      if (!accessCache.has(e.tripId)) accessCache.set(e.tripId, await this.canAccess(staff, e.tripId));
      if (!accessCache.get(e.tripId)) {
        results.push({ id: e.id, status: "REJECTED", reason: "NOT_ASSIGNED" });
        continue;
      }
      try {
        const r = e.type === "CHECKIN" ? await this.applyCheckin(staff, e) : e.type === "CHECKPOINT" ? await this.applyCheckpoint(staff, e) : await this.applyPosition(e);
        results.push(r);
        if (r.status !== "REJECTED" && e.type !== "POSITION") touched.add(e.tripId);
      } catch (err) {
        this.log.error(`event ${e.id} failed: ${(err as Error).message}`);
        results.push({ id: e.id, status: "REJECTED", reason: "SERVER_ERROR" }); // the phone keeps it queued and retries
      }
    }

    const manifests: Record<string, Awaited<ReturnType<ConductorService["manifest"]>>> = {};
    for (const tripId of touched) {
      await this.recomputeStatus(tripId);
      manifests[tripId] = await this.manifest(staff, tripId);
    }
    return { results, manifests, serverTime: new Date().toISOString() };
  }

  private clampTime(deviceIso: string): Date {
    const now = Date.now();
    // Phone clocks drift. Never trust a future time, and don't accept events older than two days.
    return new Date(Math.min(now, Math.max(now - 48 * 3_600_000, new Date(deviceIso).getTime())));
  }

  private async applyCheckin(staff: StaffIdentity, e: Extract<SyncEvent, { type: "CHECKIN" }>): Promise<EventResult> {
    const trip = findDeparture(e.tripId);
    if (!trip) return { id: e.id, status: "REJECTED", reason: "UNKNOWN_TRIP" };
    const at = this.clampTime(e.scannedAt);

    return this.db.tx(async (c) => {
      await ensureSchedule(c, e.tripId);
      // Idempotency: a replayed event returns what happened the first time.
      const prior = await c.query<{ result: CheckinResult; passenger_id: string | null }>("SELECT result, passenger_id FROM checkins WHERE client_event_id = $1", [e.id]);
      if (prior.rows[0]) return { id: e.id, status: "ALREADY_APPLIED", result: prior.rows[0].result, passengerId: prior.rows[0].passenger_id ?? undefined } as EventResult;

      // Decide
      const pid = verifyTicket(e.code, this.bookings.ticketKey);
      let result: CheckinResult = "INVALID";
      let passengerId: string | null = null;
      if (pid) {
        const row = (await c.query<{ id: string; passport_status: string; status: string; schedule_id: string }>(
          `SELECT p.id, p.passport_status, b.status, b.schedule_id FROM passengers p JOIN bookings b ON b.id = p.booking_id WHERE p.id = $1 AND p.seat_active`, [pid],
        )).rows[0];
        if (row && row.schedule_id === e.tripId && row.status === "CONFIRMED") {
          passengerId = row.id;
          if (row.passport_status !== "VERIFIED") result = "NON_VERIFIED";
          else if ((await c.query("SELECT 1 FROM checkins WHERE passenger_id = $1 AND result = 'CHECKED_IN'", [row.id])).rows[0]) result = "DUPLICATE";
          else result = "CHECKED_IN";
        }
      }

      const insert = (res: CheckinResult) =>
        c.query("INSERT INTO checkins (passenger_id, schedule_id, scanned_code, result, scanned_by, scanned_at, client_event_id) VALUES ($1,$2,$3,$4,$5,$6,$7)", [passengerId, e.tripId, e.code, res, staff.id, at, e.id]);
      try {
        await c.query("SAVEPOINT ins");
        await insert(result);
      } catch (err) {
        // Two phones boarded the same passenger at the same instant: the database's one-boarding rule decides — this one is the duplicate.
        if (result === "CHECKED_IN" && isPgError(err, PG.uniqueViolation)) {
          await c.query("ROLLBACK TO SAVEPOINT ins");
          result = "DUPLICATE";
          await insert(result);
        } else throw err;
      }
      if (result === "CHECKED_IN") {
        await c.query(
          `INSERT INTO passenger_checkpoints (passenger_id, schedule_id, stage, recorded_by, recorded_at, client_event_id) VALUES ($1,$2,'BOARDED',$3,$4,$5) ON CONFLICT (client_event_id) DO NOTHING`,
          [passengerId, e.tripId, staff.id, at, derivedId(e.id, passengerId!)],
        );
      }
      return { id: e.id, status: "APPLIED", result, passengerId: passengerId ?? undefined } as EventResult;
    });
  }

  private async applyCheckpoint(staff: StaffIdentity, e: Extract<SyncEvent, { type: "CHECKPOINT" }>): Promise<EventResult> {
    const trip = findDeparture(e.tripId);
    if (!trip) return { id: e.id, status: "REJECTED", reason: "UNKNOWN_TRIP" };
    const stage = e.stage as JourneyStage;
    const progress = isProgressStage(trip.direction, stage);
    if (!progress && stage !== "NO_SHOW" && stage !== "HELD_AT_CUSTOMS" && stage !== "BOARDED") return { id: e.id, status: "REJECTED", reason: "WRONG_DIRECTION" };
    if (stage === "BOARDED") return { id: e.id, status: "REJECTED", reason: "USE_CHECKIN" }; // boarding only happens by scanning a valid ticket
    const at = this.clampTime(e.recordedAt);

    return this.db.tx(async (c) => {
      await ensureSchedule(c, e.tripId);
      const members = (await c.query<{ id: string }>(
        `SELECT p.id FROM passengers p JOIN bookings b ON b.id = p.booking_id WHERE b.schedule_id = $1 AND b.status = 'CONFIRMED' AND p.seat_active AND p.id = ANY($2::uuid[])`,
        [e.tripId, e.passengerIds],
      )).rows.map((r) => r.id);
      const states = await this.journeys.states(e.tripId, trip.direction);
      const rejected: Array<{ passengerId: string; reason: string }> = [];
      let applied = 0;

      for (const pid of e.passengerIds) {
        if (!members.includes(pid)) { rejected.push({ passengerId: pid, reason: "NOT_ON_TRIP" }); continue; }
        const j = states.get(pid);
        const boarded = j?.boarded ?? false;
        if (stage === "NO_SHOW" ? boarded : !boarded) { rejected.push({ passengerId: pid, reason: stage === "NO_SHOW" ? "ALREADY_BOARDED" : "NOT_BOARDED" }); continue; }
        const r = await c.query(
          `INSERT INTO passenger_checkpoints (passenger_id, schedule_id, stage, recorded_by, recorded_at, note, location, client_event_id)
           VALUES ($1,$2,$3::checkpoint_stage,$4,$5,$6, CASE WHEN $7::float8 IS NULL THEN NULL ELSE ST_SetSRID(ST_MakePoint($8, $7), 4326)::geography END, $9)
           ON CONFLICT (client_event_id) DO NOTHING`,
          [pid, e.tripId, stage, staff.id, at, e.note ?? null, e.lat ?? null, e.lng ?? null, derivedId(e.id, pid)],
        );
        if (r.rowCount) applied++;
      }
      return { id: e.id, status: applied === 0 && rejected.length === 0 ? "ALREADY_APPLIED" : applied === 0 ? "REJECTED" : "APPLIED", reason: applied === 0 && rejected.length ? "NOTHING_APPLIED" : undefined, rejected: rejected.length ? rejected : undefined } as EventResult;
    });
  }

  private async applyPosition(e: Extract<SyncEvent, { type: "POSITION" }>): Promise<EventResult> {
    const trip = findDeparture(e.tripId);
    if (!trip || trip.busPlate !== e.plate) return { id: e.id, status: "REJECTED", reason: "PLATE_NOT_ON_TRIP" };
    await this.network.recordPosition({ plate: e.plate, lat: e.lat, lng: e.lng, speedKmh: e.speedKmh, headingDeg: e.headingDeg, accuracyM: e.accuracyM, recordedAt: this.clampTime(e.recordedAt).toISOString() });
    return { id: e.id, status: "APPLIED" };
  }

  /** Keep `schedules.status` honest: derived from the furthest stage the on-board passengers have reached (idempotent). */
  private async recomputeStatus(tripId: string) {
    const trip = findDeparture(tripId);
    if (!trip) return;
    const m = await this.manifestPassengers(tripId, trip.direction);
    const idx = busStageIndex(m);
    const anyBoarded = m.some((p) => p.journey.boarded);
    const status = idx >= 3 ? "COMPLETED" : idx === 1 ? "AT_BORDER" : idx >= 0 ? "IN_TRANSIT" : anyBoarded ? "BOARDING" : null;
    if (status) await this.db.query("UPDATE schedules SET status = $2::schedule_status WHERE id = $1 AND status NOT IN ('CANCELLED')", [tripId, status]);
  }

  private async manifestPassengers(tripId: string, direction: Direction) {
    const ids = await this.db.query<{ id: string }>(`SELECT p.id FROM passengers p JOIN bookings b ON b.id = p.booking_id WHERE b.schedule_id = $1 AND b.status = 'CONFIRMED' AND p.seat_active`, [tripId]);
    const states = await this.journeys.states(tripId, direction);
    return ids.map((r) => ({ id: r.id, journey: states.get(r.id) ?? foldJourney(direction, []) }));
  }

  // ───────────────────────── ETA ─────────────────────────

  async eta(staff: StaffIdentity, tripId: string) {
    await this.assertAccess(staff, tripId);
    const trip = findDeparture(tripId);
    if (!trip) throw new NotFoundException("unknown trip");
    const fleet = await this.network.fleetStatus();
    const bus = fleet.find((f) => f.bus.plate === trip.busPlate);
    if (!bus?.position) return { available: false as const, reason: "NO_POSITION" };
    const pax = await this.manifestPassengers(tripId, trip.direction);
    const eta = estimateEta({ direction: trip.direction, legs: LEGS, borderBuffers: BORDER_BUFFER_MIN, position: bus.position, doneStageIndex: busStageIndex(pax), now: new Date(), scheduledArrivalAt: trip.arrivesAt });
    return { available: true as const, ...eta, positionAt: bus.position.recordedAt, positionAgeSeconds: bus.ageSeconds, scheduledArrivalAt: trip.arrivesAt };
  }
}

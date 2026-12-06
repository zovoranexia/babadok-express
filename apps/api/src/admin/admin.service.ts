import { Injectable, NotFoundException } from "@nestjs/common";
import { foldJourney, localDateKey, statusOf } from "@babadok/shared";
import { JourneyStore } from "../conductor/journey.store";
import type { StaffIdentity } from "../auth/staff.service";
import { AuditService } from "../auth/audit.service";
import { BookingStore } from "../bookings/booking.store";
import { BookingsService } from "../bookings/bookings.service";
import { findDeparture } from "../catalog/catalog.data";
import { DbService } from "../db/db.service";
import { ensureSchedule } from "../db/schedules";
import { SeatsService } from "../seats/seats.service";
import type { ManifestRow } from "./manifest-export";
import { NetworkService } from "./network.service";

@Injectable()
export class AdminService {
  constructor(
    private readonly db: DbService,
    private readonly store: BookingStore,
    private readonly bookings: BookingsService,
    private readonly network: NetworkService,
    private readonly seats: SeatsService,
    private readonly audit: AuditService,
    private readonly journeys: JourneyStore,
  ) {}

  // ───────────────────────── trips ─────────────────────────

  async trips(startDate: string, days: number) {
    const list = this.network.fullRouteTrips(startDate, days);
    const counts = await this.db.query<{ schedule_id: string; bookings: number; passengers: number }>(
      `SELECT b.schedule_id, count(DISTINCT b.id) AS bookings, count(p.id) AS passengers
       FROM bookings b JOIN passengers p ON p.booking_id = b.id
       WHERE b.status = 'CONFIRMED' AND b.schedule_id = ANY($1::text[]) GROUP BY b.schedule_id`,
      [list.map((t) => t.id)],
    );
    const byTrip = new Map(counts.map((c) => [c.schedule_id, c]));
    return Promise.all(
      list.map(async (t) => {
        const r = await this.seats.resolve(t.id);
        const snap = r ? await this.seats.engine.snapshot(t.id, r.layout.id, r.all) : null;
        const states = snap ? Object.values(snap.seats) : [];
        const c = byTrip.get(t.id);
        return {
          trip: t,
          assignment: this.network.assignmentFor(t.id),
          occupancy: { capacity: t.capacity, sold: states.filter((s) => s === "SOLD").length, held: states.filter((s) => s === "HELD").length },
          bookings: { count: Number(c?.bookings ?? 0), passengers: Number(c?.passengers ?? 0) },
        };
      }),
    );
  }

  // ───────────────────────── manifest ─────────────────────────

  /** Passengers of CONFIRMED bookings on a trip (any segment). No PII beyond name/nationality — see `passengerDetail` for the rest. */
  async manifest(tripId: string) {
    const trip = findDeparture(tripId);
    if (!trip) throw new NotFoundException("unknown trip");
    const states = await this.journeys.states(tripId, trip.direction);
    const rows = (await this.store.confirmedForTrip(tripId))
      .flatMap((b) =>
        b.passengers.map((p) => ({
          boarding: statusOf(states.get(p.id) ?? foldJourney(trip.direction, [])),
          passengerId: p.id,
          seat: p.seat,
          fullName: p.fullName,
          nationality: p.nationality,
          reference: b.reference,
          channel: b.channel,
          fromCode: b.fromCode,
          toCode: b.toCode,
          status: p.passportStatus,
          hasDocument: !!p.doc,
          reviewNote: p.review?.note ?? null,
          reviewedBy: p.review?.by ?? null,
        })),
      )
      .sort((a, b) => parseInt(a.seat) - parseInt(b.seat) || a.seat.localeCompare(b.seat));
    return { trip, assignment: this.network.assignmentFor(tripId), passengers: rows, summary: summarize(rows.map((r) => r.status), rows.filter((r) => !r.hasDocument).length) };
  }

  /** Full passenger record for the verifier screen: decrypted passport fields + a 5-minute image link. Viewing is audited. */
  async passengerDetail(passengerId: string, staff: StaffIdentity, ip?: string) {
    const hit = await this.bookings.findPassenger(passengerId);
    if (!hit) throw new NotFoundException("passenger not found");
    const { booking, passenger: p } = hit;
    const dec = this.bookings.decryptPassenger(p);
    const link = await this.bookings.presignPassport(p);
    await this.audit.log(staff, "passport.view", "passenger", p.id, { booking: booking.reference, hadImage: !!link }, ip);
    return {
      passengerId: p.id,
      seat: p.seat,
      fullName: p.fullName,
      nationality: p.nationality,
      passportNumber: dec.passportNumber,
      passportExpiry: dec.passportExpiry,
      status: p.passportStatus,
      review: p.review ?? null,
      booking: { reference: booking.reference, tripId: booking.tripId, from: booking.fromCode, to: booking.toCode, channel: booking.channel },
      trip: this.bookings.tripOf(booking),
      document: p.doc ? { contentType: p.doc.contentType, sizeBytes: p.doc.sizeBytes, uploadedAt: p.doc.uploadedAt, fileName: this.bookings.documentName(p), sha256: p.doc.sha256, url: link!.url, urlExpiresAt: link!.expiresAt } : null,
    };
  }

  /** Decrypted rows for an export. The caller audits the export itself. */
  async exportRows(tripId: string): Promise<ManifestRow[]> {
    const dir = findDeparture(tripId)?.direction ?? "ID_TO_TL";
    const states = await this.journeys.states(tripId, dir);
    return (await this.store.confirmedForTrip(tripId)).flatMap((b) =>
      b.passengers.map((p) => {
        // A traveller whose data the retention worker already erased can still appear in an old manifest, without the erased fields.
        const d = p.piiScrubbedAt ? { passportNumber: "—", passportExpiry: "—" } : this.bookings.decryptPassenger(p);
        // Boarding status is what the conductor actually recorded (scan, no-show, held at customs).
        return { seat: p.seat, fullName: p.fullName, passportNumber: d.passportNumber, passportExpiry: d.passportExpiry, nationality: p.nationality, fromCode: b.fromCode, toCode: b.toCode, reference: b.reference, verification: p.passportStatus, boarding: statusOf(states.get(p.id) ?? foldJourney(dir, [])) };
      }),
    );
  }

  /** One row per export: what was handed to which border authority, by whom, how many passengers. */
  async recordExport(tripId: string, authority: string, format: string, count: number, staffId: string) {
    await this.db.tx(async (c) => {
      await ensureSchedule(c, tripId);
      await c.query("INSERT INTO manifests (schedule_id, authority, format, generated_by, passenger_count) VALUES ($1,$2,$3,$4,$5)", [tripId, authority, format, staffId, count]);
    });
  }

  // ───────────────────────── dashboard ─────────────────────────

  async dashboard(now = new Date()) {
    const [t24, rev, perDayRows, pass, crossing, fleet] = await Promise.all([
      this.db.query<{ n: number }>(
        `SELECT coalesce(sum(p.n), 0) AS n FROM bookings b JOIN (SELECT booking_id, count(*) AS n FROM passengers GROUP BY booking_id) p ON p.booking_id = b.id
         WHERE b.status = 'CONFIRMED' AND b.confirmed_at >= $1::timestamptz - interval '24 hours'`, [now.toISOString()]),
      this.db.query<{ currency: "USD" | "IDR"; net: number }>(
        `SELECT currency, sum(amount_minor - refunded_minor) AS net FROM payments
         WHERE status = 'CAPTURED' AND captured_at >= $1::timestamptz - interval '24 hours' GROUP BY currency`, [now.toISOString()]),
      this.db.query<{ d: string; n: number }>(
        `SELECT to_char(b.confirmed_at AT TIME ZONE 'Asia/Makassar', 'YYYY-MM-DD') AS d, sum(p.n) AS n
         FROM bookings b JOIN (SELECT booking_id, count(*) AS n FROM passengers GROUP BY booking_id) p ON p.booking_id = b.id
         WHERE b.status = 'CONFIRMED' AND b.confirmed_at >= $1::timestamptz - interval '8 days' GROUP BY 1`, [now.toISOString()]),
      this.db.query<{ pending: number; awaiting: number; rejected: number; verified: number }>(
        `SELECT count(*) FILTER (WHERE p.passport_status = 'PENDING_REVIEW' AND p.doc_key IS NOT NULL) AS pending,
                count(*) FILTER (WHERE p.doc_key IS NULL) AS awaiting,
                count(*) FILTER (WHERE p.passport_status = 'REJECTED') AS rejected,
                count(*) FILTER (WHERE p.passport_status = 'VERIFIED') AS verified
         FROM passengers p JOIN bookings b ON b.id = p.booking_id WHERE b.status = 'CONFIRMED'`),
      this.db.query<{ schedule_id: string; from_code: string; to_code: string; n: number }>(
        `SELECT b.schedule_id, b.from_code, b.to_code, count(p.id) AS n
         FROM bookings b JOIN passengers p ON p.booking_id = b.id JOIN schedules s ON s.id = b.schedule_id
         WHERE b.status = 'CONFIRMED' AND s.departs_at BETWEEN $1::timestamptz - interval '2 days' AND $1::timestamptz + interval '4 days'
         GROUP BY 1, 2, 3`, [now.toISOString()]),
      this.network.fleetStatus(now),
    ]);

    const revenue: Record<"USD" | "IDR", number> = { USD: 0, IDR: 0 };
    for (const r of rev) revenue[r.currency] = Number(r.net);

    const days = Array.from({ length: 7 }, (_, i) => localDateKey(new Date(now.getTime() - (6 - i) * 86_400_000), "WITA"));
    const byDay = new Map(perDayRows.map((r) => [r.d, Number(r.n)]));

    const today = localDateKey(now, "WITA");
    const trips = this.network.fullRouteTrips(localDateKey(new Date(now.getTime() - 86_400_000), "WITA"), 5);
    const active = trips.filter((t) => new Date(t.departsAt) <= now && now <= new Date(t.arrivesAt));
    const next24 = trips.filter((t) => new Date(t.departsAt) > now && new Date(t.departsAt).getTime() <= now.getTime() + 86_400_000);

    // Border load: confirmed passengers on cross-border segments departing in the next 24 h / 72 h, per gate they pass.
    const gates = new Map<string, { gate: string; name: string; next24h: number; next72h: number }>();
    for (const r of crossing) {
      const dto = findDeparture(r.schedule_id, r.from_code, r.to_code);
      if (!dto || !dto.crossesBorder) continue;
      const dep = new Date(dto.departsAt).getTime();
      if (dep < now.getTime() || dep > now.getTime() + 72 * 3_600_000) continue;
      for (const g of dto.borderStops) {
        const row = gates.get(g.code) ?? { gate: g.code, name: g.name, next24h: 0, next72h: 0 };
        row.next72h += Number(r.n);
        if (dep <= now.getTime() + 86_400_000) row.next24h += Number(r.n);
        gates.set(g.code, row);
      }
    }

    const p = pass[0]!;
    return {
      generatedAt: now.toISOString(),
      today,
      sales: { tickets24h: Number(t24[0]?.n ?? 0), revenue24h: revenue, perDay: days.map((d) => ({ date: d, tickets: byDay.get(d) ?? 0 })) },
      trips: { active: active.map((t) => ({ id: t.id, from: t.from.city, to: t.to.city, departsAt: t.departsAt, arrivesAt: t.arrivesAt })), activeCount: active.length, departingNext24h: next24.length, crossingNext24h: next24.filter((t) => t.crossesBorder).length },
      passports: { pendingReview: Number(p.pending), awaitingUpload: Number(p.awaiting), rejected: Number(p.rejected), verified: Number(p.verified) },
      border: [...gates.values()],
      fleet: { total: fleet.length, live: fleet.filter((f) => f.state === "LIVE").length, stale: fleet.filter((f) => f.state === "STALE").length, noSignal: fleet.filter((f) => f.state === "NO_SIGNAL").length, buses: fleet },
    };
  }
}

function summarize(statuses: string[], missingDocs: number) {
  const count = (s: string) => statuses.filter((x) => x === s).length;
  return { total: statuses.length, verified: count("VERIFIED"), pending: count("PENDING_REVIEW"), rejected: count("REJECTED"), missingDocuments: missingDocs };
}

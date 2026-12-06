import { BadRequestException, Body, Controller, ForbiddenException, Get, Param, Post, Put, Query, StreamableFile, UnsupportedMediaTypeException, UseGuards } from "@nestjs/common";
import { z } from "zod";
import { localDateKey } from "@babadok/shared";
import { AuditService } from "../auth/audit.service";
import { ClientIp, CurrentStaff, Roles, StaffGuard } from "../auth/auth.guard";
import type { StaffIdentity } from "../auth/staff.service";
import { BookingStore } from "../bookings/booking.store";
import { BookingsService } from "../bookings/bookings.service";
import { renderTicketPdf } from "../bookings/ticket-pdf";
import { AdminService } from "./admin.service";
import { AUTHORITIES, CONTENT_TYPE, toCsv, toPdf, toXlsx, type Authority, type ExportFormat } from "./manifest-export";
import { FleetService } from "./fleet.service";
import { NetworkService } from "./network.service";
import { TimetableService } from "./timetable.service";

const OPS = ["OPERATOR_ADMIN"] as const;
const MANIFEST = ["MANIFEST_ADMIN", "OPERATOR_ADMIN"] as const;
const POS = ["AGENT", "OPERATOR_ADMIN"] as const;

const assignmentSchema = z.object({ busId: z.string().nullable().optional(), driverId: z.string().nullable().optional(), conductorId: z.string().nullable().optional() });
const networkSchema = z.object({
  borderBuffers: z.record(z.string(), z.number()).optional(),
  legMinutes: z.record(z.string(), z.number()).optional(),
  fares: z.object({ ECONOMY: z.number().optional(), EXECUTIVE: z.number().optional() }).optional(),
});
const dayStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const newDepartureSchema = z.object({ direction: z.enum(["ID_TO_TL", "TL_TO_ID"]), time: z.string().max(5), weekdays: z.number().int(), busId: z.string().min(1), effectiveFrom: dayStr.optional() });
const changeDepartureSchema = z.object({ time: z.string().max(5).optional(), weekdays: z.number().int().optional(), busId: z.string().min(1).optional(), effectiveFrom: dayStr.optional() });
const endDepartureSchema = z.object({ lastDay: dayStr.optional() });
const skipSchema = z.object({ date: dayStr, reason: z.string().trim().max(120).optional() });
const unskipSchema = z.object({ date: dayStr });
const newCrewSchema = z.object({ name: z.string().max(120), role: z.enum(["DRIVER", "CONDUCTOR"]), licenceNo: z.string().max(60).nullable().optional() });
const crewPatchSchema = z.object({ name: z.string().max(120).optional(), licenceNo: z.string().max(60).nullable().optional(), active: z.boolean().optional(), userId: z.string().uuid().nullable().optional() });
const newBusSchema = z.object({ plate: z.string().max(30), gpsDeviceId: z.string().max(60).nullable().optional() });
const busPatchSchema = z.object({ plate: z.string().max(30).optional(), gpsDeviceId: z.string().max(60).nullable().optional(), active: z.boolean().optional() });
const reviewSchema = z.object({ status: z.enum(["VERIFIED", "REJECTED", "PENDING_REVIEW"]), note: z.string().max(500).optional() });
const posSchema = z.object({
  tripId: z.string().min(5).max(80),
  from: z.string().length(3),
  to: z.string().length(3),
  cashCurrency: z.enum(["USD", "IDR"]),
  holdToken: z.string().min(8).max(64).optional(),
  contact: z.object({ email: z.string().email().optional(), phone: z.string().optional() }).optional(),
  passengers: z.array(z.object({ seat: z.string(), fullName: z.string(), passportNumber: z.string(), nationality: z.string(), passportExpiry: z.string() })).min(1).max(6),
});

/** Staff API. Every route needs a valid staff token; roles narrow it further. Sensitive reads are audit-logged. */
@Controller("admin")
@UseGuards(StaffGuard)
export class AdminController {
  constructor(
    private readonly admin: AdminService,
    private readonly network: NetworkService,
    private readonly timetables: TimetableService,
    private readonly roster: FleetService,
    private readonly bookings: BookingsService,
    private readonly store: BookingStore,
    private readonly audit: AuditService,
  ) {}

  @Get("dashboard")
  dashboard() {
    return this.admin.dashboard();
  }

  // ── trips, crew & fleet ──
  @Get("trips")
  trips(@Query("from") from?: string, @Query("days") days?: string) {
    const start = from && /^\d{4}-\d{2}-\d{2}$/.test(from) ? from : localDateKey(new Date(), "WITA");
    return this.admin.trips(start, Math.min(14, Math.max(1, Number(days) || 7)));
  }

  @Get("fleet")
  fleet() {
    return { buses: this.network.buses, crew: this.network.crew };
  }

  // ── fleet & crew roster ──
  @Get("roster")
  rosterView() {
    return this.roster.view();
  }

  @Post("roster/crew")
  @Roles(...OPS)
  async addCrew(@Body() body: unknown, @CurrentStaff() staff: StaffIdentity, @ClientIp() ip: string) {
    const p = newCrewSchema.safeParse(body);
    if (!p.success) throw new BadRequestException(p.error.flatten());
    const res = await this.roster.addCrew(p.data);
    await this.audit.log(staff, "crew.create", "crew", undefined, { name: p.data.name, role: p.data.role }, ip);
    return res;
  }

  @Post("roster/crew/:id")
  @Roles(...OPS)
  async updateCrew(@Param("id") id: string, @Body() body: unknown, @CurrentStaff() staff: StaffIdentity, @ClientIp() ip: string) {
    const p = crewPatchSchema.safeParse(body);
    if (!p.success) throw new BadRequestException(p.error.flatten());
    const res = await this.roster.updateCrew(id, p.data);
    await this.audit.log(staff, "crew.update", "crew", id, p.data, ip);
    return res;
  }

  @Post("roster/buses")
  @Roles(...OPS)
  async addBus(@Body() body: unknown, @CurrentStaff() staff: StaffIdentity, @ClientIp() ip: string) {
    const p = newBusSchema.safeParse(body);
    if (!p.success) throw new BadRequestException(p.error.flatten());
    const res = await this.roster.addBus(p.data);
    await this.audit.log(staff, "bus.create", "bus", undefined, p.data, ip);
    return res;
  }

  @Post("roster/buses/:id")
  @Roles(...OPS)
  async updateBus(@Param("id") id: string, @Body() body: unknown, @CurrentStaff() staff: StaffIdentity, @ClientIp() ip: string) {
    const p = busPatchSchema.safeParse(body);
    if (!p.success) throw new BadRequestException(p.error.flatten());
    const res = await this.roster.updateBus(id, p.data);
    await this.audit.log(staff, "bus.update", "bus", id, p.data, ip);
    return res;
  }

  @Get("fleet/status")
  fleetStatus() {
    return this.network.fleetStatus();
  }

  @Get("fleet/:busId/trail")
  trail(@Param("busId") busId: string) {
    return this.network.trail(busId);
  }

  @Put("trips/:id/assignment")
  @Roles(...OPS)
  async assign(@Param("id") id: string, @Body() body: unknown, @CurrentStaff() staff: StaffIdentity, @ClientIp() ip: string) {
    const p = assignmentSchema.safeParse(body);
    if (!p.success) throw new BadRequestException(p.error.flatten());
    const res = await this.network.assign(id, p.data);
    await this.audit.log(staff, "schedule.assign", "schedule", id, p.data, ip);
    return res;
  }

  // ── route configurator ──
  @Get("network")
  getNetwork() {
    return this.network.network();
  }

  @Put("network")
  @Roles(...OPS)
  async updateNetwork(@Body() body: unknown, @CurrentStaff() staff: StaffIdentity, @ClientIp() ip: string) {
    const p = networkSchema.safeParse(body);
    if (!p.success) throw new BadRequestException(p.error.flatten());
    const res = await this.network.updateNetwork(p.data);
    await this.audit.log(staff, "network.update", "network", undefined, p.data, ip);
    return res;
  }

  // ── timetable (departure times, weekdays, skipped dates) ──
  @Get("timetable")
  timetable() {
    return this.timetables.view();
  }

  @Post("timetable/departures")
  @Roles(...OPS)
  async addDeparture(@Body() body: unknown, @CurrentStaff() staff: StaffIdentity, @ClientIp() ip: string) {
    const p = newDepartureSchema.safeParse(body);
    if (!p.success) throw new BadRequestException(p.error.flatten());
    const res = await this.timetables.create(p.data);
    await this.audit.log(staff, "timetable.create", "timetable", undefined, p.data, ip);
    return res;
  }

  @Post("timetable/departures/:id")
  @Roles(...OPS)
  async changeDeparture(@Param("id") id: string, @Body() body: unknown, @CurrentStaff() staff: StaffIdentity, @ClientIp() ip: string) {
    const p = changeDepartureSchema.safeParse(body);
    if (!p.success) throw new BadRequestException(p.error.flatten());
    const res = await this.timetables.change(id, p.data);
    await this.audit.log(staff, "timetable.change", "timetable", id, p.data, ip);
    return res;
  }

  @Post("timetable/departures/:id/end")
  @Roles(...OPS)
  async endDeparture(@Param("id") id: string, @Body() body: unknown, @CurrentStaff() staff: StaffIdentity, @ClientIp() ip: string) {
    const p = endDepartureSchema.safeParse(body ?? {});
    if (!p.success) throw new BadRequestException(p.error.flatten());
    const res = await this.timetables.end(id, p.data.lastDay);
    await this.audit.log(staff, "timetable.end", "timetable", id, p.data, ip);
    return res;
  }

  @Post("timetable/departures/:id/skip")
  @Roles(...OPS)
  async skipDay(@Param("id") id: string, @Body() body: unknown, @CurrentStaff() staff: StaffIdentity, @ClientIp() ip: string) {
    const p = skipSchema.safeParse(body);
    if (!p.success) throw new BadRequestException(p.error.flatten());
    const res = await this.timetables.skip(id, p.data.date, p.data.reason, staff.id);
    await this.audit.log(staff, "timetable.skip", "timetable", id, p.data, ip);
    return res;
  }

  @Post("timetable/departures/:id/unskip")
  @Roles(...OPS)
  async unskipDay(@Param("id") id: string, @Body() body: unknown, @CurrentStaff() staff: StaffIdentity, @ClientIp() ip: string) {
    const p = unskipSchema.safeParse(body);
    if (!p.success) throw new BadRequestException(p.error.flatten());
    const res = await this.timetables.unskip(id, p.data.date);
    await this.audit.log(staff, "timetable.unskip", "timetable", id, p.data, ip);
    return res;
  }

  // ── passport verification ──
  @Get("trips/:id/manifest")
  @Roles(...MANIFEST)
  manifest(@Param("id") id: string) {
    return this.admin.manifest(id);
  }

  @Get("passengers/:pid")
  @Roles(...MANIFEST)
  passenger(@Param("pid") pid: string, @CurrentStaff() staff: StaffIdentity, @ClientIp() ip: string) {
    return this.admin.passengerDetail(pid, staff, ip);
  }

  @Post("passengers/:pid/review")
  @Roles(...MANIFEST)
  async review(@Param("pid") pid: string, @Body() body: unknown, @CurrentStaff() staff: StaffIdentity, @ClientIp() ip: string) {
    const p = reviewSchema.safeParse(body);
    if (!p.success) throw new BadRequestException(p.error.flatten());
    const res = await this.bookings.reviewPassport(pid, p.data.status, p.data.note, staff.email);
    await this.audit.log(staff, "passport.review", "passenger", pid, { status: p.data.status, hasNote: !!p.data.note }, ip);
    return res;
  }

  /** Loket agents scan the passport of walk-in passengers. */
  @Post("passengers/:pid/passport")
  @Roles(...POS)
  async scan(@Param("pid") pid: string, @Body() body: unknown, @CurrentStaff() staff: StaffIdentity, @ClientIp() ip: string) {
    if (!Buffer.isBuffer(body)) throw new UnsupportedMediaTypeException();
    const res = await this.bookings.attachPassportAsStaff(pid, body, "scan");
    await this.audit.log(staff, "passport.scan", "passenger", pid, { bytes: body.length }, ip);
    return res;
  }

  // ── manifest export ──
  @Get("trips/:id/export")
  @Roles(...MANIFEST)
  async export(@Param("id") id: string, @Query("authority") authority: string, @Query("format") format: string, @CurrentStaff() staff: StaffIdentity, @ClientIp() ip: string) {
    if (!(AUTHORITIES as readonly string[]).includes(authority)) throw new BadRequestException({ code: "BAD_AUTHORITY", allowed: AUTHORITIES });
    if (!["csv", "xlsx", "pdf"].includes(format)) throw new BadRequestException({ code: "BAD_FORMAT", allowed: ["csv", "xlsx", "pdf"] });
    const { trip } = await this.admin.manifest(id);
    const rows = await this.admin.exportRows(id);
    const meta = { trip, authority: authority as Authority, generatedBy: staff.email, generatedAt: new Date() };
    const fmt = format as ExportFormat;
    const buf = fmt === "csv" ? toCsv(meta.authority, rows) : fmt === "xlsx" ? await toXlsx(meta, rows) : await toPdf(meta, rows);
    await this.admin.recordExport(id, authority, fmt, rows.length, staff.id);
    await this.audit.log(staff, "manifest.export", "schedule", id, { authority, format, passengers: rows.length }, ip);
    const name = `manifest-${authority}-${trip.id}.${fmt}`;
    return new StreamableFile(buf, { type: CONTENT_TYPE[fmt], disposition: `attachment; filename="${name}"`, length: buf.length });
  }

  // ── loket / point of sale ──
  @Post("pos/bookings")
  @Roles(...POS)
  async posSale(@Body() body: unknown, @CurrentStaff() staff: StaffIdentity, @ClientIp() ip: string) {
    const p = posSchema.safeParse(body);
    if (!p.success) throw new BadRequestException(p.error.flatten());
    const res = await this.bookings.createWalkIn({ ...p.data, seats: p.data.passengers.map((x) => x.seat) }, { id: staff.id, email: staff.email });
    await this.audit.log(staff, "pos.sale", "booking", res.booking.reference, { currency: res.cash.currency, amountMinor: res.cash.amountMinor, passengers: res.booking.passengers.length }, ip);
    return res;
  }

  /** Walk-in ticket straight to PDF — agents print it at the counter. */
  @Get("pos/bookings/:ref/ticket.pdf")
  @Roles(...POS)
  async posTicket(@Param("ref") ref: string) {
    const b = await this.store.byReference(ref);
    if (!b || b.channel !== "POS" || b.status !== "CONFIRMED") throw new ForbiddenException();
    const pub = await this.bookings.toPublic(b);
    const pdf = await renderTicketPdf({ reference: pub.reference, locale: "en", trip: pub.trip, passengers: pub.passengers.map((p) => ({ fullName: p.fullName, seat: p.seat, nationality: p.nationality, passportMasked: p.passportMasked, passportStatus: p.passportStatus, ticketCode: p.ticketCode! })) });
    return new StreamableFile(pdf, { type: "application/pdf", disposition: `inline; filename="Babadok-${pub.reference}.pdf"`, length: pdf.length });
  }

  // ── audit & dev ──
  @Get("audit")
  @Roles(...OPS)
  auditLog(@Query("action") action?: string) {
    return this.audit.list({ action, limit: 200 });
  }

  /** DEV ONLY: put the fleet on the map. Disabled in production. */
  @Post("dev/simulate-fleet")
  @Roles(...OPS)
  simulate() {
    if (process.env.NODE_ENV === "production") throw new ForbiddenException();
    return this.network.simulateFleet();
  }
}

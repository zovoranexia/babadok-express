import { Body, Controller, Get, Headers, NotFoundException, Param, Post, Query, StreamableFile, BadRequestException, UnsupportedMediaTypeException } from "@nestjs/common";
import { z } from "zod";
import { BookingsService } from "./bookings.service";
import { renderTicketPdf } from "./ticket-pdf";

const simulateSchema = z.object({ outcome: z.enum(["success", "fail"]) });
const rescheduleSchema = z.object({ tripId: z.string().min(5).max(80) });

/**
 * Customer-facing booking API. A booking is addressed by its short reference AND a secret
 * access token (sent as `x-booking-token`) that only the purchaser received. Until real
 * accounts exist, that token is what "this is my booking" means.
 */
@Controller("bookings")
export class BookingsController {
  constructor(private readonly bookings: BookingsService) {}

  @Post()
  create(@Body() body: unknown) {
    return this.bookings.create(body);
  }

  @Get(":ref")
  get(@Param("ref") ref: string, @Headers("x-booking-token") token?: string) {
    return this.bookings.get(ref, token);
  }

  // ── payments (simulated gateway) ──
  @Post(":ref/payments")
  startPayment(@Param("ref") ref: string, @Headers("x-booking-token") token: string | undefined, @Body() body: unknown) {
    return this.bookings.startPayment(ref, token, body);
  }

  @Post(":ref/payments/:intentId/simulate")
  simulate(@Param("ref") ref: string, @Param("intentId") intentId: string, @Headers("x-booking-token") token: string | undefined, @Body() body: unknown) {
    const parsed = simulateSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.flatten());
    return this.bookings.simulatePayment(ref, token, intentId, parsed.data.outcome);
  }

  // ── cancel / reschedule ──
  @Get(":ref/cancel-quote")
  cancelQuote(@Param("ref") ref: string, @Headers("x-booking-token") token?: string) {
    return this.bookings.cancelQuote(ref, token);
  }

  @Post(":ref/cancel")
  cancel(@Param("ref") ref: string, @Headers("x-booking-token") token?: string) {
    return this.bookings.cancel(ref, token);
  }

  @Get(":ref/reschedule-options")
  rescheduleOptions(@Param("ref") ref: string, @Headers("x-booking-token") token?: string) {
    return this.bookings.rescheduleOptions(ref, token);
  }

  @Post(":ref/reschedule")
  reschedule(@Param("ref") ref: string, @Headers("x-booking-token") token: string | undefined, @Body() body: unknown) {
    const parsed = rescheduleSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.flatten());
    return this.bookings.reschedule(ref, token, parsed.data.tripId);
  }

  // ── passport photo (raw bytes; type is verified from the file's first bytes, not the header) ──
  @Post(":ref/passengers/:pid/passport")
  async uploadPassport(@Param("ref") ref: string, @Param("pid") pid: string, @Headers("x-booking-token") token: string | undefined, @Headers("x-file-name") name: string | undefined, @Body() body: unknown) {
    if (!Buffer.isBuffer(body)) throw new UnsupportedMediaTypeException();
    return this.bookings.attachPassport(ref, token, pid, body, decodeURIComponent(name ?? "upload").slice(0, 200));
  }

  // ── e-ticket ──
  @Get(":ref/ticket.pdf")
  async ticket(@Param("ref") ref: string, @Headers("x-booking-token") token: string | undefined, @Query("passenger") passengerId?: string) {
    const b = await this.bookings.authorize(ref, token);
    if (b.status !== "CONFIRMED") throw new NotFoundException("ticket not available until payment is complete");
    const pub = await this.bookings.toPublic(b);
    const passengers = pub.passengers.filter((p) => !passengerId || p.id === passengerId);
    if (passengers.length === 0) throw new NotFoundException("passenger not found");

    const pdf = await renderTicketPdf({
      reference: pub.reference,
      locale: pub.locale as never,
      trip: pub.trip,
      passengers: passengers.map((p) => ({ fullName: p.fullName, seat: p.seat, nationality: p.nationality, passportMasked: p.passportMasked, passportStatus: p.passportStatus, ticketCode: p.ticketCode! })),
    });
    return new StreamableFile(pdf, { type: "application/pdf", disposition: `attachment; filename="Babadok-${pub.reference}.pdf"`, length: pdf.length });
  }
}

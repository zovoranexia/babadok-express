import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, UnprocessableEntityException } from "@nestjs/common";
import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { SEAT_ID_PATTERN, dualPrice, idrToUsdCents, localDateKey, passengerIntakeSchema, usdCentsToIdr, type PassportReviewStatus } from "@babadok/shared";
import { findDeparture, searchDepartures, type DepartureDto } from "../catalog/catalog.data";
import { FxService } from "../catalog/fx.service";
import { PG, isPgError } from "../db/db.service";
import { ensureSchedule } from "../db/schedules";
import { paymentLines, refundLines, type Currency } from "../finance/ledger";
import { canReschedule, computeRefunds, hoursUntil, refundPercent } from "../finance/refund-policy";
import { METHOD_CURRENCY, createIntent, settle } from "../payments/gateway.sim";
import { blindIndex, decryptField, encryptField, loadKey, passportObjectKey } from "../security/pii-crypto";
import { newBookingReference, signTicket } from "../security/ticket-code";
import { SeatEventsHub } from "../seats/seat-events.hub";
import { SeatsService } from "../seats/seats.service";
import { MAX_DOC_BYTES, ObjectStore, sniffDocType } from "../storage/object-store";
import { tripFacts } from "../workers/messages";
import { enqueue, type Template } from "../workers/outbox";
import { BookingStore, CommitThen, type TxContext } from "./booking.store";
import type { BookingRecord, PassengerRecord, PaymentRecord } from "./types";

export type { BookingRecord, BookingStatus, PassengerRecord } from "./types";

/** Platform commission, basis points. Real value comes from `operators.commission_bps` once per-operator splits are wired. */
const COMMISSION_BPS = 1000;

export const createBookingSchema = z.object({
  tripId: z.string().min(5).max(80),
  from: z.string().length(3).toUpperCase(),
  to: z.string().length(3).toUpperCase(),
  holdToken: z.string().min(8).max(64),
  locale: z.enum(["en", "tet", "pt", "id"]).default("en"),
  contact: z.object({
    email: z.string().email().max(200).optional(),
    phone: z.string().regex(/^\+?[0-9 ()-]{7,20}$/).optional(),
  }),
  passengers: z
    .array(
      z.object({
        seat: z.string().regex(SEAT_ID_PATTERN),
        fullName: z.string(),
        passportNumber: z.string(),
        nationality: z.string(),
        passportExpiry: z.string(),
      }),
    )
    .min(1)
    .max(6),
});
/** Online bookings must leave a way to reach the traveller; walk-in (loket) sales may not. */
const hasContact = (d: { contact: { email?: string; phone?: string } }) => !!d.contact.email || !!d.contact.phone;

export const intentSchema = z.object({
  method: z.enum(["QRIS", "BANK_VA", "EWALLET", "CARD", "TL_BANK"]),
  provider: z.string().max(40).optional(),
  /** Minor units of the method's own currency. Omit to pay everything still due. */
  amountMinor: z.number().int().positive().optional(),
});

type WalkInInput = {
  tripId: string;
  from: string;
  to: string;
  seats: string[];
  holdToken?: string;
  passengers: Array<{ seat: string; fullName: string; passportNumber: string; nationality: string; passportExpiry: string }>;
  contact?: { email?: string; phone?: string };
  cashCurrency: Currency;
};

@Injectable()
export class BookingsService {
  private readonly log = new Logger(BookingsService.name);
  private readonly piiKey: Buffer;
  private readonly bidxKey: Buffer;
  readonly ticketKey: Buffer;

  constructor(
    private readonly fx: FxService,
    private readonly seats: SeatsService,
    hub: SeatEventsHub,
    readonly store: BookingStore,
    private readonly objects: ObjectStore,
  ) {
    this.piiKey = loadKey(process.env.PII_ENCRYPTION_KEY, "PII_ENCRYPTION_KEY");
    this.bidxKey = loadKey(process.env.PII_BLIND_INDEX_KEY, "PII_BLIND_INDEX_KEY");
    this.ticketKey = loadKey(process.env.TICKET_SIGNING_KEY, "TICKET_SIGNING_KEY");

    // A hold that lapses in Redis ends the unpaid booking that owned it.
    hub.onSeatExpired((tripId, seat) => this.store.expirePendingForSeat(tripId, seat));
  }

  // ───────────────────────── create ─────────────────────────

  async create(raw: unknown, opts: { channel?: "WEB" | "POS"; agentId?: string } = {}) {
    const parsed = createBookingSchema.safeParse(raw);
    if (!parsed.success) throw new BadRequestException(parsed.error.flatten());
    const input = parsed.data;
    const channel = opts.channel ?? "WEB";
    if (channel === "WEB" && !hasContact(input)) throw new BadRequestException({ code: "CONTACT_REQUIRED" });

    const trip = findDeparture(input.tripId, input.from, input.to);
    if (!trip) throw new NotFoundException("unknown trip");
    if (new Date(trip.departsAt).getTime() < Date.now() + 15 * 60_000) throw new ConflictException({ code: "DEPARTED_OR_CLOSING" });

    const seatsInBooking = input.passengers.map((p) => p.seat);
    if (new Set(seatsInBooking).size !== seatsInBooking.length) throw new BadRequestException("duplicate seat");

    if (!(await this.seats.engine.ownsAll(trip.id, seatsInBooking, input.holdToken))) throw new ConflictException({ code: "HOLD_EXPIRED" });

    // Authoritative passenger validation — the SAME schema the browser used.
    const travelDate = localDateKey(trip.departsAt, trip.from.zone);
    const schema = passengerIntakeSchema(travelDate);
    const issues: Array<{ index: number; field: string; code: string }> = [];
    const clean = input.passengers.map((p, index) => {
      const r = schema.safeParse(p);
      if (!r.success) {
        for (const i of r.error.issues) issues.push({ index, field: String(i.path[0] ?? ""), code: i.message });
        return null;
      }
      return { seat: p.seat, ...r.data };
    });
    if (issues.length > 0) throw new UnprocessableEntityException({ code: "INVALID_PASSENGERS", issues });
    const valid = clean.filter((c): c is NonNullable<typeof c> => c !== null);

    const bidx = valid.map((v) => blindIndex(v.passportNumber, this.bidxKey).toString("hex"));
    if (new Set(bidx).size !== bidx.length) throw new UnprocessableEntityException({ code: "INVALID_PASSENGERS", issues: [{ index: 0, field: "passportNumber", code: "duplicate_passport" }] });

    const rate = await this.fx.current();
    const accessToken = randomBytes(32).toString("base64url");

    const passengers: PassengerRecord[] = valid.map((v) => {
      const pid = randomUUID();
      return {
        id: pid,
        seat: v.seat,
        fullName: v.fullName,
        nationality: v.nationality,
        passportNumberEnc: encryptField(v.passportNumber, this.piiKey, `passengers:${pid}:passport_number`),
        passportNumberBidx: blindIndex(v.passportNumber, this.bidxKey),
        passportExpiryEnc: encryptField(v.passportExpiry, this.piiKey, `passengers:${pid}:passport_expiry`),
        passportStatus: "PENDING_REVIEW",
        ticketCode: signTicket(pid, this.ticketKey),
      };
    });

    const booking: BookingRecord = {
      id: randomUUID(),
      channel,
      agentId: opts.agentId,
      reference: newBookingReference(),
      tokenHash: createHash("sha256").update(accessToken).digest(),
      tripId: trip.id,
      fromCode: trip.from.code,
      toCode: trip.to.code,
      status: "PENDING_PAYMENT",
      seats: seatsInBooking,
      holdToken: input.holdToken,
      locale: input.locale,
      contact: input.contact,
      fx: rate, // frozen: whatever the customer sees now is what the ledger will use
      totalUsdCents: trip.fareUsdCents * passengers.length,
      passengers,
      payments: [],
      createdAt: new Date().toISOString(),
      rescheduledCount: 0,
    };

    // Reference collisions (1 in ~887M per pair) are astronomically rare; retry a few times anyway.
    for (let attempt = 0; ; attempt++) {
      try {
        await this.store.insertNew(booking);
        break;
      } catch (e) {
        if (isPgError(e, PG.uniqueViolation)) {
          if (e.constraint === "bookings_reference_key" && attempt < 4) {
            booking.reference = newBookingReference();
            continue;
          }
          throw new ConflictException({ code: "SEAT_TAKEN" });
        }
        throw e;
      }
    }
    return { accessToken, booking: await this.toPublic(booking) };
  }

  // ───────────────────────── read ─────────────────────────

  /** Booking references are short codes, so every access needs the secret token issued at creation. */
  async authorize(reference: string, token: string | undefined): Promise<BookingRecord> {
    const b = await this.store.byReference(reference);
    const given = createHash("sha256").update(token ?? "").digest();
    // Same 404 for "no such booking" and "wrong token" — no oracle for enumerating references.
    if (!b || !token || !timingSafeEqual(given, b.tokenHash)) throw new NotFoundException("booking not found");
    return b;
  }

  async get(reference: string, token: string | undefined) {
    return this.toPublic(await this.authorize(reference, token));
  }

  tripOf(b: BookingRecord): DepartureDto {
    const t = findDeparture(b.tripId, b.fromCode, b.toCode);
    if (!t) throw new NotFoundException("trip no longer exists");
    return t;
  }

  /** Decrypts for the ticket PDF only; the API never returns the full passport number. */
  passportLast3(p: PassengerRecord): string {
    if (!p.passportNumberEnc) return ""; // scrubbed by the retention worker
    return decryptField(p.passportNumberEnc, this.piiKey, `passengers:${p.id}:passport_number`).slice(-3);
  }

  private paidUsd(b: BookingRecord): number {
    return b.payments.filter((p) => p.status === "CAPTURED").reduce((a, p) => a + p.usdEquivalentCents, 0);
  }

  async toPublic(b: BookingRecord) {
    const trip = this.tripOf(b);
    const now = new Date();
    const paid = this.paidUsd(b);
    const dueUsd = b.status === "PENDING_PAYMENT" ? Math.max(0, b.totalUsdCents - paid) : 0;
    const holdTtl = b.status === "PENDING_PAYMENT" ? await this.seats.engine.minHoldTtl(b.tripId, b.seats) : 0;
    const confirmed = b.status === "CONFIRMED";

    return {
      reference: b.reference,
      channel: b.channel,
      status: b.status,
      createdAt: b.createdAt,
      confirmedAt: b.confirmedAt,
      locale: b.locale,
      contact: b.contact,
      trip,
      seats: b.seats,
      fx: b.fx,
      total: dualPrice(b.totalUsdCents, b.fx),
      paidUsdCents: paid,
      due: { usdCents: dueUsd, idr: dueUsd === 0 ? 0 : usdCentsToIdr(dueUsd, b.fx) },
      holdExpiresAt: holdTtl > 0 ? new Date(now.getTime() + holdTtl * 1000).toISOString() : null,
      passengers: b.passengers.map((p) => ({
        id: p.id,
        seat: p.seat,
        fullName: p.fullName,
        nationality: p.nationality,
        passportMasked: `••••${this.passportLast3(p)}`,
        passportStatus: p.passportStatus,
        reviewNote: p.passportStatus === "REJECTED" ? p.review?.note ?? null : null,
        hasDocument: !!p.doc,
        ticketCode: confirmed ? p.ticketCode : null,
      })),
      payments: b.payments.map((p) => ({ id: p.id, method: p.method, provider: p.provider, currency: p.currency, amountMinor: p.amountMinor, status: p.status, createdAt: p.createdAt, refundedMinor: p.refundedMinor })),
      cancellation: b.cancellation ? { ...b.cancellation, cancelledAt: b.cancelledAt } : null,
      policy: confirmed
        ? {
            hoursUntilDeparture: Math.floor(hoursUntil(trip.departsAt, now) * 10) / 10,
            refundPercentNow: refundPercent(trip.departsAt, now),
            canReschedule: canReschedule(trip.departsAt, now, b.rescheduledCount),
          }
        : null,
    };
  }

  // ───────────────────────── payments ─────────────────────────

  async startPayment(reference: string, token: string | undefined, raw: unknown) {
    await this.authorize(reference, token);
    const parsed = intentSchema.safeParse(raw);
    if (!parsed.success) throw new BadRequestException(parsed.error.flatten());
    const { method, provider } = parsed.data;

    const out = await this.store.withBooking(reference, async (b) => {
      this.assertPayable(b);
      const currency = METHOD_CURRENCY[method];
      const dueUsd = b.totalUsdCents - this.paidUsd(b);
      const maxMinor = currency === "USD" ? dueUsd : usdCentsToIdr(dueUsd, b.fx);
      const amountMinor = parsed.data.amountMinor ?? maxMinor;
      if (amountMinor > maxMinor) throw new BadRequestException({ code: "AMOUNT_EXCEEDS_DUE", maxMinor });

      const intent = createIntent({ bookingRef: b.reference, method, provider, amountMinor });
      b.payments.push({ id: intent.id, method, provider, currency, amountMinor, usdEquivalentCents: 0, status: "PENDING", createdAt: intent.createdAt, refundedMinor: 0, intent });
      return { intent: { id: intent.id, method, currency, amountMinor, instructions: intent.instructions }, booking: await this.toPublic(b) };
    });
    if (!out) throw new NotFoundException("booking not found");
    return out;
  }

  private assertPayable(b: BookingRecord) {
    if (b.status === "EXPIRED") throw new ConflictException({ code: "HOLD_EXPIRED" });
    if (b.status !== "PENDING_PAYMENT") throw new ConflictException({ code: "NOT_PAYABLE", status: b.status });
  }

  async simulatePayment(reference: string, token: string | undefined, intentId: string, outcome: "success" | "fail") {
    await this.authorize(reference, token);

    const out = await this.store.withBooking(reference, async (b, ctx) => {
      const pay = b.payments.find((p) => p.id === intentId);
      if (!pay) throw new NotFoundException("payment not found");

      // Idempotent replay: an already-settled intent just reports its result.
      if (pay.status !== "PENDING") return { payment: this.publicPayment(pay), booking: await this.toPublic(b) };

      this.assertPayable(b);

      // Never take money for seats the customer has already lost.
      if (!(await this.seats.engine.ownsAll(b.tripId, b.seats, b.holdToken))) {
        pay.status = "FAILED";
        pay.intent = { ...pay.intent, status: "FAILED", failureReason: "hold_expired" };
        b.status = "EXPIRED";
        throw new CommitThen(new ConflictException({ code: "HOLD_EXPIRED" }));
      }

      pay.intent = settle(pay.intent, outcome);
      if (pay.intent.status === "FAILED") {
        pay.status = "FAILED";
        return { payment: this.publicPayment(pay), booking: await this.toPublic(b) };
      }

      // Capture. Recompute what's still due NOW (another leg may have landed since the intent was created).
      const dueUsd = b.totalUsdCents - this.paidUsd(b);
      let eq: number;
      if (pay.currency === "USD") {
        eq = pay.amountMinor;
      } else {
        const dueIdr = usdCentsToIdr(dueUsd, b.fx);
        eq = pay.amountMinor >= dueIdr ? dueUsd : Math.min(dueUsd, idrToUsdCents(pay.amountMinor, b.fx));
      }
      if (dueUsd <= 0 || eq > dueUsd) {
        pay.status = "FAILED";
        throw new CommitThen(new ConflictException({ code: "ALREADY_PAID" }));
      }

      pay.status = "CAPTURED";
      pay.gatewayRef = pay.intent.gatewayRef;
      pay.usdEquivalentCents = eq;
      pay.capturedAt = new Date().toISOString();
      ctx.ledger("PAYMENT", pay.id, paymentLines(pay.currency, pay.amountMinor, COMMISSION_BPS));

      if (this.paidUsd(b) >= b.totalUsdCents) await this.finalize(b, ctx);
      return { payment: this.publicPayment(pay), booking: await this.toPublic(b) };
    });
    if (!out) throw new NotFoundException("booking not found");
    return out;
  }

  private publicPayment(p: PaymentRecord) {
    return { id: p.id, method: p.method, currency: p.currency, amountMinor: p.amountMinor, status: p.status, failureReason: p.intent.failureReason };
  }

  /** Fully paid → promote the Redis holds to SOLD atomically. If that fails (race / expiry), every payment is refunded. */
  private async finalize(b: BookingRecord, ctx: TxContext) {
    const res = await this.seats.engine.confirm(b.tripId, b.seats, b.holdToken);
    if (!res.ok) {
      this.refundEverything(b, ctx);
      b.status = "EXPIRED";
      throw new CommitThen(new ConflictException({ code: "SEAT_LOST", seat: res.seat, refunded: true }));
    }
    // If the database commit fails after Redis marked the seats sold, put them back on sale.
    const { tripId, seats } = b;
    ctx.onRollback(() => this.seats.engine.unsell(tripId, seats));
    b.status = "CONFIRMED";
    b.confirmedAt = new Date().toISOString();
    await this.notify(ctx, b, "ticket.confirmed", `ticket.confirmed:${b.id}`);
  }

  /**
   * Queue a message for the comms worker in the SAME transaction as the change it announces (transactional outbox): it is sent
   * if and only if the change commits. Contact-less bookings (loket walk-ins) queue nothing.
   */
  private async notify(ctx: TxContext, b: BookingRecord, template: Template, dedupeKey: string, extra: Record<string, unknown> = {}) {
    if (!b.contact.email && !b.contact.phone) return;
    await enqueue(ctx.client, {
      bookingId: b.id,
      template,
      locale: b.locale,
      contact: b.contact,
      payload: { ref: b.reference, ...tripFacts(this.tripOf(b), b.locale, b.seats), ...extra },
      dedupeKey,
    });
  }

  private refundEverything(b: BookingRecord, ctx: TxContext) {
    for (const r of computeRefunds(b.payments.filter((p) => p.status === "CAPTURED").map((p) => ({ id: p.id, currency: p.currency, amountMinor: p.amountMinor })), 100)) {
      ctx.ledger("REFUND", r.paymentId, refundLines(r.currency, r.refundMinor, COMMISSION_BPS));
      const p = b.payments.find((x) => x.id === r.paymentId);
      if (p) p.refundedMinor += r.refundMinor;
    }
  }

  // ───────────────────────── cancel / reschedule ─────────────────────────

  private quoteFor(b: BookingRecord) {
    if (b.status !== "CONFIRMED") throw new ConflictException({ code: "NOT_CANCELLABLE", status: b.status });
    const percent = refundPercent(this.tripOf(b).departsAt, new Date());
    const refunds = computeRefunds(b.payments.filter((p) => p.status === "CAPTURED").map((p) => ({ id: p.id, currency: p.currency, amountMinor: p.amountMinor })), percent);
    return { percent, refunds };
  }

  async cancelQuote(reference: string, token: string | undefined) {
    const q = this.quoteFor(await this.authorize(reference, token));
    return { percent: q.percent, refunds: q.refunds.map((r) => ({ currency: r.currency, amountMinor: r.refundMinor })) };
  }

  async cancel(reference: string, token: string | undefined) {
    await this.authorize(reference, token);
    const out = await this.store.withBooking(reference, async (b, ctx) => {
      const q = this.quoteFor(b);
      for (const r of q.refunds) {
        ctx.ledger("REFUND", r.paymentId, refundLines(r.currency, r.refundMinor, COMMISSION_BPS));
        const p = b.payments.find((x) => x.id === r.paymentId);
        if (p) p.refundedMinor += r.refundMinor;
      }
      b.status = "CANCELLED";
      b.cancelledAt = new Date().toISOString();
      b.cancellation = { percent: q.percent, refunds: q.refunds.map((r) => ({ currency: r.currency, amountMinor: r.refundMinor })) };
      await this.notify(ctx, b, "booking.cancelled", `booking.cancelled:${b.id}`, { percent: q.percent });
      return { pub: await this.toPublic(b), tripId: b.tripId, seats: [...b.seats] };
    });
    if (!out) throw new NotFoundException("booking not found");
    // Only after the cancellation is committed do the seats go back on sale.
    await this.seats.engine.unsell(out.tripId, out.seats);
    return out.pub;
  }

  /** Same-route, same-class departures with enough seats, in the next 14 days. */
  private optionsFor(b: BookingRecord) {
    if (b.status !== "CONFIRMED") throw new ConflictException({ code: "NOT_RESCHEDULABLE", status: b.status });
    const trip = this.tripOf(b);
    if (!canReschedule(trip.departsAt, new Date(), b.rescheduledCount)) return { allowed: false as const, options: [] as DepartureDto[] };

    const options: DepartureDto[] = [];
    for (let i = 0; i <= 14; i++) {
      const date = localDateKey(new Date(Date.now() + i * 86_400_000), trip.from.zone);
      for (const d of searchDepartures({ from: b.fromCode, to: b.toCode, date, busClass: trip.busClass, passengers: b.seats.length })) {
        if (d.id !== b.tripId && !options.some((o) => o.id === d.id) && hoursUntil(d.departsAt, new Date()) >= 2) options.push(d);
      }
    }
    return { allowed: true as const, options: options.slice(0, 12) };
  }

  async rescheduleOptions(reference: string, token: string | undefined) {
    const b = await this.authorize(reference, token);
    const o = this.optionsFor(b);
    return { allowed: o.allowed, options: o.options.map((x) => ({ ...x, price: dualPrice(x.fareUsdCents, b.fx) })) };
  }

  async reschedule(reference: string, token: string | undefined, newTripId: string) {
    await this.authorize(reference, token);
    const out = await this.store.withBooking(reference, async (b, ctx) => {
      const opts = this.optionsFor(b);
      if (!opts.allowed) throw new ForbiddenException({ code: "RESCHEDULE_NOT_ALLOWED" });
      if (!opts.options.some((o) => o.id === newTripId)) throw new BadRequestException({ code: "TRIP_NOT_ELIGIBLE" });

      const resolved = await this.seats.resolve(newTripId);
      if (!resolved) throw new NotFoundException("unknown trip");
      const { all, layout } = resolved;
      const n = b.seats.length;
      const newToken = randomUUID();

      // Prefer the same seat numbers; otherwise take the first free ones. Retry if someone grabs a seat mid-way.
      for (let attempt = 0; attempt < 4; attempt++) {
        const snap = await this.seats.engine.snapshot(newTripId, layout.id, all);
        const free = all.filter((s) => snap.seats[s] === "AVAILABLE");
        const preferred = b.seats.filter((s) => free.includes(s));
        const pick = [...preferred, ...free.filter((s) => !preferred.includes(s))].slice(0, n);
        if (pick.length < n) throw new ConflictException({ code: "NO_SEATS" });

        if (!(await this.seats.engine.hold(newTripId, pick, newToken)).ok) continue;
        if (!(await this.seats.engine.confirm(newTripId, pick, newToken)).ok) continue;
        ctx.onRollback(() => this.seats.engine.unsell(newTripId, pick)); // if the DB commit fails, the new seats go back on sale

        await ensureSchedule(ctx.client, newTripId);
        const oldTrip = b.tripId;
        const oldSeats = b.seats;
        // Keep each passenger's relative order: first passenger gets the first new seat, etc.
        b.passengers.forEach((p, i) => (p.seat = pick[i]!));
        b.seats = pick;
        b.tripId = newTripId;
        b.holdToken = newToken;
        b.rescheduledCount += 1;
        await this.notify(ctx, b, "ticket.rescheduled", `ticket.rescheduled:${b.id}:${b.rescheduledCount}`);
        return { pub: await this.toPublic(b), oldTrip, oldSeats };
      }
      throw new ConflictException({ code: "NO_SEATS" });
    });
    if (!out) throw new NotFoundException("booking not found");
    await this.seats.engine.unsell(out.oldTrip, out.oldSeats); // only after the move is committed
    return out.pub;
  }

  // ───────────────────────── passport documents ─────────────────────────

  /** Customer uploads the photo page of one passenger's passport. Re-uploading after a rejection puts it back in the review queue. */
  async attachPassport(reference: string, token: string | undefined, passengerId: string, buf: Buffer, originalName: string) {
    await this.authorize(reference, token);
    return this.attach(reference, passengerId, buf, originalName, true);
  }

  /** Loket agents scan the passport of walk-in passengers; same validation as customer uploads. */
  async attachPassportAsStaff(passengerId: string, buf: Buffer, originalName: string) {
    const hit = await this.store.findPassenger(passengerId);
    if (!hit) throw new NotFoundException("passenger not found");
    return this.attach(hit.booking.reference, passengerId, buf, originalName, false);
  }

  private async attach(reference: string, passengerId: string, buf: Buffer, originalName: string, customer: boolean) {
    const out = await this.store.withBooking(reference, async (b, ctx) => {
      if (customer && (b.status === "CANCELLED" || b.status === "EXPIRED")) throw new ConflictException({ code: "NOT_EDITABLE", status: b.status });
      const p = b.passengers.find((x) => x.id === passengerId);
      if (!p) throw new NotFoundException("passenger not found");

      if (buf.length === 0 || buf.length > MAX_DOC_BYTES) throw new BadRequestException({ code: "BAD_FILE_SIZE", maxBytes: MAX_DOC_BYTES });
      const type = sniffDocType(buf);
      if (!type) throw new BadRequestException({ code: "UNSUPPORTED_FILE_TYPE" });

      const key = passportObjectKey(originalName, this.bidxKey);
      await this.objects.put(key, buf, type);
      ctx.onRollback(() => this.objects.remove(key)); // don't leave an orphan if the DB commit fails

      const oldKey = p.doc?.key;
      p.doc = {
        key,
        contentType: type,
        sizeBytes: buf.length,
        sha256: createHash("sha256").update(buf).digest("hex"),
        nameEnc: encryptField(originalName.slice(0, 200), this.piiKey, `passengers:${p.id}:doc_name`),
        uploadedAt: new Date().toISOString(),
      };
      if (p.passportStatus === "REJECTED") p.passportStatus = "PENDING_REVIEW";
      return { oldKey, result: { ok: true, contentType: type, sizeBytes: buf.length } };
    });
    if (!out) throw new NotFoundException("booking not found");
    if (out.oldKey) await this.objects.remove(out.oldKey).catch((e) => this.log.warn(`could not delete replaced object: ${(e as Error).message}`));
    return out.result;
  }

  // ───────────────────────── staff / back-office ─────────────────────────

  findPassenger(passengerId: string) {
    return this.store.findPassenger(passengerId);
  }

  /** Decrypts passport fields. Every call site must be audited (passport.view / manifest.export). */
  decryptPassenger(p: PassengerRecord): { passportNumber: string; passportExpiry: string } {
    if (!p.passportNumberEnc || !p.passportExpiryEnc) throw new ConflictException({ code: "PII_SCRUBBED" });
    return {
      passportNumber: decryptField(p.passportNumberEnc, this.piiKey, `passengers:${p.id}:passport_number`),
      passportExpiry: decryptField(p.passportExpiryEnc, this.piiKey, `passengers:${p.id}:passport_expiry`),
    };
  }

  documentName(p: PassengerRecord): string | null {
    return p.doc ? decryptField(p.doc.nameEnc, this.piiKey, `passengers:${p.id}:doc_name`) : null;
  }

  presignPassport(p: PassengerRecord) {
    return p.doc ? this.objects.presignGet(p.doc.key) : null;
  }

  /** Staff decision on a passport. REJECTED needs a reason (shown to the traveller); decisions are idempotent. */
  async reviewPassport(passengerId: string, status: PassportReviewStatus, note: string | undefined, staffEmail: string) {
    const hit = await this.store.findPassenger(passengerId);
    if (!hit) throw new NotFoundException("passenger not found");
    if (status === "REJECTED" && !note?.trim()) throw new BadRequestException({ code: "REASON_REQUIRED" });

    await this.store.withBooking(hit.booking.reference, async (b, ctx) => {
      const p = b.passengers.find((x) => x.id === passengerId)!;
      if (status === "VERIFIED" && !p.doc) throw new ConflictException({ code: "NO_DOCUMENT" });
      p.passportStatus = status;
      p.review = { status, note: note?.trim(), by: staffEmail, at: new Date().toISOString() };
      await this.notify(ctx, b, "passport.reviewed", `passport.reviewed:${p.id}:${p.review.at}`, { seat: p.seat, status, note: p.review.note ?? "" });
    });
    return { passengerId, status };
  }

  /**
   * Walk-in sale at the loket: hold → book → take cash → confirm. Cash is booked to the ledger like any other payment
   * (in the currency the agent actually received), and the seats are only sold if the hold still stands.
   */
  async createWalkIn(input: WalkInInput, agent: { id: string; email: string }) {
    const trip = findDeparture(input.tripId, input.from.toUpperCase(), input.to.toUpperCase());
    if (!trip) throw new NotFoundException("unknown trip");

    // The loket screen holds seats while the agent types; accept that hold, or take one now for API callers.
    const holdToken = input.holdToken ?? randomUUID();
    const ownHold = !input.holdToken;
    if (ownHold) {
      const held = await this.seats.engine.hold(trip.id, input.seats, holdToken);
      if (!held.ok) throw new ConflictException({ code: held.reason === "SOLD" ? "SEAT_SOLD" : "SEAT_HELD", seat: held.seat });
    }

    let created: Awaited<ReturnType<BookingsService["create"]>>;
    try {
      created = await this.create({ tripId: trip.id, from: input.from, to: input.to, holdToken, locale: "en", contact: input.contact ?? {}, passengers: input.passengers }, { channel: "POS", agentId: agent.id });
    } catch (e) {
      if (ownHold) await this.seats.engine.release(trip.id, input.seats, holdToken); // never leave seats locked after a failed sale
      throw e;
    }

    const out = await this.store.withBooking(created.booking.reference, async (b, ctx) => {
      const amountMinor = input.cashCurrency === "USD" ? b.totalUsdCents : usdCentsToIdr(b.totalUsdCents, b.fx);
      const id = `cash_${randomUUID()}`;
      const now = new Date().toISOString();
      b.payments.push({
        id, method: "CASH", provider: agent.email, currency: input.cashCurrency, amountMinor, usdEquivalentCents: b.totalUsdCents, status: "CAPTURED", gatewayRef: id, createdAt: now, capturedAt: now, refundedMinor: 0,
        intent: { id, method: "CASH", currency: input.cashCurrency, amountMinor, instructions: { kind: "REDIRECT", expiresAt: now }, status: "CAPTURED", createdAt: now },
      });
      ctx.ledger("PAYMENT", id, paymentLines(input.cashCurrency, amountMinor, COMMISSION_BPS));
      await this.finalize(b, ctx);
      return { booking: await this.toPublic(b), cash: { currency: input.cashCurrency, amountMinor } };
    });
    return { accessToken: created.accessToken, ...out! };
  }
}

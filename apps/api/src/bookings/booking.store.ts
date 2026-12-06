import { Injectable } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { DbService } from "../db/db.service";
import { ensureSchedule } from "../db/schedules";
import type { LedgerLine } from "../finance/ledger";
import type { Intent } from "../payments/gateway.sim";
import { isLive, type BookingRecord, type PassengerRecord, type PaymentRecord } from "./types";

/**
 * Persistence for the booking aggregate (booking + passengers + payments) and the ledger.
 *
 * Concurrency model: any change to an existing booking goes through `withBooking`, which opens a transaction and locks
 * the booking row (SELECT … FOR UPDATE). Two simultaneous payment captures, a cancel racing a payment, a reviewer and the
 * traveller both touching one passenger — all serialise on that lock, so no update is ever lost.
 *
 * Some outcomes must be REMEMBERED even though the caller gets an error (a hold that expired during payment, a refund
 * after a lost seat). Throw `new CommitThen(err)` inside `withBooking` to commit the changes and then raise `err`.
 */
export class CommitThen extends Error {
  constructor(readonly inner: Error) {
    super(inner.message);
  }
}

export interface TxContext {
  client: PoolClient;
  /** Queue ledger lines; they're written after the payment rows exist and are checked for balance at COMMIT. */
  ledger: (kind: "PAYMENT" | "REFUND", paymentId: string, lines: LedgerLine[]) => void;
  /** Undo an external side effect (Redis, …) if the transaction ends up rolling back. */
  onRollback: (fn: () => Promise<void>) => void;
}

type Row = Record<string, unknown>;
const iso = (v: unknown): string | undefined => (v == null ? undefined : (v instanceof Date ? v : new Date(String(v))).toISOString());

@Injectable()
export class BookingStore {
  constructor(private readonly db: DbService) {}

  // ───────────────────────── writes ─────────────────────────

  /** Insert a new booking (and materialise its departure). Seats are guarded by the partial unique index. */
  async insertNew(b: BookingRecord): Promise<void> {
    await this.db.tx(async (c) => {
      await ensureSchedule(c, b.tripId);
      // The caller proved it owns the Redis hold on these seats, so any OTHER unpaid booking still pointing at them is stale
      // (its hold lapsed and the expiry event was missed). Release them so the unique index lets this one in.
      await this.expireStale(c, b.tripId, b.seats);
      await c.query(
        `INSERT INTO bookings (id, reference, schedule_id, from_code, to_code, status, channel, agent_id, seats, total_usd_cents,
                               fx_idr_per_usd, fx_source, fx_as_of, hold_token, access_token_hash, contact_email, contact_phone,
                               locale, rescheduled_count, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20)`,
        [b.id, b.reference, b.tripId, b.fromCode, b.toCode, b.status, b.channel, b.agentId ?? null, b.seats, b.totalUsdCents,
         b.fx.idrPerUsd, b.fx.source, b.fx.asOf, b.holdToken, b.tokenHash, b.contact.email ?? null, b.contact.phone ?? null,
         b.locale, b.rescheduledCount, b.createdAt],
      );
      for (const [i, p] of b.passengers.entries()) {
        await c.query(
          `INSERT INTO passengers (id, booking_id, position, schedule_id, seat_no, full_name, nationality, passport_number_enc,
                                   passport_number_bidx, passport_expiry_enc, passport_status, ticket_code)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
          [p.id, b.id, i, b.tripId, p.seat, p.fullName, p.nationality, p.passportNumberEnc, p.passportNumberBidx, p.passportExpiryEnc, p.passportStatus, p.ticketCode],
        );
      }
    });
  }

  private async expireStale(c: PoolClient, tripId: string, seats: string[]): Promise<void> {
    await c.query(`UPDATE bookings SET status = 'EXPIRED' WHERE schedule_id = $1 AND status = 'PENDING_PAYMENT' AND seats && $2::text[]`, [tripId, seats]);
    await c.query(
      `UPDATE passengers p SET seat_active = false FROM bookings b
       WHERE p.booking_id = b.id AND b.schedule_id = $1 AND b.status = 'EXPIRED' AND p.seat_no = ANY($2::text[]) AND p.seat_active`,
      [tripId, seats],
    );
  }

  /** A Redis hold lapsed: the unpaid booking that owned the seat is over. */
  async expirePendingForSeat(tripId: string, seat: string): Promise<void> {
    await this.db.tx((c) => this.expireStale(c, tripId, [seat]));
  }

  /** Run `fn` against a locked, freshly loaded booking and persist whatever it changed. Resolves null if there is no such booking. */
  async withBooking<T>(reference: string, fn: (b: BookingRecord, ctx: TxContext) => Promise<T>): Promise<T | null> {
    await this.db.ready;
    const client = await this.db.pool.connect();
    const compensations: Array<() => Promise<void>> = [];
    const ledger: Array<{ kind: "PAYMENT" | "REFUND"; paymentId: string; lines: LedgerLine[] }> = [];
    let committed = false;
    try {
      await client.query("BEGIN");
      const lock = await client.query<{ id: string }>("SELECT id FROM bookings WHERE reference = $1 FOR UPDATE", [reference.toUpperCase()]);
      if (!lock.rows[0]) {
        await client.query("ROLLBACK");
        return null;
      }
      const booking = (await this.load(client, "b.id = $1", [lock.rows[0].id]))[0]!;
      const ctx: TxContext = { client, ledger: (kind, paymentId, lines) => void ledger.push({ kind, paymentId, lines }), onRollback: (f) => void compensations.push(f) };

      let result: T | undefined;
      let raise: Error | undefined;
      try {
        result = await fn(booking, ctx);
      } catch (e) {
        if (e instanceof CommitThen) raise = e.inner;
        else throw e;
      }
      await this.save(client, booking);
      for (const l of ledger) await this.writeLedger(client, booking.id, l.paymentId, l.kind, l.lines);
      await client.query("COMMIT");
      committed = true;
      if (raise) throw raise;
      return result as T;
    } catch (e) {
      if (!committed) {
        await client.query("ROLLBACK").catch(() => undefined);
        for (const undo of compensations.reverse()) await undo().catch(() => undefined);
      }
      throw e;
    } finally {
      client.release();
    }
  }

  private async save(c: PoolClient, b: BookingRecord): Promise<void> {
    await c.query(
      `UPDATE bookings SET status=$2, seats=$3, schedule_id=$4, hold_token=$5, rescheduled_count=$6, cancellation=$7,
              confirmed_at=$8, cancelled_at=$9 WHERE id=$1`,
      [b.id, b.status, b.seats, b.tripId, b.holdToken, b.rescheduledCount, b.cancellation ? JSON.stringify(b.cancellation) : null, b.confirmedAt ?? null, b.cancelledAt ?? null],
    );
    const live = isLive(b.status);
    for (const p of b.passengers) {
      await c.query(
        `UPDATE passengers SET schedule_id=$2, seat_no=$3, seat_active=$4, passport_status=$5, review_note=$6, reviewed_by_email=$7, reviewed_at=$8,
                doc_key=$9, doc_content_type=$10, doc_size_bytes=$11, doc_sha256=$12, doc_name_enc=$13, doc_uploaded_at=$14
         WHERE id=$1`,
        [p.id, b.tripId, p.seat, live, p.passportStatus, p.review?.note ?? null, p.review?.by ?? null, p.review?.at ?? null,
         p.doc?.key ?? null, p.doc?.contentType ?? null, p.doc?.sizeBytes ?? null, p.doc?.sha256 ?? null, p.doc?.nameEnc ?? null, p.doc?.uploadedAt ?? null],
      );
    }
    for (const p of b.payments) {
      await c.query(
        `INSERT INTO payments (id, booking_id, method, provider, currency, amount_minor, usd_equivalent_cents, status, gateway_ref, failure_reason,
                               refunded_minor, intent, created_at, captured_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
         ON CONFLICT (id) DO UPDATE SET usd_equivalent_cents=EXCLUDED.usd_equivalent_cents, status=EXCLUDED.status, gateway_ref=EXCLUDED.gateway_ref,
                failure_reason=EXCLUDED.failure_reason, refunded_minor=EXCLUDED.refunded_minor, intent=EXCLUDED.intent, captured_at=EXCLUDED.captured_at`,
        [p.id, b.id, p.method, p.provider ?? null, p.currency, p.amountMinor, p.usdEquivalentCents, p.status, p.gatewayRef ?? null, p.intent.failureReason ?? null,
         p.refundedMinor, JSON.stringify(p.intent), p.createdAt, p.capturedAt ?? null],
      );
    }
  }

  private async writeLedger(c: PoolClient, bookingId: string, paymentId: string, kind: "PAYMENT" | "REFUND", lines: LedgerLine[]): Promise<void> {
    const txn = randomUUID();
    for (const l of lines) {
      await c.query(
        `INSERT INTO ledger_entries (txn_id, kind, booking_id, payment_id, account, currency, debit_minor, credit_minor, memo)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [txn, kind, bookingId, paymentId, l.account, l.currency, l.debitMinor, l.creditMinor, l.memo ?? null],
      );
    }
  }

  // ───────────────────────── reads ─────────────────────────

  byReference(reference: string): Promise<BookingRecord | undefined> {
    return this.one("b.reference = $1", [reference.toUpperCase()]);
  }

  byId(id: string): Promise<BookingRecord | undefined> {
    return this.one("b.id = $1", [id]);
  }

  async findPassenger(passengerId: string): Promise<{ booking: BookingRecord; passenger: PassengerRecord } | undefined> {
    const b = await this.one("b.id = (SELECT booking_id FROM passengers WHERE id = $1)", [passengerId]);
    const passenger = b?.passengers.find((p) => p.id === passengerId);
    return b && passenger ? { booking: b, passenger } : undefined;
  }

  confirmedForTrip(tripId: string): Promise<BookingRecord[]> {
    return this.load(this.db.pool, "b.schedule_id = $1 AND b.status = 'CONFIRMED'", [tripId]);
  }

  /** Seats that are sold (confirmed bookings) on a trip — used to warm the Redis mirror after a restart or flush. */
  async soldSeats(tripId: string): Promise<string[]> {
    const rows = await this.db.query<{ seat_no: string }>(
      `SELECT p.seat_no FROM passengers p JOIN bookings b ON b.id = p.booking_id WHERE p.schedule_id = $1 AND p.seat_active AND b.status = 'CONFIRMED'`,
      [tripId],
    );
    return rows.map((r) => r.seat_no);
  }

  /** Net ledger balance per `ACCOUNT:CURRENCY` (debit − credit), optionally for one booking. */
  async ledgerBalances(reference?: string): Promise<Record<string, number>> {
    const rows = await this.db.query<{ account: string; currency: string; net: number }>(
      `SELECT account, currency, sum(debit_minor) - sum(credit_minor) AS net FROM ledger_entries
       WHERE $1::text IS NULL OR booking_id = (SELECT id FROM bookings WHERE reference = $1) GROUP BY account, currency`,
      [reference?.toUpperCase() ?? null],
    );
    return Object.fromEntries(rows.map((r) => [`${r.account}:${r.currency}`, Number(r.net)]));
  }

  private async one(where: string, params: unknown[]): Promise<BookingRecord | undefined> {
    return (await this.load(this.db.pool, where, params))[0];
  }

  private async load(q: Pool | PoolClient, where: string, params: unknown[]): Promise<BookingRecord[]> {
    await this.db.ready;
    const bookings = (await q.query<Row>(`SELECT b.* FROM bookings b WHERE ${where} ORDER BY b.created_at`, params)).rows;
    if (bookings.length === 0) return [];
    const ids = bookings.map((b) => b.id as string);
    const [pax, pays] = await Promise.all([
      q.query<Row>("SELECT * FROM passengers WHERE booking_id = ANY($1::uuid[]) ORDER BY booking_id, position", [ids]),
      q.query<Row>("SELECT * FROM payments WHERE booking_id = ANY($1::uuid[]) ORDER BY created_at, id", [ids]),
    ]);
    return bookings.map((r) => mapBooking(r, pax.rows.filter((p) => p.booking_id === r.id), pays.rows.filter((p) => p.booking_id === r.id)));
  }
}

function mapBooking(r: Row, pax: Row[], pays: Row[]): BookingRecord {
  return {
    id: r.id as string,
    reference: r.reference as string,
    channel: r.channel as "WEB" | "POS",
    agentId: (r.agent_id as string | null) ?? undefined,
    tokenHash: r.access_token_hash as Buffer,
    tripId: r.schedule_id as string,
    fromCode: r.from_code as string,
    toCode: r.to_code as string,
    status: r.status as BookingRecord["status"],
    seats: r.seats as string[],
    holdToken: (r.hold_token as string | null) ?? "",
    locale: r.locale as BookingRecord["locale"],
    contact: { email: (r.contact_email as string | null) ?? undefined, phone: (r.contact_phone as string | null) ?? undefined },
    fx: { idrPerUsd: Number(r.fx_idr_per_usd), source: r.fx_source as "mid-market" | "admin-override" | "fallback", asOf: iso(r.fx_as_of)! },
    totalUsdCents: Number(r.total_usd_cents),
    passengers: pax.map(mapPassenger),
    payments: pays.map(mapPayment),
    createdAt: iso(r.created_at)!,
    confirmedAt: iso(r.confirmed_at),
    cancelledAt: iso(r.cancelled_at),
    cancellation: (r.cancellation as BookingRecord["cancellation"] | null) ?? undefined,
    rescheduledCount: Number(r.rescheduled_count),
  };
}

function mapPassenger(r: Row): PassengerRecord {
  return {
    id: r.id as string,
    seat: r.seat_no as string,
    fullName: r.full_name as string,
    nationality: (r.nationality as string).trim(),
    passportNumberEnc: (r.passport_number_enc as Buffer | null) ?? null,
    passportNumberBidx: (r.passport_number_bidx as Buffer | null) ?? null,
    passportExpiryEnc: (r.passport_expiry_enc as Buffer | null) ?? null,
    piiScrubbedAt: iso(r.pii_scrubbed_at),
    passportStatus: r.passport_status as PassengerRecord["passportStatus"],
    ticketCode: r.ticket_code as string,
    doc: r.doc_key
      ? { key: r.doc_key as string, contentType: r.doc_content_type as string, sizeBytes: Number(r.doc_size_bytes), sha256: r.doc_sha256 as string, nameEnc: r.doc_name_enc as Buffer, uploadedAt: iso(r.doc_uploaded_at)! }
      : undefined,
    review: r.reviewed_at ? { status: r.passport_status as PassengerRecord["passportStatus"], note: (r.review_note as string | null) ?? undefined, by: (r.reviewed_by_email as string | null) ?? "", at: iso(r.reviewed_at)! } : undefined,
  };
}

function mapPayment(r: Row): PaymentRecord {
  return {
    id: r.id as string,
    method: r.method as PaymentRecord["method"],
    provider: (r.provider as string | null) ?? undefined,
    currency: r.currency as PaymentRecord["currency"],
    amountMinor: Number(r.amount_minor),
    usdEquivalentCents: Number(r.usd_equivalent_cents),
    status: r.status as PaymentRecord["status"],
    gatewayRef: (r.gateway_ref as string | null) ?? undefined,
    createdAt: iso(r.created_at)!,
    capturedAt: iso(r.captured_at),
    refundedMinor: Number(r.refunded_minor),
    intent: r.intent as Intent,
  };
}

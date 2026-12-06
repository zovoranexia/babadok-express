import { Injectable, Logger } from "@nestjs/common";
import { isLocale } from "@babadok/shared";
import { BookingStore } from "../bookings/booking.store";
import { BookingsService } from "../bookings/bookings.service";
import { renderTicketPdf } from "../bookings/ticket-pdf";
import { DbService } from "../db/db.service";
import { render } from "./messages";
import { MAX_ATTEMPTS, backoffMs, claim, failPoison, markFailed, markRetry, markSent, type Channel, type QueuedNotification } from "./outbox";
import { PermanentError, buildProviders, type Outgoing, type Provider } from "./providers";

export interface CommsResult {
  claimed: number;
  sent: number;
  retried: number;
  failed: number;
  /** Channels with queued mail but no configured provider (production without credentials). */
  unconfigured: Channel[];
}

/**
 * Drains the notification outbox. Safe to run in any number of processes at once (rows are claimed with SKIP LOCKED).
 * Delivery is at-least-once: if a process dies between the provider accepting a message and us recording it, that message goes
 * out again after the lease lapses. Email carries a stable Message-ID so such a duplicate is recognisable.
 */
@Injectable()
export class CommsWorker {
  private readonly log = new Logger(CommsWorker.name);
  providers: Map<Channel, Provider> = buildProviders();
  private warnedUnconfigured = false;

  constructor(
    private readonly db: DbService,
    private readonly store: BookingStore,
    private readonly bookings: BookingsService,
  ) {}

  async runOnce(opts: { batch?: number; concurrency?: number } = {}): Promise<CommsResult> {
    await this.db.ready;
    const batch = opts.batch ?? Number(process.env.COMMS_BATCH ?? 20);
    const res: CommsResult = { claimed: 0, sent: 0, retried: 0, failed: 0, unconfigured: [] };

    res.failed += await failPoison(this.db.pool);
    const rows = await claim(this.db.pool, [...this.providers.keys()], batch);
    res.claimed = rows.length;

    const queue = [...rows];
    const lanes = Math.max(1, opts.concurrency ?? 4);
    await Promise.all(
      Array.from({ length: Math.min(lanes, queue.length) }, async () => {
        for (let n = queue.shift(); n; n = queue.shift()) {
          const outcome = await this.deliver(n);
          res[outcome] += 1;
        }
      }),
    );

    await this.reportUnconfigured(res);
    return res;
  }

  private async deliver(n: QueuedNotification): Promise<"sent" | "retried" | "failed"> {
    const provider = this.providers.get(n.channel)!;
    try {
      const out = await this.build(n);
      if (!out) {
        await markFailed(this.db.pool, n.id, "superseded: the booking is no longer in a state this message applies to");
        return "failed";
      }
      const { ref } = await provider.send(out);
      await markSent(this.db.pool, n.id, ref);
      return "sent";
    } catch (e) {
      const msg = (e as Error).message;
      if (e instanceof PermanentError || n.attempts >= MAX_ATTEMPTS) {
        await markFailed(this.db.pool, n.id, msg);
        this.log.warn(`notification ${n.id} (${n.channel}/${n.template}) failed for good after ${n.attempts} attempt(s): ${msg}`);
        return "failed";
      }
      await markRetry(this.db.pool, n.id, msg, backoffMs(n.attempts));
      this.log.warn(`notification ${n.id} (${n.channel}/${n.template}) will retry (attempt ${n.attempts}/${MAX_ATTEMPTS}): ${msg}`);
      return "retried";
    }
  }

  /** The message to send, or null if it became pointless (e.g. a ticket for a booking that was cancelled in the meantime). */
  private async build(n: QueuedNotification): Promise<Outgoing | null> {
    const msg = render(n.template, n.locale, n.payload);
    const out: Outgoing = { id: n.id, to: n.recipient, subject: msg.subject, text: msg.text, html: n.channel === "EMAIL" ? msg.html : undefined };

    if (msg.attachTicket || n.template === "ticket.confirmed" || n.template === "ticket.rescheduled") {
      const booking = n.booking_id ? await this.store.byId(n.booking_id) : undefined;
      if (!booking || booking.status !== "CONFIRMED") return null;
      if (n.channel === "EMAIL" && msg.attachTicket) {
        const pub = await this.bookings.toPublic(booking);
        const pdf = await renderTicketPdf({
          reference: pub.reference,
          locale: isLocale(n.locale) ? n.locale : "en",
          trip: pub.trip,
          passengers: pub.passengers.map((p) => ({ fullName: p.fullName, seat: p.seat, nationality: p.nationality, passportMasked: p.passportMasked, passportStatus: p.passportStatus, ticketCode: p.ticketCode! })),
        });
        out.attachments = [{ filename: `Babadok-${pub.reference}.pdf`, content: pdf, contentType: "application/pdf" }];
      }
    }
    return out;
  }

  private async reportUnconfigured(res: CommsResult) {
    const waiting = await this.db.query<{ channel: Channel }>(
      `SELECT DISTINCT channel FROM notifications WHERE status = 'QUEUED' AND send_after <= now() AND NOT (channel = ANY($1::notification_channel[]))`,
      [[...this.providers.keys()]],
    );
    res.unconfigured = waiting.map((w) => w.channel);
    if (res.unconfigured.length > 0 && !this.warnedUnconfigured) {
      this.warnedUnconfigured = true;
      this.log.error(`messages are waiting for channels with no provider configured: ${res.unconfigured.join(", ")} — set SMTP_URL / TWILIO_* (see README)`);
    }
    if (res.unconfigured.length === 0) this.warnedUnconfigured = false;
  }
}

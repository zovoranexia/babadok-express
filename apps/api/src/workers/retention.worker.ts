import { Injectable, Logger } from "@nestjs/common";
import { DbService } from "../db/db.service";
import { ObjectStore } from "../storage/object-store";

export interface RetentionResult {
  /** Travellers whose personal data was erased this run. */
  scrubbed: number;
  /** Passport images deleted from object storage. */
  imagesDeleted: number;
  /** Bookings whose contact details (email / phone) were cleared because every traveller on them is now scrubbed. */
  contactsCleared: number;
  /** Outbox rows whose recipient and payload were erased. */
  messagesErased: number;
  /** Travellers skipped because their image could not be deleted: they are retried next run, never half-scrubbed. */
  skipped: number;
}

export const retentionDays = () => Math.max(1, Number(process.env.PII_RETENTION_DAYS ?? 7));

/**
 * Privacy promise: "Your passport details are encrypted and deleted 7 days after your journey."
 * Once a departure ended more than PII_RETENTION_DAYS ago, for every traveller on it:
 *   • the passport image is deleted from the private bucket;
 *   • passport number, expiry, blind index, image metadata, review note and the typed name are erased in Postgres;
 *   • the booking's email / phone are cleared, and so are the recipient and text of any message already sent to them.
 * Order matters: the image goes first. If the process dies in between, the next run deletes the (already gone) object again,
 * which is harmless, and finishes the database part — a traveller is never marked scrubbed while an image survives.
 */
@Injectable()
export class RetentionWorker {
  private readonly log = new Logger(RetentionWorker.name);
  constructor(
    private readonly db: DbService,
    private readonly objects: ObjectStore,
  ) {}

  async runOnce(opts: { days?: number; batch?: number; maxBatches?: number } = {}): Promise<RetentionResult> {
    await this.db.ready;
    const days = opts.days ?? retentionDays();
    const batch = opts.batch ?? 100;
    const total: RetentionResult = { scrubbed: 0, imagesDeleted: 0, contactsCleared: 0, messagesErased: 0, skipped: 0 };

    const blocked: string[] = []; // travellers whose image couldn't be deleted: not retried within this run
    for (let i = 0; i < (opts.maxBatches ?? 50); i++) {
      const due = await this.db.query<{ id: string; booking_id: string; doc_key: string | null }>(
        `SELECT p.id, p.booking_id, p.doc_key
           FROM passengers p JOIN schedules s ON s.id = p.schedule_id
          WHERE p.pii_scrubbed_at IS NULL AND s.arrives_at < now() - make_interval(days => $1) AND p.id <> ALL($3::uuid[])
          ORDER BY s.arrives_at, p.id
          LIMIT $2`,
        [days, batch, blocked],
      );
      if (due.length === 0) break;

      // 1 · images first. Anything we can't delete is left alone and retried next time.
      const ready: typeof due = [];
      for (const p of due) {
        if (!p.doc_key) {
          ready.push(p);
          continue;
        }
        try {
          await this.objects.remove(p.doc_key);
          total.imagesDeleted += 1;
          ready.push(p);
        } catch (e) {
          total.skipped += 1;
          blocked.push(p.id);
          this.log.warn(`could not delete passport image for passenger ${p.id}: ${(e as Error).message} — will retry`);
        }
      }
      if (ready.length === 0) continue; // this whole batch is blocked on storage; look at the next one

      // 2 · one transaction for the database part
      const part = await this.db.tx(async (c) => {
        const ids = ready.map((p) => p.id);
        const upd = await c.query<{ booking_id: string }>(
          `UPDATE passengers SET
               full_name = 'REDACTED', passport_number_enc = NULL, passport_number_bidx = NULL, passport_expiry_enc = NULL,
               doc_key = NULL, doc_content_type = NULL, doc_size_bytes = NULL, doc_sha256 = NULL, doc_name_enc = NULL, doc_uploaded_at = NULL,
               review_note = NULL, pii_scrubbed_at = now()
             WHERE id = ANY($1::uuid[]) AND pii_scrubbed_at IS NULL
           RETURNING booking_id`,
          [ids],
        );
        const bookingIds = [...new Set(upd.rows.map((r) => r.booking_id))];

        // a booking is "done" when none of its travellers still has data
        const cleared = await c.query<{ id: string }>(
          `UPDATE bookings b SET contact_email = NULL, contact_phone = NULL
            WHERE b.id = ANY($1::uuid[]) AND NOT EXISTS (SELECT 1 FROM passengers p WHERE p.booking_id = b.id AND p.pii_scrubbed_at IS NULL)
          RETURNING b.id`,
          [bookingIds],
        );
        const doneBookings = cleared.rows.map((r) => r.id);
        const erased = await c.query(
          `UPDATE notifications SET recipient = '[erased]', payload = '{}'::jsonb,
                 status = CASE WHEN status = 'QUEUED' THEN 'FAILED'::notification_status ELSE status END,
                 last_error = CASE WHEN status = 'QUEUED' THEN 'erased by the retention policy before it was sent' ELSE last_error END,
                 locked_until = NULL
            WHERE booking_id = ANY($1::uuid[]) AND recipient <> '[erased]'`,
          [doneBookings],
        );
        await c.query(
          `INSERT INTO audit_log (actor_email, actor_role, action, entity, detail) VALUES ('system:retention', 'SYSTEM', 'pii.scrub', 'passenger', $1)`,
          [JSON.stringify({ travellers: upd.rowCount ?? 0, bookings: doneBookings.length, retentionDays: days })], // counts only, never values
        );
        return { scrubbed: upd.rowCount ?? 0, contactsCleared: cleared.rowCount ?? 0, messagesErased: erased.rowCount ?? 0 };
      });
      total.scrubbed += part.scrubbed;
      total.contactsCleared += part.contactsCleared;
      total.messagesErased += part.messagesErased;
    }

    if (total.scrubbed > 0 || total.skipped > 0) this.log.log(`retention: ${JSON.stringify(total)}`);
    return total;
  }
}

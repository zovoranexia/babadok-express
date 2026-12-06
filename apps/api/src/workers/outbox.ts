import type { PoolClient } from "pg";
import type { Pool } from "pg";

export type Channel = "EMAIL" | "WHATSAPP" | "SMS" | "PUSH";
export type Template = "ticket.confirmed" | "booking.cancelled" | "ticket.rescheduled" | "passport.reviewed";

type Queryable = Pick<Pool | PoolClient, "query">;

export interface NewMessage {
  bookingId: string;
  passengerId?: string;
  template: Template;
  locale: string;
  contact: { email?: string; phone?: string };
  /** Already-formatted, non-personal facts the template needs (reference, route, times, seats…). */
  payload: Record<string, unknown>;
  /** One logical event = one key. Re-running the code path (retry, double click) can never queue it twice. */
  dedupeKey: string;
  sendAfter?: Date;
}

/**
 * Normalise a phone number to E.164, or null if we can't tell which country it belongs to.
 * `+62…` and `0062…` are taken as they are; a national number with a leading 0 needs DEFAULT_COUNTRY_CODE (e.g. 62).
 */
export function normalizePhone(raw: string, defaultCountryCode = process.env.DEFAULT_COUNTRY_CODE): string | null {
  const s = raw.trim();
  const digits = s.replace(/\D/g, "");
  let e164: string | null = null;
  if (s.startsWith("+")) e164 = `+${digits}`;
  else if (digits.startsWith("00")) e164 = `+${digits.slice(2)}`;
  else if (digits.startsWith("0") && defaultCountryCode) e164 = `+${defaultCountryCode}${digits.slice(1)}`;
  return e164 && /^\+[1-9]\d{7,14}$/.test(e164) ? e164 : null;
}

/** For screens: enough to recognise a recipient, not enough to read it out. `a***@example.com`, `+670•••••456`. Erased stays erased. */
export function maskRecipient(channel: Channel, r: string): string {
  if (r === "[erased]") return r;
  if (channel === "EMAIL") {
    const [user = "", domain = ""] = r.split("@");
    return `${user.slice(0, 1)}***@${domain}`;
  }
  return r.length > 6 ? `${r.slice(0, 4)}${"•".repeat(Math.max(2, r.length - 7))}${r.slice(-3)}` : "•••";
}

/**
 * Transactional outbox: call this with the SAME client as the business change. The rows commit (or roll back) together with it,
 * so a message is never lost and never sent for something that didn't happen. Returns how many rows were queued.
 * email → EMAIL; phone → WHATSAPP (the dominant channel on this corridor). No contact (walk-in sale) → nothing to send.
 */
export async function enqueue(q: Queryable, m: NewMessage): Promise<number> {
  const targets: Array<{ channel: Channel; to: string }> = [];
  if (m.contact.email) targets.push({ channel: "EMAIL", to: m.contact.email });
  const phone = m.contact.phone ? normalizePhone(m.contact.phone) : null;
  if (phone) targets.push({ channel: "WHATSAPP", to: phone });

  let queued = 0;
  for (const t of targets) {
    const res = await q.query(
      `INSERT INTO notifications (booking_id, passenger_id, channel, template, locale, recipient, payload, send_after, dedupe_key)
       VALUES ($1,$2,$3,$4,$5,$6,$7,COALESCE($8, now()),$9)
       ON CONFLICT (dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING`,
      [m.bookingId, m.passengerId ?? null, t.channel, m.template, m.locale, t.to, JSON.stringify(m.payload), m.sendAfter ?? null, `${m.dedupeKey}:${t.channel}`],
    );
    queued += res.rowCount ?? 0;
  }
  return queued;
}

export interface QueuedNotification {
  id: string;
  booking_id: string | null;
  passenger_id: string | null;
  channel: Channel;
  template: Template;
  locale: string;
  recipient: string;
  payload: Record<string, unknown>;
  attempts: number;
}

export const MAX_ATTEMPTS = Number(process.env.COMMS_MAX_ATTEMPTS ?? 6);
const LEASE_SECONDS = Number(process.env.COMMS_LEASE_SECONDS ?? 120);

/** Exponential backoff with a ceiling: 30 s, 1 min, 2 min, 4 min, 8 min … up to 1 h. `attempt` is 1 for the first failure. */
export const backoffMs = (attempt: number) => Math.min(30_000 * 2 ** (attempt - 1), 3_600_000);

/**
 * Claim up to `limit` due messages for `channels`. `FOR UPDATE SKIP LOCKED` lets any number of workers run side by side without
 * ever taking the same row; the lease (`locked_until`) means a worker that dies mid-send just lets the row come back later.
 */
export async function claim(q: Queryable, channels: Channel[], limit: number): Promise<QueuedNotification[]> {
  if (channels.length === 0) return [];
  const res = await q.query<QueuedNotification>(
    `UPDATE notifications n SET locked_until = now() + make_interval(secs => $2), attempts = n.attempts + 1
      WHERE n.id IN (
        SELECT id FROM notifications
         WHERE status = 'QUEUED' AND send_after <= now() AND (locked_until IS NULL OR locked_until < now()) AND channel = ANY($3::notification_channel[])
         ORDER BY send_after, created_at
         LIMIT $1
         FOR UPDATE SKIP LOCKED)
      RETURNING n.id, n.booking_id, n.passenger_id, n.channel, n.template, n.locale, n.recipient, n.payload, n.attempts`,
    [limit, LEASE_SECONDS, channels],
  );
  return res.rows;
}

/** A message whose worker kept dying (lease expired `MAX_ATTEMPTS` times) is a poison message: stop re-claiming it. */
export async function failPoison(q: Queryable): Promise<number> {
  const res = await q.query(
    `UPDATE notifications SET status = 'FAILED', last_error = 'gave up: the sender kept failing before it could report', locked_until = NULL
      WHERE status = 'QUEUED' AND attempts >= $1 AND locked_until < now()`,
    [MAX_ATTEMPTS],
  );
  return res.rowCount ?? 0;
}

export const markSent = (q: Queryable, id: string, providerRef: string) =>
  q.query(`UPDATE notifications SET status = 'SENT', sent_at = now(), provider_ref = $2, last_error = NULL, locked_until = NULL WHERE id = $1`, [id, providerRef]);

export const markRetry = (q: Queryable, id: string, error: string, delayMs: number) =>
  q.query(`UPDATE notifications SET last_error = $2, locked_until = NULL, send_after = now() + make_interval(secs => $3) WHERE id = $1`, [id, error.slice(0, 500), delayMs / 1000]);

export const markFailed = (q: Queryable, id: string, error: string) =>
  q.query(`UPDATE notifications SET status = 'FAILED', last_error = $2, locked_until = NULL WHERE id = $1`, [id, error.slice(0, 500)]);

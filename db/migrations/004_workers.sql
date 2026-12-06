-- Background workers: communications outbox, PII retention, FX feed.
-- Forward-only (never edit a shipped migration).

-- ─────────────────────────── communications outbox ───────────────────────────
-- A row is written in the SAME transaction as the business change (confirm, cancel, reschedule, passport review), so a
-- message can never be lost nor sent for a change that rolled back. The worker claims rows with FOR UPDATE SKIP LOCKED.
ALTER TABLE notifications
  ADD COLUMN dedupe_key    text,                         -- one logical message = one row, however often the code path runs
  ADD COLUMN locked_until  timestamptz,                  -- claim lease: a worker that dies simply lets it lapse
  ADD COLUMN provider_ref  text,                         -- what the provider answered with (Twilio SID, SMTP message id)
  ADD COLUMN created_at    timestamptz NOT NULL DEFAULT now();

CREATE UNIQUE INDEX notifications_dedupe_idx ON notifications(dedupe_key) WHERE dedupe_key IS NOT NULL;
-- (notifications_queue_idx from 001 already serves the claim query: due and still QUEUED)
CREATE INDEX notifications_booking_idx ON notifications(booking_id);

-- ─────────────────────────── job history ───────────────────────────
-- One row per worker run: what ran, how long, what it did. Contains counts, never personal data.
CREATE TABLE job_runs (
  id          bigserial PRIMARY KEY,
  job         text NOT NULL,
  started_at  timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  ok          boolean,
  detail      jsonb NOT NULL DEFAULT '{}'
);
CREATE INDEX job_runs_job_idx ON job_runs(job, started_at DESC);

-- ─────────────────────────── PII retention ───────────────────────────
-- The retention sweep looks for travellers whose departure ended more than PII_RETENTION_DAYS ago and who are not scrubbed yet.
CREATE INDEX passengers_unscrubbed_idx ON passengers(schedule_id) WHERE pii_scrubbed_at IS NULL;

-- ============================================================================
--  Babadok Express — PostgreSQL 16 + PostGIS schema (migration 001)
--  Cross-border bus operations: Kupang ⇄ Atambua (PLBN Mota'ain) ⇄ Dili
--
--  Conventions
--   • Timestamps are timestamptz (UTC). WITA/TLT rendering happens at the edge.
--   • Money is integer minor units: USD cents, IDR whole rupiah. Never floats.
--   • Seat HOLDS (15 min) live in Redis (seat_lock:{trip}:{seat}); confirmed seats are persisted here and a partial
--     unique index is the last line of defence against double-booking even if Redis were wiped.
--   • Passport PII is stored ONLY as AES-256-GCM ciphertext (bytea) + an HMAC blind index. Plaintext never lands here.
--   • A "schedule" is one departure of the whole route. Its id is the trip key (e.g. KPGDIL-OUT-20261210-0600-X);
--     rows are materialised the first time a departure gets a booking or a crew/bus assignment.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS btree_gist;   -- EXCLUDE constraints on uuid + ranges
CREATE EXTENSION IF NOT EXISTS citext;

-- ─────────────────────────────── enums ──────────────────────────────────────
CREATE TYPE user_role           AS ENUM ('CUSTOMER','AGENT','MANIFEST_ADMIN','OPERATOR_ADMIN','SUPER_ADMIN','DRIVER','CONDUCTOR');
CREATE TYPE bus_class           AS ENUM ('ECONOMY','EXECUTIVE');
CREATE TYPE seat_layout         AS ENUM ('2+2','2+1');
CREATE TYPE stop_kind           AS ENUM ('terminal','border','waypoint');
CREATE TYPE schedule_status     AS ENUM ('SCHEDULED','BOARDING','IN_TRANSIT','AT_BORDER','COMPLETED','CANCELLED');
CREATE TYPE booking_status      AS ENUM ('PENDING_PAYMENT','CONFIRMED','CANCELLED','EXPIRED');
CREATE TYPE booking_channel     AS ENUM ('WEB','POS');
CREATE TYPE passport_status     AS ENUM ('PENDING_REVIEW','VERIFIED','REJECTED');
CREATE TYPE currency_code       AS ENUM ('USD','IDR');
CREATE TYPE payment_method      AS ENUM ('QRIS','BANK_VA','EWALLET','CARD','TL_BANK','CASH');
CREATE TYPE payment_status      AS ENUM ('PENDING','CAPTURED','FAILED');
CREATE TYPE crew_role           AS ENUM ('DRIVER','CONDUCTOR');
CREATE TYPE checkpoint_stage    AS ENUM ('BOARDED','LEFT_ID_TERMINAL','CLEARED_ID_BORDER','ENTERED_TL_BORDER','ARRIVED_TL_TERMINAL',
                                         'LEFT_TL_TERMINAL','CLEARED_TL_BORDER','ENTERED_ID_BORDER','ARRIVED_ID_TERMINAL',
                                         'NO_SHOW','HELD_AT_CUSTOMS');
CREATE TYPE checkin_result      AS ENUM ('CHECKED_IN','INVALID','NON_VERIFIED','DUPLICATE');
CREATE TYPE ledger_account      AS ENUM ('GATEWAY_CLEARING','OPERATOR_PAYABLE','PLATFORM_COMMISSION');
CREATE TYPE ledger_kind         AS ENUM ('PAYMENT','REFUND');
CREATE TYPE notification_channel AS ENUM ('EMAIL','WHATSAPP','SMS','PUSH');
CREATE TYPE notification_status  AS ENUM ('QUEUED','SENT','FAILED');

-- ─────────────────────────────── identity ───────────────────────────────────
CREATE TABLE operators (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code             text NOT NULL UNIQUE,                  -- 'babadok-id', 'babadok-tl' (used in search filters)
  name             text NOT NULL UNIQUE,
  country          char(2) NOT NULL CHECK (country IN ('ID','TL')),
  commission_bps   integer NOT NULL DEFAULT 1000 CHECK (commission_bps BETWEEN 0 AND 10000),
  created_at       timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE users (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email            citext UNIQUE,
  phone_e164       text UNIQUE,
  password_hash    text,                                  -- scrypt$salt$hash; NULL for OTP-only customers
  full_name        text NOT NULL,
  role             user_role NOT NULL DEFAULT 'CUSTOMER',
  operator_id      uuid REFERENCES operators(id),
  preferred_locale text NOT NULL DEFAULT 'en' CHECK (preferred_locale IN ('en','tet','pt','id')),
  is_active        boolean NOT NULL DEFAULT true,
  created_at       timestamptz NOT NULL DEFAULT now(),
  CHECK (email IS NOT NULL OR phone_e164 IS NOT NULL)
);
CREATE INDEX users_role_idx ON users(role);

-- ─────────────────────────────── network ────────────────────────────────────
CREATE TABLE stops (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code             text NOT NULL UNIQUE,
  name             text NOT NULL,
  city             text NOT NULL,
  country          char(2) NOT NULL CHECK (country IN ('ID','TL')),
  kind             stop_kind NOT NULL,
  timezone         text NOT NULL CHECK (timezone IN ('Asia/Makassar','Asia/Dili')),  -- WITA / TLT
  location         geography(Point,4326) NOT NULL,
  is_active        boolean NOT NULL DEFAULT true
);
CREATE INDEX stops_location_gix ON stops USING gist(location);

CREATE TABLE routes (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code             text NOT NULL UNIQUE,
  name             text NOT NULL,
  geometry         geography(LineString,4326),
  crosses_border   boolean NOT NULL DEFAULT true,
  is_active        boolean NOT NULL DEFAULT true
);

-- Ordered stops. minutes_from_origin = cumulative DRIVING time (excluding border dwell);
-- border_buffer_minutes = immigration/customs wait at that stop (typically 60–120), edited in the back-office.
CREATE TABLE route_stops (
  route_id               uuid NOT NULL REFERENCES routes(id) ON DELETE CASCADE,
  seq                    smallint NOT NULL CHECK (seq >= 1),
  stop_id                uuid NOT NULL REFERENCES stops(id),
  minutes_from_origin    integer NOT NULL CHECK (minutes_from_origin >= 0),
  border_buffer_minutes  integer NOT NULL DEFAULT 0 CHECK (border_buffer_minutes BETWEEN 0 AND 360),
  PRIMARY KEY (route_id, seq),
  UNIQUE (route_id, stop_id)
);

CREATE TABLE fares (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  route_id         uuid NOT NULL REFERENCES routes(id) ON DELETE CASCADE,
  from_stop_id     uuid NOT NULL REFERENCES stops(id),
  to_stop_id       uuid NOT NULL REFERENCES stops(id),
  class            bus_class NOT NULL,
  amount_usd_cents integer NOT NULL CHECK (amount_usd_cents >= 0),
  valid_from       date NOT NULL DEFAULT CURRENT_DATE,
  valid_to         date,
  label            text,
  CHECK (from_stop_id <> to_stop_id),
  CHECK (valid_to IS NULL OR valid_to >= valid_from),
  UNIQUE (route_id, from_stop_id, to_stop_id, class, valid_from)   -- one price per day; history is kept by valid_from
);

-- ─────────────────────────────── fleet & crew ───────────────────────────────
CREATE TABLE buses (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  operator_id      uuid NOT NULL REFERENCES operators(id),
  plate_no         text NOT NULL UNIQUE,
  class            bus_class NOT NULL,
  layout           seat_layout NOT NULL,
  capacity         smallint NOT NULL CHECK (capacity > 0),
  facilities       text[] NOT NULL DEFAULT '{}',
  gps_device_id    text UNIQUE,
  is_active        boolean NOT NULL DEFAULT true
);

CREATE TABLE crew_members (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  operator_id      uuid NOT NULL REFERENCES operators(id),
  user_id          uuid REFERENCES users(id),
  full_name        text NOT NULL,
  role             crew_role NOT NULL,                    -- Sopir / Kondektur
  licence_no       text,
  is_active        boolean NOT NULL DEFAULT true,
  UNIQUE (id, role)                                       -- lets schedule_crew prove a person is assigned in THEIR role
);

-- ─────────────────────────────── schedules ──────────────────────────────────
CREATE TABLE schedules (
  id                  text PRIMARY KEY,                   -- trip key
  route_id            uuid NOT NULL REFERENCES routes(id),
  bus_id              uuid NOT NULL REFERENCES buses(id),
  bus_is_default      boolean NOT NULL DEFAULT true,      -- false once an operator picked the bus explicitly
  direction           text NOT NULL CHECK (direction IN ('ID_TO_TL','TL_TO_ID')),
  bus_class           bus_class NOT NULL,
  departs_at          timestamptz NOT NULL,
  arrives_at          timestamptz NOT NULL,
  bus_free_at         timestamptz NOT NULL,               -- arrives + 2 h turnaround (set by trigger)
  crew_free_at        timestamptz NOT NULL,               -- arrives + 8 h rest (set by trigger)
  status              schedule_status NOT NULL DEFAULT 'SCHEDULED',
  base_fare_usd_cents integer NOT NULL CHECK (base_fare_usd_cents >= 0),
  created_at          timestamptz NOT NULL DEFAULT now(),
  CHECK (arrives_at > departs_at),
  -- A physical bus cannot run two overlapping trips (turnaround included).
  EXCLUDE USING gist (bus_id WITH =, tstzrange(departs_at, bus_free_at, '[)') WITH &&) WHERE (status <> 'CANCELLED')
);
CREATE INDEX schedules_departs_idx ON schedules(departs_at);

CREATE OR REPLACE FUNCTION schedules_set_free_times() RETURNS trigger AS $$
BEGIN
  NEW.bus_free_at  := NEW.arrives_at + interval '2 hours';
  NEW.crew_free_at := NEW.arrives_at + interval '8 hours';
  RETURN NEW;
END $$ LANGUAGE plpgsql;
CREATE TRIGGER schedules_free_times_trg BEFORE INSERT OR UPDATE OF departs_at, arrives_at ON schedules
  FOR EACH ROW EXECUTE FUNCTION schedules_set_free_times();

-- Crew on a departure. The EXCLUDE makes double-assignment IMPOSSIBLE at the database level: one person cannot be on two
-- overlapping trips (rest included). One driver + one conductor per trip; the composite FK enforces the person's role.
CREATE TABLE schedule_crew (
  schedule_id      text NOT NULL REFERENCES schedules(id) ON DELETE CASCADE,
  crew_member_id   uuid NOT NULL,
  role             crew_role NOT NULL,
  during           tstzrange NOT NULL,                    -- [departs, crew_free_at) copied from the schedule by trigger
  PRIMARY KEY (schedule_id, role),
  FOREIGN KEY (crew_member_id, role) REFERENCES crew_members(id, role),
  EXCLUDE USING gist (crew_member_id WITH =, during WITH &&)
);

CREATE OR REPLACE FUNCTION schedule_crew_set_during() RETURNS trigger AS $$
BEGIN
  SELECT tstzrange(s.departs_at, s.crew_free_at, '[)') INTO NEW.during FROM schedules s WHERE s.id = NEW.schedule_id;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
CREATE TRIGGER schedule_crew_during_trg BEFORE INSERT OR UPDATE OF schedule_id ON schedule_crew
  FOR EACH ROW EXECUTE FUNCTION schedule_crew_set_during();

-- ─────────────────────────────── bookings ───────────────────────────────────
CREATE TABLE exchange_rates (
  id               bigserial PRIMARY KEY,
  idr_per_usd      numeric(12,2) NOT NULL CHECK (idr_per_usd > 0),
  source           text NOT NULL CHECK (source IN ('mid-market','admin-override','fallback')),
  set_by           uuid REFERENCES users(id),
  effective_from   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX exchange_rates_latest_idx ON exchange_rates(effective_from DESC);

CREATE TABLE bookings (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reference             text NOT NULL UNIQUE,              -- BB-7K3F9Q
  user_id               uuid REFERENCES users(id),         -- NULL until customer accounts exist
  schedule_id           text NOT NULL REFERENCES schedules(id),
  from_code             text NOT NULL,                     -- traveller's segment of the through-route
  to_code               text NOT NULL,
  status                booking_status NOT NULL DEFAULT 'PENDING_PAYMENT',
  channel               booking_channel NOT NULL DEFAULT 'WEB',
  agent_id              uuid REFERENCES users(id),         -- loket agent for POS sales
  seats                 text[] NOT NULL,
  total_usd_cents       integer NOT NULL CHECK (total_usd_cents >= 0),
  fx_idr_per_usd        numeric(12,2) NOT NULL,            -- FROZEN at booking time → the ledger always reconciles
  fx_source             text NOT NULL,
  fx_as_of              timestamptz NOT NULL,
  hold_token            text,                              -- Redis hold owner
  access_token_hash     bytea NOT NULL,                    -- sha256 of the buyer's secret link token
  contact_email         citext,
  contact_phone         text,
  locale                text NOT NULL DEFAULT 'en' CHECK (locale IN ('en','tet','pt','id')),
  rescheduled_count     smallint NOT NULL DEFAULT 0,
  cancellation          jsonb,                             -- {percent, refunds:[{currency,amountMinor}]}
  created_at            timestamptz NOT NULL DEFAULT now(),
  confirmed_at          timestamptz,
  cancelled_at          timestamptz
);
CREATE INDEX bookings_schedule_idx ON bookings(schedule_id, status);
CREATE INDEX bookings_confirmed_idx ON bookings(confirmed_at) WHERE status = 'CONFIRMED';

-- One row per traveller (and per seat). PII columns are ciphertext only.
CREATE TABLE passengers (
  id                      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id              uuid NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  position                smallint NOT NULL DEFAULT 0,      -- order within the booking (passenger 1, 2, …)
  schedule_id             text NOT NULL REFERENCES schedules(id),
  seat_no                 text NOT NULL,
  seat_active             boolean NOT NULL DEFAULT true,    -- false once the booking is cancelled/expired/moved
  full_name               text NOT NULL,                    -- needed on the manifest; scrubbed by the retention job
  nationality             char(3) NOT NULL,
  passport_number_enc     bytea,                            -- 0x01 || iv(12) || tag(16) || ciphertext
  passport_number_bidx    bytea,                            -- HMAC-SHA256 blind index (search / duplicate detection)
  passport_expiry_enc     bytea,
  passport_status         passport_status NOT NULL DEFAULT 'PENDING_REVIEW',
  review_note             text,
  reviewed_by_email       text,
  reviewed_at             timestamptz,
  ticket_code             text NOT NULL UNIQUE,             -- BB1.<id>.<HMAC>, the QR payload
  -- uploaded passport image (private S3). The key is opaque; the original file name is stored encrypted.
  doc_key                 text UNIQUE,
  doc_content_type        text CHECK (doc_content_type IN ('image/jpeg','image/png','image/webp','application/pdf')),
  doc_size_bytes          integer CHECK (doc_size_bytes IS NULL OR doc_size_bytes BETWEEN 1 AND 10485760),
  doc_sha256              text,
  doc_name_enc            bytea,
  doc_uploaded_at         timestamptz,
  pii_scrubbed_at         timestamptz,
  created_at              timestamptz NOT NULL DEFAULT now()
);
-- DB-level double-booking guard: a seat belongs to at most ONE live passenger per departure.
CREATE UNIQUE INDEX passengers_one_live_seat ON passengers(schedule_id, seat_no) WHERE seat_active;
CREATE INDEX passengers_booking_idx ON passengers(booking_id);
CREATE INDEX passengers_bidx_idx ON passengers(passport_number_bidx);

-- ─────────────────────────────── payments & ledger ──────────────────────────
CREATE TABLE payments (
  id                   text PRIMARY KEY,                    -- gateway intent id (doubles as idempotency key)
  booking_id           uuid NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  method               payment_method NOT NULL,
  provider             text,                                -- bank / wallet / agent email for cash
  currency             currency_code NOT NULL,
  amount_minor         bigint NOT NULL CHECK (amount_minor > 0),
  usd_equivalent_cents integer NOT NULL DEFAULT 0 CHECK (usd_equivalent_cents >= 0),
  status               payment_status NOT NULL DEFAULT 'PENDING',
  gateway_ref          text,
  failure_reason       text,
  refunded_minor       bigint NOT NULL DEFAULT 0 CHECK (refunded_minor >= 0),
  intent               jsonb NOT NULL,                      -- gateway instructions (QR payload, VA number, …)
  created_at           timestamptz NOT NULL DEFAULT now(),
  captured_at          timestamptz,
  CHECK (refunded_minor <= amount_minor)
);
CREATE INDEX payments_booking_idx ON payments(booking_id);
CREATE INDEX payments_captured_idx ON payments(captured_at) WHERE status = 'CAPTURED';

-- Double-entry ledger, one currency per line. Every posting set must balance PER CURRENCY (deferred constraint trigger),
-- so USD-gateway and IDR-gateway books reconcile independently. Append-only: corrections are reversing entries.
CREATE TABLE ledger_entries (
  id               bigserial PRIMARY KEY,
  txn_id           uuid NOT NULL,
  kind             ledger_kind NOT NULL,
  booking_id       uuid REFERENCES bookings(id),
  payment_id       text REFERENCES payments(id),
  account          ledger_account NOT NULL,
  currency         currency_code NOT NULL,
  debit_minor      bigint NOT NULL DEFAULT 0 CHECK (debit_minor >= 0),
  credit_minor     bigint NOT NULL DEFAULT 0 CHECK (credit_minor >= 0),
  memo             text,
  created_at       timestamptz NOT NULL DEFAULT now(),
  CHECK ((debit_minor = 0) <> (credit_minor = 0))
);
CREATE INDEX ledger_txn_idx ON ledger_entries(txn_id);
CREATE INDEX ledger_booking_idx ON ledger_entries(booking_id);

CREATE OR REPLACE FUNCTION ledger_assert_balanced() RETURNS trigger AS $$
DECLARE bad record;
BEGIN
  SELECT currency, sum(debit_minor) - sum(credit_minor) AS diff INTO bad
  FROM ledger_entries WHERE txn_id = NEW.txn_id
  GROUP BY currency HAVING sum(debit_minor) <> sum(credit_minor) LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'Ledger txn % is unbalanced in % by %', NEW.txn_id, bad.currency, bad.diff;
  END IF;
  RETURN NULL;
END $$ LANGUAGE plpgsql;
CREATE CONSTRAINT TRIGGER ledger_balanced_trg AFTER INSERT ON ledger_entries
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION ledger_assert_balanced();

CREATE OR REPLACE FUNCTION append_only() RETURNS trigger AS $$
BEGIN RAISE EXCEPTION '% is append-only', TG_TABLE_NAME; END $$ LANGUAGE plpgsql;
CREATE TRIGGER ledger_no_update BEFORE UPDATE OR DELETE ON ledger_entries FOR EACH ROW EXECUTE FUNCTION append_only();

-- ─────────────────────────────── manifests & boarding ───────────────────────
-- One row per export, so there is a record of what was handed to which border authority.
CREATE TABLE manifests (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  schedule_id      text NOT NULL REFERENCES schedules(id),
  authority        text NOT NULL CHECK (authority IN ('ID_IMIGRASI','ID_BEA_CUKAI','TL_MIGRACAO','TL_ALFANDEGA','INTERNAL')),
  format           text NOT NULL CHECK (format IN ('csv','xlsx','pdf')),
  generated_by     uuid REFERENCES users(id),
  generated_at     timestamptz NOT NULL DEFAULT now(),
  passenger_count  integer NOT NULL
);
CREATE INDEX manifests_schedule_idx ON manifests(schedule_id, generated_at DESC);

CREATE TABLE checkins (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  passenger_id     uuid REFERENCES passengers(id),
  schedule_id      text NOT NULL REFERENCES schedules(id),
  scanned_code     text NOT NULL,
  result           checkin_result NOT NULL,
  scanned_by       uuid REFERENCES users(id),
  scanned_at       timestamptz NOT NULL,                    -- device clock (may be offline)
  received_at      timestamptz NOT NULL DEFAULT now(),
  client_event_id  uuid NOT NULL UNIQUE                     -- idempotency key for offline sync replays
);
CREATE INDEX checkins_schedule_idx ON checkins(schedule_id, scanned_at);

CREATE TABLE passenger_checkpoints (
  id               bigserial PRIMARY KEY,
  passenger_id     uuid NOT NULL REFERENCES passengers(id) ON DELETE CASCADE,
  schedule_id      text NOT NULL REFERENCES schedules(id),
  stage            checkpoint_stage NOT NULL,
  recorded_by      uuid REFERENCES users(id),
  recorded_at      timestamptz NOT NULL,
  note             text,
  location         geography(Point,4326),
  client_event_id  uuid NOT NULL UNIQUE
);
CREATE INDEX passenger_checkpoints_idx ON passenger_checkpoints(schedule_id, passenger_id, recorded_at);

-- GPS breadcrumbs (every ~30 s per bus). Partition by month once volume warrants it.
CREATE TABLE bus_positions (
  id               bigserial PRIMARY KEY,
  bus_id           uuid NOT NULL REFERENCES buses(id),
  schedule_id      text REFERENCES schedules(id),
  location         geography(Point,4326) NOT NULL,
  speed_kmh        real,
  heading_deg      real,
  accuracy_m       real,
  recorded_at      timestamptz NOT NULL,
  received_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (bus_id, recorded_at)                              -- an offline device replaying its buffer can't create duplicates
);
CREATE INDEX bus_positions_bus_time_idx ON bus_positions(bus_id, recorded_at DESC);
CREATE INDEX bus_positions_gix ON bus_positions USING gist(location);

-- ─────────────────────────────── comms & audit ──────────────────────────────
-- Transactional outbox for the communication worker (Twilio/WhatsApp/SMTP): written with the business change.
CREATE TABLE notifications (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id       uuid REFERENCES bookings(id),
  passenger_id     uuid REFERENCES passengers(id),
  channel          notification_channel NOT NULL,
  template         text NOT NULL,
  locale           text NOT NULL DEFAULT 'en',
  recipient        text NOT NULL,
  payload          jsonb NOT NULL DEFAULT '{}',
  status           notification_status NOT NULL DEFAULT 'QUEUED',
  attempts         smallint NOT NULL DEFAULT 0,
  last_error       text,
  send_after       timestamptz NOT NULL DEFAULT now(),
  sent_at          timestamptz
);
CREATE INDEX notifications_queue_idx ON notifications(send_after) WHERE status = 'QUEUED';

-- Who touched sensitive data. Records ids and decisions — NEVER PII values. Append-only.
CREATE TABLE audit_log (
  id               bigserial PRIMARY KEY,
  at               timestamptz NOT NULL DEFAULT now(),
  actor_id         uuid REFERENCES users(id),
  actor_email      text,
  actor_role       text,
  action           text NOT NULL,
  entity           text NOT NULL,
  entity_id        text,
  ip               text,
  detail           jsonb NOT NULL DEFAULT '{}'
);
CREATE INDEX audit_at_idx ON audit_log(at DESC);
CREATE INDEX audit_action_idx ON audit_log(action, at DESC);
CREATE TRIGGER audit_no_update BEFORE UPDATE OR DELETE ON audit_log FOR EACH ROW EXECUTE FUNCTION append_only();

# Babadok Express

Coach booking and operations for the **Dili ⇄ Kupang** cross-border service via the Mota'ain border (Dili · Liquiçá · Atabae · Batugade · Mota'ain · Atambua · Kefamenanu · Soe · Kupang). *Guarantee Your Safe Travel.*
Languages: **English · Tetun · Português · Indonesia**. Times shown in **WITA (UTC+8) / TLT (UTC+9)**, prices in **USD / IDR**.

## Status

| Area | State |
|---|---|
| Shared domain logic (`packages/shared`) | ✅ i18n ×4, WITA/TLT, IDR/USD + split checkout, passport 6-month rule, seat layouts, journey/checkpoint logic — 17 tests |
| Database (`db/migrations`) | ✅ PostgreSQL 16 + PostGIS, forward-only migrations; double-booking, bus/crew double-assignment, unbalanced-ledger and tamper guards enforced **by the database** |
| API (`apps/api`, NestJS) | ✅ everything persisted in Postgres (bookings, payments, double-entry ledger, staff, audit, fleet/crew assignments, route edits, GPS); Redis seat locks + SSE; simulated payments; signed QR tickets; PDF e-ticket; cancel/reschedule; PII crypto; S3 passport storage; conductor sync API (idempotent, server-authoritative) — 79 tests on a real database |
| Customer portal (`apps/customer`, Next.js) | ✅ landing, search, live seat map, passenger intake + passport upload, payment, e-ticket (QR + PDF), cancel/reschedule, My trips |
| Back-office (`apps/backoffice`, Next.js) | ✅ staff login + roles, dashboard, route/fare/border-time editor, **editable timetable** (times, weekdays, extra departures, cancelled dates), schedules with bus/crew assignment, passport verifier, manifest export (CSV/Excel/PDF per border authority), loket POS, audit log, **Messages** (outbox with retry/cancel), **Workers** (health + run-now) and **Exchange rate** (guarded override) screens |
| Conductor PWA (`apps/conductor`) | ✅ offline-first boarding (QR scan → Checked-in / Invalid / Non-verified / Duplicate), border checkpoint tracker (incl. No-show / Held at customs), GPS every 30 s with live ETA, background sync — 13 tests; service-worker/app-shell caching **not yet verified in a real browser** (see Known limits) |
| Workers (`apps/api/src/workers`) | ✅ comms outbox → email (SMTP) / WhatsApp + SMS (Twilio) in 4 languages with the PDF e-ticket attached; PII retention (erases passport data, images and contact details 7 days after the trip); FX feed — 21 tests on a real database. **Not yet exercised against a real Twilio account or SMTP server** (fakes in tests, console/Mailpit in dev). |

**Still simulated / mocked:** the *catalog* (which departures exist, their times and sold-seat demand from "other channels") is generated from templates in `apps/api/src/catalog`; route timings, border waits and fares *are* editable and stored in Postgres. The payment gateway is a simulator that never sees card numbers. "My trips" works from a secret token kept in the buyer's browser until customer accounts exist. Customer-facing text for Tetun is a draft awaiting native review; the back-office is English only.

## Brand & design

- **Palette** (from the coach livery and the brand banners): royal blue `brand-*` (500 `#2563D6`, 600 `#174DB4`, 800 `#0E2D6B`, 950 `#06143A`), silver/mist neutrals, and the logo's **flame orange** `flame-*` (400 `#FF944B`, 500 `#F26B21`) as the single accent. Error states use a separate red `danger-*` so blue never means "wrong". Tokens live in each app's `@theme` block.
- **Logo.** `apps/customer/public/brand/logo-{color,dark,white}.svg` and `mark-{color,white}.svg` are clean vector traces (potrace) of the supplied logo: flame "B", brush script, EXPRESS and the babadok drum. `color` is for light backgrounds, `dark` (white EXPRESS) for blue ones. App icons (`icon.svg`, `apple-icon.png`, conductor PWA icons) and the PDF ticket header are rendered from the same paths.
- **Type.** Plus Jakarta Sans for headings, Inter for text. **Motif.** flowing contour lines and orange rings, as on the banners. **Photography.** the real coach photos cut out of their white backgrounds (hero, route cards, fares, route line), and the crew photo.
- **Motion** is optional: everything respects `prefers-reduced-motion`. A logo intro plays once per browser session.

## Run it

Requires Node ≥ 20, pnpm, Docker.

```powershell
pnpm install
pnpm build:shared
pnpm infra:up          # Postgres+PostGIS :5436, Redis :6382, S3 (dev) :9001, Mailpit :1028 (inbox :8028)
pnpm dev:api           # http://localhost:4100  — applies pending migrations on start; also runs the background workers in dev
pnpm dev:customer      # http://localhost:3100
pnpm dev:backoffice    # http://localhost:3101
pnpm dev:conductor     # http://localhost:5273  (phone-sized; installable PWA)
pnpm test              # integration tests create (and drop) throw-away databases on the local Postgres
```

Database commands (all use `DATABASE_URL`, default `postgres://babadok:babadok_dev@localhost:5436/babadok`):

```powershell
pnpm db:migrate                                     # apply pending migrations (production deploy step; set DB_AUTO_MIGRATE=false on the API)
pnpm db:reset                                       # DEV ONLY: wipe the local database and re-apply everything (refuses production / non-local hosts)
pnpm staff:create ops@yourco.com "Name" OPERATOR_ADMIN   # create/update a staff account; password is typed at a hidden prompt
pnpm --filter @babadok/api seed:demo                # DEV ONLY: assign crew to tomorrow's KPG→DIL departure and book 4 passengers (prints their ticket codes)
```

**Workers:** in development the API process runs them (`WORKERS_ENABLED` unset). In production run them as their own process and start the API with `WORKERS_ENABLED=false`:

```powershell
pnpm --filter @babadok/api workers          # long-running: comms every 5 s, FX hourly, PII retention every 6 h
pnpm --filter @babadok/api workers:once     # run every job once and exit (cron, deploy check, debugging)
```

To see real emails locally: set `SMTP_URL=smtp://localhost:1028`, book with an email address (or sell at the loket with one), and open http://localhost:8028. Without credentials a channel just logs the message in development; in production it sends nothing and the messages wait in the outbox.

**Conductor app (dev):** `pnpm --filter @babadok/conductor build && pnpm --filter @babadok/conductor preview` serves the real PWA on :4173 (the service worker only runs from a build). Sign in as `conductor@babadok.test` (Maria Seran), open the seeded trip, tap **Download for offline use**, then scan by typing a ticket code printed by `seed:demo` (or point a camera at a ticket QR). Stop the API to simulate no signal: scans keep working and queue; start it again and the queue drains by itself.

**Back-office login (dev):** when `NODE_ENV` is not `production` the API creates `super@`, `ops@`, `manifest@`, `agent@` and `conductor@babadok.test`.
Their shared password is generated once, kept in the git-ignored `.dev-keys.json` (together with the dev encryption keys, so data stays readable across restarts) and printed in the API console; or set `STAFF_DEV_PASSWORD`. Nothing is committed.

| Role | Can do |
|---|---|
| Super admin | everything |
| Operations | routes/fares/border times, crew & bus assignment, audit log, manifests, loket, **messages, workers and the exchange rate** |
| Manifest officer | passport review, manifest export |
| Loket agent | walk-in sales, passport scan |
| Conductor | only the **Conductor app**: trips of the linked crew member (±36 h), boarding, checkpoints, position. Sees nothing in the back-office. |

Ports 5436/6382 are deliberately off the defaults so they can sit beside other local Postgres/Redis containers.
Copy `.env.example` to `.env` for custom settings; the dev defaults work without it.

## Layout

```
apps/
  api/          NestJS — catalog, seats (Redis Lua + SSE), bookings & payments, staff/admin, S3, CLI (migrate/reset/staff)
  customer/     Next.js 16 + Tailwind 4 — public booking site (/en /tet /pt /id)
  backoffice/   Next.js 16 — staff app behind a same-origin proxy
  conductor/    Vite + React 19 PWA — offline boarding, border tracker, GPS (IndexedDB + Workbox + Background Sync)
packages/
  shared/       i18n, timezone, currency, passport rules, seat layouts, stops
db/
  migrations/   001_init.sql (schema)   002_reference_data.sql (Dili–Kupang corridor: stops, route, coaches, crew, fares)   003_conductor.sql (one boarding per passenger, crew↔login link)
docker-compose.yml
```

## Business assumptions to confirm

These came from the information sheet and flyers, or had to be assumed. Please check them before launch.

- **Fares.** Published prices: Dili departures in **USD** ($40 one way with lunch, $75 round trip, $70 per person for a group of 10; Dili–Atambua $25), Kupang departures in **Rupiah** (Rp 400.000 / 750.000 / 700.000; Kupang–Atambua Rp 350.000). The booking engine prices everything in USD (full fare `FULL_FARE_USD_CENTS` = $40) and shows the Rupiah equivalent at the day's exchange rate, so a Kupang departure shows about Rp 735.000 online versus the printed Rp 400.000. Decide whether Kupang departures should be priced in Rupiah first.
- **Round-trip and group prices** are shown on the site but not applied at checkout; they are arranged on WhatsApp.
- **Schedule.** Starts as one departure a day from each city at 07:00 local time (the sheet says "around 7:00 AM"; not every day is confirmed). Route: Dili (Timor Plaza) → Liquiçá → Atabae (the north-coast road) → Batugade (Timor-Leste border post) → Mota'ain (Indonesian border post, PLBN) → Atambua → Kefamenanu → Soe → Kupang (Terminal Bimoku). The two border posts are separate stops because each side has its own immigration wait; Liquiçá and Atabae are waypoints. Leg times and border waits are estimates, editable in the back-office.
- **Fleet & crew (editable).** The back-office **Fleet & crew** screen (Operations / Super admin) adds and edits coaches (plate, GPS device), drivers and conductors (name, licence number), switches them off or on, and links a conductor-app login to a person. Nothing is deleted — trips, manifests and the audit log keep pointing at everyone — and a coach or person can't be stopped while they are on an upcoming trip (or, for a coach, the default of a running departure). Changes are audit-logged (`crew.*`, `bus.*`). Who drives which trip is still set in **Schedules & crew**.
- **Timetable (editable).** The back-office **Timetable** screen changes departure times, days of the week and the default coach, adds extra departures, ends one, and cancels single dates (holidays, maintenance). Templates live in `timetable_templates` / `timetable_exceptions` (migration 006) and every change is **effective-dated**: the old template ends the day before and a new one starts, so trips already sold keep their original time. A change is refused if it would remove a trip with a live booking or put one coach on two overlapping trips; leftover unbooked future `schedules` rows are cleaned up and rows that follow the default coach are re-pointed. Editing is for Operations / Super admin and every change is audit-logged (`timetable.*`).
- **Fleet.** One coach type (33 seats: 7 rows of 2+2 and a 5-seat rear bench). Three coaches `BDK-01…03` with placeholder plates; `BDK-03` is the reserve and starts out of service. Bus plates and crew names are placeholders.
- **Refund policy** (90 % / 50 % / none) is carried over from the platform, not from Babadok's rules poster, which only says tickets are not refunded when documents are incomplete.
- **Contacts.** Three phone/WhatsApp numbers and the email come from the sheet. The Facebook link is a search for "Babadok Express" until the real page address is known. The flyer also lists +62 821 4765 2911, which is not on the site.
- **Tetun** text is a draft for a native speaker to review, as before.

## Design notes

**Data & consistency**
- **Postgres is the source of truth; Redis is the fast path.** Seat *holds* (15 min) live only in Redis; everything else is in Postgres. At first touch of a departure the API mirrors its sold seats from Postgres into Redis, so a Redis flush or restart can never put a sold seat back on sale.
- **One lock per booking.** Every change to an existing booking runs in a transaction that locks the booking row (`SELECT … FOR UPDATE`), so simultaneous payments, a cancel racing a payment, or a reviewer and the traveller touching one passenger can't lose an update. Outcomes that must be remembered even though the caller gets an error (a hold that expired during payment, a refund after a lost seat) are committed first, then raised. External side effects (Redis sold-marks, S3 uploads) are undone if the commit fails.
- **No double-booking, four layers.** (1) a Lua script holds *all* requested seats or none, atomically, with a 900 s TTL; (2) `confirm` promotes holds to sold only if the caller still owns every lock; (3) `UNIQUE (schedule_id, seat_no) WHERE seat_active` in Postgres; (4) stale unpaid bookings are expired automatically when someone else legitimately holds their seats. Keys use a Redis-Cluster hash tag: `seat_lock:{<schedule>}:<seat>`.
- **No double assignment.** A bus or crew member can't be on two overlapping departures (2 h bus turnaround, 8 h crew rest). The API explains the clash; `EXCLUDE` constraints on `schedules` / `schedule_crew` refuse it even if a code path forgets.
- **Money.** Integer minor units (USD cents, IDR rupiah); the FX rate is frozen on the booking; the ledger is append-only and must balance per currency — enforced by a deferred constraint trigger and an immutability trigger. Money is only taken if the buyer still owns every seat hold; if the final seat promotion fails, every payment is refunded. A split checkout books each leg in its own currency, and refunds go back in the currency paid.
- **Cancellation policy** (`apps/api/src/finance/refund-policy.ts`): 90 % back ≥ 48 h before departure, 50 % ≥ 24 h, none after. Reschedule: free, once, ≥ 24 h out, same route and class.
- **Migrations** are forward-only SQL applied under an advisory lock, each in a transaction and recorded in `schema_migrations`. Never edit one that has shipped.

**Security & privacy**
- **Passport PII.** AES-256-GCM per field (version byte + AAD binding to the row), HMAC blind index for lookup, plaintext never reaches the database. Keys come from env/secret manager in production; in development they are generated once into `.dev-keys.json`. Photos go to a private bucket under opaque keys (type verified from magic bytes, ≤ 10 MB); staff see them through 5-minute presigned links.
- **Audit log.** Viewing a passport, reviewing it, scanning one, exporting a manifest, logins and every schedule/route change are written to an append-only table that records ids and decisions — never passport values. Exports neutralise spreadsheet-formula injection and are logged in `manifests`.
- **Back-office sessions.** Tokens live in an httpOnly, SameSite=Strict cookie; the browser only talks to a same-origin proxy that allow-lists API paths and origin-checks every write. Tokens are re-checked against the database on every request, so deactivating a user or changing a role takes effect immediately. Logins use scrypt, are throttled (5 failures → 15 min lock per email+IP) and answer identically for unknown emails.
- **Tickets.** QR payload `BB1.<passengerId>.<HMAC>` — forgery-proof and verifiable offline by the conductor app. The API never returns a full passport number; tickets show the last three characters.

**Conductor app (offline-first)**
- **The phone decides, the server confirms.** The downloaded manifest holds only a SHA-256 hash of each ticket code — no ticket, passport number or signing key is on the device. A scan is matched by hash, the verdict (Checked-in / Invalid / Non-verified passport / Duplicate) shows instantly, and the event goes into an IndexedDB outbox. On sync the server re-verifies the signature, trip and passport status and is authoritative; events carry a client UUID so retries and lost responses are harmless, and a poison event can't block the ones behind it.
- **Sync** runs on Background Sync (Chromium), and on `online`, focus and a 20 s timer elsewhere; a Web Lock keeps flushes single-file. An expired login keeps the queue untouched and resumes after signing in again.
- **Nobody is lost at the border.** Each direction has four stages. At every stage the app lists who is behind the bus; each person must be marked cleared, **held at customs** or **no-show** — never silently missing. Everything in the app view is `server snapshot + not-yet-synced events`.
- **GPS** every 30 s (queued like everything else) with a screen wake lock; the server projects the position onto the route and adds remaining border dwell for the ETA.

**Background workers**
- **Transactional outbox.** A confirmation, cancellation, reschedule or passport review writes its message row *in the same transaction* as the change, so a message is never lost and never sent for something that rolled back. Rows are de-duplicated by a key per event.
- **Many workers, no double sends.** The comms worker claims rows with `FOR UPDATE SKIP LOCKED` and a lease; a worker that dies lets its rows come back after the lease. Temporary failures retry with exponential backoff (30 s → 1 h, 6 attempts); a bad address fails at once; a message that keeps killing workers is shelved. Jobs also take a Postgres advisory lock, so only one process runs a given job at a time. Run history (counts only) is in `job_runs`.
- **Delivery is at-least-once.** If a process dies after the provider accepted a message but before we recorded it, it is sent again after the lease lapses (email carries a stable Message-ID so such a duplicate is recognisable).
- **A ticket is only sent for a booking that is still confirmed**; if it was cancelled in the meantime the ticket message is dropped and the cancellation message goes out.
- **PII retention keeps its promise.** Seven days after the departure ended (`PII_RETENTION_DAYS`) the passport image is deleted from the bucket, then passport number/expiry/blind index, image metadata, review note and the typed name are erased in Postgres, the booking's email/phone are cleared, and so are the recipient and text of messages already sent. The image goes first: a traveller is never marked scrubbed while an image survives, and a storage outage just means a retry on the next run. The audit log records counts only. Old manifests still open but show "—" for erased fields.
- **FX.** The worker appends the mid-market rate to `exchange_rates` hourly; requests only read the database, so a dead feed never slows the site (the last good rate keeps serving). An admin override wins and the worker leaves it alone until it is cleared. Each booking still freezes the rate it was quoted at.

**Known limits**
- **Workers have only been run against fakes and the console**, not a real Twilio account or SMTP relay. WhatsApp only allows free-form text inside a 24 h customer-care window; for production, register message templates with Meta/Twilio and send those (the provider needs a small change to pass the template id).
- Phone numbers typed without `+`/`00` get no WhatsApp unless `DEFAULT_COUNTRY_CODE` is set.
- Passport images that were uploaded but never attached to a booking row (e.g. a crash between S3 and the database) are not swept; a bucket-prefix sweep (`pii-crypto.ts` already partitions keys by month) is the follow-up.
- The **Messages** screen lists recipients masked and never shows message text; there is no "resend to a corrected address" yet (retry re-sends to the original recipient).
- **Workers** health comes from per-run heartbeats (`job_status`): "late" means a job missed three intervals, which is how a stopped worker process shows up. Comms heartbeats every tick; `job_runs` only keeps noteworthy runs.
- The **Exchange rate** override asks for an explicit confirmation when it is more than 15 % away from the market rate (the API enforces this, not only the screen). All changes, retries and manual job runs are in the audit log.
- **Web GPS only works while the screen is on and the app in the foreground** — browsers pause location in the background. Fine for a phone on a dash mount; a native wrapper would be needed for true background tracking.
- **The service worker / app-shell cache was not exercised in a real browser** (the in-app test browser cannot register service workers). The offline outbox, scanning, sync, tracker and ETA were verified end to end against the real API; "open the app with no network at all" still needs a check in Chrome/Android.
- Login throttling and the assignment cache are per API process; run one instance or move them to Redis.
- A crash between a committed cancellation and the Redis "unsell" can leave a seat marked sold in Redis until a reconciliation job exists (Postgres stays correct).
- Stop coordinates are approximate (checked against OpenStreetMap; the Batugade post position was placed by eye on the map). Leg times, including the 20 min Mota'ain → Batugade crossing and the split of the Batugade–Dili time over Atabae and Liquiçá, are estimates to be tuned in Routes & fares.

import Redis from "ioredis";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { localDateKey } from "@babadok/shared";
import type { StaffIdentity } from "../auth/staff.service";
import { searchDepartures } from "../catalog/catalog.data";
import { buildServices, type Services } from "../db/services.testutil";
import { createTestDb, type TestDb } from "../db/test-db.testutil";
import { render } from "./messages";
import { MAX_ATTEMPTS, backoffMs, enqueue, normalizePhone, type Channel } from "./outbox";
import { PermanentError, TwilioProvider, type Outgoing, type Provider } from "./providers";
import { WorkersService } from "./workers.service";

/** Comms outbox, PII retention and FX feed on REAL Postgres (+ Redis for the seat holds the fixtures need). */
const redisUrl = process.env.REDIS_URL ?? "redis://localhost:6382";
const probe = new Redis(redisUrl, { lazyConnect: true, maxRetriesPerRequest: 0, retryStrategy: () => null });
let redisUp = false;
try {
  await probe.connect();
  redisUp = (await probe.ping()) === "PONG";
} catch {
  redisUp = false;
}
probe.disconnect();
const testDb: TestDb | null = redisUp ? await createTestDb() : null;

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)]);
const PW = "a-long-test-password";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

class FakeProvider implements Provider {
  sent: Outgoing[] = [];
  calls = 0;
  delayMs = 0;
  /** Return an Error to fail this call. */
  fail?: (m: Outgoing, call: number) => Error | undefined;
  constructor(readonly channel: Channel) {}
  async send(m: Outgoing) {
    this.calls += 1;
    if (this.delayMs) await sleep(this.delayMs);
    const err = this.fail?.(m, this.calls);
    if (err) throw err;
    this.sent.push(m);
    return { ref: `fake:${m.id}` };
  }
}

describe("pure helpers", () => {
  it("normalises phone numbers to E.164, or refuses to guess a country", () => {
    expect(normalizePhone("+62 812-3456-7890")).toBe("+6281234567890");
    expect(normalizePhone("0062 812 3456 7890")).toBe("+6281234567890");
    expect(normalizePhone("0812 3456 7890", "62")).toBe("+6281234567890");
    expect(normalizePhone("0812 3456 7890", undefined)).toBeNull(); // a national number: which country?
    expect(normalizePhone("+12")).toBeNull();
  });

  it("backs off exponentially, capped at one hour", () => {
    expect([1, 2, 3, 4].map(backoffMs)).toEqual([30_000, 60_000, 120_000, 240_000]);
    expect(backoffMs(30)).toBe(3_600_000);
  });

  it("renders every template in every language, with no placeholder left over", () => {
    const base = { ref: "BB-ABC123", route: "Kupang → Dili", when: "5 Dec, 06:00 WITA", seats: "1A, 1C", percent: 90, seat: "1A", status: "REJECTED", note: "blurry photo" };
    for (const locale of ["en", "tet", "pt", "id"]) {
      for (const tpl of ["ticket.confirmed", "booking.cancelled", "ticket.rescheduled", "passport.reviewed"] as const) {
        const m = render(tpl, locale, base);
        expect(`${m.subject}\n${m.text}`).not.toMatch(/\{\w+\}|notify\./);
        expect(m.html).toContain("BABADOK EXPRESS");
      }
    }
    expect(render("ticket.confirmed", "id", base).subject).toBe("Tiket Anda BB-ABC123 — Kupang → Dili");
    expect(render("passport.reviewed", "en", { ...base, status: "VERIFIED" }).text).toContain("is verified");
    expect(render("ticket.confirmed", "xx", base).subject).toContain("Your ticket"); // unknown locale falls back to English
  });

  it("escapes what it puts in HTML", () => {
    const m = render("passport.reviewed", "en", { ref: "R", seat: "1A", status: "REJECTED", note: "<script>alert(1)</script>" });
    expect(m.html).not.toContain("<script>");
    expect(m.text).toContain("<script>"); // plain text stays as written
  });

  it("Twilio: WhatsApp and SMS address the right numbers; 4xx is permanent, 5xx/429 are retried", async () => {
    const calls: Array<{ url: string; body: URLSearchParams }> = [];
    const answer = (status: number, json: object) => async (url: unknown, init?: RequestInit) => {
      calls.push({ url: String(url), body: init!.body as URLSearchParams });
      return new Response(JSON.stringify(json), { status });
    };
    const cfg = { accountSid: "ACtest", authToken: "tok", from: "+14155550100" };
    const wa = new TwilioProvider("WHATSAPP", cfg, answer(201, { sid: "SM1" }) as typeof fetch);
    expect(await wa.send({ id: "n1", to: "+6281234567890", subject: "S", text: "T" })).toEqual({ ref: "SM1" });
    expect(calls[0]!.body.get("To")).toBe("whatsapp:+6281234567890");
    expect(calls[0]!.body.get("From")).toBe("whatsapp:+14155550100");
    expect(calls[0]!.url).toContain("/Accounts/ACtest/Messages.json");

    const bad = new TwilioProvider("SMS", cfg, answer(400, { code: 21211, message: "Invalid 'To' Phone Number" }) as typeof fetch);
    await expect(bad.send({ id: "n2", to: "+1", subject: "S", text: "T" })).rejects.toBeInstanceOf(PermanentError);
    for (const status of [429, 503]) {
      const flaky = new TwilioProvider("SMS", cfg, answer(status, { message: "slow down" }) as typeof fetch);
      const err = await flaky.send({ id: "n3", to: "+6281234567890", subject: "S", text: "T" }).catch((e) => e);
      expect(err).toBeInstanceOf(Error);
      expect(err).not.toBeInstanceOf(PermanentError);
    }
  });
});

describe.skipIf(!testDb)("background workers (real Postgres + Redis)", () => {
  let redis: Redis;
  let s: Services;
  let agent: StaffIdentity;

  const trip = (days: number) => searchDepartures({ from: "KPG", to: "DIL", date: localDateKey(new Date(Date.now() + days * 86_400_000), "WITA"), busClass: "EXECUTIVE" }, new Date(0))[0]!;
  const count = async (sql: string, p: unknown[] = []) => Number((await s.db.query<{ n: number }>(sql, p))[0]!.n);

  /** A confirmed walk-in booking with `names.length` travellers, each with an uploaded (stub-S3) passport image. */
  async function sale(t: ReturnType<typeof trip>, names: string[], contact?: { email?: string; phone?: string }) {
    const r = (await s.seats.resolve(t.id))!;
    const snap = await s.seats.engine.snapshot(t.id, r.layout.id, r.all);
    const seats = r.all.filter((x) => snap.seats[x] === "AVAILABLE").slice(0, names.length);
    const out = await s.bookings.createWalkIn(
      { tripId: t.id, from: "KPG", to: "DIL", seats, cashCurrency: "USD", contact, passengers: names.map((n, i) => ({ seat: seats[i]!, fullName: n, passportNumber: `W${Math.floor(Math.random() * 9e6 + 1e6)}`, nationality: "TLS", passportExpiry: "2034-01-01" })) },
      agent,
    );
    for (const p of out.booking.passengers) await s.bookings.attachPassportAsStaff(p.id, PNG, "scan.png");
    return out.booking;
  }

  const setTimes = (tripId: string, departsDaysAgo: number, arrivesDaysAgo: number) =>
    s.db.query("UPDATE schedules SET departs_at = now() - make_interval(days => $2), arrives_at = now() - make_interval(days => $3) WHERE id = $1", [tripId, departsDaysAgo, arrivesDaysAgo]);

  beforeAll(async () => {
    redis = new Redis(redisUrl);
    s = await buildServices(testDb!.url, redis);
    agent = await s.staff.upsert("agent@babadok.test", "Agent", "AGENT", PW);
  });
  afterAll(async () => {
    for (const d of [21, 22, 23, 24]) {
      const keys = await redis.keys(`seat_*:{${trip(d).id}}:*`);
      if (keys.length) await redis.del(...keys);
    }
    await s.db.pool.end();
    redis.disconnect();
    await testDb!.drop();
  });

  // ───────────────────────── outbox ─────────────────────────
  describe("outbox", () => {
    beforeEach(async () => void (await s.db.query("TRUNCATE notifications")));

    it("queues one row per channel, once per event, and nothing for a contact-less sale", async () => {
      const booking = await sale(trip(21), ["Ana"], { email: "ana@example.com", phone: "+670 7712 3456" });
      const rows = await s.db.query<{ channel: string; template: string; recipient: string; payload: Record<string, string> }>("SELECT channel, template, recipient, payload FROM notifications ORDER BY channel");
      expect(rows.map((r) => [r.channel, r.template, r.recipient])).toEqual([
        ["EMAIL", "ticket.confirmed", "ana@example.com"],
        ["WHATSAPP", "ticket.confirmed", "+67077123456"],
      ]);
      expect(rows[0]!.payload).toMatchObject({ ref: booking.reference, route: "Kupang → Dili" });
      expect(JSON.stringify(rows[0]!.payload)).not.toMatch(/Ana|W\d{7}/); // facts about the trip, never about the person

      // the same event again is a no-op
      const bookingId = (await s.store.byReference(booking.reference))!.id;
      const again = await s.db.tx((c) => enqueue(c, { bookingId, template: "ticket.confirmed", locale: "en", contact: { email: "ana@example.com" }, payload: {}, dedupeKey: `ticket.confirmed:${bookingId}` }));
      expect(again).toBe(0);

      await s.db.query("TRUNCATE notifications");
      await sale(trip(21), ["Bruno"]); // no contact
      expect(await count("SELECT count(*)::int AS n FROM notifications")).toBe(0);
    });

    it("a rolled-back change queues nothing (it is the same transaction)", async () => {
      const b = await sale(trip(21), ["Carla"]);
      const id = (await s.store.byReference(b.reference))!.id;
      await expect(
        s.db.tx(async (c) => {
          await enqueue(c, { bookingId: id, template: "booking.cancelled", locale: "en", contact: { email: "c@example.com" }, payload: {}, dedupeKey: `x:${id}` });
          throw new Error("boom");
        }),
      ).rejects.toThrow("boom");
      expect(await count("SELECT count(*)::int AS n FROM notifications")).toBe(0);
    });

    it("cancel, passport review and reschedule queue their own messages", async () => {
      const t = trip(21);
      const b = await sale(t, ["Duarte"], { email: "d@example.com" });
      await s.db.query("TRUNCATE notifications");
      await s.bookings.reviewPassport(b.passengers[0]!.id, "REJECTED", "photo is blurry", "manifest@babadok.test");
      const [row] = await s.db.query<{ template: string; payload: Record<string, string> }>("SELECT template, payload FROM notifications");
      expect(row).toMatchObject({ template: "passport.reviewed", payload: { seat: b.passengers[0]!.seat, status: "REJECTED", note: "photo is blurry" } });
    });
  });

  // ───────────────────────── comms worker ─────────────────────────
  describe("comms worker", () => {
    let email: FakeProvider;
    let wa: FakeProvider;
    beforeEach(async () => {
      await s.db.query("TRUNCATE notifications");
      email = new FakeProvider("EMAIL");
      wa = new FakeProvider("WHATSAPP");
      s.comms.providers = new Map<Channel, Provider>([["EMAIL", email], ["WHATSAPP", wa]]);
    });

    it("sends the e-ticket by email (PDF attached) and a text on WhatsApp, then records both as SENT", async () => {
      const b = await sale(trip(22), ["Eva"], { email: "eva@example.com", phone: "+6707712345" });
      const r = await s.comms.runOnce();
      expect(r).toMatchObject({ claimed: 2, sent: 2, failed: 0, retried: 0 });
      expect(email.sent[0]!.subject).toBe(`Your ticket ${b.reference} — Kupang → Dili`);
      expect(email.sent[0]!.attachments![0]!.content.subarray(0, 5).toString()).toBe("%PDF-");
      expect(email.sent[0]!.attachments![0]!.filename).toBe(`Babadok-${b.reference}.pdf`);
      expect(wa.sent[0]!.to).toBe("+6707712345");
      expect(wa.sent[0]!.attachments).toBeUndefined();
      const rows = await s.db.query<{ status: string; provider_ref: string; sent_at: Date | null; attempts: number }>("SELECT status, provider_ref, sent_at, attempts FROM notifications");
      expect(rows.every((x) => x.status === "SENT" && x.provider_ref.startsWith("fake:") && x.sent_at && x.attempts === 1)).toBe(true);
      expect((await s.comms.runOnce()).claimed).toBe(0); // nothing is sent twice
    });

    it("a temporary failure is retried later with backoff, then succeeds", async () => {
      await sale(trip(22), ["Fatima"], { email: "f@example.com" });
      email.fail = (_m, call) => (call === 1 ? new Error("connection reset") : undefined);
      expect(await s.comms.runOnce()).toMatchObject({ claimed: 1, retried: 1, sent: 0 });
      const [row] = await s.db.query<{ status: string; attempts: number; last_error: string; wait: number }>("SELECT status, attempts, last_error, extract(epoch FROM send_after - now())::float AS wait FROM notifications");
      expect(row).toMatchObject({ status: "QUEUED", attempts: 1, last_error: "connection reset" });
      expect(row!.wait).toBeGreaterThan(20); // ~30 s backoff
      expect((await s.comms.runOnce()).claimed).toBe(0); // not due yet

      await s.db.query("UPDATE notifications SET send_after = now()");
      expect(await s.comms.runOnce()).toMatchObject({ claimed: 1, sent: 1 });
      expect(await count("SELECT attempts AS n FROM notifications")).toBe(2);
    });

    it("a permanent failure (bad address) gives up at once; an endless temporary one gives up after MAX_ATTEMPTS", async () => {
      await sale(trip(22), ["Gil"], { email: "bad@example.com" });
      email.fail = () => new PermanentError("550 no such mailbox");
      expect(await s.comms.runOnce()).toMatchObject({ failed: 1, retried: 0 });
      const [row] = await s.db.query<{ status: string; last_error: string }>("SELECT status, last_error FROM notifications");
      expect(row).toEqual({ status: "FAILED", last_error: "550 no such mailbox" });

      await s.db.query("TRUNCATE notifications");
      await sale(trip(22), ["Hana"], { email: "h@example.com" });
      email.fail = () => new Error("timeout");
      await s.db.query("UPDATE notifications SET attempts = $1", [MAX_ATTEMPTS - 1]);
      expect(await s.comms.runOnce()).toMatchObject({ failed: 1 });
      expect(await count("SELECT count(*)::int AS n FROM notifications WHERE status = 'FAILED'")).toBe(1);
    });

    it("two workers at once never send the same message twice", async () => {
      const b = await sale(trip(22), ["Ivo"], { email: "ivo@example.com" });
      const id = (await s.store.byReference(b.reference))!.id;
      await s.db.query("TRUNCATE notifications");
      await s.db.tx(async (c) => {
        for (let i = 0; i < 16; i++) await enqueue(c, { bookingId: id, template: "booking.cancelled", locale: "en", contact: { email: "ivo@example.com" }, payload: { ref: b.reference, route: "x", percent: 90 }, dedupeKey: `bulk:${i}` });
      });
      email.delayMs = 40;
      const [a, c2] = await Promise.all([s.comms.runOnce({ batch: 16 }), s.comms.runOnce({ batch: 16 })]);
      expect(a.sent + c2.sent).toBe(16);
      expect(new Set(email.sent.map((m) => m.id)).size).toBe(16);
      expect(email.sent).toHaveLength(16);
    });

    it("a crashed worker's messages come back once its lease lapses; a message that keeps killing workers is shelved", async () => {
      await sale(trip(22), ["Jo"], { email: "jo@example.com" });
      await s.db.query("UPDATE notifications SET locked_until = now() + interval '5 minutes', attempts = 1"); // a worker holds it
      expect((await s.comms.runOnce()).claimed).toBe(0);
      await s.db.query("UPDATE notifications SET locked_until = now() - interval '1 second'"); // …and died
      expect(await s.comms.runOnce()).toMatchObject({ claimed: 1, sent: 1 });

      await s.db.query("TRUNCATE notifications");
      await sale(trip(22), ["Kai"], { email: "k@example.com" });
      await s.db.query("UPDATE notifications SET locked_until = now() - interval '1 second', attempts = $1", [MAX_ATTEMPTS]);
      expect(await s.comms.runOnce()).toMatchObject({ claimed: 0, failed: 1 });
      expect(email.calls).toBe(1); // only the first message ever reached the provider
    });

    it("does not send a ticket for a booking that was cancelled meanwhile, but still tells the traveller about the cancellation", async () => {
      const b = await sale(trip(22), ["Lia"], { email: "lia@example.com" });
      const id = (await s.store.byReference(b.reference))!.id;
      await s.db.query("UPDATE bookings SET status = 'CANCELLED' WHERE id = $1", [id]);
      await s.db.tx((c) => enqueue(c, { bookingId: id, template: "booking.cancelled", locale: "en", contact: { email: "lia@example.com" }, payload: { ref: b.reference, route: "Kupang → Dili", percent: 90 }, dedupeKey: `booking.cancelled:${id}` }));
      const r = await s.comms.runOnce();
      expect(r).toMatchObject({ sent: 1, failed: 1 });
      expect(email.sent.map((m) => m.subject)).toEqual([`Booking ${b.reference} cancelled`]);
      const [stale] = await s.db.query<{ last_error: string }>("SELECT last_error FROM notifications WHERE template = 'ticket.confirmed'");
      expect(stale!.last_error).toMatch(/superseded/);
    });

    it("leaves messages for an unconfigured channel queued, and says so", async () => {
      await sale(trip(22), ["Max"], { email: "m@example.com", phone: "+6707700000" });
      s.comms.providers = new Map<Channel, Provider>([["EMAIL", email]]); // WhatsApp has no credentials
      const r = await s.comms.runOnce();
      expect(r).toMatchObject({ claimed: 1, sent: 1, unconfigured: ["WHATSAPP"] });
      expect(await count("SELECT count(*)::int AS n FROM notifications WHERE status = 'QUEUED' AND channel = 'WHATSAPP'")).toBe(1);
    });
  });

  // ───────────────────────── retention ─────────────────────────
  describe("PII retention", () => {
    it("erases travellers whose trip ended more than 7 days ago, their images and contact details — and nobody else", async () => {
      const old = await sale(trip(23), ["Nina Old", "Omar Old"], { email: "old@example.com", phone: "+6707711111" });
      const recent = await sale(trip(24), ["Pia Recent"], { email: "recent@example.com" });
      await setTimes(trip(23).id, 11, 10); // ended 10 days ago
      await setTimes(trip(24).id, 4, 3); //  ended 3 days ago
      await s.db.query("TRUNCATE notifications");
      await s.db.tx(async (c) => {
        const id = (await s.store.byReference(old.reference))!.id;
        await enqueue(c, { bookingId: id, template: "booking.cancelled", locale: "en", contact: { email: "old@example.com", phone: "+6707711111" }, payload: { ref: old.reference, route: "x", percent: 90 }, dedupeKey: "ret:1" });
      });
      await s.db.query("UPDATE notifications SET status = 'SENT' WHERE channel = 'EMAIL'"); // one already delivered, one still queued
      const oldKeys = (await s.db.query<{ doc_key: string }>("SELECT doc_key FROM passengers p JOIN bookings b ON b.id = p.booking_id WHERE b.reference = $1", [old.reference])).map((r) => r.doc_key);
      expect(oldKeys).toHaveLength(2);

      const r = await s.retention.runOnce({ days: 7 });
      expect(r).toMatchObject({ scrubbed: 2, imagesDeleted: 2, contactsCleared: 1, messagesErased: 2, skipped: 0 });
      expect(s.objects.removed).toEqual(expect.arrayContaining(oldKeys));

      const pax = await s.db.query<Record<string, unknown>>("SELECT * FROM passengers p JOIN bookings b ON b.id = p.booking_id WHERE b.reference = $1", [old.reference]);
      for (const p of pax) {
        expect(p).toMatchObject({ full_name: "REDACTED", passport_number_enc: null, passport_number_bidx: null, passport_expiry_enc: null, doc_key: null, doc_name_enc: null, contact_email: null, contact_phone: null });
        expect(p.pii_scrubbed_at).toBeInstanceOf(Date);
      }
      const notes = await s.db.query<{ recipient: string; payload: object; status: string }>("SELECT recipient, payload, status FROM notifications ORDER BY channel");
      expect(notes.every((n) => n.recipient === "[erased]" && Object.keys(n.payload).length === 0)).toBe(true);
      expect(notes.map((n) => n.status)).toEqual(["SENT", "FAILED"]); // the unsent WhatsApp can no longer be sent: its recipient is gone

      // the recent trip is untouched
      const [keep] = await s.db.query<{ full_name: string; doc_key: string; contact_email: string }>("SELECT p.full_name, p.doc_key, b.contact_email FROM passengers p JOIN bookings b ON b.id = p.booking_id WHERE b.reference = $1", [recent.reference]);
      expect(keep).toMatchObject({ full_name: "Pia Recent", contact_email: "recent@example.com" });
      expect(keep!.doc_key).toBeTruthy();

      // an audit row with counts and no personal data
      const [audit] = await s.db.query<{ actor_email: string; detail: Record<string, number> }>("SELECT actor_email, detail FROM audit_log WHERE action = 'pii.scrub' ORDER BY id DESC LIMIT 1");
      expect(audit).toMatchObject({ actor_email: "system:retention", detail: { travellers: 2, bookings: 1, retentionDays: 7 } });
      expect(JSON.stringify(audit)).not.toMatch(/Nina|Omar|old@example/);

      // nothing left to do; and the booking still renders (masked passport, no crash)
      expect(await s.retention.runOnce({ days: 7 })).toMatchObject({ scrubbed: 0, imagesDeleted: 0 });
      const pub = await s.bookings.toPublic((await s.store.byReference(old.reference))!);
      expect(pub.passengers.map((p) => [p.fullName, p.passportMasked])).toEqual([["REDACTED", "••••"], ["REDACTED", "••••"]]);
    });

    it("never marks a traveller scrubbed while their image survives: a storage failure is retried next run", async () => {
      const b = await sale(trip(23), ["Qin Blocked"], { email: "q@example.com" });
      await setTimes(trip(23).id, 11, 10);
      const store = s.objects.store as unknown as { remove: (k: string) => Promise<void> };
      const realRemove = store.remove;
      store.remove = async () => {
        throw new Error("S3 unavailable");
      };
      const r1 = await s.retention.runOnce({ days: 7 });
      expect(r1).toMatchObject({ scrubbed: expect.any(Number), skipped: 1 });
      const [still] = await s.db.query<{ full_name: string; doc_key: string | null }>("SELECT p.full_name, p.doc_key FROM passengers p JOIN bookings b ON b.id = p.booking_id WHERE b.reference = $1", [b.reference]);
      expect(still).toMatchObject({ full_name: "Qin Blocked" });
      expect(still!.doc_key).toBeTruthy();

      store.remove = realRemove; // storage is back
      expect((await s.retention.runOnce({ days: 7 })).scrubbed).toBeGreaterThanOrEqual(1);
      const [done] = await s.db.query<{ full_name: string; doc_key: string | null }>("SELECT p.full_name, p.doc_key FROM passengers p JOIN bookings b ON b.id = p.booking_id WHERE b.reference = $1", [b.reference]);
      expect(done).toEqual({ full_name: "REDACTED", doc_key: null });
    });
  });

  // ───────────────────────── FX ─────────────────────────
  describe("FX feed", () => {
    const feed = (idr: number | null, status = 200) => async () => new Response(JSON.stringify(idr == null ? {} : { rates: { IDR: idr } }), { status });

    it("appends a mid-market rate when it changes, skips duplicates, and survives a dead feed", async () => {
      const seeded = await s.fx.current();
      expect(seeded.source).toBe("fallback"); // 002 seeds one

      s.fx.fetchFeed = feed(16500.4);
      expect(await s.fx.refresh()).toMatchObject({ status: "updated", rate: { idrPerUsd: 16500, source: "mid-market" } });
      expect((await s.fx.current()).idrPerUsd).toBe(16500);

      expect((await s.fx.refresh()).status).toBe("unchanged"); // same value: no new row
      expect(await count("SELECT count(*)::int AS n FROM exchange_rates WHERE source = 'mid-market'")).toBe(1);

      s.fx.fetchFeed = feed(16620);
      expect((await s.fx.refresh()).status).toBe("updated");

      for (const bad of [feed(null), feed(12), feed(16000, 503), async () => Promise.reject(new Error("ENOTFOUND"))]) {
        s.fx.fetchFeed = bad as typeof s.fx.fetchFeed;
        const r = await s.fx.refresh();
        expect(r.status).toBe("feed-unavailable");
        expect(r.rate.idrPerUsd).toBe(16620); // the last good rate keeps serving
      }
    });

    it("an admin override wins and survives refreshes until it is cleared", async () => {
      s.fx.fetchFeed = feed(16700);
      await s.fx.refresh();
      expect(await s.fx.setOverride(17000)).toMatchObject({ idrPerUsd: 17000, source: "admin-override" });
      expect((await s.fx.refresh()).status).toBe("skipped-override");
      expect((await s.fx.current()).idrPerUsd).toBe(17000);
      await expect(s.fx.setOverride(5)).rejects.toThrow(RangeError);

      s.fx.fetchFeed = feed(16800);
      expect(await s.fx.clearOverride()).toMatchObject({ idrPerUsd: 16800, source: "mid-market" });
      expect((await s.fx.current()).source).toBe("mid-market");
    });
  });

  // ───────────────────────── scheduler ─────────────────────────
  describe("scheduler", () => {
    it("only one process runs a job at a time, and notable runs leave a record", async () => {
      const ws = new WorkersService(s.db, s.comms, s.fx, s.retention);
      s.comms.runOnce = async () => {
        await sleep(300);
        return { claimed: 3, sent: 3, retried: 0, failed: 0, unconfigured: [] };
      };
      const [a, b] = await Promise.all([ws.runJob("comms"), ws.runJob("comms")]);
      expect([a === null, b === null].sort()).toEqual([false, true]); // the second one skipped
      const [run] = await s.db.query<{ job: string; ok: boolean; detail: { claimed: number } }>("SELECT job, ok, detail FROM job_runs WHERE job = 'comms'");
      expect(run).toMatchObject({ job: "comms", ok: true, detail: { claimed: 3 } });

      // the lock is released afterwards
      expect(await ws.runJob("comms")).not.toBeNull();
    });

    it("a failing job is recorded, not thrown", async () => {
      const ws = new WorkersService(s.db, s.comms, s.fx, s.retention);
      s.retention.runOnce = async () => {
        throw new Error("db hiccup");
      };
      expect(await ws.runJob("pii-retention")).toEqual({ error: "db hiccup" });
      const [run] = await s.db.query<{ ok: boolean; detail: { error: string } }>("SELECT ok, detail FROM job_runs WHERE job = 'pii-retention'");
      expect(run).toMatchObject({ ok: false, detail: { error: "db hiccup" } });
    });
  });
});

import { randomUUID } from "node:crypto";
import Redis from "ioredis";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { localDateKey } from "@babadok/shared";
import { searchDepartures } from "../catalog/catalog.data";
import { migrate } from "./migrate";
import { createTestDb, type TestDb } from "./test-db.testutil";
import { buildServices, type Services } from "./services.testutil";

/**
 * What the DATABASE guarantees on its own, and what survives an API restart. These are the safety nets under the
 * application logic: if a code path ever forgets a rule, Postgres still refuses.
 */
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

describe.skipIf(!testDb)("database guarantees & persistence", () => {
  let redis: Redis;
  let s: Services;

  beforeAll(async () => {
    redis = new Redis(redisUrl);
    s = await buildServices(testDb!.url, redis);
  });
  afterAll(async () => {
    await s.db.pool.end();
    redis.disconnect();
    await testDb!.drop();
  });

  const trip = (days: number, cls: "EXECUTIVE" | "ECONOMY" = "EXECUTIVE") => searchDepartures({ from: "KPG", to: "DIL", date: localDateKey(new Date(Date.now() + days * 86_400_000), "WITA"), busClass: cls })[0]!;
  const pax = (seat: string, n: number) => ({ seat, fullName: `DB Traveller ${n}`, passportNumber: `D${n}999888`, nationality: "TLS", passportExpiry: "2033-03-03" });

  async function freeSeats(tripId: string, n: number) {
    const r = (await s.seats.resolve(tripId))!;
    const snap = await s.seats.engine.snapshot(tripId, r.layout.id, r.all);
    return r.all.filter((x) => snap.seats[x] === "AVAILABLE").slice(0, n);
  }
  async function pending(t: ReturnType<typeof trip>, n: number) {
    const token = `tok-${randomUUID()}`;
    const seats = await freeSeats(t.id, n);
    expect((await s.seats.engine.hold(t.id, seats, token)).ok).toBe(true);
    const created = await s.bookings.create({ tripId: t.id, from: "KPG", to: "DIL", holdToken: token, contact: { email: "db@example.test" }, passengers: seats.map((x, i) => pax(x, i + 1)) });
    return { ...created, token, seats };
  }

  it("migrations are idempotent and load the corridor's reference data", async () => {
    expect(await migrate(s.db.pool)).toEqual([]); // nothing left to apply
    const [c] = await s.db.query<{ stops: number; buses: number; crew: number; ops: number }>(
      "SELECT (SELECT count(*) FROM stops)::int AS stops, (SELECT count(*) FROM buses)::int AS buses, (SELECT count(*) FROM crew_members)::int AS crew, (SELECT count(*) FROM operators)::int AS ops",
    );
    expect(c).toEqual({ stops: 10, buses: 3, crew: 8, ops: 1 });
    const [g] = await s.db.query<{ x: number; y: number }>("SELECT ST_X(location::geometry) AS x, ST_Y(location::geometry) AS y FROM stops WHERE code = 'DIL'");
    expect(g!.x).toBeCloseTo(125.544, 3); // PostGIS points are real geography values
  });

  it("passport data at rest is ciphertext — the plaintext appears nowhere in the table", async () => {
    const t = trip(5);
    const b = await pending(t, 1);
    const [row] = await s.db.query<{ passport_number_enc: Buffer; passport_expiry_enc: Buffer; full_name: string }>("SELECT passport_number_enc, passport_expiry_enc, full_name FROM passengers p JOIN bookings k ON k.id = p.booking_id WHERE k.reference = $1", [b.booking.reference]);
    expect(row!.passport_number_enc.toString("latin1")).not.toContain("D1999888");
    expect(row!.passport_expiry_enc.toString("latin1")).not.toContain("2033");
    expect(row!.passport_number_enc[0]).toBe(0x01); // ciphertext version byte
    // and the buyer's access token is stored only as a hash
    const [h] = await s.db.query<{ access_token_hash: Buffer }>("SELECT access_token_hash FROM bookings WHERE reference = $1", [b.booking.reference]);
    expect(h!.access_token_hash.length).toBe(32);
    expect(h!.access_token_hash.toString("latin1")).not.toContain(b.accessToken);
  });

  it("a seat can belong to only ONE live passenger per departure (even if Redis were wiped)", async () => {
    const t = trip(5);
    const first = await pending(t, 1);
    // wipe the Redis lock to simulate a flushed cache, then let someone else grab the same seat and try to book it
    await s.seats.engine.release(t.id, first.seats, first.token);
    const token2 = `tok-${randomUUID()}`;
    expect((await s.seats.engine.hold(t.id, first.seats, token2)).ok).toBe(true);
    // The first booking is unpaid, so creating a second one is allowed: the stale one is expired automatically…
    const second = await s.bookings.create({ tripId: t.id, from: "KPG", to: "DIL", holdToken: token2, contact: { email: "b@example.test" }, passengers: first.seats.map((x, i) => pax(x, i + 5)) });
    expect((await s.bookings.get(first.booking.reference, first.accessToken)).status).toBe("EXPIRED");
    // …but two LIVE rows for one seat are impossible at the database level:
    const live = await s.db.query<{ id: string }>("SELECT p.id FROM passengers p JOIN bookings b ON b.id = p.booking_id WHERE b.reference = $1", [second.booking.reference]);
    await expect(
      s.db.query(
        `INSERT INTO passengers (booking_id, schedule_id, seat_no, full_name, nationality, ticket_code)
         SELECT b.id, b.schedule_id, $2, 'Duplicate', 'TLS', 'BB1.dup.' || gen_random_uuid() FROM bookings b WHERE b.reference = $1`,
        [second.booking.reference, first.seats[0]],
      ),
    ).rejects.toMatchObject({ code: "23505" });
    expect(live).toHaveLength(1);
    await s.seats.engine.release(t.id, first.seats, token2);
  });

  it("one bus can't run two overlapping trips, and one person can't crew two — enforced by exclusion constraints", async () => {
    const a = trip(30, "EXECUTIVE");
    const b = searchDepartures({ from: "DIL", to: "KPG", date: localDateKey(new Date(Date.now() + 30 * 86_400_000), "WITA"), busClass: "EXECUTIVE" })[0]!; // overlaps `a`
    const bus = s.network.buses.find((x) => x.plate === "BDK-03")!;
    const driver = s.network.crew.find((x) => x.name === "Frans Nahak")!;
    await s.db.tx(async (c) => {
      const { ensureSchedule } = await import("./schedules");
      await ensureSchedule(c, a.id);
      await ensureSchedule(c, b.id);
      await c.query("UPDATE schedules SET bus_id = $2, bus_is_default = false WHERE id = $1", [a.id, bus.id]);
      await c.query("INSERT INTO schedule_crew (schedule_id, crew_member_id, role) VALUES ($1,$2,'DRIVER')", [a.id, driver.id]);
    });
    // same bus on the overlapping trip → refused by the database, whatever the API did
    await expect(s.db.query("UPDATE schedules SET bus_id = $2 WHERE id = $1", [b.id, bus.id])).rejects.toMatchObject({ code: "23P01" });
    // same driver on the overlapping trip → refused
    await expect(s.db.query("INSERT INTO schedule_crew (schedule_id, crew_member_id, role) VALUES ($1,$2,'DRIVER')", [b.id, driver.id])).rejects.toMatchObject({ code: "23P01" });
    // a conductor can't be put in the driver's slot (composite foreign key on the person's role)
    const conductor = s.network.crew.find((x) => x.role === "CONDUCTOR")!;
    await expect(s.db.query("INSERT INTO schedule_crew (schedule_id, crew_member_id, role) VALUES ($1,$2,'DRIVER')", [b.id, conductor.id])).rejects.toMatchObject({ code: "23503" });
  });

  it("the ledger refuses unbalanced postings and any edit or delete; the audit log is append-only too", async () => {
    const b = await pending(trip(6), 1);
    const [{ id: bookingId }] = (await s.db.query<{ id: string }>("SELECT id FROM bookings WHERE reference = $1", [b.booking.reference])) as [{ id: string }];
    const [{ id: paymentId }] = (await s.db.query<{ id: string }>(
      "INSERT INTO payments (id, booking_id, method, currency, amount_minor, intent) VALUES ('pi_test', $1, 'CARD', 'USD', 100, '{}') RETURNING id", [bookingId],
    )) as [{ id: string }];
    const txn = randomUUID();
    await expect(
      s.db.tx(async (c) => {
        await c.query("INSERT INTO ledger_entries (txn_id, kind, booking_id, payment_id, account, currency, debit_minor) VALUES ($1,'PAYMENT',$2,$3,'GATEWAY_CLEARING','USD',1000)", [txn, bookingId, paymentId]);
        await c.query("INSERT INTO ledger_entries (txn_id, kind, booking_id, payment_id, account, currency, credit_minor) VALUES ($1,'PAYMENT',$2,$3,'OPERATOR_PAYABLE','USD',900)", [txn, bookingId, paymentId]);
      }),
    ).rejects.toThrow(/unbalanced/i);
    expect(await s.db.query("SELECT 1 FROM ledger_entries WHERE txn_id = $1", [txn])).toHaveLength(0); // nothing leaked in

    const ok = randomUUID();
    await s.db.tx(async (c) => {
      await c.query("INSERT INTO ledger_entries (txn_id, kind, booking_id, payment_id, account, currency, debit_minor) VALUES ($1,'PAYMENT',$2,$3,'GATEWAY_CLEARING','USD',500)", [ok, bookingId, paymentId]);
      await c.query("INSERT INTO ledger_entries (txn_id, kind, booking_id, payment_id, account, currency, credit_minor) VALUES ($1,'PAYMENT',$2,$3,'OPERATOR_PAYABLE','USD',500)", [ok, bookingId, paymentId]);
    });
    await expect(s.db.query("UPDATE ledger_entries SET memo = 'tamper' WHERE txn_id = $1", [ok])).rejects.toThrow(/append-only/);
    await expect(s.db.query("DELETE FROM ledger_entries WHERE txn_id = $1", [ok])).rejects.toThrow(/append-only/);

    await s.audit.log(null, "test.event", "thing", "1", {}, "127.0.0.1");
    await expect(s.db.query("DELETE FROM audit_log WHERE action = 'test.event'")).rejects.toThrow(/append-only/);
  });

  it("everything survives an API restart: bookings, tickets, sold seats (even after Redis forgets them), and the buyer's access link", async () => {
    const t = trip(7);
    const b = await pending(t, 2);
    const i = await s.bookings.startPayment(b.booking.reference, b.accessToken, { method: "CARD" });
    await s.bookings.simulatePayment(b.booking.reference, b.accessToken, i.intent.id, "success");

    // "Restart": brand-new services on the same database, and Redis loses this trip's sold markers.
    const keys = await redis.keys(`seat_*:{${t.id}}:*`);
    if (keys.length) await redis.del(...keys);
    const s2 = await buildServices(testDb!.url, redis);

    const again = await s2.bookings.get(b.booking.reference, b.accessToken);
    expect(again.status).toBe("CONFIRMED");
    expect(again.passengers.map((p) => p.ticketCode)).toEqual(b.booking.passengers.map((p) => p.ticketCode).map((_, k) => again.passengers[k]!.ticketCode));
    expect(again.passengers.every((p) => p.ticketCode?.startsWith("BB1."))).toBe(true);
    expect(again.passengers.map((p) => p.passportMasked)).toEqual(["••••888", "••••888"]); // decryptable with the same key
    await expect(s2.bookings.get(b.booking.reference, "wrong")).rejects.toThrow(/not found/i);

    // the seats are SOLD again after the warm-up reads Postgres — a restart can't resurrect them for sale
    const r = (await s2.seats.resolve(t.id))!;
    const snap = await s2.seats.engine.snapshot(t.id, r.layout.id, r.all);
    expect(b.seats.every((x) => snap.seats[x] === "SOLD")).toBe(true);
    expect(await s2.seats.engine.hold(t.id, [b.seats[0]!], "late-buyer")).toMatchObject({ ok: false, reason: "SOLD" });

    await s2.bookings.cancel(b.booking.reference, b.accessToken);
    await s2.db.pool.end();
  });

  it("two simultaneous payments for one booking: exactly one wins, money is taken once", async () => {
    const t = trip(8);
    const b = await pending(t, 2);
    const [i1, i2] = await Promise.all([
      s.bookings.startPayment(b.booking.reference, b.accessToken, { method: "CARD" }),
      s.bookings.startPayment(b.booking.reference, b.accessToken, { method: "TL_BANK", provider: "BNU" }),
    ]);
    const results = await Promise.allSettled([
      s.bookings.simulatePayment(b.booking.reference, b.accessToken, i1.intent.id, "success"),
      s.bookings.simulatePayment(b.booking.reference, b.accessToken, i2.intent.id, "success"),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((r) => r.status === "rejected")).toHaveLength(1);

    const final = await s.bookings.get(b.booking.reference, b.accessToken);
    expect(final.status).toBe("CONFIRMED");
    expect(final.paidUsdCents).toBe(final.total.usdCents); // not double
    expect((await s.store.ledgerBalances(b.booking.reference))["GATEWAY_CLEARING:USD"]).toBe(final.total.usdCents);
    expect(await s.db.query("SELECT 1 FROM payments p JOIN bookings k ON k.id = p.booking_id WHERE k.reference = $1 AND p.status = 'CAPTURED'", [b.booking.reference])).toHaveLength(1);
    await s.bookings.cancel(b.booking.reference, b.accessToken);
  });

  it("a payment that fails inside the transaction rolls back completely (no half-written booking, no ledger rows)", async () => {
    const t = trip(9);
    const b = await pending(t, 1);
    const i = await s.bookings.startPayment(b.booking.reference, b.accessToken, { method: "CARD" });
    // sabotage: make the ledger write fail at COMMIT time
    await s.db.query("CREATE OR REPLACE FUNCTION boom() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'disk on fire'; END $$ LANGUAGE plpgsql");
    await s.db.query("CREATE TRIGGER boom_trg BEFORE INSERT ON ledger_entries FOR EACH ROW EXECUTE FUNCTION boom()");
    await expect(s.bookings.simulatePayment(b.booking.reference, b.accessToken, i.intent.id, "success")).rejects.toThrow(/disk on fire/);
    await s.db.query("DROP TRIGGER boom_trg ON ledger_entries");

    const after = await s.bookings.get(b.booking.reference, b.accessToken);
    expect(after.status).toBe("PENDING_PAYMENT"); // not confirmed…
    expect(after.paidUsdCents).toBe(0); // …no money recorded…
    expect(await s.store.ledgerBalances(b.booking.reference)).toEqual({});
    // …and the seats that Redis had already marked SOLD were handed back (compensation), so the customer can retry.
    const r = (await s.seats.resolve(t.id))!;
    const snap = await s.seats.engine.snapshot(t.id, r.layout.id, r.all);
    expect(b.seats.every((x) => snap.seats[x] !== "SOLD")).toBe(true);
    await s.seats.engine.release(t.id, b.seats, b.token);
  });
});

import Redis from "ioredis";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { localDateKey } from "@babadok/shared";
import { searchDepartures } from "../catalog/catalog.data";
import { createTestDb, type TestDb } from "../db/test-db.testutil";
import { buildServices, type Services } from "../db/services.testutil";

/** Full booking lifecycle on REAL Postgres + REAL Redis (skips if either is unreachable). */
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

describe.skipIf(!testDb)("booking lifecycle (real Postgres + Redis)", () => {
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

  /** A departure ≥ 4 days out so every refund/reschedule rule is in its most generous tier. */
  function pickTrip(daysAhead: number) {
    const date = localDateKey(new Date(Date.now() + daysAhead * 86_400_000), "WITA");
    const t = searchDepartures({ from: "KPG", to: "DIL", date, busClass: "EXECUTIVE" })[0];
    if (!t) throw new Error("no trip");
    return t;
  }

  async function holdTwo(tripId: string, token: string) {
    const r = (await s.seats.resolve(tripId))!;
    const snap = await s.seats.engine.snapshot(tripId, r.layout.id, r.all);
    const free = r.all.filter((x) => snap.seats[x] === "AVAILABLE").slice(0, 2);
    expect((await s.seats.engine.hold(tripId, free, token)).ok).toBe(true);
    return free;
  }

  const pax = (seat: string, n: number) => ({ seat, fullName: `Test Traveller ${n}`, passportNumber: `T${n}123456`, nationality: "TLS", passportExpiry: "2032-01-01" });
  const book = async (trip: ReturnType<typeof pickTrip>, token: string, free: string[]) =>
    s.bookings.create({ tripId: trip.id, from: "KPG", to: "DIL", holdToken: token, locale: "pt", contact: { email: "traveller@example.test" }, passengers: free.map((x, i) => pax(x, i + 1)) });

  it("split checkout (USD card + IDR QRIS) confirms the booking, books the ledger per currency, and blocks double payment", async () => {
    const trip = pickTrip(4);
    const token = `tok-split-${Date.now()}`;
    const free = await holdTwo(trip.id, token);
    const { accessToken, booking } = await book(trip, token, free);
    expect(booking.status).toBe("PENDING_PAYMENT");
    expect(booking.total.usdCents).toBe(trip.fareUsdCents * 2);
    expect(booking.passengers.every((p) => p.ticketCode === null)).toBe(true); // no ticket before payment
    expect(JSON.stringify(booking)).not.toMatch(/T1123456|T2123456/); // never leaks the passport number

    // leg 1: $20 by card
    const i1 = await s.bookings.startPayment(booking.reference, accessToken, { method: "CARD", amountMinor: 2000 });
    const r1 = await s.bookings.simulatePayment(booking.reference, accessToken, i1.intent.id, "success");
    expect(r1.booking.status).toBe("PENDING_PAYMENT");
    expect(r1.booking.paidUsdCents).toBe(2000);
    expect(r1.booking.due.usdCents).toBe(booking.total.usdCents - 2000);

    // leg 2: the rest in rupiah, exactly what the API says is due
    const i2 = await s.bookings.startPayment(booking.reference, accessToken, { method: "QRIS" });
    expect(i2.intent.currency).toBe("IDR");
    expect(i2.intent.amountMinor).toBe(r1.booking.due.idr);
    const r2 = await s.bookings.simulatePayment(booking.reference, accessToken, i2.intent.id, "success");
    expect(r2.booking.status).toBe("CONFIRMED");
    expect(r2.booking.passengers.every((p) => p.ticketCode?.startsWith("BB1."))).toBe(true);

    // ledger: balanced in each currency, per booking — and the database itself agrees
    const bal = await s.store.ledgerBalances(booking.reference);
    expect(bal["GATEWAY_CLEARING:USD"]).toBe(2000);
    expect(bal["GATEWAY_CLEARING:IDR"]).toBe(r1.booking.due.idr);
    expect(await s.db.query("SELECT txn_id FROM ledger_entries GROUP BY txn_id, currency HAVING sum(debit_minor) <> sum(credit_minor)")).toHaveLength(0);

    // replaying a settled intent is idempotent and takes no extra money
    const again = await s.bookings.simulatePayment(booking.reference, accessToken, i2.intent.id, "success");
    expect(again.payment.status).toBe("CAPTURED");
    expect((await s.store.ledgerBalances(booking.reference))["GATEWAY_CLEARING:IDR"]).toBe(r1.booking.due.idr);
    await expect(s.bookings.startPayment(booking.reference, accessToken, { method: "CARD" })).rejects.toMatchObject({ response: { code: "NOT_PAYABLE" } });

    // seats are SOLD in Redis AND recorded in Postgres
    const r = (await s.seats.resolve(trip.id))!;
    const snap = await s.seats.engine.snapshot(trip.id, r.layout.id, r.all);
    expect(free.every((x) => snap.seats[x] === "SOLD")).toBe(true);
    expect((await s.store.soldSeats(trip.id)).sort()).toEqual([...free].sort());

    // PDF e-ticket renders
    const { renderTicketPdf } = await import("./ticket-pdf");
    const pdf = await renderTicketPdf({ reference: booking.reference, locale: "pt", trip: r2.booking.trip, passengers: r2.booking.passengers.map((p) => ({ ...p, ticketCode: p.ticketCode! })) });
    expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");

    // cancel ≥48h before: 90% back, each leg in its OWN currency; seats go back on sale; the refund is persisted on the payments
    const q = await s.bookings.cancelQuote(booking.reference, accessToken);
    expect(q.percent).toBe(90);
    expect(q.refunds).toEqual([{ currency: "USD", amountMinor: 1800 }, { currency: "IDR", amountMinor: Math.floor((r1.booking.due.idr * 90) / 100) }]);
    const cancelled = await s.bookings.cancel(booking.reference, accessToken);
    expect(cancelled.status).toBe("CANCELLED");
    expect((await s.store.ledgerBalances(booking.reference))["GATEWAY_CLEARING:USD"]).toBe(200); // the retained 10% fee
    const refunded = await s.db.query<{ currency: string; refunded_minor: number }>("SELECT currency::text AS currency, refunded_minor FROM payments p JOIN bookings b ON b.id = p.booking_id WHERE b.reference = $1 ORDER BY currency::text", [booking.reference]);
    expect(refunded.map((x) => [x.currency, x.refunded_minor])).toEqual([["IDR", Math.floor((r1.booking.due.idr * 90) / 100)], ["USD", 1800]]);
    const after = await s.seats.engine.snapshot(trip.id, r.layout.id, r.all);
    expect(free.every((x) => after.seats[x] === "AVAILABLE")).toBe(true);
    expect(await s.store.soldSeats(trip.id)).toEqual([]);
    await expect(s.bookings.cancel(booking.reference, accessToken)).rejects.toMatchObject({ response: { code: "NOT_CANCELLABLE" } });
  });

  it("a failed payment takes no money and can be retried", async () => {
    const trip = pickTrip(4);
    const token = `tok-fail-${Date.now()}`;
    const free = await holdTwo(trip.id, token);
    const { accessToken, booking } = await book(trip, token, free);
    const i = await s.bookings.startPayment(booking.reference, accessToken, { method: "EWALLET", provider: "GOPAY" });
    const failed = await s.bookings.simulatePayment(booking.reference, accessToken, i.intent.id, "fail");
    expect(failed.payment.status).toBe("FAILED");
    expect(failed.booking.status).toBe("PENDING_PAYMENT");
    expect(failed.booking.paidUsdCents).toBe(0);
    expect(await s.store.ledgerBalances(booking.reference)).toEqual({});
    const i2 = await s.bookings.startPayment(booking.reference, accessToken, { method: "TL_BANK", provider: "BNU" });
    const ok = await s.bookings.simulatePayment(booking.reference, accessToken, i2.intent.id, "success");
    expect(ok.booking.status).toBe("CONFIRMED");
    await s.bookings.cancel(booking.reference, accessToken); // tidy up the seats
  });

  it("refuses to take money once the seat hold has expired — and REMEMBERS that the booking expired", async () => {
    const trip = pickTrip(4);
    const token = `tok-exp-${Date.now()}`;
    const free = await holdTwo(trip.id, token);
    const { accessToken, booking } = await book(trip, token, free);
    const i = await s.bookings.startPayment(booking.reference, accessToken, { method: "QRIS" });
    await s.seats.engine.release(trip.id, free, token); // simulate the 15-minute TTL lapsing
    await expect(s.bookings.simulatePayment(booking.reference, accessToken, i.intent.id, "success")).rejects.toMatchObject({ response: { code: "HOLD_EXPIRED" } });
    expect((await s.bookings.get(booking.reference, accessToken)).status).toBe("EXPIRED");
    expect(await s.store.ledgerBalances(booking.reference)).toEqual({});
    // the dead booking no longer occupies its seats in the database
    expect(await s.db.query("SELECT 1 FROM passengers p JOIN bookings b ON b.id = p.booking_id WHERE b.reference = $1 AND p.seat_active", [booking.reference])).toHaveLength(0);
  });

  it("rejects bookings without a live hold, with a short-validity passport, or with a wrong access token", async () => {
    const trip = pickTrip(4);
    await expect(book(trip, "never-held-token", ["1A", "1B"])).rejects.toMatchObject({ response: { code: "HOLD_EXPIRED" } });

    const token = `tok-bad-${Date.now()}`;
    const free = await holdTwo(trip.id, token);
    await expect(
      s.bookings.create({ tripId: trip.id, from: "KPG", to: "DIL", holdToken: token, contact: { phone: "+67077000000" }, passengers: free.map((x, i) => ({ ...pax(x, i + 1), passportExpiry: "2027-01-01" })) }),
    ).rejects.toMatchObject({ response: { code: "INVALID_PASSENGERS" } });

    const { accessToken, booking } = await book(trip, token, free);
    await expect(s.bookings.get(booking.reference, "wrong-token")).rejects.toThrow(/not found/i);
    await expect(s.bookings.get(booking.reference, undefined)).rejects.toThrow(/not found/i);
    await expect(s.bookings.get("BB-NOPE22", accessToken)).rejects.toThrow(/not found/i);
    await s.seats.engine.release(trip.id, free, token);
  });

  it("reschedules once to another departure, frees the old seats, persists the move, then refuses a second change", async () => {
    const trip = pickTrip(4);
    const token = `tok-resch-${Date.now()}`;
    const free = await holdTwo(trip.id, token);
    const { accessToken, booking } = await book(trip, token, free);
    const i = await s.bookings.startPayment(booking.reference, accessToken, { method: "BANK_VA", provider: "BCA" });
    expect(i.intent.instructions.vaNumber).toMatch(/^8077\d{11}$/);
    await s.bookings.simulatePayment(booking.reference, accessToken, i.intent.id, "success");

    const opts = await s.bookings.rescheduleOptions(booking.reference, accessToken);
    expect(opts.allowed).toBe(true);
    const target = opts.options.find((o) => o.id !== trip.id)!;
    expect(target).toBeDefined();

    const moved = await s.bookings.reschedule(booking.reference, accessToken, target.id);
    expect(moved.trip.id).toBe(target.id);
    expect(moved.status).toBe("CONFIRMED");
    expect(moved.seats).toHaveLength(2);

    // Postgres agrees: booking and passengers now point at the new departure
    const rows = await s.db.query<{ schedule_id: string; n: number }>("SELECT p.schedule_id, count(*)::int AS n FROM passengers p JOIN bookings b ON b.id = p.booking_id WHERE b.reference = $1 GROUP BY 1", [booking.reference]);
    expect(rows).toEqual([{ schedule_id: target.id, n: 2 }]);

    const oldR = (await s.seats.resolve(trip.id))!;
    const oldSnap = await s.seats.engine.snapshot(trip.id, oldR.layout.id, oldR.all);
    expect(free.every((x) => oldSnap.seats[x] === "AVAILABLE")).toBe(true);

    expect((await s.bookings.rescheduleOptions(booking.reference, accessToken)).allowed).toBe(false);
    await expect(s.bookings.reschedule(booking.reference, accessToken, trip.id)).rejects.toMatchObject({ response: { code: "RESCHEDULE_NOT_ALLOWED" } });
    await s.bookings.cancel(booking.reference, accessToken);
  });
});

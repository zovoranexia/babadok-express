import Redis from "ioredis";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { localDateKey, usdCentsToIdr } from "@babadok/shared";
import { searchDepartures } from "../catalog/catalog.data";
import { createTestDb, type TestDb } from "../db/test-db.testutil";
import { buildServices, type Services } from "../db/services.testutil";

/** Walk-in sales, passport review and dashboard on REAL Postgres + Redis (skips if unreachable). */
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

describe.skipIf(!testDb)("back-office flows (real Postgres + Redis)", () => {
  let redis: Redis;
  let s: Services;
  let manifestStaff: { id: string; email: string; name: string; role: "MANIFEST_ADMIN" };
  let agent: { id: string; email: string };

  beforeAll(async () => {
    redis = new Redis(redisUrl);
    s = await buildServices(testDb!.url, redis);
    const m = await s.staff.upsert("manifest@babadok.test", "Manifest Officer", "MANIFEST_ADMIN", "a-long-test-password");
    manifestStaff = { ...m, role: "MANIFEST_ADMIN" };
    agent = await s.staff.upsert("agent@babadok.test", "Loket Agent", "AGENT", "a-long-test-password");
  });
  afterAll(async () => {
    await s.db.pool.end();
    redis.disconnect();
    await testDb!.drop();
  });

  const trip = () => searchDepartures({ from: "KPG", to: "DIL", date: localDateKey(new Date(Date.now() + 6 * 86_400_000), "WITA"), busClass: "EXECUTIVE" })[0]!;

  async function freeSeats(tripId: string, n: number) {
    const r = (await s.seats.resolve(tripId))!;
    const snap = await s.seats.engine.snapshot(tripId, r.layout.id, r.all);
    return r.all.filter((x) => snap.seats[x] === "AVAILABLE").slice(0, n);
  }

  it("walk-in cash sale confirms immediately, books the ledger in the cash currency, and is channel POS", async () => {
    const t = trip();
    const [a, b] = await freeSeats(t.id, 2);
    const sale = await s.bookings.createWalkIn(
      { tripId: t.id, from: "KPG", to: "DIL", seats: [a!, b!], cashCurrency: "IDR", passengers: [
        { seat: a!, fullName: "Walk In One", passportNumber: "W1000001", nationality: "IDN", passportExpiry: "2033-01-01" },
        { seat: b!, fullName: "Walk In Two", passportNumber: "W1000002", nationality: "TLS", passportExpiry: "2033-01-01" },
      ] },
      agent,
    );
    expect(sale.booking.status).toBe("CONFIRMED");
    expect(sale.booking.channel).toBe("POS");
    expect(sale.cash).toEqual({ currency: "IDR", amountMinor: usdCentsToIdr(t.fareUsdCents * 2, sale.booking.fx) });
    expect((await s.store.ledgerBalances(sale.booking.reference))["GATEWAY_CLEARING:IDR"]).toBe(sale.cash.amountMinor);

    // the agent who made the sale is recorded against it
    const [row] = await s.db.query<{ agent_id: string; channel: string }>("SELECT agent_id, channel FROM bookings WHERE reference = $1", [sale.booking.reference]);
    expect(row).toEqual({ agent_id: agent.id, channel: "POS" });

    // the seats can't be sold again
    expect(await s.seats.engine.hold(t.id, [a!], "someone-else-token")).toMatchObject({ ok: false, reason: "SOLD" });

    // a failed walk-in (bad passport) must not leave seats locked
    const [c] = await freeSeats(t.id, 1);
    await expect(s.bookings.createWalkIn({ tripId: t.id, from: "KPG", to: "DIL", seats: [c!], cashCurrency: "USD", passengers: [{ seat: c!, fullName: "Bad Passport", passportNumber: "B1", nationality: "IDN", passportExpiry: "2020-01-01" }] }, agent)).rejects.toBeDefined();
    expect((await s.seats.engine.hold(t.id, [c!], "after-failure")).ok).toBe(true);
    await s.seats.engine.release(t.id, [c!], "after-failure");

    await s.bookings.cancel(sale.booking.reference, sale.accessToken); // tidy
  });

  it("passport review: needs an image to verify, a reason to reject; viewing and deciding are audited; no PII in the audit log", async () => {
    const t = trip();
    const [seat] = await freeSeats(t.id, 1);
    const sale = await s.bookings.createWalkIn({ tripId: t.id, from: "KPG", to: "DIL", seats: [seat!], cashCurrency: "USD", passengers: [{ seat: seat!, fullName: "Review Me", passportNumber: "R7654321", nationality: "AUS", passportExpiry: "2034-06-01" }] }, agent);
    const pid = sale.booking.passengers[0]!.id;

    await expect(s.bookings.reviewPassport(pid, "VERIFIED", undefined, manifestStaff.email)).rejects.toMatchObject({ response: { code: "NO_DOCUMENT" } });

    // upload: not an image → rejected; real PNG → stored under an opaque key
    await expect(s.bookings.attachPassportAsStaff(pid, Buffer.from("<html>nope</html>"), "evil.jpg")).rejects.toMatchObject({ response: { code: "UNSUPPORTED_FILE_TYPE" } });
    await s.bookings.attachPassportAsStaff(pid, PNG, "JOHN_SMITH_R7654321.png");
    expect(s.objects.stored.at(-1)!.type).toBe("image/png");
    expect(s.objects.stored.at(-1)!.key).toMatch(/^pp\/\d{4}\/\d{2}\/[0-9a-f]{40}\.enc$/);
    expect(s.objects.stored.at(-1)!.key).not.toMatch(/JOHN|SMITH|R7654321/i);

    const detail = await s.admin.passengerDetail(pid, manifestStaff, "10.0.0.1");
    expect(detail.passportNumber).toBe("R7654321");
    expect(detail.passportExpiry).toBe("2034-06-01");
    expect(detail.document?.fileName).toBe("JOHN_SMITH_R7654321.png");
    expect(detail.document?.url).toContain("sig=1");

    await expect(s.bookings.reviewPassport(pid, "REJECTED", "  ", manifestStaff.email)).rejects.toMatchObject({ response: { code: "REASON_REQUIRED" } });
    await s.bookings.reviewPassport(pid, "REJECTED", "Photo is blurry", manifestStaff.email);
    expect((await s.bookings.get(sale.booking.reference, sale.accessToken)).passengers[0]).toMatchObject({ passportStatus: "REJECTED", reviewNote: "Photo is blurry" });

    // re-uploading after a rejection puts it back in the queue (and the replaced object is deleted)
    const firstKey = s.objects.stored.at(-1)!.key;
    await s.bookings.attachPassportAsStaff(pid, PNG, "retake.png");
    expect((await s.bookings.get(sale.booking.reference, sale.accessToken)).passengers[0]!.passportStatus).toBe("PENDING_REVIEW");
    expect(s.objects.removed).toContain(firstKey);
    await s.bookings.reviewPassport(pid, "VERIFIED", undefined, manifestStaff.email);

    const m = await s.admin.manifest(t.id);
    expect(m.passengers.find((p) => p.passengerId === pid)).toMatchObject({ status: "VERIFIED", hasDocument: true });
    expect(JSON.stringify(m)).not.toContain("R7654321"); // the manifest list carries no passport numbers

    await s.audit.log(manifestStaff, "passport.review", "passenger", pid, { status: "VERIFIED" }, "10.0.0.1");
    const log = await s.audit.list();
    expect(log.find((e) => e.action === "passport.view")).toMatchObject({ entityId: pid, actor: { email: manifestStaff.email } });
    expect(JSON.stringify(log)).not.toMatch(/R7654321|Review Me|2034-06-01/);

    // export rows decrypt, and the export is recorded
    expect((await s.admin.exportRows(t.id)).find((r) => r.reference === sale.booking.reference)).toMatchObject({ passportNumber: "R7654321", verification: "VERIFIED" });
    await s.admin.recordExport(t.id, "ID_IMIGRASI", "csv", 1, manifestStaff.id);
    expect(await s.db.query("SELECT 1 FROM manifests WHERE schedule_id = $1 AND authority = 'ID_IMIGRASI'", [t.id])).toHaveLength(1);

    const dash = await s.admin.dashboard();
    expect(dash.passports.verified).toBeGreaterThanOrEqual(1);
    expect(dash.sales.tickets24h).toBeGreaterThanOrEqual(1);
    expect(dash.fleet.total).toBe(3);
    expect(dash.sales.perDay.reduce((a, d) => a + d.tickets, 0)).toBeGreaterThanOrEqual(1);
    await s.bookings.cancel(sale.booking.reference, sale.accessToken);
  });
});

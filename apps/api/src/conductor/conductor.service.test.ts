import { createHash, randomUUID } from "node:crypto";
import Redis from "ioredis";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { localDateKey } from "@babadok/shared";
import { searchDepartures } from "../catalog/catalog.data";
import { buildServices, type Services } from "../db/services.testutil";
import { createTestDb, type TestDb } from "../db/test-db.testutil";
import type { StaffIdentity } from "../auth/staff.service";

/** The Conductor sync on REAL Postgres + Redis: server authority, idempotency, scoping, border tracking. */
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

describe.skipIf(!testDb)("conductor sync (real Postgres + Redis)", () => {
  let redis: Redis;
  let s: Services;
  let maria: StaffIdentity;
  let other: StaffIdentity;
  let ops: StaffIdentity;
  let agent: StaffIdentity;
  let tripId: string;
  let otherTripId: string;
  let plate: string;
  const people: Record<"A" | "B" | "C" | "D", { id: string; code: string }> = {} as never;
  let strangerCode: string; // a valid ticket for a DIFFERENT trip

  const trip = (days: number, cls: "EXECUTIVE" | "ECONOMY" = "EXECUTIVE") => searchDepartures({ from: "KPG", to: "DIL", date: localDateKey(new Date(Date.now() + days * 86_400_000), "WITA"), busClass: cls }, new Date(0))[0]!;
  const now = () => new Date().toISOString();
  const checkin = (code: string, tid = tripId, at = now()) => ({ type: "CHECKIN" as const, id: randomUUID(), tripId: tid, code, scannedAt: at });
  const checkpoint = (stage: string, ids: string[], tid = tripId) => ({ type: "CHECKPOINT" as const, id: randomUUID(), tripId: tid, stage, passengerIds: ids, recordedAt: now() });
  const resultOf = async (ev: ReturnType<typeof checkin>, who = maria) => (await s.conductor.sync(who, { events: [ev] })).results[0]!;

  async function sale(t: ReturnType<typeof trip>, who: { fullName: string; passportNumber: string }[], verify: boolean[]) {
    const r = (await s.seats.resolve(t.id))!;
    const snap = await s.seats.engine.snapshot(t.id, r.layout.id, r.all);
    const seats = r.all.filter((x) => snap.seats[x] === "AVAILABLE").slice(0, who.length);
    const out = await s.bookings.createWalkIn({ tripId: t.id, from: "KPG", to: "DIL", seats, cashCurrency: "USD", passengers: who.map((w, i) => ({ seat: seats[i]!, fullName: w.fullName, passportNumber: w.passportNumber, nationality: "TLS", passportExpiry: "2034-01-01" })) }, agent);
    for (const [i, p] of out.booking.passengers.entries()) {
      await s.bookings.attachPassportAsStaff(p.id, PNG, "scan.png");
      if (verify[i]) await s.bookings.reviewPassport(p.id, "VERIFIED", undefined, "manifest@babadok.test");
    }
    const pub = await s.bookings.get(out.booking.reference, out.accessToken);
    return pub.passengers;
  }

  beforeAll(async () => {
    redis = new Redis(redisUrl);
    s = await buildServices(testDb!.url, redis);
    const mk = async (email: string, role: StaffIdentity["role"]) => s.staff.upsert(email, email, role, PW);
    maria = await mk("conductor@babadok.test", "CONDUCTOR");
    other = await mk("other-conductor@babadok.test", "CONDUCTOR");
    ops = await mk("ops@babadok.test", "OPERATOR_ADMIN");
    agent = await mk("agent@babadok.test", "AGENT");
    await s.staff.linkCrew("conductor@babadok.test", "Maria Seran");
    await s.staff.linkCrew("other-conductor@babadok.test", "Lucia Fahik");

    const t = trip(15); // dates reserved for this suite, so seats sold here can't collide with other suites sharing Redis
    tripId = t.id;
    plate = t.busPlate;
    const crew = (n: string) => s.network.crew.find((c) => c.name === n)!.id;
    await s.network.assign(tripId, { conductorId: crew("Maria Seran"), driverId: crew("Yohanis Bria") });
    const p = await sale(t, [{ fullName: "Ana Verified", passportNumber: "P0000001" }, { fullName: "Bruno Pending", passportNumber: "P0000002" }, { fullName: "Carla Verified", passportNumber: "P0000003" }, { fullName: "Duarte Verified", passportNumber: "P0000004" }], [true, false, true, true]);
    (["A", "B", "C", "D"] as const).forEach((k, i) => (people[k] = { id: p[i]!.id, code: p[i]!.ticketCode! }));

    const t2 = trip(16); // someone else's trip, to forge "wrong trip" scans
    otherTripId = t2.id;
    const [x] = await sale(t2, [{ fullName: "Elsewhere", passportNumber: "P0000009" }], [true]);
    strangerCode = x!.ticketCode!;
  });
  afterAll(async () => {
    // give the seats back: Redis outlives the throw-away database
    for (const id of [tripId, otherTripId]) {
      const keys = await redis.keys(`seat_*:{${id}}:*`);
      if (keys.length) await redis.del(...keys);
    }
    await s.db.pool.end();
    redis.disconnect();
    await testDb!.drop();
  });

  it("conductors see only the trips assigned to them (the current ones); operations can open any", async () => {
    // The Conductor app lists trips within ±36 h. Our fixture trip is days away, so give Maria one that is coming up.
    const soon = s.network.fullRouteTrips(localDateKey(new Date(), "WITA"), 3).find((t) => new Date(t.departsAt).getTime() > Date.now() + 3_600_000 && new Date(t.departsAt).getTime() < Date.now() + 30 * 3_600_000)!;
    await s.network.assign(soon.id, { conductorId: s.network.crew.find((c) => c.name === "Maria Seran")!.id });
    const mine = (await s.conductor.trips(maria)).map((x) => x.id);
    expect(mine).toContain(soon.id);
    expect(mine).not.toContain(tripId); // assigned, but not for several days yet
    expect(await s.conductor.trips(other)).toEqual([]);
    expect((await s.conductor.trips(ops)).length).toBeGreaterThan(0);
    await expect(s.conductor.manifest(other, tripId)).rejects.toMatchObject({ response: { code: "NOT_ASSIGNED" } });
    expect((await s.conductor.manifest(ops, tripId)).passengers).toHaveLength(4);
    // GPS reports are allowed for the bus of a CURRENT assigned trip only
    expect(await s.conductor.plateAllowed(maria, soon.busPlate)).toBe(true);
    expect(await s.conductor.plateAllowed(other, soon.busPlate)).toBe(false);
    expect(await s.conductor.plateAllowed(maria, "TL 9999 XX")).toBe(false);
    expect(await s.conductor.plateAllowed(ops, "ANY PLATE")).toBe(true);
  });

  it("conductor sessions outlast a border run (36 h) and nobody else's do", async () => {
    const c = await s.staff.login("conductor@babadok.test", PW, "9.9.9.1");
    const o = await s.staff.login("ops@babadok.test", PW, "9.9.9.2");
    expect(new Date(c.expiresAt).getTime() - Date.now()).toBeGreaterThan(35 * 3600_000);
    expect(new Date(o.expiresAt).getTime() - Date.now()).toBeLessThan(13 * 3600_000);
  });

  it("the offline manifest has what a phone needs and nothing it shouldn't", async () => {
    const m = await s.conductor.manifest(maria, tripId);
    const a = m.passengers.find((p) => p.id === people.A.id)!;
    expect(a).toMatchObject({ name: "Ana Verified", passport: "VERIFIED", journey: { boarded: false } });
    expect(a.codeHash).toBe(createHash("sha256").update(people.A.code).digest("hex")); // matched by hash on the device
    const text = JSON.stringify(m);
    expect(text).not.toContain(people.A.code); // the ticket itself is never sent
    expect(text).not.toMatch(/P0000001|passportNumber|2034-01-01/); // no passport numbers or expiries on phones
    expect(m.trip.stages).toEqual(["LEFT_ID_TERMINAL", "CLEARED_ID_BORDER", "ENTERED_TL_BORDER", "ARRIVED_TL_TERMINAL"]);
  });

  it("scan results are decided by the SERVER: checked in / non-verified / invalid / wrong trip / duplicate", async () => {
    expect(await resultOf(checkin(people.A.code))).toMatchObject({ status: "APPLIED", result: "CHECKED_IN", passengerId: people.A.id });
    expect(await resultOf(checkin(people.B.code))).toMatchObject({ result: "NON_VERIFIED", passengerId: people.B.id }); // passport not verified → may not board
    expect(await resultOf(checkin("BB1.not-a-ticket.AAAA"))).toMatchObject({ result: "INVALID" });
    expect(await resultOf(checkin(people.A.code.slice(0, -2) + "zz"))).toMatchObject({ result: "INVALID" }); // forged signature
    expect(await resultOf(checkin(strangerCode))).toMatchObject({ result: "INVALID" }); // valid ticket, different trip
    expect(await resultOf(checkin(people.A.code))).toMatchObject({ result: "DUPLICATE", passengerId: people.A.id }); // second scan of the same ticket

    // every attempt is recorded for audit, but only ONE boarding exists
    const rows = await s.db.query<{ result: string }>("SELECT result::text FROM checkins WHERE schedule_id = $1 ORDER BY received_at", [tripId]);
    expect(rows.map((r) => r.result)).toEqual(["CHECKED_IN", "NON_VERIFIED", "INVALID", "INVALID", "INVALID", "DUPLICATE"]);
    expect(await s.db.query("SELECT 1 FROM passenger_checkpoints WHERE passenger_id = $1 AND stage = 'BOARDED'", [people.A.id])).toHaveLength(1);
  });

  it("replaying the same event (a retry after a dropped connection) changes nothing and returns the same answer", async () => {
    const ev = checkin(people.C.code);
    const first = await resultOf(ev);
    expect(first).toMatchObject({ status: "APPLIED", result: "CHECKED_IN" });
    const again = await resultOf(ev);
    expect(again).toMatchObject({ status: "ALREADY_APPLIED", result: "CHECKED_IN" });
    expect(await s.db.query("SELECT 1 FROM checkins WHERE client_event_id = $1", [ev.id])).toHaveLength(1);
    expect(await s.db.query("SELECT 1 FROM passenger_checkpoints WHERE passenger_id = $1 AND stage = 'BOARDED'", [people.C.id])).toHaveLength(1);
  });

  it("two phones scanning the same passenger at the same moment: exactly one boards", async () => {
    const [r1, r2] = await Promise.all([
      s.conductor.sync(maria, { events: [checkin(people.D.code)] }),
      s.conductor.sync(ops, { events: [checkin(people.D.code)] }),
    ]);
    expect([r1.results[0]!.result, r2.results[0]!.result].sort()).toEqual(["CHECKED_IN", "DUPLICATE"]);
    expect(await s.db.query("SELECT 1 FROM checkins WHERE passenger_id = $1 AND result = 'CHECKED_IN'", [people.D.id])).toHaveLength(1);
  });

  it("an unassigned conductor can't act on the trip; device clocks can't write the future", async () => {
    const r = await s.conductor.sync(other, { events: [checkin(people.A.code)] });
    expect(r.results[0]).toMatchObject({ status: "REJECTED", reason: "NOT_ASSIGNED" });
    // a wildly wrong (future) device clock is clamped to server time
    const wrong = checkpoint("LEFT_ID_TERMINAL", [people.A.id]);
    await s.conductor.sync(maria, { events: [{ ...wrong, recordedAt: "2099-01-01T00:00:00.000Z" }] });
    const [row] = await s.db.query<{ recorded_at: Date }>("SELECT recorded_at FROM passenger_checkpoints WHERE passenger_id = $1 AND stage = 'LEFT_ID_TERMINAL'", [people.A.id]);
    expect(row!.recorded_at.getTime()).toBeLessThanOrEqual(Date.now());
  });

  it("border tracking: stages for the right direction, only for boarded passengers; held and no-show are recorded; nobody is lost", async () => {
    // wrong direction's stage, and a boarding stage, are refused
    const wrongDir = await s.conductor.sync(maria, { events: [checkpoint("LEFT_TL_TERMINAL", [people.A.id])] });
    expect(wrongDir.results[0]).toMatchObject({ status: "REJECTED", reason: "WRONG_DIRECTION" });
    expect((await s.conductor.sync(maria, { events: [checkpoint("BOARDED", [people.A.id])] })).results[0]).toMatchObject({ status: "REJECTED", reason: "USE_CHECKIN" });

    // the bus leaves: A, C, D are on board; B (never boarded) is rejected for a progress stage
    const left = await s.conductor.sync(maria, { events: [checkpoint("LEFT_ID_TERMINAL", [people.A.id, people.B.id, people.C.id, people.D.id])] });
    expect(left.results[0]!.rejected).toEqual([{ passengerId: people.B.id, reason: "NOT_BOARDED" }]);

    // B is a no-show; A can't be marked a no-show because A boarded
    expect((await s.conductor.sync(maria, { events: [checkpoint("NO_SHOW", [people.B.id])] })).results[0]).toMatchObject({ status: "APPLIED" });
    expect((await s.conductor.sync(maria, { events: [checkpoint("NO_SHOW", [people.A.id])] })).results[0]).toMatchObject({ status: "REJECTED" });

    // at Mota'ain: A and D clear, C is held by customs
    const border = await s.conductor.sync(maria, { events: [checkpoint("CLEARED_ID_BORDER", [people.A.id, people.D.id]), checkpoint("HELD_AT_CUSTOMS", [people.C.id])] });
    expect(border.results.map((r) => r.status)).toEqual(["APPLIED", "APPLIED"]);
    const m = border.manifests[tripId]!;
    const j = (k: "A" | "B" | "C" | "D") => m.passengers.find((p) => p.id === people[k].id)!.journey;
    expect(j("A")).toMatchObject({ boarded: true, stageIndex: 1, held: false });
    expect(j("B")).toMatchObject({ boarded: false, noShow: true });
    expect(j("C")).toMatchObject({ boarded: true, held: true });
    expect(j("D")).toMatchObject({ boarded: true, stageIndex: 1 });

    // the trip's status follows the bus
    expect((await s.db.query<{ status: string }>("SELECT status::text FROM schedules WHERE id = $1", [tripId]))[0]!.status).toBe("AT_BORDER");

    // replay of a checkpoint batch is harmless
    const dup = checkpoint("ENTERED_TL_BORDER", [people.A.id, people.D.id]);
    await s.conductor.sync(maria, { events: [dup] });
    expect((await s.conductor.sync(maria, { events: [dup] })).results[0]!.status).toBe("ALREADY_APPLIED");
    expect(await s.db.query("SELECT 1 FROM passenger_checkpoints WHERE stage = 'ENTERED_TL_BORDER' AND schedule_id = $1", [tripId])).toHaveLength(2);

    // customs releases C, who catches up
    await s.conductor.sync(maria, { events: [checkpoint("CLEARED_ID_BORDER", [people.C.id])] });
    const after = (await s.conductor.manifest(maria, tripId)).passengers.find((p) => p.id === people.C.id)!.journey;
    expect(after).toMatchObject({ held: false, stageIndex: 1 });
  });

  it("the manifest and exports show what the conductor recorded", async () => {
    const m = await s.admin.manifest(tripId);
    const by = (id: string) => m.passengers.find((p) => p.passengerId === id)!.boarding;
    expect([by(people.A.id), by(people.B.id), by(people.C.id)]).toEqual(["BOARDED", "NO_SHOW", "BOARDED"]);
    const rows = await s.admin.exportRows(tripId);
    expect(rows.find((r) => r.fullName === "Bruno Pending")!.boarding).toBe("NO_SHOW");
    expect(rows.find((r) => r.fullName === "Ana Verified")!.boarding).toBe("BOARDED");
  });

  it("GPS: positions sync from the phone for the trip's own bus only, and drive the live ETA", async () => {
    const t = (await s.conductor.manifest(maria, tripId)).trip;
    expect((await s.conductor.eta(maria, tripId))).toMatchObject({ available: false });
    const pos = (p: string, lat: number, lng: number, at = now()) => ({ type: "POSITION" as const, id: randomUUID(), tripId, plate: p, lat, lng, speedKmh: 55, recordedAt: at });
    const ok = await s.conductor.sync(maria, { events: [pos(plate, -9.1062, 124.8927)] }); // Atambua
    expect(ok.results[0]!.status).toBe("APPLIED");
    expect((await s.conductor.sync(maria, { events: [pos("BDK-02", -9.1, 124.9)] })).results[0]).toMatchObject({ status: "REJECTED", reason: "PLATE_NOT_ON_TRIP" });
    const eta = await s.conductor.eta(maria, tripId);
    expect(eta).toMatchObject({ available: true, nextStop: "MOT" });
    if (eta.available) {
      // At Atambua. The conductor has recorded both borders as cleared for the passengers on board (stage ≥ ENTERED_TL_BORDER),
      // so no immigration wait is counted any more: just the remaining driving, 60 + 20 + 95 + 190.
      expect(eta.remainingMinutes).toBe(365);
      expect(t.busPlate).toBe(plate);
    }
  });
});

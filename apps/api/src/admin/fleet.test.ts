import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { searchDepartures } from "../catalog/catalog.data";
import { DbService } from "../db/db.service";
import { createTestDb, type TestDb } from "../db/test-db.testutil";
import { FleetService } from "./fleet.service";
import { NetworkService } from "./network.service";

const testDb: TestDb | null = await createTestDb();
vi.setConfig({ testTimeout: 20_000 }); // several steps reload the whole network; stay green when other packages are testing at the same time

describe.skipIf(!testDb)("fleet & crew roster (Postgres)", () => {
  let db: DbService;
  let net: NetworkService;
  let fleet: FleetService;
  const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
  const crew = (name: string) => net.crew.find((c) => c.name === name)!;
  const bus = (plate: string) => net.buses.find((b) => b.plate === plate)!;
  const code = (p: Promise<unknown>) => p.then(() => "OK", (e: { response?: { code?: string } }) => e.response?.code);

  beforeAll(async () => {
    process.env.NODE_ENV = "test";
    process.env.DATABASE_URL = testDb!.url;
    db = new DbService();
    await db.ready;
    net = new NetworkService(db);
    await net.init();
    fleet = new FleetService(db, net);
  });
  afterAll(async () => {
    await db.pool.end();
    await testDb!.drop();
  });

  it("adds people, trims the name and refuses a duplicate in the same role", async () => {
    const v = await fleet.addCrew({ name: "  Joao   Belo ", role: "DRIVER", licenceNo: " TL-D-30001 " });
    expect(v.crew.find((c) => c.name === "Joao Belo")).toMatchObject({ role: "DRIVER", licenceNo: "TL-D-30001", active: true, tripsAhead: 0 });
    expect(await code(fleet.addCrew({ name: "joao belo", role: "DRIVER" }))).toBe("CREW_EXISTS");
    expect(await code(fleet.addCrew({ name: "Joao Belo", role: "CONDUCTOR" }))).toBe("OK"); // another role is a different person
    expect(await code(fleet.addCrew({ name: "x", role: "DRIVER" }))).toBe("BAD_NAME");
  });

  it("edits details; a stopped person can't be put on a trip, and can't be stopped while on a future one", async () => {
    const joao = crew("Joao Belo");
    await fleet.updateCrew(joao.id, { name: "João Belo", licenceNo: null });
    expect(net.crew.find((c) => c.id === joao.id)).toMatchObject({ name: "João Belo", licenceNo: undefined });

    const trip = searchDepartures({ from: "KPG", to: "DIL", date: day(6) }, new Date(0))[0]!;
    await net.assign(trip.id, { driverId: joao.id });
    expect(await code(fleet.updateCrew(joao.id, { active: false }))).toBe("CREW_HAS_TRIPS");
    expect(net.crew.find((c) => c.id === joao.id)!.active).toBe(true);

    await net.assign(trip.id, { driverId: null });
    await fleet.updateCrew(joao.id, { active: false });
    await expect(net.assign(trip.id, { driverId: joao.id })).rejects.toMatchObject({ response: { code: "CREW_INACTIVE" } });
    await fleet.updateCrew(joao.id, { active: true });
    expect(net.crew.find((c) => c.id === joao.id)!.active).toBe(true);
  });

  it("links a conductor-app login to a person: one login per person, conductor logins only", async () => {
    await db.query("INSERT INTO users (email, full_name, role, password_hash, is_active) VALUES ('c2@babadok.test','Second Conductor','CONDUCTOR','x',true), ('ops2@babadok.test','Ops','OPERATOR_ADMIN','x',true)");
    const [c2, ops2] = (await db.query<{ id: string }>("SELECT id FROM users WHERE email IN ('c2@babadok.test','ops2@babadok.test') ORDER BY email")).map((r) => r.id) as [string, string];
    const lucia = crew("Lucia Fahik");
    const rosa = crew("Rosa Pereira");

    const v = await fleet.updateCrew(lucia.id, { userId: c2 });
    expect(v.crew.find((c) => c.id === lucia.id)!.loginEmail).toBe("c2@babadok.test");
    expect(v.logins.map((l) => l.email)).toContain("c2@babadok.test");
    expect(v.logins.map((l) => l.email)).not.toContain("ops2@babadok.test");
    expect(await code(fleet.updateCrew(rosa.id, { userId: c2 }))).toBe("LOGIN_TAKEN");
    expect(await code(fleet.updateCrew(rosa.id, { userId: ops2 }))).toBe("UNKNOWN_LOGIN");
    expect((await fleet.updateCrew(lucia.id, { userId: null })).crew.find((c) => c.id === lucia.id)!.loginEmail).toBeNull();
    expect(await code(fleet.updateCrew(rosa.id, { userId: c2 }))).toBe("OK"); // free again
  });

  it("adds a bus, normalises the plate, and refuses duplicates", async () => {
    const v = await fleet.addBus({ plate: " bdk  04 ", gpsDeviceId: "GPS-BDK04" });
    expect(v.buses.find((b) => b.plate === "BDK 04")).toMatchObject({ active: true, capacity: 33, gpsDeviceId: "GPS-BDK04", tripsAhead: 0, defaultFor: 0 });
    expect(await code(fleet.addBus({ plate: "BDK 04" }))).toBe("PLATE_TAKEN");
    expect(await code(fleet.addBus({ plate: "BDK 05", gpsDeviceId: "GPS-BDK04" }))).toBe("GPS_TAKEN");
    expect(await code(fleet.addBus({ plate: "!!" }))).toBe("BAD_PLATE");
    expect(net.buses.some((b) => b.plate === "BDK 05")).toBe(false);
  });

  it("can't stop a bus that is a default or on a future trip; a spare can be stopped and brought back", async () => {
    expect(await code(fleet.updateBus(bus("BDK-01").id, { active: false }))).toBe("BUS_IN_USE"); // default coach of a daily departure
    const spare = bus("BDK 04");
    await fleet.updateBus(spare.id, { active: false });
    expect(bus("BDK 04").active).toBe(false);
    await fleet.updateBus(spare.id, { active: true });
    expect(bus("BDK 04").active).toBe(true);
  });

  it("renaming a plate follows through to the timetable and to new searches", async () => {
    const b = bus("BDK-02");
    const v = await fleet.updateBus(b.id, { plate: "BDK-22" });
    expect(v.buses.find((x) => x.id === b.id)).toMatchObject({ plate: "BDK-22", defaultFor: 1 });
    expect(searchDepartures({ from: "DIL", to: "KPG", date: day(9) }, new Date(0))[0]!.busPlate).toBe("BDK-22");
    expect(await code(fleet.updateBus(b.id, { plate: "BDK-01" }))).toBe("PLATE_TAKEN");
  });
});

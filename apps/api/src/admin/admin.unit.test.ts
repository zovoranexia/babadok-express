import ExcelJS from "exceljs";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { StaffService, hashPassword, verifyPassword } from "../auth/staff.service";
import { TEMPLATES, findDeparture, searchDepartures, weekdayOf } from "../catalog/catalog.data";
import { DbService } from "../db/db.service";
import { ensureSchedule } from "../db/schedules";
import { createTestDb, type TestDb } from "../db/test-db.testutil";
import { sniffDocType } from "../storage/object-store";
import { NetworkService } from "./network.service";
import { TimetableService } from "./timetable.service";
import { toCsv, toPdf, toXlsx, safeCell, type ManifestRow } from "./manifest-export";

const PW = "correct-horse-battery";
const testDb: TestDb | null = await createTestDb();

describe("password hashing", () => {
  it("hashes with scrypt, salts uniquely and verifies", () => {
    const a = hashPassword("pw");
    expect(a).not.toBe(hashPassword("pw"));
    expect(verifyPassword("pw", a)).toBe(true);
    expect(verifyPassword("PW", a)).toBe(false);
    expect(verifyPassword("pw", "plaintext")).toBe(false);
  });
});

describe.skipIf(!testDb)("staff auth (Postgres)", () => {
  let db: DbService;
  let staff: StaffService;
  beforeAll(async () => {
    process.env.NODE_ENV = "test";
    process.env.DATABASE_URL = testDb!.url;
    process.env.STAFF_DEV_PASSWORD = PW;
    db = new DbService();
    await db.ready;
    staff = new StaffService(db);
    await staff.seedDevAccounts();
  });
  afterEach(() => vi.useRealTimers());
  afterAll(async () => {
    await db.pool.end();
  });

  it("stores only a hash — never the password", async () => {
    const rows = await db.query<{ password_hash: string }>("SELECT password_hash FROM users WHERE email = 'ops@babadok.test'");
    expect(rows[0]!.password_hash).toMatch(/^scrypt\$/);
    expect(rows[0]!.password_hash).not.toContain(PW);
  });

  it("logs in, issues a verifiable token, and rejects tampering", async () => {
    const r = await staff.login("Ops@Babadok.Test", PW, "1.1.1.1");
    expect(r.staff.role).toBe("OPERATOR_ADMIN");
    expect(r.staff.id).toMatch(/^[0-9a-f-]{36}$/); // a real users.id, usable as audit_log.actor_id
    expect((await staff.verify(r.token))?.email).toBe("ops@babadok.test");
    const [body, sig] = r.token.split(".");
    const forged = Buffer.from(JSON.stringify({ ...r.staff, role: "SUPER_ADMIN", exp: Date.now() + 1e9 })).toString("base64url");
    expect(await staff.verify(`${forged}.${sig}`)).toBeNull();
    expect(await staff.verify(`${body}.AAAA`)).toBeNull();
    expect(await staff.verify(undefined)).toBeNull();
  });

  it("gives the same error for a wrong password and an unknown email", async () => {
    const code = async (email: string) => ((await staff.login(email, "nope", "2.2.2.2").catch((e) => e)) as { response: { code: string } }).response.code;
    expect(await code("ops@babadok.test")).toBe("INVALID_CREDENTIALS");
    expect(await code("nobody@babadok.test")).toBe("INVALID_CREDENTIALS");
  });

  it("locks an email+IP after 5 failures, even for the right password, then recovers after 15 minutes", async () => {
    for (let i = 0; i < 5; i++) await expect(staff.login("agent@babadok.test", "bad", "3.3.3.3")).rejects.toBeDefined();
    await expect(staff.login("agent@babadok.test", PW, "3.3.3.3")).rejects.toMatchObject({ status: 429, response: { code: "TOO_MANY_ATTEMPTS" } });
    expect((await staff.login("agent@babadok.test", PW, "9.9.9.9")).staff.role).toBe("AGENT"); // other IPs unaffected
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 16 * 60_000);
    expect((await staff.login("agent@babadok.test", PW, "3.3.3.3")).staff.role).toBe("AGENT");
  });

  it("tokens expire after 12 hours", async () => {
    const { token } = await staff.login("manifest@babadok.test", PW, "4.4.4.4");
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 13 * 3600_000);
    expect(await staff.verify(token)).toBeNull();
  });

  it("deactivating a user, or changing their role, kills their existing tokens at once", async () => {
    await staff.upsert("temp@babadok.test", "Temp", "AGENT", PW);
    const { token } = await staff.login("temp@babadok.test", PW, "5.5.5.5");
    expect((await staff.verify(token))?.role).toBe("AGENT");
    await db.query("UPDATE users SET role = 'MANIFEST_ADMIN' WHERE email = 'temp@babadok.test'");
    expect(await staff.verify(token)).toBeNull(); // the token still says AGENT; the database says otherwise
    await db.query("UPDATE users SET role = 'AGENT', is_active = false WHERE email = 'temp@babadok.test'");
    expect(await staff.verify(token)).toBeNull();
    await expect(staff.login("temp@babadok.test", PW, "5.5.5.5")).rejects.toBeDefined();
  });

  it("customers (non-staff roles) can't use the back-office even with a password", async () => {
    await db.query("INSERT INTO users (email, full_name, role, password_hash) VALUES ('cust@example.test', 'Cust', 'CUSTOMER', $1)", [hashPassword(PW)]);
    await expect(staff.login("cust@example.test", PW, "6.6.6.6")).rejects.toMatchObject({ response: { code: "INVALID_CREDENTIALS" } });
  });
});

describe.skipIf(!testDb)("fleet, crew & route editing (Postgres)", () => {
  let db: DbService;
  let net: NetworkService;
  const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
  const trip = (from: string, to: string, d: number) => searchDepartures({ from, to, date: day(d), busClass: "EXECUTIVE" }, new Date(0))[0]!;
  const bus = (plate: string) => net.buses.find((b) => b.plate === plate)!.id;
  const person = (name: string) => net.crew.find((c) => c.name === name)!.id;
  /** BDK-03 is the reserve coach (out of service in the seed). Put it in service for a test, and back afterwards. */
  const reserve = async (active: boolean) => {
    await db.query("UPDATE buses SET is_active = $1 WHERE plate_no = 'BDK-03'", [active]);
    await net.init();
  };

  beforeAll(async () => {
    process.env.NODE_ENV = "test";
    process.env.DATABASE_URL = testDb!.url;
    db = new DbService();
    await db.ready;
    net = new NetworkService(db);
    await net.init();
  });
  afterAll(async () => {
    await db.pool.end();
    await testDb!.drop();
  });

  it("loads the fleet, crew and route from the database", () => {
    expect(net.buses.map((b) => [b.plate, b.capacity, b.active])).toEqual([["BDK-01", 33, true], ["BDK-02", 33, true], ["BDK-03", 33, false]]);
    expect(net.crew.filter((c) => c.role === "DRIVER")).toHaveLength(4);
    expect(net.network().stops.map((s) => s.code)).toEqual(["KPG", "SOE", "KEF", "ATB", "MOT", "BTG", "ATA", "LIQ", "DIL"]);
    expect(net.network().fares).toEqual({ ECONOMY: 4000, EXECUTIVE: 4000 });
  });

  it("refuses the same driver on two overlapping trips, and enforces rest time", async () => {
    const out = trip("KPG", "DIL", 10); // 07:00 WITA → 20:30 TLT
    const back = trip("DIL", "KPG", 10); // 07:00 TLT the same day — the two trips overlap
    const nextDay = trip("KPG", "DIL", 11);
    await net.assign(out.id, { driverId: person("Yohanis Bria"), conductorId: person("Maria Seran") });
    await expect(net.assign(back.id, { driverId: person("Yohanis Bria") })).rejects.toMatchObject({ response: { code: "CREW_CONFLICT", role: "DRIVER" } });
    await expect(net.assign(back.id, { conductorId: person("Maria Seran") })).rejects.toMatchObject({ response: { code: "CREW_CONFLICT", role: "CONDUCTOR" } });
    expect((await net.assign(back.id, { driverId: person("Frans Nahak") })).driver?.name).toBe("Frans Nahak");
    expect((await net.assign(nextDay.id, { driverId: person("Yohanis Bria") })).driver?.name).toBe("Yohanis Bria"); // rested by 07:00 the next morning
  });

  it("refuses a bus that is already on an overlapping trip (including its default bus), or one out of service", async () => {
    const back = trip("DIL", "KPG", 12);
    const out = trip("KPG", "DIL", 12); // default bus BDK-01
    expect(out.busPlate).toBe("BDK-01");
    expect(back.busPlate).toBe("BDK-02");
    await expect(net.assign(back.id, { busId: bus("BDK-01") })).rejects.toMatchObject({ response: { code: "BUS_CONFLICT" } });
    await expect(net.assign(back.id, { busId: bus("BDK-03") })).rejects.toMatchObject({ response: { code: "BUS_INACTIVE" } });
    await reserve(true);
    expect((await net.assign(back.id, { busId: bus("BDK-03") })).bus?.plate).toBe("BDK-03");
    expect(trip("DIL", "KPG", 12).busPlate).toBe("BDK-03"); // visible to everyone searching
    await reserve(false);
  });

  it("rejects the wrong role in a crew slot", async () => {
    await expect(net.assign(trip("KPG", "DIL", 13).id, { driverId: person("Maria Seran") })).rejects.toMatchObject({ response: { code: "BAD_CREW_ROLE" } });
  });

  it("assignments survive an API restart (a fresh service reads them from Postgres)", async () => {
    const t = trip("KPG", "DIL", 14);
    // BDK-02 is the default bus of the overlapping return trip, so it can't be lent to this one.
    await expect(net.assign(t.id, { busId: bus("BDK-02") })).rejects.toMatchObject({ response: { code: "BUS_CONFLICT" } });
    await reserve(true);
    await net.assign(t.id, { driverId: person("Jose Soares"), conductorId: person("Rosa Pereira"), busId: bus("BDK-03") });
    const restarted = new NetworkService(db);
    await restarted.init();
    const a = restarted.assignmentFor(t.id);
    expect(a.driver?.name).toBe("Jose Soares");
    expect(a.conductor?.name).toBe("Rosa Pereira");
    expect(a.bus?.plate).toBe("BDK-03");
    expect(a.busIsDefault).toBe(false); // an explicit choice is remembered as explicit
    // clearing works too
    await net.assign(t.id, { driverId: null });
    expect((await db.query("SELECT 1 FROM schedule_crew WHERE schedule_id = $1 AND role = 'DRIVER'", [t.id]))).toHaveLength(0);
    await reserve(false);
  });

  it("route edits change timings and prices for new searches, are persisted, and are range-checked", async () => {
    const before = searchDepartures({ from: "KPG", to: "DIL", date: day(20), busClass: "EXECUTIVE" }, new Date(0))[0]!;
    await net.updateNetwork({ borderBuffers: { MOT: 120 }, legMinutes: { "0": 140 }, fares: { EXECUTIVE: 5000 } });
    const after = searchDepartures({ from: "KPG", to: "DIL", date: day(20), busClass: "EXECUTIVE" }, new Date(0))[0]!;
    expect(after.durationMinutes - before.durationMinutes).toBe(30 + 10);
    expect(after.fareUsdCents).toBe(5000);
    // the published Atambua prices scale with the full fare instead of staying frozen
    expect(searchDepartures({ from: "DIL", to: "ATB", date: day(20), busClass: "EXECUTIVE" }, new Date(0))[0]!.fareUsdCents).toBe(3150);

    // a fresh service (API restart) loads the edited values back from route_stops / fares
    const restarted = new NetworkService(db);
    await restarted.init();
    expect(restarted.network().stops.find((s) => s.code === "MOT")?.borderBufferMinutes).toBe(120);
    expect(restarted.network().legs[0]!.minutes).toBe(140);
    expect(restarted.network().fares.EXECUTIVE).toBe(5000);
    expect(await db.query("SELECT 1 FROM route_stops rs JOIN stops s ON s.id = rs.stop_id WHERE s.code = 'DIL' AND rs.minutes_from_origin = 670")).toHaveLength(1);

    await expect(net.updateNetwork({ borderBuffers: { MOT: 9999 } })).rejects.toBeDefined();
    await expect(net.updateNetwork({ borderBuffers: { KPG: 10 } })).rejects.toBeDefined(); // not a border post
    await expect(net.updateNetwork({ fares: { EXECUTIVE: 1 } })).rejects.toBeDefined();
    await net.updateNetwork({ borderBuffers: { MOT: 90 }, legMinutes: { "0": 130 }, fares: { EXECUTIVE: 4000 } }); // restore
  });

  it("GPS: positions are stored in PostGIS; a replayed offline point is ignored and an old point never becomes 'latest'", async () => {
    const now = Date.now();
    await net.recordPosition({ plate: "BDK-01", lat: -9.1, lng: 124.9, recordedAt: new Date(now).toISOString() });
    await net.recordPosition({ plate: "BDK-01", lat: -10.0, lng: 123.0, recordedAt: new Date(now - 3_600_000).toISOString() }); // old point arrives late
    await net.recordPosition({ plate: "BDK-01", lat: -9.1, lng: 124.9, recordedAt: new Date(now).toISOString() }); // exact replay
    const st = (await net.fleetStatus()).find((f) => f.bus.plate === "BDK-01")!;
    expect(st.position?.lat).toBeCloseTo(-9.1, 5);
    expect(st.position?.lng).toBeCloseTo(124.9, 5);
    expect(st.state).toBe("LIVE");
    expect(await net.trail(bus("BDK-01"))).toHaveLength(2); // the duplicate was dropped
    expect((await net.fleetStatus()).find((f) => f.bus.plate === "BDK-02")!.state).toBe("NO_SIGNAL");
  });

  describe("timetable", () => {
    let tt: TimetableService;
    const find = (direction: string, time: string) => TEMPLATES.find((t) => t.direction === direction && t.time === time && !t.validTo)!;
    const out = (d: number) => searchDepartures({ from: "KPG", to: "DIL", date: day(d) }, new Date(0));
    const back = (d: number) => searchDepartures({ from: "DIL", to: "KPG", date: day(d) }, new Date(0));

    beforeAll(async () => {
      tt = new TimetableService(db, net);
      await net.init();
    });

    it("starts with the two daily 07:00 departures, read from the database", () => {
      expect(TEMPLATES.map((t) => [t.direction, t.time, t.bus, t.weekdays])).toEqual([["ID_TO_TL", "07:00", "BDK-01", 127], ["TL_TO_ID", "07:00", "BDK-02", 127]]);
      expect(out(30)).toHaveLength(1);
      expect(back(30)).toHaveLength(1);
    });

    it("a new time takes effect from its date; trips before it keep the old time and still resolve", async () => {
      const old = out(39)[0]!;
      await tt.change(find("ID_TO_TL", "07:00").id, { time: "09:00", effectiveFrom: day(40) });
      expect(out(39)[0]!.id).toBe(old.id);
      expect(old.id).toContain("-0700-");
      expect(findDeparture(old.id)).toBeDefined();
      expect(out(40)[0]!.id).toContain("-0900-");
      expect(out(41)).toHaveLength(1);
      // the change is stored: a restarted API sees the same timetable
      const restarted = new NetworkService(db);
      await restarted.init();
      expect(TEMPLATES.filter((t) => t.direction === "ID_TO_TL").map((t) => [t.time, t.validFrom, t.validTo])).toEqual([["07:00", null, day(39)], ["09:00", day(40), null]]);
      expect(await tt.view().then((v) => v.templates.filter((t) => t.state === "ENDED").length)).toBe(0);
    });

    it("weekdays limit when a departure runs", async () => {
      await tt.change(find("ID_TO_TL", "09:00").id, { weekdays: 0b0111110, effectiveFrom: day(50) }); // Mon–Fri
      let sat = 50;
      while (weekdayOf(day(sat)) !== 6) sat++;
      expect(out(sat)).toHaveLength(0);
      expect(out(sat + 1)).toHaveLength(0); // Sunday
      expect(out(sat + 2)).toHaveLength(1); // Monday
      await expect(tt.change(find("ID_TO_TL", "09:00").id, { weekdays: 0 })).rejects.toMatchObject({ response: { code: "NO_WEEKDAYS" } });
    });

    it("a date can be skipped and put back; an unused trip row is cleaned up, a booked one blocks the skip", async () => {
      const id = find("TL_TO_ID", "07:00").id;
      await db.tx((c) => ensureSchedule(c, back(45)[0]!.id));
      await tt.skip(id, day(45), "Public holiday", undefined);
      expect(back(45)).toHaveLength(0);
      expect(await db.query("SELECT 1 FROM schedules WHERE id = $1", [`KPGDIL-BACK-${day(45).replaceAll("-", "")}-0700-X`])).toHaveLength(0);
      await expect(tt.skip(id, day(45), undefined, undefined)).resolves.toBeDefined(); // idempotent
      await tt.unskip(id, day(45));
      expect(back(45)).toHaveLength(1);

      const booked = back(47)[0]!;
      await db.tx((c) => ensureSchedule(c, booked.id));
      await db.query(
        `INSERT INTO bookings (reference, schedule_id, from_code, to_code, status, seats, total_usd_cents, fx_idr_per_usd, fx_source, fx_as_of, access_token_hash)
         VALUES ('BB-TTBLOCK', $1, 'DIL', 'KPG', 'CONFIRMED', '{1A}', 4000, 16000, 'fallback', now(), decode('00', 'hex'))`,
        [booked.id],
      );
      await expect(tt.skip(id, day(47), undefined, undefined)).rejects.toMatchObject({ response: { code: "TRIPS_HAVE_BOOKINGS" } });
      expect(back(47)).toHaveLength(1); // nothing changed
      await expect(tt.change(id, { time: "08:00", effectiveFrom: day(46) })).rejects.toMatchObject({ response: { code: "TRIPS_HAVE_BOOKINGS" } });
      expect(back(47)[0]!.id).toBe(booked.id);
      await tt.change(id, { time: "08:00", effectiveFrom: day(48) }); // from the day after, the booked trip is untouched
      expect(back(47)[0]!.id).toBe(booked.id);
      expect(back(48)[0]!.id).toContain("-0800-");
      await db.query("DELETE FROM bookings WHERE reference = 'BB-TTBLOCK'");
    });

    it("refuses a duplicate departure and a coach on two overlapping trips", async () => {
      await expect(tt.create({ direction: "TL_TO_ID", time: "08:00", weekdays: 127, busId: bus("BDK-02"), effectiveFrom: day(60) })).rejects.toMatchObject({ response: { code: "DUPLICATE_DEPARTURE" } });
      await expect(tt.create({ direction: "ID_TO_TL", time: "07:30", weekdays: 127, busId: bus("BDK-01"), effectiveFrom: day(60) })).rejects.toMatchObject({ response: { code: "BUS_CONFLICT" } });
      await expect(tt.create({ direction: "ID_TO_TL", time: "7:30", weekdays: 127, busId: bus("BDK-01") })).rejects.toMatchObject({ response: { code: "BAD_TIME" } });
      await expect(tt.create({ direction: "ID_TO_TL", time: "13:00", weekdays: 127, busId: bus("BDK-03") })).rejects.toMatchObject({ response: { code: "BUS_INACTIVE" } });
      expect(TEMPLATES.filter((t) => !t.validTo)).toHaveLength(2); // none of the refused edits stuck
    });

    it("an extra departure with the reserve coach, then ending it", async () => {
      await reserve(true);
      await tt.create({ direction: "ID_TO_TL", time: "13:00", weekdays: 127, busId: bus("BDK-03"), effectiveFrom: day(70) });
      expect(out(70).map((t) => t.busPlate)).toContain("BDK-03");
      await tt.end(find("ID_TO_TL", "13:00").id, day(72));
      expect(out(72).map((t) => t.busPlate)).toContain("BDK-03"); // the last day still runs
      expect(out(73).map((t) => t.busPlate)).not.toContain("BDK-03");
      await reserve(false);
    });

    it("changing the default coach re-points the stored trips that follow the default", async () => {
      await reserve(true);
      let d = 80;
      while (weekdayOf(day(d)) === 0 || weekdayOf(day(d)) === 6) d++; // the 09:00 departure runs Mon–Fri
      const target = out(d)[0]!;
      await db.tx((c) => ensureSchedule(c, target.id));
      await tt.change(find("ID_TO_TL", "09:00").id, { busId: bus("BDK-03"), effectiveFrom: day(78) });
      expect(out(d)[0]!.busPlate).toBe("BDK-03");
      expect((await db.query<{ plate_no: string }>("SELECT b.plate_no FROM schedules s JOIN buses b ON b.id = s.bus_id WHERE s.id = $1", [target.id]))[0]!.plate_no).toBe("BDK-03");
      await reserve(false);
    });
  });
});

describe("manifest export", () => {
  const trip = searchDepartures({ from: "KPG", to: "DIL", date: new Date(Date.now() + 9 * 86_400_000).toISOString().slice(0, 10) }, new Date(0))[0]!;
  const rows: ManifestRow[] = [
    { seat: "2A", fullName: "José Gusmão, Jr.", passportNumber: "P1234567", passportExpiry: "2032-01-01", nationality: "TLS", fromCode: "KPG", toCode: "DIL", reference: "BB-AAAAAA", verification: "VERIFIED", boarding: "NOT_BOARDED" },
    { seat: "1B", fullName: '=HYPERLINK("http://evil.test","click")', passportNumber: "00123456", passportExpiry: "2031-05-05", nationality: "IDN", fromCode: "KPG", toCode: "DIL", reference: "BB-BBBBBB", verification: "PENDING_REVIEW", boarding: "NOT_BOARDED" },
  ];

  it("neutralises spreadsheet formulas but leaves normal text alone", () => {
    expect(safeCell("=1+1")).toBe("'=1+1");
    expect(safeCell("+62812")).toBe("'+62812");
    expect(safeCell("@cmd")).toBe("'@cmd");
    expect(safeCell("José")).toBe("José");
  });

  it("CSV: BOM, CRLF, quoting, sorted by seat, and headers in the authority's language", () => {
    const id = toCsv("ID_IMIGRASI", rows).toString("utf8");
    expect(id.charCodeAt(0)).toBe(0xfeff);
    const lines = id.slice(1).trim().split("\r\n");
    expect(lines[0]).toContain("Nama Lengkap");
    expect(lines[1]).toContain("1B");
    expect(lines[1]).toContain("'=HYPERLINK");
    expect(lines[2]).toContain('"José Gusmão, Jr."');
    expect(lines[2]).toContain("Terverifikasi");

    const tl = toCsv("TL_ALFANDEGA", rows).toString("utf8");
    expect(tl).toContain("Declaração de bens");
    expect(tl).toContain("Em análise");
    expect(toCsv("INTERNAL", rows).toString("utf8")).toContain("Pending review");
  });

  it("XLSX: valid workbook, passport numbers kept as text with leading zeros", async () => {
    const buf = await toXlsx({ trip, authority: "ID_BEA_CUKAI", generatedBy: "manifest@babadok.test", generatedAt: new Date() }, rows);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf as unknown as ArrayBuffer);
    const ws = wb.getWorksheet("Manifest")!;
    const text = ws.getSheetValues().flat().map(String).join("|");
    expect(text).toContain("00123456");
    expect(text).toContain("Deklarasi Barang Bawaan");
    expect(text).toContain("PLBN Mota'ain");
  });

  it("PDF renders", async () => {
    const pdf = await toPdf({ trip, authority: "TL_MIGRACAO", generatedBy: "x", generatedAt: new Date() }, rows);
    expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
  });
});

describe("document sniffing", () => {
  it("identifies real files by their first bytes and rejects everything else", () => {
    expect(sniffDocType(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0]))).toBe("image/jpeg");
    expect(sniffDocType(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]))).toBe("image/png");
    expect(sniffDocType(Buffer.from("RIFF\0\0\0\0WEBPVP8 "))).toBe("image/webp");
    expect(sniffDocType(Buffer.from("%PDF-1.7"))).toBe("application/pdf");
    expect(sniffDocType(Buffer.from("<script>alert(1)</script>"))).toBeNull();
    expect(sniffDocType(Buffer.from("MZ\x90\x00"))).toBeNull();
    expect(sniffDocType(Buffer.alloc(0))).toBeNull();
  });
});

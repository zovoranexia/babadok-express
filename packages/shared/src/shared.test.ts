import { describe, expect, it } from "vitest";
import {
  LOCALES,
  addMonthsUtc,
  dictionaries,
  dualPrice,
  earliestAcceptableExpiry,
  formatDualTime,
  isPassportValidForTravel,
  negotiateLocale,
  seatCount,
  seatIds,
  seatLockKey,
  SEAT_ID_PATTERN,
  LAYOUTS,
  splitCheckout,
  translate,
  zonedToUtc,
  passengerIntakeSchema,
  foldJourney,
  statusOf,
  reconcile,
  busStageIndex,
  departureTimeLabel,
  type JourneyStage,
} from "./index";

describe("timezones (WITA UTC+8 / TLT UTC+9)", () => {
  it("shows 08:00 WITA as 09:00 TLT", () => {
    const depart = zonedToUtc("2026-03-15", "08:00", "WITA");
    expect(depart.toISOString()).toBe("2026-03-15T00:00:00.000Z");
    expect(formatDualTime(depart)).toBe("08:00 WITA / 09:00 TLT");
  });
  it("rolls the TLT date forward past midnight", () => {
    const t = zonedToUtc("2026-03-15", "23:30", "WITA"); // 00:30 next day in Dili
    expect(formatDualTime(t)).toBe("23:30 WITA / 00:30 TLT");
  });
});

describe("currency", () => {
  const rate = { idrPerUsd: 16300, source: "admin-override" as const, asOf: "2026-01-01T00:00:00Z" };
  it("derives IDR from USD cents, rounded to Rp 500", () => {
    expect(dualPrice(2500, rate).idr).toBe(407500); // $25 × 16 300
  });
  it("splits checkout and freezes the rate", () => {
    const q = splitCheckout(5000, 2000, rate);
    expect(q.usdPortionCents).toBe(2000);
    expect(q.idrPortion).toBe(489000); // $30 × 16 300
    expect(() => splitCheckout(5000, 6000, rate)).toThrow(RangeError);
    expect(splitCheckout(5000, 5000, rate).idrPortion).toBe(0);
  });
});

describe("passport 6-month rule", () => {
  it("accepts exactly 6 months of validity and rejects a day short", () => {
    expect(isPassportValidForTravel("2026-09-15", "2026-03-15")).toBe(true);
    expect(isPassportValidForTravel("2026-09-14", "2026-03-15")).toBe(false);
  });
  it("clamps month-end correctly (31 Aug + 6m = 28 Feb)", () => {
    expect(addMonthsUtc(new Date("2026-08-31T00:00:00Z"), 6).toISOString().slice(0, 10)).toBe("2027-02-28");
  });
  it("earliestAcceptableExpiry agrees with the validator", () => {
    const min = earliestAcceptableExpiry("2026-03-15");
    expect(isPassportValidForTravel(min, "2026-03-15")).toBe(true);
  });
  it("intake schema rejects a soon-to-expire passport with the i18n error key", () => {
    const schema = passengerIntakeSchema("2026-03-15");
    const r = schema.safeParse({ fullName: "Maria da Silva", passportNumber: "p1234567", nationality: "tls", passportExpiry: "2026-05-01" });
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error.issues[0]?.message).toBe("passport_expires_too_soon");
    const ok = schema.safeParse({ fullName: "Maria da Silva", passportNumber: "p1234567", nationality: "tls", passportExpiry: "2030-05-01" });
    expect(ok.success).toBe(true);
    if (ok.success) expect(ok.data.passportNumber).toBe("P1234567");
  });
});

describe("seats", () => {
  it("the Babadok coach has 33 seats: 7 rows of 2+2 and a 5-seat rear bench", () => {
    const ids = seatIds(LAYOUTS["2+2"]);
    expect(ids).toHaveLength(33);
    expect(seatCount(LAYOUTS["2+2"])).toBe(33);
    expect(ids.slice(0, 4)).toEqual(["1A", "1B", "1C", "1D"]);
    expect(ids.slice(-5)).toEqual(["8A", "8B", "8C", "8D", "8E"]);
    expect(new Set(ids).size).toBe(33);
    expect(ids.every((id) => SEAT_ID_PATTERN.test(id))).toBe(true);
    expect(SEAT_ID_PATTERN.test("9F")).toBe(false);
  });
  it("lock key uses a cluster hash-tag on the schedule id", () => {
    expect(seatLockKey("sched-1", "3B")).toBe("seat_lock:{sched-1}:3B");
  });
});

describe("journey", () => {
  const ev = (stage: JourneyStage, at: string) => ({ stage, at: `2030-01-01T${at}:00Z` });
  it("folds events in any order", () => {
    const j = foldJourney("ID_TO_TL", [ev("CLEARED_ID_BORDER", "09:00"), ev("BOARDED", "05:50"), ev("LEFT_ID_TERMINAL", "06:00")]);
    expect(j).toMatchObject({ boarded: true, stageIndex: 1, held: false, noShow: false });
  });
  it("held at customs, then catches up", () => {
    const held = foldJourney("ID_TO_TL", [ev("BOARDED", "05:50"), ev("LEFT_ID_TERMINAL", "06:00"), ev("HELD_AT_CUSTOMS", "12:00")]);
    expect(statusOf(held)).toBe("HELD_AT_CUSTOMS");
    const caught = foldJourney("ID_TO_TL", [...[ev("BOARDED", "05:50"), ev("LEFT_ID_TERMINAL", "06:00"), ev("HELD_AT_CUSTOMS", "12:00")], ev("CLEARED_ID_BORDER", "14:00")]);
    expect(caught.held).toBe(false);
    expect(statusOf(caught)).toBe("BOARDED");
  });
  it("no-show is cancelled by a later boarding, ignored once boarded", () => {
    expect(statusOf(foldJourney("TL_TO_ID", [ev("NO_SHOW", "06:10")]))).toBe("NO_SHOW");
    expect(statusOf(foldJourney("TL_TO_ID", [ev("NO_SHOW", "06:10"), ev("BOARDED", "06:20")]))).toBe("BOARDED");
    expect(statusOf(foldJourney("TL_TO_ID", [ev("BOARDED", "06:00"), ev("NO_SHOW", "06:10")]))).toBe("BOARDED");
  });
  it("uses the stage list of the right direction", () => {
    expect(foldJourney("TL_TO_ID", [ev("BOARDED", "06:00"), ev("LEFT_TL_TERMINAL", "06:30")]).stageIndex).toBe(0);
    expect(foldJourney("TL_TO_ID", [ev("BOARDED", "06:00"), ev("LEFT_ID_TERMINAL", "06:30")]).stageIndex).toBe(-1); // wrong direction ignored
  });
  it("reconciliation: nobody is lost", () => {
    const mk = (id: string, events: ReturnType<typeof ev>[]) => ({ id, journey: foldJourney("ID_TO_TL", events) });
    const pax = [
      mk("a", [ev("BOARDED", "05:50"), ev("LEFT_ID_TERMINAL", "06:00"), ev("CLEARED_ID_BORDER", "10:00")]),
      mk("b", [ev("BOARDED", "05:51"), ev("LEFT_ID_TERMINAL", "06:00")]), // on the bus, not yet cleared → unaccounted
      mk("c", [ev("BOARDED", "05:52"), ev("LEFT_ID_TERMINAL", "06:00"), ev("HELD_AT_CUSTOMS", "10:05")]),
      mk("d", []), // never boarded
      mk("e", [ev("NO_SHOW", "06:00")]),
    ];
    const r = reconcile(pax, 1);
    expect(r.atStage.map((p) => p.id)).toEqual(["a"]);
    expect(r.unaccounted.map((p) => p.id)).toEqual(["b"]);
    expect(r.held.map((p) => p.id)).toEqual(["c"]);
    expect(r.notBoarded.map((p) => p.id)).toEqual(["d"]);
    expect(r.noShow.map((p) => p.id)).toEqual(["e"]);
    expect(busStageIndex(pax)).toBe(1);
  });
});

describe("i18n", () => {
  it("all four locales define exactly the same keys as English", () => {
    const flat = (o: unknown, p = ""): string[] =>
      Object.entries(o as Record<string, unknown>).flatMap(([k, v]) => (typeof v === "string" ? [p + k] : flat(v, p + k + ".")));
    const base = flat(dictionaries.en).sort();
    for (const l of LOCALES) expect(flat(dictionaries[l]).sort(), l).toEqual(base);
  });
  it("interpolates and negotiates", () => {
    expect(translate("id", "trip.seatsLeft", { count: 3 })).toBe("Sisa 3 kursi");
    expect(negotiateLocale("tet-TL,pt;q=0.8")).toBe("tet");
    expect(negotiateLocale("in-ID")).toBe("id");
    expect(negotiateLocale("fr-FR")).toBe("en");
  });
});

describe("departure time in running text", () => {
  const same = { ID_TO_TL: ["07:00"], TL_TO_ID: ["07:00"] };
  it("is the one shared time, in the language's clock style", () => {
    expect(departureTimeLabel(same, "en")).toBe("07:00");
    expect(departureTimeLabel(same, "id")).toBe("07.00");
    expect(departureTimeLabel({ ID_TO_TL: ["07:00", "13:00"], TL_TO_ID: ["07:00", "13:00"] }, "pt")).toBe("07:00 / 13:00");
  });
  it("names each side when the two cities differ", () => {
    expect(departureTimeLabel({ ID_TO_TL: ["07:30"], TL_TO_ID: ["08:00"] }, "en")).toBe("Kupang 07:30 · Dili 08:00");
  });
  it("every language uses the {time} placeholder where the clock used to be hard-coded", () => {
    for (const l of LOCALES) {
      const out = translate(l, "hero.sub", { time: "09:15" });
      expect(out).toContain("09:15");
      expect(out).not.toContain("{time}");
      expect(dictionaries[l].landing.stat2V).toContain("{time}");
    }
  });
});

import { describe, expect, it } from "vitest";
import { formatDualTime } from "@babadok/shared";
import { parseScheduleId, searchDepartures } from "./catalog.data";

const longAgo = new Date("2020-01-01T00:00:00Z");

describe("Babadok departures", () => {
  it("Kupang → Dili: one coach a day at 07:00, with border dwell included in the duration", () => {
    const r = searchDepartures({ from: "KPG", to: "DIL", date: "2026-03-15" }, longAgo);
    expect(r.map((d) => d.busClass)).toEqual(["EXECUTIVE"]); // a single coach type, sold as "Express"
    const x = r[0]!;
    // 07:00 WITA departure shows as 08:00 TLT
    expect(formatDualTime(x.departsAt)).toBe("07:00 WITA / 08:00 TLT");
    // 130+85+80+60+20+95+190 = 660 min driving + 90 + 60 dwell = 810 min = 13 h 30 (published: "12–15 hours")
    expect(x.durationMinutes).toBe(810);
    expect(x.crossesBorder).toBe(true);
    expect(x.borderStops.map((b) => b.code)).toEqual(["MOT", "BTG"]);
    expect(x.capacity).toBe(33);
    expect(x.facilities).toEqual(expect.arrayContaining(["WIFI", "AC", "TOILET", "USB", "MOVIE", "FREEZER", "LUNCH"]));
    expect(x.from.name).toBe("Terminal Bimoku");
    expect(x.to.name).toBe("Timor Plaza");
  });

  it("Dili → Kupang leaves Timor Plaza at 07:00 Dili time", () => {
    const r = searchDepartures({ from: "DIL", to: "KPG", date: "2026-03-15" }, longAgo);
    expect(r.length).toBe(1);
    expect(r[0]!.from.zone).toBe("TLT");
    expect(formatDualTime(r[0]!.departsAt)).toBe("06:00 WITA / 07:00 TLT");
    expect(r[0]!.from.name).toBe("Timor Plaza");
  });

  it("stops on the way sell tickets too, and domestic hops do not cross the border", () => {
    const r = searchDepartures({ from: "KPG", to: "ATB", date: "2026-03-15" }, longAgo);
    expect(r.every((d) => !d.crossesBorder && d.borderStops.length === 0)).toBe(true);
    for (const [from, to] of [["KPG", "SOE"], ["SOE", "KEF"], ["KEF", "ATB"], ["DIL", "ATB"]] as const) {
      expect(searchDepartures({ from, to, date: "2026-03-15" }, longAgo).length).toBeGreaterThan(0);
    }
  });

  it("there is no Economy departure, and nothing can be booked inside 30 minutes of leaving", () => {
    expect(searchDepartures({ from: "KPG", to: "DIL", date: "2026-03-15", busClass: "ECONOMY" }, longAgo)).toEqual([]);
    const soon = searchDepartures({ from: "KPG", to: "DIL", date: "2026-03-15" }, new Date("2026-03-14T23:00:00Z")); // 07:00 WITA = 23:00Z
    expect(soon).toEqual([]);
  });

  it("schedule ids round-trip", () => {
    const d = searchDepartures({ from: "KPG", to: "DIL", date: "2026-03-15" }, longAgo)[0]!;
    expect(parseScheduleId(d.id)).toMatchObject({ direction: "ID_TO_TL", date: "2026-03-15", time: "07:00", cls: "EXECUTIVE" });
  });

  it("fares follow the published price list: $40 end to end, $25 Dili–Atambua, about $21 Kupang–Atambua", () => {
    const fare = (from: string, to: string) => searchDepartures({ from, to, date: "2026-03-15" }, longAgo)[0]!.fareUsdCents;
    expect(fare("KPG", "DIL")).toBe(4000);
    expect(fare("DIL", "KPG")).toBe(4000);
    expect(fare("DIL", "ATB")).toBe(2500);
    expect(fare("ATB", "DIL")).toBe(2500);
    expect(fare("KPG", "ATB")).toBe(2100);
    expect(fare("KPG", "SOE")).toBeGreaterThan(500); // pro-rated by driving time
    expect(fare("KPG", "SOE")).toBeLessThan(fare("KPG", "KEF"));
  });
});

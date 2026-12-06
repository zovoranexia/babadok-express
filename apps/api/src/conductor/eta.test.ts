import { describe, expect, it } from "vitest";
import { stopByCode } from "@babadok/shared";
import { estimateEta } from "./eta";

const LEGS = [
  { from: "KPG", to: "ATB", minutes: 420 },
  { from: "ATB", to: "MOT", minutes: 50 },
  { from: "MOT", to: "BTG", minutes: 30 },
  { from: "BTG", to: "MLN", minutes: 60 },
  { from: "MLN", to: "DIL", minutes: 160 },
];
const BUF = { MOT: 90, BTG: 60 };
const now = new Date("2030-03-15T00:00:00Z");
const at = (code: string) => ({ lat: stopByCode(code)!.lat, lng: stopByCode(code)!.lng });
const mid = (a: string, b: string, t = 0.5) => ({ lat: at(a).lat + (at(b).lat - at(a).lat) * t, lng: at(a).lng + (at(b).lng - at(a).lng) * t });
const run = (over: Partial<Parameters<typeof estimateEta>[0]>) => estimateEta({ direction: "ID_TO_TL", legs: LEGS, borderBuffers: BUF, position: at("KPG"), doneStageIndex: -1, now, ...over });

describe("ETA", () => {
  it("at the origin: all the driving plus both border waits (the published 14h30)", () => {
    const e = run({});
    expect(e.remainingMinutes).toBe(720 + 150);
    expect(e.progressPct).toBe(0);
    expect(e.nextStop).toBe("ATB");
    expect(e.etaAt).toBe(new Date(now.getTime() + 870 * 60_000).toISOString());
  });

  it("halfway along the first leg", () => {
    const e = run({ position: mid("KPG", "ATB") });
    expect(e.remainingMinutes).toBe(210 + 300 + 150);
    expect(e.progressPct).toBe(Math.round((210 / 720) * 100));
  });

  it("border waits count down as stages are recorded", () => {
    const beforeBorder = run({ position: mid("ATB", "MOT", 0.9) });
    const afterMota = run({ position: mid("MOT", "BTG"), doneStageIndex: 1 }); // CLEARED_ID_BORDER recorded
    const afterBatugade = run({ position: mid("BTG", "MLN"), doneStageIndex: 2 }); // ENTERED_TL_BORDER recorded
    expect(beforeBorder.remainingMinutes).toBe(Math.round(0.1 * 50 + 30 + 60 + 160 + 150));
    expect(afterMota.remainingMinutes).toBe(15 + 60 + 160 + 60); // only Batugade's wait is left
    expect(afterBatugade.remainingMinutes).toBe(30 + 160); // no waits left
  });

  it("standing at a border post that isn't cleared yet still owes its wait", () => {
    const e = run({ position: at("MOT"), doneStageIndex: 0 });
    expect(e.remainingMinutes).toBe(30 + 60 + 160 + 90 + 60);
  });

  it("works in the opposite direction (Dili → Kupang): Batugade comes first", () => {
    const start = run({ direction: "TL_TO_ID", position: at("DIL") });
    expect(start.remainingMinutes).toBe(870);
    expect(start.nextStop).toBe("MLN");
    const atBatugade = run({ direction: "TL_TO_ID", position: at("BTG"), doneStageIndex: 0 });
    expect(atBatugade.nextStop).toBe("MOT"); // the closest leg is BTG→MOT
    expect(atBatugade.remainingMinutes).toBe(30 + 50 + 420 + 60 + 90);
  });

  it("reports lateness against the schedule and how far off the route the fix is", () => {
    const e = run({ position: at("KPG"), scheduledArrivalAt: new Date(now.getTime() + 840 * 60_000).toISOString() });
    expect(e.delayMinutes).toBe(30);
    const far = run({ position: { lat: -8.0, lng: 123.0 } });
    expect(far.offRouteKm).toBeGreaterThan(50);
  });
});

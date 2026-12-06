import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { foldJourney } from "@babadok/shared";
import { recordCheckpoint, recordScan, sha256Hex } from "./actions";
import { kv, outbox, resultsStore, snapshots, wipeAll } from "./db";
import { flushOutbox } from "./sync-core";
import type { Manifest, ManifestPassenger } from "./types";
import { buildView, stateOf } from "./view";

const CODE = { A: "BB1.aaaaaaaa-0000-4000-8000-000000000001.SIG_A", B: "BB1.bbbbbbbb-0000-4000-8000-000000000002.SIG_B", C: "BB1.cccccccc-0000-4000-8000-000000000003.SIG_C" };
const ID = { A: "id-A", B: "id-B", C: "id-C" };

async function manifest(): Promise<Manifest> {
  const mk = async (k: "A" | "B" | "C", seat: string, passport: ManifestPassenger["passport"]): Promise<ManifestPassenger> => ({
    id: ID[k], seat, name: `Passenger ${k}`, nationality: "TLS", reference: "BB-TEST01", from: "KPG", to: "DIL", passport, codeHash: await sha256Hex(CODE[k]), journey: foldJourney("ID_TO_TL", []),
  });
  return {
    serverTime: "2030-01-01T00:00:00Z",
    trip: { id: "TRIP-1", direction: "ID_TO_TL", from: { code: "KPG", name: "Bimoku", city: "Kupang", zone: "WITA" }, to: { code: "DIL", name: "Becora", city: "Dili", zone: "TLT" }, departsAt: "2030-01-01T06:00:00Z", arrivesAt: "2030-01-01T20:00:00Z", busPlate: "DH 7001 LX", busClass: "EXECUTIVE", capacity: 30, borderStops: [], stages: ["LEFT_ID_TERMINAL", "CLEARED_ID_BORDER", "ENTERED_TL_BORDER", "ARRIVED_TL_TERMINAL"] },
    passengers: [await mk("A", "1A", "VERIFIED"), await mk("B", "1B", "PENDING_REVIEW"), await mk("C", "2A", "VERIFIED")],
  };
}

const ok = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(async () => {
  await wipeAll();
  await kv.set("session", { token: "tok-123", staff: { id: "u1", email: "c@x", name: "C", role: "CONDUCTOR" }, expiresAt: "2099-01-01T00:00:00Z" });
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});

describe("scanning works with no network at all", () => {
  it("decides on the phone and queues for later — fetch is never called", async () => {
    const m = await manifest();
    expect((await recordScan(m, CODE.A)).result).toBe("CHECKED_IN");
    expect((await recordScan(m, CODE.B)).result).toBe("NON_VERIFIED"); // passport not verified → may not board
    expect((await recordScan(m, "BB1.garbage.XXXX")).result).toBe("INVALID");
    expect((await recordScan(m, "https://evil.example/")).result).toBe("INVALID");
    expect((await recordScan(m, CODE.A)).result).toBe("DUPLICATE"); // caught offline, from the phone's own queue
    expect(fetchMock).not.toHaveBeenCalled();
    const q = await outbox.all();
    expect(q.map((e) => e.type === "CHECKIN" && e.clientResult)).toEqual(["CHECKED_IN", "NON_VERIFIED", "INVALID", "INVALID", "DUPLICATE"]);
    expect(q.map((e) => e.seq)).toEqual([...q.map((e) => e.seq)].sort((a, b) => a - b)); // order preserved
  });

  it("a scan never waits on the service worker (none registered: `ready` would never settle)", async () => {
    vi.stubGlobal("navigator", { serviceWorker: { ready: new Promise(() => undefined), getRegistration: async () => undefined } });
    try {
      const m = await manifest();
      const out = await Promise.race([recordScan(m, CODE.A), new Promise((r) => setTimeout(() => r("HUNG"), 1000))]);
      expect(out).not.toBe("HUNG");
      expect((out as { result: string }).result).toBe("CHECKED_IN");
    } finally {
      vi.unstubAllGlobals();
      vi.stubGlobal("fetch", fetchMock);
    }
  });

  it("the downloaded manifest never contains a usable ticket", async () => {
    const m = await manifest();
    await snapshots.save(m);
    const stored = JSON.stringify(await snapshots.get("TRIP-1"));
    for (const c of Object.values(CODE)) expect(stored).not.toContain(c);
  });

  it("layers un-synced events over the server snapshot: boarding, departure, no-show and held at customs", async () => {
    const m = await manifest();
    await recordScan(m, CODE.A);
    await recordScan(m, CODE.C);
    await recordCheckpoint("TRIP-1", "LEFT_ID_TERMINAL", [ID.A, ID.B, ID.C]); // B never boarded → ignored for B
    await recordCheckpoint("TRIP-1", "NO_SHOW", [ID.B]);
    await recordCheckpoint("TRIP-1", "HELD_AT_CUSTOMS", [ID.C]);
    const view = buildView(m, await outbox.forTrip("TRIP-1"));
    const by = (k: "A" | "B" | "C") => view.find((p) => p.id === ID[k])!;
    expect(stateOf(by("A"))).toBe("BOARDED");
    expect(by("A").journey.stageIndex).toBe(0);
    expect(stateOf(by("B"))).toBe("NO_SHOW");
    expect(by("B").journey.stageIndex).toBe(-1);
    expect(stateOf(by("C"))).toBe("HELD");
    expect(by("A").unsynced).toBe(true);
  });
});

describe("flushing the queue", () => {
  async function queueTwo() {
    const m = await manifest();
    await recordScan(m, CODE.A);
    await recordScan(m, CODE.C);
    return m;
  }

  it("success: events leave the queue only after the server answered, verdicts are kept, the snapshot is replaced", async () => {
    const m = await queueTwo();
    const events = await outbox.all();
    const updated: Manifest = { ...m, passengers: m.passengers.map((p) => (p.id === ID.A ? { ...p, journey: { ...p.journey, boarded: true } } : p)) };
    fetchMock.mockResolvedValueOnce(ok({ results: events.map((e) => ({ id: e.id, status: "APPLIED", result: "CHECKED_IN" })), manifests: { "TRIP-1": updated }, serverTime: "2030-01-01T10:00:00Z" }));

    const r = await flushOutbox();
    expect(r).toMatchObject({ status: "ok", sent: 2, applied: 2, remaining: 0 });
    expect(await outbox.count()).toBe(0);
    expect((await resultsStore.get(events[0]!.id))?.result).toBe("CHECKED_IN");
    expect((await snapshots.get("TRIP-1"))!.passengers.find((p) => p.id === ID.A)!.journey.boarded).toBe(true);
    expect(await kv.get("lastSync")).toBe("2030-01-01T10:00:00Z");

    // what goes over the wire: the real code and ids, the login token — and none of the phone's private guesses
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(String(url)).toMatch(/\/conductor\/sync$/);
    expect((init.headers as Headers).get("authorization")).toBe("Bearer tok-123");
    const body = JSON.parse(init.body as string);
    expect(body.events[0]).toMatchObject({ type: "CHECKIN", code: CODE.A, tripId: "TRIP-1" });
    expect(JSON.stringify(body)).not.toMatch(/clientResult|passengerId|attempts|seq/);
  });

  it("no signal: nothing is lost and the order is kept", async () => {
    await queueTwo();
    const before = (await outbox.all()).map((e) => e.id);
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
    const r = await flushOutbox();
    expect(r).toMatchObject({ status: "offline", remaining: 2 });
    expect((await outbox.all()).map((e) => e.id)).toEqual(before);
  });

  it("expired login: the queue is kept untouched so signing in again resumes it", async () => {
    await queueTwo();
    fetchMock.mockResolvedValueOnce(ok({ code: "UNAUTHENTICATED" }, 401));
    expect(await flushOutbox()).toMatchObject({ status: "auth", remaining: 2 });
    // …then, after logging in again, the same events go through
    const events = await outbox.all();
    fetchMock.mockResolvedValueOnce(ok({ results: events.map((e) => ({ id: e.id, status: "APPLIED" })), manifests: {}, serverTime: "2030-01-01T11:00:00Z" }));
    expect(await flushOutbox()).toMatchObject({ status: "ok", applied: 2, remaining: 0 });
  });

  it("server error: events stay queued and their attempt count rises", async () => {
    await queueTwo();
    fetchMock.mockResolvedValueOnce(ok({ message: "boom" }, 503));
    expect(await flushOutbox()).toMatchObject({ status: "error", remaining: 2 });
    expect((await outbox.all()).every((e) => e.attempts === 1)).toBe(true);
  });

  it("a retried batch after a lost response is harmless: the server says ALREADY_APPLIED and the queue clears", async () => {
    await queueTwo();
    const events = await outbox.all();
    fetchMock.mockRejectedValueOnce(new TypeError("response lost")); // the server may have applied it; we can't know
    await flushOutbox();
    expect(await outbox.count()).toBe(2);
    fetchMock.mockResolvedValueOnce(ok({ results: events.map((e) => ({ id: e.id, status: "ALREADY_APPLIED", result: "CHECKED_IN" })), manifests: {}, serverTime: "2030-01-01T12:00:00Z" }));
    expect(await flushOutbox()).toMatchObject({ status: "ok", remaining: 0 });
  });

  it("permanent rejections are discarded with a visible reason; transient ones are kept", async () => {
    await queueTwo();
    const [a, c] = await outbox.all();
    fetchMock.mockResolvedValueOnce(ok({ results: [{ id: a!.id, status: "REJECTED", reason: "NOT_ASSIGNED" }, { id: c!.id, status: "REJECTED", reason: "SERVER_ERROR" }], manifests: {}, serverTime: "2030-01-01T13:00:00Z" }));
    const r = await flushOutbox();
    expect(r).toMatchObject({ discarded: 1, remaining: 1 });
    expect((await resultsStore.get(a!.id))).toMatchObject({ status: "REJECTED", reason: "NOT_ASSIGNED" });
    expect((await outbox.all()).map((e) => e.id)).toEqual([c!.id]);
  });

  it("one malformed event can't block the ones behind it", async () => {
    await queueTwo();
    const [a, c] = await outbox.all();
    fetchMock.mockImplementation(async (_u: string, init: RequestInit) => {
      const evs = JSON.parse(init.body as string).events as Array<{ id: string }>;
      if (evs.length > 1) return ok({ message: "bad" }, 400); // the batch is rejected as a whole…
      if (evs[0]!.id === a!.id) return ok({ message: "bad" }, 400); // …because of event A
      return ok({ results: [{ id: evs[0]!.id, status: "APPLIED", result: "CHECKED_IN" }], manifests: {}, serverTime: "2030-01-01T14:00:00Z" });
    });
    const r = await flushOutbox();
    expect(r).toMatchObject({ status: "ok", applied: 1, discarded: 1, remaining: 0 });
    expect((await resultsStore.get(a!.id))).toMatchObject({ reason: "INVALID_EVENT" });
    expect((await resultsStore.get(c!.id))?.status).toBe("APPLIED");
  });

  it("only one flush runs at a time", async () => {
    await queueTwo();
    const events = await outbox.all();
    let release!: () => void;
    fetchMock.mockImplementation(() => new Promise((res) => (release = () => res(ok({ results: events.map((e) => ({ id: e.id, status: "APPLIED" })), manifests: {}, serverTime: "2030-01-01T15:00:00Z" })))));
    const first = flushOutbox();
    await new Promise((r) => setTimeout(r, 20));
    expect(await flushOutbox()).toMatchObject({ status: "busy" });
    release();
    expect(await first).toMatchObject({ status: "ok", remaining: 0 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("the same event can never be queued twice", async () => {
    const m = await manifest();
    await recordScan(m, CODE.A);
    const [e] = await outbox.all();
    await outbox.add(e!);
    expect(await outbox.count()).toBe(1);
  });
});

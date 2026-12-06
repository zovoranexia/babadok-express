import Redis from "ioredis";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SeatLockEngine } from "./seat-lock.engine";

/**
 * Integration test against a REAL Redis (Lua + cjson + keyspace behaviour can't be faithfully mocked).
 *   pnpm infra:up      # Redis on localhost:6382 (see docker-compose.yml)
 * Skips automatically when Redis isn't reachable.
 */
const url = process.env.REDIS_URL ?? "redis://localhost:6382";
const probe = new Redis(url, { lazyConnect: true, maxRetriesPerRequest: 0, retryStrategy: () => null });
let available = false;
try {
  await probe.connect();
  available = (await probe.ping()) === "PONG";
} catch {
  available = false;
}
probe.disconnect();

describe.skipIf(!available)("SeatLockEngine (real Redis)", () => {
  let redis: Redis;
  let engine: SeatLockEngine;
  const sched = `test-${Date.now()}`;

  beforeAll(() => {
    redis = new Redis(url);
    engine = new SeatLockEngine(redis, 900);
  });
  afterAll(async () => {
    const keys = await redis.keys(`seat_*:{${sched}}*`);
    if (keys.length) await redis.del(...keys);
    redis.disconnect();
  });

  it("holds seats with a 900 s TTL (SETEX semantics)", async () => {
    const r = await engine.hold(sched, ["1A", "1B"], "tok-alice");
    expect(r.ok).toBe(true);
    const ttl = await redis.ttl(`seat_lock:{${sched}}:1A`);
    expect(ttl).toBeGreaterThan(890);
    expect(ttl).toBeLessThanOrEqual(900);
  });

  it("refuses a second buyer and is all-or-nothing", async () => {
    const r = await engine.hold(sched, ["2A", "1A"], "tok-bob"); // 1A is Alice's
    expect(r).toMatchObject({ ok: false, seat: "1A", reason: "HELD" });
    expect(await redis.exists(`seat_lock:{${sched}}:2A`)).toBe(0); // 2A must NOT have been taken
  });

  it("lets the owner re-hold (refresh) their own seats", async () => {
    expect((await engine.hold(sched, ["1A"], "tok-alice")).ok).toBe(true);
  });

  it("only the owner can release", async () => {
    expect(await engine.release(sched, ["1A"], "tok-bob")).toEqual([]);
    expect(await engine.release(sched, ["1A"], "tok-alice")).toEqual(["1A"]);
    expect((await engine.hold(sched, ["1A"], "tok-bob")).ok).toBe(true);
  });

  it("exactly ONE of 50 concurrent buyers wins the same seat", async () => {
    const results = await Promise.all(Array.from({ length: 50 }, (_, i) => engine.hold(sched, ["5C"], `racer-${i}`)));
    expect(results.filter((r) => r.ok)).toHaveLength(1);
  });

  it("confirm promotes holds to SOLD; sold seats can't be held again", async () => {
    await engine.hold(sched, ["7A", "7B"], "tok-carol");
    expect(await engine.confirm(sched, ["7A", "7B"], "tok-carol")).toEqual({ ok: true });
    expect(await engine.hold(sched, ["7A"], "tok-dave")).toMatchObject({ ok: false, reason: "SOLD" });
    expect(await redis.exists(`seat_lock:{${sched}}:7A`)).toBe(0);
  });

  it("confirm fails (and changes nothing) if the hold expired or belongs to someone else", async () => {
    await engine.hold(sched, ["8A"], "tok-erin");
    expect(await engine.confirm(sched, ["8A", "8B"], "tok-erin")).toMatchObject({ ok: false, seat: "8B" });
    expect(await redis.exists(`seat_sold:{${sched}}:8A`)).toBe(0);
  });

  it("snapshot reports AVAILABLE / HELD / SOLD and the caller's own holds", async () => {
    const snap = await engine.snapshot(sched, "2+2", ["1A", "7A", "9D"], "tok-bob");
    expect(snap.seats).toEqual({ "1A": "HELD", "7A": "SOLD", "9D": "AVAILABLE" });
    expect(snap.mine).toEqual(["1A"]);
  });

  it("publishes a seat event on hold", async () => {
    const sub = new Redis(url);
    const got = new Promise<string>((resolve) => {
      sub.once("message", (_ch, msg) => resolve(msg));
    });
    await sub.subscribe(`seat_events:{${sched}}`);
    await engine.hold(sched, ["10A"], "tok-frank");
    expect(JSON.parse(await got)).toEqual({ type: "held", seats: ["10A"] });
    sub.disconnect();
  });
});

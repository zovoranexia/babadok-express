import type { Redis } from "ioredis";
import {
  SEAT_LOCK_TTL_SECONDS,
  seatEventsChannel,
  seatLockKey,
  type SeatMapSnapshot,
  type SeatState,
  type LayoutId,
} from "@babadok/shared";

/**
 * Redis seat-allocation engine — the double-booking firewall.
 *
 * Why Lua instead of WATCH/MULTI/EXEC?  A Lua script runs atomically inside Redis: the
 * "is every seat free?" check and the "now hold them all" write cannot interleave with any
 * other client, with no retry loop under contention. It is the same guarantee as MULTI/EXEC
 * with optimistic locking, but all-or-nothing in one round trip.
 *
 * Keys (cluster-safe: `{scheduleId}` is a hash-tag so all seats of a trip share one slot)
 *   seat_lock:{<schedule>}:<seat>  = <holdToken>   EX 900     temporary hold (SETEX semantics)
 *   seat_sold:{<schedule>}:<seat>  = 1             no TTL     fast mirror of confirmed seats
 *
 * Postgres remains the source of truth: `UNIQUE (schedule_id, seat_no)` on `passengers` rejects a
 * double-sale even if Redis were flushed. Rebuild `seat_sold:*` from that table on cold start.
 */

const soldKey = (scheduleId: string, seat: string) => `seat_sold:{${scheduleId}}:${seat}`;

/** KEYS: [lock1, sold1, lock2, sold2, …]   ARGV: token, ttl, channel, seat1, seat2, … */
const HOLD_LUA = `
local token, ttl, channel = ARGV[1], tonumber(ARGV[2]), ARGV[3]
local n = #KEYS / 2
for i = 1, n do
  local lock, sold = KEYS[2*i-1], KEYS[2*i]
  if redis.call('EXISTS', sold) == 1 then return {0, ARGV[3+i], 'SOLD'} end
  local cur = redis.call('GET', lock)
  if cur and cur ~= token then return {0, ARGV[3+i], 'HELD'} end
end
local seats = {}
for i = 1, n do
  redis.call('SET', KEYS[2*i-1], token, 'EX', ttl)
  seats[i] = ARGV[3+i]
end
redis.call('PUBLISH', channel, cjson.encode({type='held', seats=seats}))
return {1}
`;

/** Releases only seats still owned by `token`. KEYS: lock keys. ARGV: token, channel, seat1… */
const RELEASE_LUA = `
local token, channel = ARGV[1], ARGV[2]
local released = {}
for i = 1, #KEYS do
  if redis.call('GET', KEYS[i]) == token then
    redis.call('DEL', KEYS[i])
    released[#released+1] = ARGV[2+i]
  end
end
if #released > 0 then redis.call('PUBLISH', channel, cjson.encode({type='released', seats=released})) end
return released
`;

/**
 * Promote holds to SOLD after payment capture. All-or-nothing: if ANY lock has expired or is
 * owned by someone else, nothing changes. KEYS: [lock1, sold1, …]. ARGV: token, channel, seat1…
 */
const CONFIRM_LUA = `
local token, channel = ARGV[1], ARGV[2]
local n = #KEYS / 2
for i = 1, n do
  if redis.call('GET', KEYS[2*i-1]) ~= token then return {0, ARGV[2+i]} end
end
local seats = {}
for i = 1, n do
  redis.call('SET', KEYS[2*i], '1')
  redis.call('DEL', KEYS[2*i-1])
  seats[i] = ARGV[2+i]
end
redis.call('PUBLISH', channel, cjson.encode({type='sold', seats=seats}))
return {1}
`;

/** Compensation if the DB insert fails after CONFIRM (e.g. unique violation). */
const UNSELL_LUA = `
local channel = ARGV[1]
for i = 1, #KEYS do redis.call('DEL', KEYS[i]) end
redis.call('PUBLISH', channel, cjson.encode({type='released', seats={unpack(ARGV, 2)}}))
return #KEYS
`;

export type HoldResult = { ok: true; expiresAt: string } | { ok: false; seat: string; reason: "HELD" | "SOLD" };
export type ConfirmResult = { ok: true } | { ok: false; seat: string };

export class SeatLockEngine {
  constructor(
    private readonly redis: Redis,
    private readonly ttlSeconds: number = SEAT_LOCK_TTL_SECONDS,
  ) {}

  /** Hold ALL requested seats for `token` or none. Re-holding your own seats refreshes the 15-minute timer. */
  async hold(scheduleId: string, seats: string[], token: string): Promise<HoldResult> {
    const unique = [...new Set(seats)];
    if (unique.length === 0) throw new Error("no seats requested");
    const keys = unique.flatMap((s) => [seatLockKey(scheduleId, s), soldKey(scheduleId, s)]);
    const res = (await this.redis.eval(HOLD_LUA, keys.length, ...keys, token, this.ttlSeconds, seatEventsChannel(scheduleId), ...unique)) as [number, string?, string?];
    if (res[0] === 1) return { ok: true, expiresAt: new Date(Date.now() + this.ttlSeconds * 1000).toISOString() };
    return { ok: false, seat: res[1] as string, reason: res[2] as "HELD" | "SOLD" };
  }

  async release(scheduleId: string, seats: string[], token: string): Promise<string[]> {
    const unique = [...new Set(seats)];
    if (unique.length === 0) return [];
    const keys = unique.map((s) => seatLockKey(scheduleId, s));
    return (await this.redis.eval(RELEASE_LUA, keys.length, ...keys, token, seatEventsChannel(scheduleId), ...unique)) as string[];
  }

  async confirm(scheduleId: string, seats: string[], token: string): Promise<ConfirmResult> {
    const unique = [...new Set(seats)];
    const keys = unique.flatMap((s) => [seatLockKey(scheduleId, s), soldKey(scheduleId, s)]);
    const res = (await this.redis.eval(CONFIRM_LUA, keys.length, ...keys, token, seatEventsChannel(scheduleId), ...unique)) as [number, string?];
    return res[0] === 1 ? { ok: true } : { ok: false, seat: res[1] as string };
  }

  async unsell(scheduleId: string, seats: string[]): Promise<void> {
    const unique = [...new Set(seats)];
    const keys = unique.map((s) => soldKey(scheduleId, s));
    await this.redis.eval(UNSELL_LUA, keys.length, ...keys, seatEventsChannel(scheduleId), ...unique);
  }

  /** Mark seats sold without a hold — used when warming the cache from Postgres, and by walk-in POS after cash payment. */
  async markSold(scheduleId: string, seats: string[]): Promise<void> {
    if (seats.length === 0) return;
    const pipe = this.redis.pipeline();
    for (const s of seats) pipe.set(soldKey(scheduleId, s), "1");
    await pipe.exec();
  }

  /** Current state of every seat of a trip: 2 pipelined reads per seat, no SCAN. */
  async snapshot(scheduleId: string, layout: LayoutId, allSeatIds: string[], mine?: string): Promise<SeatMapSnapshot & { mine: string[] }> {
    const pipe = this.redis.pipeline();
    for (const s of allSeatIds) {
      pipe.get(seatLockKey(scheduleId, s));
      pipe.exists(soldKey(scheduleId, s));
    }
    const out = (await pipe.exec()) ?? [];
    const seats: Record<string, SeatState> = {};
    const heldByMe: string[] = [];
    allSeatIds.forEach((seat, i) => {
      const holder = out[2 * i]?.[1] as string | null;
      const sold = out[2 * i + 1]?.[1] === 1;
      seats[seat] = sold ? "SOLD" : holder ? "HELD" : "AVAILABLE";
      if (holder && mine && holder === mine) heldByMe.push(seat);
    });
    return { scheduleId, layout, seats, serverTime: new Date().toISOString(), mine: heldByMe };
  }

  /** Remaining TTL (seconds) of one held seat; drives the client countdown. -2 = no such key. */
  async holdTtl(scheduleId: string, seat: string): Promise<number> {
    return this.redis.ttl(seatLockKey(scheduleId, seat));
  }

  /** True only if `token` still owns EVERY listed seat. Checked before taking a customer's money. */
  async ownsAll(scheduleId: string, seats: string[], token: string): Promise<boolean> {
    const pipe = this.redis.pipeline();
    for (const s of seats) pipe.get(seatLockKey(scheduleId, s));
    const out = (await pipe.exec()) ?? [];
    return out.length === seats.length && out.every((r) => r[1] === token);
  }

  /** Smallest remaining hold time across the seats, in seconds (0 if any is gone). */
  async minHoldTtl(scheduleId: string, seats: string[]): Promise<number> {
    const pipe = this.redis.pipeline();
    for (const s of seats) pipe.ttl(seatLockKey(scheduleId, s));
    const out = (await pipe.exec()) ?? [];
    const ttls = out.map((r) => Number(r[1]));
    return ttls.length === 0 || ttls.some((t) => t < 0) ? 0 : Math.min(...ttls);
  }
}

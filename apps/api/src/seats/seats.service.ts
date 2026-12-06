import { Inject, Injectable } from "@nestjs/common";
import type Redis from "ioredis";
import { SEAT_LOCK_TTL_SECONDS, layoutForClass } from "@babadok/shared";
import { BookingStore } from "../bookings/booking.store";
import { REDIS } from "../redis/redis.module";
import { allSeatIdsFor, mockSoldSeats, parseScheduleId } from "../catalog/catalog.data";
import { SeatLockEngine } from "./seat-lock.engine";

/**
 * Owns the Redis seat engine and knows each trip's seat universe.
 * Shared by the seat endpoints and the booking flow so both see the same warm-up state.
 *
 * Redis is the fast path, Postgres the source of truth: the first time a trip is touched (per process), every seat that
 * Postgres says is sold is mirrored into Redis — so a Redis flush or restart can never resurrect a sold seat.
 */
@Injectable()
export class SeatsService {
  readonly engine: SeatLockEngine;
  private readonly warmed = new Set<string>();

  constructor(@Inject(REDIS) redis: Redis, private readonly bookings: BookingStore) {
    this.engine = new SeatLockEngine(redis, Number(process.env.SEAT_LOCK_TTL_SECONDS ?? SEAT_LOCK_TTL_SECONDS));
  }

  /** Resolve a schedule to its layout + seat ids, mirroring already-sold seats into Redis on first touch. */
  async resolve(id: string) {
    const p = parseScheduleId(id);
    if (!p) return null;
    const layout = layoutForClass(p.cls);
    const all = allSeatIdsFor(p.cls);
    if (!this.warmed.has(id)) {
      // SIMULATED demand: deterministic pre-sold seats standing in for sales made through other channels.
      await this.engine.markSold(id, mockSoldSeats(id, all));
      // REAL sales: every confirmed booking in Postgres.
      await this.engine.markSold(id, await this.bookings.soldSeats(id));
      this.warmed.add(id);
    }
    return { layout, all };
  }
}

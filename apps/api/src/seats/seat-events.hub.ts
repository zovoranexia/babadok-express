import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from "@nestjs/common";
import type Redis from "ioredis";
import { Observable, Subject, filter } from "rxjs";
import type { SeatEvent } from "@babadok/shared";
import { REDIS, REDIS_SUB } from "../redis/redis.module";

/**
 * One Redis subscriber for the whole process; fans events out to any number of SSE clients.
 *
 *  Redis  ──PUBLISH seat_events:{<schedule>}──▶  hub (PSUBSCRIBE)  ──▶  Subject  ──▶  SSE stream per browser
 *
 * Also listens for key-expiry notifications so a lapsed 15-minute hold flips back to
 * "available" on every open seat map without anyone polling.
 */
@Injectable()
export class SeatEventsHub implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger(SeatEventsHub.name);
  private readonly bus = new Subject<SeatEvent>();
  /** Hooks other modules can add, e.g. bookings → mark PENDING_PAYMENT booking EXPIRED. */
  private readonly expiryHandlers: Array<(scheduleId: string, seat: string) => void | Promise<void>> = [];

  constructor(
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(REDIS_SUB) private readonly sub: Redis,
  ) {}

  async onModuleInit() {
    // Expired-key events must be enabled on the server ("Ex"). docker-compose sets it; this is a
    // best-effort fallback for managed Redis where CONFIG SET is allowed.
    try {
      const [, current] = (await this.redis.config("GET", "notify-keyspace-events")) as [string, string];
      if (!current.includes("E") || !current.includes("x")) await this.redis.config("SET", "notify-keyspace-events", `${current}Ex`);
    } catch {
      this.log.warn("Could not enable notify-keyspace-events=Ex (managed Redis?). Expiry pushes fall back to client re-sync.");
    }

    await this.sub.psubscribe("seat_events:*", "__keyevent@0__:expired");
    this.sub.on("pmessage", (pattern, channel, message) => {
      try {
        if (pattern === "seat_events:*") {
          const scheduleId = /^seat_events:\{(.+)\}$/.exec(channel)?.[1];
          if (!scheduleId) return;
          const body = JSON.parse(message) as { type: SeatEvent["type"]; seats: string[] };
          this.bus.next({ type: body.type, seats: body.seats, scheduleId, at: new Date().toISOString() });
        } else {
          // message = the expired key name
          const m = /^seat_lock:\{(.+)\}:(.+)$/.exec(message);
          if (!m) return;
          const [, scheduleId, seat] = m as unknown as [string, string, string];
          this.bus.next({ type: "released", seats: [seat], scheduleId, at: new Date().toISOString() });
          for (const h of this.expiryHandlers) void Promise.resolve(h(scheduleId, seat)).catch((e) => this.log.error(e));
        }
      } catch (e) {
        this.log.error(`bad seat event: ${(e as Error).message}`);
      }
    });
  }

  async onModuleDestroy() {
    this.bus.complete();
  }

  onSeatExpired(handler: (scheduleId: string, seat: string) => void | Promise<void>) {
    this.expiryHandlers.push(handler);
  }

  stream(scheduleId: string): Observable<SeatEvent> {
    return this.bus.pipe(filter((e) => e.scheduleId === scheduleId));
  }
}

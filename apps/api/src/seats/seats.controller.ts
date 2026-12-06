import { BadRequestException, Body, ConflictException, Controller, Get, NotFoundException, Param, Post, Query, Sse, type MessageEvent } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { Observable, concat, defer, interval, map, merge } from "rxjs";
import { z } from "zod";
import { SEAT_ID_PATTERN, SEAT_LOCK_TTL_SECONDS } from "@babadok/shared";
import { SeatEventsHub } from "./seat-events.hub";
import { SeatsService } from "./seats.service";

const MAX_SEATS_PER_HOLD = 6;
const holdSchema = z.object({ seats: z.array(z.string().regex(SEAT_ID_PATTERN)).min(1).max(MAX_SEATS_PER_HOLD), token: z.string().min(8).max(64).optional() });
const releaseSchema = z.object({ seats: z.array(z.string()).min(1).max(MAX_SEATS_PER_HOLD), token: z.string().min(8).max(64) });

@Controller("schedules/:id/seats")
export class SeatsController {
  constructor(
    private readonly seats: SeatsService,
    private readonly hub: SeatEventsHub,
  ) {}

  private async resolve(id: string) {
    const r = await this.seats.resolve(id);
    if (!r) throw new NotFoundException("unknown schedule");
    return r;
  }

  @Get()
  async snapshot(@Param("id") id: string, @Query("token") token?: string) {
    const { layout, all } = await this.resolve(id);
    return this.seats.engine.snapshot(id, layout.id, all, token);
  }

  @Post("hold")
  async hold(@Param("id") id: string, @Body() body: unknown) {
    const parsed = holdSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.flatten());
    const { all } = await this.resolve(id);
    const bad = parsed.data.seats.find((s) => !all.includes(s));
    if (bad) throw new BadRequestException(`seat ${bad} does not exist on this bus`);

    const token = parsed.data.token ?? randomUUID();
    const res = await this.seats.engine.hold(id, parsed.data.seats, token);
    if (!res.ok) throw new ConflictException({ code: res.reason === "SOLD" ? "SEAT_SOLD" : "SEAT_HELD", seat: res.seat });
    return { token, seats: parsed.data.seats, expiresAt: res.expiresAt, ttlSeconds: SEAT_LOCK_TTL_SECONDS };
  }

  @Post("release")
  async release(@Param("id") id: string, @Body() body: unknown) {
    const parsed = releaseSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.flatten());
    await this.resolve(id);
    return { released: await this.seats.engine.release(id, parsed.data.seats, parsed.data.token) };
  }

  /**
   * Server-Sent Events: a full snapshot immediately, then every held/released/sold change for this trip.
   * A 25 s heartbeat keeps proxies from closing the stream; the browser's EventSource auto-reconnects
   * and receives a fresh snapshot, so no state is ever lost across a reconnect.
   */
  @Sse("stream")
  stream(@Param("id") id: string): Observable<MessageEvent> {
    const first$ = defer(async () => {
      const { layout, all } = await this.resolve(id);
      return { type: "snapshot", data: await this.seats.engine.snapshot(id, layout.id, all) } as MessageEvent;
    });
    const events$ = this.hub.stream(id).pipe(map((e) => ({ type: e.type, data: e }) as MessageEvent));
    const heartbeat$ = interval(25_000).pipe(map(() => ({ type: "ping", data: { t: Date.now() } }) as MessageEvent));
    return concat(first$, merge(events$, heartbeat$));
  }
}

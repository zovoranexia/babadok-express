import { BadRequestException, Body, Controller, ForbiddenException, Post, UseGuards } from "@nestjs/common";
import { z } from "zod";
import { CurrentStaff, StaffGuard } from "../auth/auth.guard";
import type { StaffIdentity } from "../auth/staff.service";
import { ConductorService } from "../conductor/conductor.service";
import { NetworkService } from "./network.service";

const positionSchema = z.object({
  plate: z.string().min(3).max(20),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  speedKmh: z.number().min(0).max(200).optional(),
  headingDeg: z.number().min(0).max(360).optional(),
  accuracyM: z.number().min(0).max(5000).optional(),
  recordedAt: z.string().datetime().optional(),
});

/**
 * GPS ingestion for the conductor app (every ~30 s; offline points are replayed with their original `recordedAt`).
 * Accepts a batch so a returning-online device can flush its buffer in one request.
 */
@Controller("telemetry")
@UseGuards(StaffGuard)
export class TelemetryController {
  constructor(
    private readonly network: NetworkService,
    private readonly conductor: ConductorService,
  ) {}

  @Post("positions")
  async positions(@Body() body: unknown, @CurrentStaff() staff: StaffIdentity) {
    const p = z.object({ points: z.array(positionSchema).min(1).max(200) }).safeParse(body);
    if (!p.success) throw new BadRequestException(p.error.flatten());
    // A conductor can only report positions for the bus of a trip assigned to them.
    for (const plate of new Set(p.data.points.map((x) => x.plate))) if (!(await this.conductor.plateAllowed(staff, plate))) throw new ForbiddenException({ code: "PLATE_NOT_ASSIGNED", plate });
    const sorted = [...p.data.points].sort((a, b) => (a.recordedAt ?? "").localeCompare(b.recordedAt ?? ""));
    for (const pt of sorted) await this.network.recordPosition(pt);
    return { accepted: sorted.length };
  }
}

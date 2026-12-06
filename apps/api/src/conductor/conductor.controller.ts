import { Body, Controller, Get, Param, Post, UseGuards } from "@nestjs/common";
import { CurrentStaff, Roles, StaffGuard } from "../auth/auth.guard";
import type { StaffIdentity } from "../auth/staff.service";
import { ConductorService } from "./conductor.service";

/** API for the Conductor PWA. Conductors see only their own trips; Operations/Super can open any trip for supervision. */
@Controller("conductor")
@UseGuards(StaffGuard)
@Roles("CONDUCTOR", "OPERATOR_ADMIN")
export class ConductorController {
  constructor(private readonly conductor: ConductorService) {}

  @Get("trips")
  trips(@CurrentStaff() staff: StaffIdentity) {
    return this.conductor.trips(staff);
  }

  @Get("trips/:id/manifest")
  manifest(@Param("id") id: string, @CurrentStaff() staff: StaffIdentity) {
    return this.conductor.manifest(staff, id);
  }

  @Get("trips/:id/eta")
  eta(@Param("id") id: string, @CurrentStaff() staff: StaffIdentity) {
    return this.conductor.eta(staff, id);
  }

  /** Replay a batch of offline events. Idempotent per event id; the response carries the authoritative result for each. */
  @Post("sync")
  sync(@Body() body: unknown, @CurrentStaff() staff: StaffIdentity) {
    return this.conductor.sync(staff, body);
  }
}

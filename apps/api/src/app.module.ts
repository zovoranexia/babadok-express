import { Controller, Get, Module } from "@nestjs/common";
import { AdminController } from "./admin/admin.controller";
import { AdminService } from "./admin/admin.service";
import { NetworkService } from "./admin/network.service";
import { FleetService } from "./admin/fleet.service";
import { TimetableService } from "./admin/timetable.service";
import { TelemetryController } from "./admin/telemetry.controller";
import { AuditService } from "./auth/audit.service";
import { StaffGuard } from "./auth/auth.guard";
import { AuthController } from "./auth/auth.controller";
import { StaffService } from "./auth/staff.service";
import { ConductorController } from "./conductor/conductor.controller";
import { ConductorService } from "./conductor/conductor.service";
import { JourneyStore } from "./conductor/journey.store";
import { BookingStore } from "./bookings/booking.store";
import { DbModule } from "./db/db.service";
import { BookingsController } from "./bookings/bookings.controller";
import { BookingsService } from "./bookings/bookings.service";
import { CatalogController } from "./catalog/catalog.controller";
import { FxService } from "./catalog/fx.service";
import { PassengersController } from "./passengers/passengers.controller";
import { RedisModule } from "./redis/redis.module";
import { SeatEventsHub } from "./seats/seat-events.hub";
import { SeatsController } from "./seats/seats.controller";
import { SeatsService } from "./seats/seats.service";
import { ObjectStore } from "./storage/object-store";
import { CommsWorker } from "./workers/comms.worker";
import { RetentionWorker } from "./workers/retention.worker";
import { WorkersAdminController } from "./workers/workers-admin.controller";
import { WorkersService } from "./workers/workers.service";

@Controller("health")
class HealthController {
  @Get()
  health() {
    return { status: "ok", service: "babadok-api", time: new Date().toISOString() };
  }
}

@Module({
  imports: [DbModule, RedisModule],
  controllers: [HealthController, CatalogController, SeatsController, PassengersController, BookingsController, AuthController, AdminController, TelemetryController, ConductorController, WorkersAdminController],
  providers: [FxService, SeatEventsHub, BookingStore, SeatsService, ObjectStore, BookingsService, StaffService, StaffGuard, AuditService, NetworkService, TimetableService, FleetService, JourneyStore, ConductorService, AdminService, CommsWorker, RetentionWorker, WorkersService],
})
export class AppModule {}

import type { PoolClient } from "pg";
import { NotFoundException } from "@nestjs/common";
import { findDeparture } from "../catalog/catalog.data";

/**
 * Materialise a departure as a `schedules` row (idempotent). Bookings, crew assignments and manifests reference this row;
 * it also lets Postgres enforce "one bus, one trip at a time" with an exclusion constraint.
 * The bus is whatever the catalog currently says drives the trip (explicit assignment, else the template default).
 * A row the timetable cancelled (the departure was taken off) is revived if the departure is put back.
 */
export async function ensureSchedule(c: PoolClient, tripId: string): Promise<void> {
  const t = findDeparture(tripId);
  if (!t) throw new NotFoundException("unknown trip");
  await c.query(
    `INSERT INTO schedules (id, route_id, bus_id, bus_is_default, direction, bus_class, departs_at, arrives_at, base_fare_usd_cents)
     SELECT $1, r.id, b.id, true, $2, $3::bus_class, $4, $5, $6
     FROM routes r, buses b WHERE r.code = 'KPG-DIL' AND b.plate_no = $7
     ON CONFLICT (id) DO UPDATE SET status = 'SCHEDULED', bus_id = EXCLUDED.bus_id, bus_is_default = true,
       departs_at = EXCLUDED.departs_at, arrives_at = EXCLUDED.arrives_at, base_fare_usd_cents = EXCLUDED.base_fare_usd_cents
       WHERE schedules.status = 'CANCELLED'`, // a day the timetable took off and later put back comes back to life
    [t.id, t.direction, t.busClass, t.departsAt, t.arrivesAt, t.fareUsdCents, t.busPlate],
  );
}

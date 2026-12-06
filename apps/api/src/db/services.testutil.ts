import { randomBytes } from "node:crypto";
import type Redis from "ioredis";
import { AdminService } from "../admin/admin.service";
import { NetworkService } from "../admin/network.service";
import { AuditService } from "../auth/audit.service";
import { StaffService } from "../auth/staff.service";
import { ConductorService } from "../conductor/conductor.service";
import { JourneyStore } from "../conductor/journey.store";
import { BookingStore } from "../bookings/booking.store";
import { BookingsService } from "../bookings/bookings.service";
import { FxService } from "../catalog/fx.service";
import { CommsWorker } from "../workers/comms.worker";
import { RetentionWorker } from "../workers/retention.worker";
import type { SeatEventsHub } from "../seats/seat-events.hub";
import { SeatsService } from "../seats/seats.service";
import type { ObjectStore } from "../storage/object-store";
import { DbService } from "./db.service";

export const stubFx = { current: async () => ({ idrPerUsd: 16300, source: "fallback" as const, asOf: "2030-01-01T00:00:00Z" }) } as unknown as FxService;
export const stubHub = { onSeatExpired: () => undefined } as unknown as SeatEventsHub;

/** In-memory stand-in for S3 that remembers what was stored. */
export function stubObjects() {
  const stored: Array<{ key: string; type: string }> = [];
  const removed: string[] = [];
  const store = {
    put: async (key: string, _b: Buffer, type: string) => void stored.push({ key, type }),
    remove: async (key: string) => void removed.push(key),
    presignGet: async (key: string) => ({ url: `http://s3.test/${key}?sig=1`, expiresAt: "soon" }),
  } as unknown as ObjectStore;
  return { store, stored, removed };
}

/**
 * A full set of REAL services on one throw-away database (migrations included) and the local Redis.
 * Calling it twice with the same URL simulates an API restart: fresh in-memory state, same persisted data.
 */
export async function buildServices(dbUrl: string, redis: Redis) {
  process.env.DATABASE_URL = dbUrl;
  process.env.NODE_ENV = "test";
  // One stable set of keys per test process — like a real deployment, a "restarted" API must read the same encryption keys.
  for (const k of ["PII_ENCRYPTION_KEY", "PII_BLIND_INDEX_KEY", "TICKET_SIGNING_KEY", "STAFF_TOKEN_KEY"]) process.env[k] ??= randomBytes(32).toString("base64");
  const db = new DbService();
  await db.ready;
  const store = new BookingStore(db);
  const seats = new SeatsService(redis, store);
  const objects = stubObjects();
  const bookings = new BookingsService(stubFx, seats, stubHub, store, objects.store);
  const network = new NetworkService(db);
  await network.init();
  const audit = new AuditService(db);
  const journeys = new JourneyStore(db);
  const admin = new AdminService(db, store, bookings, network, seats, audit, journeys);
  const staff = new StaffService(db);
  const conductor = new ConductorService(db, bookings, network, journeys);
  // Workers. The comms worker starts with NO providers: each test registers the fake it wants.
  const fx = new FxService(db);
  const comms = new CommsWorker(db, store, bookings);
  comms.providers = new Map();
  const retention = new RetentionWorker(db, objects.store);
  return { db, store, seats, bookings, network, audit, admin, staff, objects, journeys, conductor, fx, comms, retention };
}
export type Services = Awaited<ReturnType<typeof buildServices>>;

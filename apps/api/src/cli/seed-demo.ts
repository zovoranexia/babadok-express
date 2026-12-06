/**
 * Dev-only: gives the local database a trip the conductor can actually work - crew assigned to a departure leaving
 * soon, and four passengers (three with a VERIFIED passport, one still pending).
 *
 *   pnpm --filter @babadok/api seed:demo
 *
 * Each run books four more seats on the first KPG->DIL departure tomorrow (the catalog already marks some seats as sold
 * for realism; those are skipped). Refuses to run in production.
 */
import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { localDateKey } from "@babadok/shared";
import { AppModule } from "../app.module";
import { NetworkService } from "../admin/network.service";
import { BookingsService } from "../bookings/bookings.service";
import { searchDepartures } from "../catalog/catalog.data";
import { SeatsService } from "../seats/seats.service";
import { DbService } from "../db/db.service";

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)]);

async function main() {
  if (process.env.NODE_ENV === "production") throw new Error("seed:demo is for development only");
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ["error", "warn"] });
  try {
    const seats = app.get(SeatsService);
    const bookings = app.get(BookingsService);
    const network = app.get(NetworkService);
    const db = app.get(DbService);
    await network.init();

    const date = localDateKey(new Date(Date.now() + 86_400_000), "WITA");
    const trip = searchDepartures({ from: "KPG", to: "DIL", date, busClass: "EXECUTIVE" }, new Date(0))[0]!;
    const crew = (n: string) => network.crew.find((c) => c.name === n)!.id;
    await network.assign(trip.id, { conductorId: crew("Maria Seran"), driverId: crew("Yohanis Bria") });

    const r = (await seats.resolve(trip.id))!;
    const snap = await seats.engine.snapshot(trip.id, r.layout.id, r.all);
    const [agent] = await db.query<{ id: string; email: string }>(`SELECT id, email FROM users WHERE email = 'agent@babadok.test'`);
    if (!agent) throw new Error("dev agent account missing - start the API once so it seeds the dev staff accounts");
    const people = [
      ["Ana Verified", "P1000001", true],
      ["Bruno Pending", "P1000002", false],
      ["Carla Verified", "P1000003", true],
      ["Duarte Verified", "P1000004", true],
    ] as const;
    const free = r.all.filter((x) => snap.seats[x] === "AVAILABLE").slice(0, people.length);
    const out = await bookings.createWalkIn(
      { tripId: trip.id, from: "KPG", to: "DIL", seats: free, cashCurrency: "USD", passengers: people.map(([fullName, passportNumber], i) => ({ seat: free[i]!, fullName, passportNumber, nationality: "TLS", passportExpiry: "2034-01-01" })) },
      agent,
    );
    for (const [i, p] of out.booking.passengers.entries()) {
      await bookings.attachPassportAsStaff(p.id, PNG, "scan.png");
      if (people[i]![2]) await bookings.reviewPassport(p.id, "VERIFIED", undefined, "manifest@babadok.test");
    }
    console.log(`Seeded trip ${trip.id} (${date}) - reference ${out.booking.reference}. Log in as conductor@babadok.test.`);
    const pub = await bookings.get(out.booking.reference, out.accessToken);
    for (const p of pub.passengers) console.log(`  ${p.seat}  ${p.fullName}  code=${p.ticketCode}`);
  } finally {
    await app.close();
  }
}

main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });


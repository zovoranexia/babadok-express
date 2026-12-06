import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { localDateKey } from "@babadok/shared";
import { COACH_FACILITIES, TEMPLATES } from "../catalog/catalog.data";
import { DbService, PG, isPgError } from "../db/db.service";
import { NetworkService } from "./network.service";

/**
 * Fleet & crew roster: add, rename and (de)activate buses, drivers and conductors, and link a conductor-app login to a person.
 *
 * Nothing is ever deleted: trips, manifests and the audit trail refer to buses and people forever. A bus or person who is
 * stopped here simply can't be chosen for new trips — and can't be stopped while they are still on a future trip, so no
 * departure is left without its coach or crew.
 */

const PLATE_RE = /^[A-Z0-9][A-Z0-9 -]{1,11}$/;

export interface CrewInput {
  name: string;
  role: "DRIVER" | "CONDUCTOR";
  licenceNo?: string | null;
}
export interface CrewPatch {
  name?: string;
  licenceNo?: string | null;
  active?: boolean;
  /** The conductor-app login for this person; null removes the link. */
  userId?: string | null;
}
export interface BusInput {
  plate: string;
  gpsDeviceId?: string | null;
}
export interface BusPatch {
  plate?: string;
  gpsDeviceId?: string | null;
  active?: boolean;
}

@Injectable()
export class FleetService {
  constructor(
    private readonly db: DbService,
    private readonly network: NetworkService,
  ) {}

  async view() {
    const buses = await this.db.query<{ id: string; trips: number }>(
      `SELECT b.id, count(s.id)::int AS trips FROM buses b
       LEFT JOIN schedules s ON s.bus_id = b.id AND s.departs_at > now() AND s.status <> 'CANCELLED' GROUP BY b.id`,
    );
    const crew = await this.db.query<{ id: string; trips: number; user_id: string | null; email: string | null }>(
      `SELECT c.id, c.user_id, u.email, count(s.id)::int AS trips FROM crew_members c
       LEFT JOIN users u ON u.id = c.user_id
       LEFT JOIN schedule_crew sc ON sc.crew_member_id = c.id
       LEFT JOIN schedules s ON s.id = sc.schedule_id AND s.departs_at > now() AND s.status <> 'CANCELLED' GROUP BY c.id, u.email`,
    );
    const logins = await this.db.query<{ id: string; email: string; name: string }>("SELECT id, email::text, full_name AS name FROM users WHERE role = 'CONDUCTOR' AND is_active ORDER BY email");
    const today = localDateKey(new Date(), "WITA");
    const tripsBus = new Map(buses.map((b) => [b.id, b.trips]));
    const crewInfo = new Map(crew.map((c) => [c.id, c]));
    return {
      buses: this.network.buses.map((b) => ({
        id: b.id,
        plate: b.plate,
        active: b.active,
        gpsDeviceId: b.gpsDeviceId || null,
        capacity: b.capacity,
        tripsAhead: tripsBus.get(b.id) ?? 0,
        defaultFor: TEMPLATES.filter((t) => t.bus === b.plate && (!t.validTo || t.validTo >= today)).length,
      })),
      crew: this.network.crew.map((c) => ({
        id: c.id,
        name: c.name,
        role: c.role,
        licenceNo: c.licenceNo ?? null,
        active: c.active,
        tripsAhead: crewInfo.get(c.id)?.trips ?? 0,
        userId: crewInfo.get(c.id)?.user_id ?? null,
        loginEmail: crewInfo.get(c.id)?.email ?? null,
      })),
      logins,
    };
  }

  // ───────────────────────── crew ─────────────────────────

  async addCrew(input: CrewInput) {
    const name = this.cleanName(input.name);
    if (this.network.crew.some((c) => c.role === input.role && c.name.toLowerCase() === name.toLowerCase())) throw new ConflictException({ code: "CREW_EXISTS", name });
    await this.db.query(
      "INSERT INTO crew_members (operator_id, full_name, role, licence_no) SELECT id, $1, $2::crew_role, $3 FROM operators WHERE code = 'babadok'",
      [name, input.role, this.cleanText(input.licenceNo)],
    );
    return this.refresh();
  }

  async updateCrew(id: string, patch: CrewPatch) {
    const person = this.network.crew.find((c) => c.id === id);
    if (!person) throw new NotFoundException({ code: "UNKNOWN_CREW" });
    const name = patch.name !== undefined ? this.cleanName(patch.name) : person.name;
    if (name.toLowerCase() !== person.name.toLowerCase() && this.network.crew.some((c) => c.id !== id && c.role === person.role && c.name.toLowerCase() === name.toLowerCase())) throw new ConflictException({ code: "CREW_EXISTS", name });

    if (patch.active === false && person.active) {
      const trips = (await this.db.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM schedule_crew sc JOIN schedules s ON s.id = sc.schedule_id
         WHERE sc.crew_member_id = $1 AND s.departs_at > now() AND s.status <> 'CANCELLED'`,
        [id],
      ))[0]!.n;
      if (trips > 0) throw new ConflictException({ code: "CREW_HAS_TRIPS", name: person.name, trips });
    }
    if (patch.userId) {
      const login = await this.db.query<{ id: string }>("SELECT id FROM users WHERE id = $1 AND role = 'CONDUCTOR' AND is_active", [patch.userId]);
      if (!login.length) throw new BadRequestException({ code: "UNKNOWN_LOGIN" });
    }

    const sets: string[] = ["full_name = $2"];
    const params: unknown[] = [id, name];
    const set = (col: string, value: unknown) => {
      params.push(value);
      sets.push(`${col} = $${params.length}`);
    };
    if (patch.licenceNo !== undefined) set("licence_no", this.cleanText(patch.licenceNo));
    if (patch.active !== undefined) set("is_active", patch.active);
    if (patch.userId !== undefined) set("user_id", patch.userId);
    try {
      await this.db.query(`UPDATE crew_members SET ${sets.join(", ")} WHERE id = $1`, params);
    } catch (e) {
      if (isPgError(e, PG.uniqueViolation)) throw new ConflictException({ code: "LOGIN_TAKEN" });
      throw e;
    }
    return this.refresh();
  }

  // ───────────────────────── buses ─────────────────────────

  async addBus(input: BusInput) {
    const plate = this.cleanPlate(input.plate);
    if (this.network.buses.some((b) => b.plate === plate)) throw new ConflictException({ code: "PLATE_TAKEN", plate });
    try {
      await this.db.query(
        `INSERT INTO buses (operator_id, plate_no, class, layout, capacity, facilities, gps_device_id, is_active)
         SELECT id, $1, 'EXECUTIVE', '2+2', 33, $2::text[], $3, true FROM operators WHERE code = 'babadok'`,
        [plate, [...COACH_FACILITIES], this.cleanText(input.gpsDeviceId)],
      );
    } catch (e) {
      if (isPgError(e, PG.uniqueViolation)) throw new ConflictException({ code: "GPS_TAKEN" });
      throw e;
    }
    return this.refresh();
  }

  async updateBus(id: string, patch: BusPatch) {
    const bus = this.network.buses.find((b) => b.id === id);
    if (!bus) throw new NotFoundException({ code: "UNKNOWN_BUS" });
    const plate = patch.plate !== undefined ? this.cleanPlate(patch.plate) : bus.plate;
    if (plate !== bus.plate && this.network.buses.some((b) => b.plate === plate)) throw new ConflictException({ code: "PLATE_TAKEN", plate });

    if (patch.active === false && bus.active) {
      const trips = (await this.db.query<{ n: number }>("SELECT count(*)::int AS n FROM schedules WHERE bus_id = $1 AND departs_at > now() AND status <> 'CANCELLED'", [id]))[0]!.n;
      const today = localDateKey(new Date(), "WITA");
      const defaults = TEMPLATES.filter((t) => t.bus === bus.plate && (!t.validTo || t.validTo >= today)).length;
      if (trips > 0 || defaults > 0) throw new ConflictException({ code: "BUS_IN_USE", plate: bus.plate, trips, defaults });
    }

    const sets: string[] = ["plate_no = $2"];
    const params: unknown[] = [id, plate];
    const set = (col: string, value: unknown) => {
      params.push(value);
      sets.push(`${col} = $${params.length}`);
    };
    if (patch.gpsDeviceId !== undefined) set("gps_device_id", this.cleanText(patch.gpsDeviceId));
    if (patch.active !== undefined) set("is_active", patch.active);
    try {
      await this.db.query(`UPDATE buses SET ${sets.join(", ")} WHERE id = $1`, params);
    } catch (e) {
      if (isPgError(e, PG.uniqueViolation)) throw new ConflictException({ code: e.constraint?.includes("gps") ? "GPS_TAKEN" : "PLATE_TAKEN" });
      throw e;
    }
    return this.refresh();
  }

  // ───────────────────────── helpers ─────────────────────────

  /** Re-read buses, crew, assignments and the timetable (a renamed plate changes what the templates point to). */
  private async refresh() {
    await this.network.init();
    return this.view();
  }

  private cleanName(raw: string) {
    const name = raw.replace(/\s+/g, " ").trim();
    if (name.length < 2 || name.length > 80) throw new BadRequestException({ code: "BAD_NAME" });
    return name;
  }
  private cleanPlate(raw: string) {
    const plate = raw.replace(/\s+/g, " ").trim().toUpperCase();
    if (!PLATE_RE.test(plate)) throw new BadRequestException({ code: "BAD_PLATE" });
    return plate;
  }
  private cleanText(raw: string | null | undefined) {
    const v = raw?.trim();
    return v ? v.slice(0, 40) : null;
  }
}

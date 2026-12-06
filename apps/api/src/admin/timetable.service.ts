import { randomUUID } from "node:crypto";
import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import type { PoolClient } from "pg";
import { localDateKey, stopByCode } from "@babadok/shared";
import { OPERATORS, TEMPLATES, findDeparture, setTemplates, templateRuns, type DepartureTemplate } from "../catalog/catalog.data";
import { DbService, PG, isPgError } from "../db/db.service";
import { BUS_TURNAROUND_MS, NetworkService } from "./network.service";

/**
 * The editable timetable: which departures run, at what time, on which weekdays, with which coach, and on which dates they
 * are skipped.
 *
 * Rules that keep the past intact:
 *   – A change to a running departure is EFFECTIVE-DATED: the old template ends the day before and a new one starts, so every
 *     trip id already sold (tickets, manifests, history) still resolves to the template that ran it.
 *   – A change is refused if it would take away a trip that still has a live booking (pending or confirmed).
 *   – A change is refused if it would put one coach on two overlapping trips (the same 2 h turnaround the assignment screen uses).
 *   – Future `schedules` rows the change leaves behind are removed (or cancelled when they carry old bookings), and rows that
 *     follow the default coach are re-pointed to the new default.
 */

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const CLASH_WINDOW_DAYS = 61;
const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const today = () => localDateKey(new Date(), "WITA");

export interface NewDeparture {
  direction: "ID_TO_TL" | "TL_TO_ID";
  time: string;
  weekdays: number;
  busId: string;
  /** First service day; today when omitted. */
  effectiveFrom?: string;
}
export interface DepartureChange {
  time?: string;
  weekdays?: number;
  busId?: string;
  /** First day the change applies; tomorrow when omitted. */
  effectiveFrom?: string;
}

@Injectable()
export class TimetableService {
  private lock: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly db: DbService,
    private readonly network: NetworkService,
  ) {}

  // ───────────────────────── read ─────────────────────────

  async view(days = 14) {
    const now = today();
    const skips = await this.db.query<{ template_id: string; day: string; reason: string | null }>(
      "SELECT template_id, to_char(service_date, 'YYYY-MM-DD') AS day, reason FROM timetable_exceptions WHERE service_date >= $1 ORDER BY service_date",
      [now],
    );
    const templates = TEMPLATES.map((t) => ({
      id: t.id,
      direction: t.direction,
      time: t.time,
      weekdays: t.weekdays,
      busId: this.network.buses.find((b) => b.plate === t.bus)?.id ?? null,
      plate: t.bus,
      validFrom: t.validFrom,
      validTo: t.validTo,
      state: t.validTo && t.validTo < now ? ("ENDED" as const) : t.validFrom && t.validFrom > now ? ("UPCOMING" as const) : ("RUNNING" as const),
      skips: skips.filter((s) => s.template_id === t.id).map((s) => ({ date: s.day, reason: s.reason })),
    }));
    const upcoming = this.network.fullRouteTrips(now, days).map((t) => {
      const origin = stopByCode(t.from.code)!;
      return { id: t.id, direction: t.direction, date: localDateKey(new Date(t.departsAt), origin.zone), departsAt: t.departsAt, plate: t.busPlate };
    });
    return { today: now, templates, upcoming, buses: this.network.buses.filter((b) => b.active).map((b) => ({ id: b.id, plate: b.plate })) };
  }

  // ───────────────────────── write ─────────────────────────

  async create(input: NewDeparture) {
    const from = input.effectiveFrom ?? today();
    this.checkTime(input.time);
    this.checkWeekdays(input.weekdays);
    this.checkDay(from);
    const bus = this.usableBus(input.busId);
    const fresh: DepartureTemplate = { id: randomUUID(), direction: input.direction, time: input.time, cls: bus.class, operator: OPERATORS[0], bus: bus.plate, weekdays: input.weekdays, validFrom: from, validTo: null, skip: new Set() };
    await this.commit([...TEMPLATES, fresh], from, async (c) => {
      await c.query(
        "INSERT INTO timetable_templates (id, direction, depart_time, weekdays, default_bus_id, bus_class, valid_from) VALUES ($1,$2,$3,$4,$5,$6::bus_class,$7)",
        [fresh.id, fresh.direction, fresh.time, fresh.weekdays, bus.id, fresh.cls, from],
      );
    });
    return this.view();
  }

  async change(id: string, patch: DepartureChange) {
    const t = this.find(id);
    const now = today();
    if (t.validTo && t.validTo < now) throw new BadRequestException({ code: "TEMPLATE_ENDED" });
    const time = patch.time ?? t.time;
    const weekdays = patch.weekdays ?? t.weekdays;
    const bus = patch.busId ? this.usableBus(patch.busId) : this.network.buses.find((b) => b.plate === t.bus)!;
    this.checkTime(time);
    this.checkWeekdays(weekdays);
    if (time === t.time && weekdays === t.weekdays && bus.plate === t.bus) throw new BadRequestException({ code: "NO_CHANGE" });
    const from = patch.effectiveFrom ?? addDays(now, 1);
    this.checkDay(from);
    if (t.validTo && from > t.validTo) throw new BadRequestException({ code: "DATE_OUT_OF_RANGE", validTo: t.validTo });

    const edited = { time, weekdays, bus: bus.plate, cls: bus.class };
    // Not started yet at the chosen date → just edit it. Otherwise close the running one and start a new revision.
    if (t.validFrom && t.validFrom >= from) {
      const next = TEMPLATES.map((x) => (x.id === t.id ? { ...x, ...edited } : x));
      await this.commit(next, t.validFrom, async (c) => {
        await c.query("UPDATE timetable_templates SET depart_time = $2, weekdays = $3, default_bus_id = $4, bus_class = $5::bus_class WHERE id = $1", [t.id, time, weekdays, bus.id, bus.class]);
      });
    } else {
      const closed: DepartureTemplate = { ...t, validTo: addDays(from, -1), skip: new Set([...t.skip].filter((d) => d < from)) };
      const fresh: DepartureTemplate = { ...t, ...edited, id: randomUUID(), validFrom: from, skip: new Set([...t.skip].filter((d) => d >= from)) };
      await this.commit(
        TEMPLATES.flatMap((x) => (x.id === t.id ? [closed, fresh] : [x])),
        from,
        async (c) => {
          await c.query("UPDATE timetable_templates SET valid_to = $2 WHERE id = $1", [t.id, closed.validTo]);
          await c.query(
            `INSERT INTO timetable_templates (id, direction, depart_time, weekdays, default_bus_id, bus_class, valid_from, valid_to, note)
             SELECT $2, direction, $3, $4, $5, $6::bus_class, $7, $8::date, note FROM timetable_templates WHERE id = $1`,
            [t.id, fresh.id, time, weekdays, bus.id, bus.class, from, t.validTo],
          );
          await c.query("UPDATE timetable_exceptions SET template_id = $2 WHERE template_id = $1 AND service_date >= $3", [t.id, fresh.id, from]);
        },
      );
    }
    return this.view();
  }

  /** Stop a departure after `lastDay` (default today). One that would not have started by then is simply deleted. */
  async end(id: string, lastDay?: string) {
    const t = this.find(id);
    const now = today();
    const last = lastDay ?? now;
    if (t.validTo && t.validTo < now) throw new BadRequestException({ code: "TEMPLATE_ENDED" });
    this.checkDay(last);
    if (t.validFrom && t.validFrom > last) {
      await this.commit(TEMPLATES.filter((x) => x.id !== t.id), t.validFrom, async (c) => {
        await c.query("DELETE FROM timetable_templates WHERE id = $1", [t.id]);
      });
    } else {
      const validTo = t.validTo && t.validTo < last ? t.validTo : last;
      await this.commit(
        TEMPLATES.map((x) => (x.id === t.id ? { ...x, validTo } : x)),
        addDays(validTo, 1),
        async (c) => {
          await c.query("UPDATE timetable_templates SET valid_to = $2 WHERE id = $1", [t.id, validTo]);
        },
      );
    }
    return this.view();
  }

  /** One date on which a departure does not run (holiday, maintenance …). */
  async skip(id: string, date: string, reason: string | undefined, staffId: string | undefined) {
    const t = this.find(id);
    this.checkDay(date);
    if (!templateRuns({ ...t, skip: new Set() }, date)) throw new BadRequestException({ code: "NOT_A_SERVICE_DAY", date });
    const next = TEMPLATES.map((x) => (x.id === t.id ? { ...x, skip: new Set([...x.skip, date]) } : x));
    await this.commit(next, date, async (c) => {
      await c.query("INSERT INTO timetable_exceptions (template_id, service_date, reason, created_by) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING", [t.id, date, reason ?? null, staffId ?? null]);
    });
    return this.view();
  }

  async unskip(id: string, date: string) {
    const t = this.find(id);
    this.checkDay(date);
    const next = TEMPLATES.map((x) => (x.id === t.id ? { ...x, skip: new Set([...x.skip].filter((d) => d !== date)) } : x));
    await this.commit(next, date, async (c) => {
      await c.query("DELETE FROM timetable_exceptions WHERE template_id = $1 AND service_date = $2", [t.id, date]);
    });
    return this.view();
  }

  // ───────────────────────── safety ─────────────────────────

  private find(id: string): DepartureTemplate {
    const t = TEMPLATES.find((x) => x.id === id);
    if (!t) throw new NotFoundException({ code: "UNKNOWN_TEMPLATE" });
    return t;
  }

  private checkTime(time: string) {
    if (!TIME_RE.test(time)) throw new BadRequestException({ code: "BAD_TIME", time });
  }
  private checkWeekdays(mask: number) {
    if (!Number.isInteger(mask) || mask < 1 || mask > 127) throw new BadRequestException({ code: "NO_WEEKDAYS" });
  }
  private checkDay(day: string) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(Date.parse(day))) throw new BadRequestException({ code: "BAD_DATE", date: day });
    if (day < today()) throw new BadRequestException({ code: "DATE_IN_PAST", date: day });
  }
  private usableBus(busId: string) {
    const bus = this.network.buses.find((b) => b.id === busId);
    if (!bus) throw new BadRequestException({ code: "UNKNOWN_BUS" });
    if (!bus.active) throw new BadRequestException({ code: "BUS_INACTIVE", plate: bus.plate });
    return bus;
  }

  /**
   * Try `next` as the live timetable; keep it only if every rule holds and the database accepts it. Edits go one at a time,
   * so two people changing the timetable never see (or validate against) each other's half-finished state.
   */
  private commit(next: DepartureTemplate[], from: string, persist: (c: PoolClient) => Promise<void>) {
    const run = async () => {
      const liveBookings = await this.db.query<{ schedule_id: string }>(
        `SELECT DISTINCT b.schedule_id FROM bookings b JOIN schedules s ON s.id = b.schedule_id
         WHERE b.status IN ('PENDING_PAYMENT','CONFIRMED') AND s.departs_at > now() - interval '1 day' AND s.status <> 'CANCELLED'`,
      );
      const prev = [...TEMPLATES];
      setTemplates(next);
      try {
        this.checkDuplicates(next);
        const lost = liveBookings.map((r) => r.schedule_id).filter((id) => !findDeparture(id));
        if (lost.length) throw new ConflictException({ code: "TRIPS_HAVE_BOOKINGS", count: lost.length, trips: lost.slice(0, 5) });
        this.checkBusClashes(from);
        await this.db.tx(async (c) => {
          await persist(c);
          await this.reconcileSchedules(c);
        });
      } catch (e) {
        setTemplates(prev);
        if (isPgError(e, PG.exclusionViolation)) throw new ConflictException({ code: "BUS_CONFLICT" });
        throw e;
      }
      await this.network.loadTemplates(); // re-read what was stored, so memory and database can't drift
    };
    const result = this.lock.then(run, run);
    this.lock = result.catch(() => undefined);
    return result;
  }

  /** Two live templates must never produce the same trip id: same direction + time + class, overlapping dates and weekdays. */
  private checkDuplicates(list: DepartureTemplate[]) {
    for (const [i, a] of list.entries()) {
      for (const b of list.slice(i + 1)) {
        if (a.direction !== b.direction || a.time !== b.time || a.cls !== b.cls) continue;
        const start = [a.validFrom, b.validFrom].filter(Boolean).sort().pop() ?? null;
        const end = [a.validTo, b.validTo].filter(Boolean).sort()[0] ?? null;
        if (start && end && start > end) continue;
        if ((a.weekdays & b.weekdays) === 0) continue;
        throw new ConflictException({ code: "DUPLICATE_DEPARTURE", time: a.time, direction: a.direction });
      }
    }
  }

  /** The same coach cannot be on two overlapping trips (turnaround included), looking two months ahead of the change. */
  private checkBusClashes(from: string) {
    const trips = this.network.fullRouteTrips(from, CLASH_WINDOW_DAYS);
    const lastEnd = new Map<string, { id: string; arrivesAt: number }>();
    for (const t of trips) {
      const prev = lastEnd.get(t.busPlate);
      if (prev && new Date(t.departsAt).getTime() < prev.arrivesAt + BUS_TURNAROUND_MS) {
        throw new ConflictException({ code: "BUS_CONFLICT", plate: t.busPlate, with: prev.id, departsAt: t.departsAt });
      }
      lastEnd.set(t.busPlate, { id: t.id, arrivesAt: new Date(t.arrivesAt).getTime() });
    }
  }

  /** Make the materialised future trips match the new timetable. */
  private async reconcileSchedules(c: PoolClient) {
    const rows = (
      await c.query<{ id: string; bus_id: string; bus_is_default: boolean; has_bookings: boolean }>(
        `SELECT s.id, s.bus_id, s.bus_is_default, EXISTS (SELECT 1 FROM bookings b WHERE b.schedule_id = s.id) AS has_bookings
         FROM schedules s WHERE s.departs_at > now() AND s.status <> 'CANCELLED'`,
      )
    ).rows;
    const unused: string[] = [];
    const cancelled: string[] = [];
    for (const r of rows) {
      const trip = findDeparture(r.id);
      if (!trip) {
        (r.has_bookings ? cancelled : unused).push(r.id);
        continue;
      }
      const bus = this.network.buses.find((b) => b.plate === trip.busPlate);
      if (r.bus_is_default && bus && bus.id !== r.bus_id) await c.query("UPDATE schedules SET bus_id = $2 WHERE id = $1", [r.id, bus.id]);
    }
    if (unused.length) await c.query("DELETE FROM schedules WHERE id = ANY($1::text[])", [unused]);
    if (cancelled.length) await c.query("UPDATE schedules SET status = 'CANCELLED' WHERE id = ANY($1::text[])", [cancelled]);
  }
}

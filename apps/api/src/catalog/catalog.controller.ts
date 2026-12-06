import { BadRequestException, Controller, Get, NotFoundException, Param, Query } from "@nestjs/common";
import { STOPS, dualPrice, localDateKey, type BusClass } from "@babadok/shared";
import { z } from "zod";
import { OPERATORS, TEMPLATES, findDeparture, parseScheduleId, searchDepartures, type DepartureDto } from "./catalog.data";
import { FxService } from "./fx.service";

const searchSchema = z.object({
  from: z.string().length(3).toUpperCase(),
  to: z.string().length(3).toUpperCase(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  class: z.enum(["ECONOMY", "EXECUTIVE"]).optional(),
  operator: z.string().optional(),
  passengers: z.coerce.number().int().min(1).max(6).default(1),
});

@Controller()
export class CatalogController {
  constructor(private readonly fx: FxService) {}

  @Get("stops")
  stops() {
    return STOPS;
  }

  @Get("operators")
  operators() {
    return OPERATORS;
  }

  @Get("fx")
  rate() {
    return this.fx.current();
  }

  /** Departure times now on the timetable, per direction (local time at the first stop), for the marketing pages. */
  @Get("timetable")
  timetable() {
    const today = localDateKey(new Date(), "WITA");
    const times = (direction: "ID_TO_TL" | "TL_TO_ID") => {
      const mine = TEMPLATES.filter((t) => t.direction === direction && (!t.validTo || t.validTo >= today));
      const running = mine.filter((t) => !t.validFrom || t.validFrom <= today);
      return [...new Set((running.length ? running : mine).map((t) => t.time))].sort();
    };
    return { ID_TO_TL: times("ID_TO_TL"), TL_TO_ID: times("TL_TO_ID") };
  }

  @Get("departures")
  async departures(@Query() q: Record<string, string>) {
    const parsed = searchSchema.safeParse(q);
    if (!parsed.success) throw new BadRequestException(parsed.error.flatten());
    const { from, to, date, class: busClass, operator, passengers } = parsed.data;
    const rate = await this.fx.current();
    const departures = searchDepartures({ from, to, date, busClass: busClass as BusClass | undefined, operatorId: operator, passengers });
    return { fx: rate, departures: departures.map((d) => withPrice(d, rate)) };
  }

  @Get("departures/:id")
  async one(@Param("id") id: string, @Query("from") from?: string, @Query("to") to?: string) {
    if (!parseScheduleId(id)) throw new NotFoundException();
    const rate = await this.fx.current();
    const hit = findDeparture(id, from?.toUpperCase(), to?.toUpperCase());
    if (!hit) throw new NotFoundException();
    return { fx: rate, departure: withPrice(hit, rate) };
  }
}

function withPrice(d: DepartureDto, rate: Parameters<typeof dualPrice>[1]) {
  return { ...d, price: dualPrice(d.fareUsdCents, rate) };
}

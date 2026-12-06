import { Injectable } from "@nestjs/common";
import { foldJourney, type Direction, type JourneyStage, type PassengerJourney } from "@babadok/shared";
import { DbService } from "../db/db.service";

/** Boarding and border-checkpoint state per passenger, folded from the recorded events with the same function the PWA uses. */
@Injectable()
export class JourneyStore {
  constructor(private readonly db: DbService) {}

  async states(tripId: string, direction: Direction): Promise<Map<string, PassengerJourney>> {
    const rows = await this.db.query<{ passenger_id: string; stage: JourneyStage; recorded_at: Date }>(
      "SELECT passenger_id, stage, recorded_at FROM passenger_checkpoints WHERE schedule_id = $1 ORDER BY recorded_at, id",
      [tripId],
    );
    const byPassenger = new Map<string, Array<{ stage: JourneyStage; at: string }>>();
    for (const r of rows) {
      const list = byPassenger.get(r.passenger_id) ?? [];
      list.push({ stage: r.stage, at: new Date(r.recorded_at).toISOString() });
      byPassenger.set(r.passenger_id, list);
    }
    return new Map([...byPassenger].map(([id, ev]) => [id, foldJourney(direction, ev)]));
  }
}

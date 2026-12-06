import { applyJourneyEvent, isProgressStage, type JourneyStage } from "@babadok/shared";
import type { Manifest, ManifestPassenger, StoredEvent } from "./types";

/** A passenger as the conductor sees them: the server's snapshot with this phone's not-yet-synced events layered on top. */
export interface ViewPassenger extends ManifestPassenger {
  /** True when something about this passenger is still waiting to sync. */
  unsynced: boolean;
}

/**
 * view = snapshot ⊕ pending events, in the order they happened on this phone.
 * The same rules the server enforces are applied, so the screen predicts the server's answer — and when the sync returns,
 * the snapshot is replaced and the pending events that remain are layered again, so the two can never drift.
 */
export function buildView(manifest: Manifest, pending: readonly StoredEvent[]): ViewPassenger[] {
  const dir = manifest.trip.direction;
  const people = new Map<string, ViewPassenger>(manifest.passengers.map((p) => [p.id, { ...p, journey: { ...p.journey }, unsynced: false }]));

  for (const e of [...pending].sort((a, b) => a.seq - b.seq)) {
    if (e.tripId !== manifest.trip.id) continue;
    if (e.type === "CHECKIN") {
      const p = e.passengerId ? people.get(e.passengerId) : undefined;
      if (p && e.clientResult === "CHECKED_IN" && !p.journey.boarded) {
        p.journey = applyJourneyEvent(dir, p.journey, { stage: "BOARDED", at: e.scannedAt });
        p.unsynced = true;
      }
    } else if (e.type === "CHECKPOINT") {
      const stage = e.stage as JourneyStage;
      for (const id of e.passengerIds) {
        const p = people.get(id);
        if (!p) continue;
        const progresses = isProgressStage(dir, stage) || stage === "HELD_AT_CUSTOMS";
        if (progresses && !p.journey.boarded) continue; // the server would refuse these too
        if (stage === "NO_SHOW" && p.journey.boarded) continue;
        p.journey = applyJourneyEvent(dir, p.journey, { stage, at: e.recordedAt });
        p.unsynced = true;
      }
    }
  }
  return [...people.values()].sort((a, b) => parseInt(a.seat) - parseInt(b.seat) || a.seat.localeCompare(b.seat));
}

export type PassengerState = "BOARDED" | "NOT_BOARDED" | "NO_SHOW" | "HELD";
export const stateOf = (p: ViewPassenger): PassengerState => (p.journey.held ? "HELD" : p.journey.noShow ? "NO_SHOW" : p.journey.boarded ? "BOARDED" : "NOT_BOARDED");

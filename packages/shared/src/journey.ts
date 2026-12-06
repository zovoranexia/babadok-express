/**
 * The passenger journey across the border, shared by the API, the Conductor PWA and the tests so that every device and the
 * server derive the SAME state from the same recorded events.
 *
 *   boarded → left terminal → cleared origin border → entered destination border → arrived
 *   (plus the two exceptions: NO_SHOW before boarding, HELD_AT_CUSTOMS at a border)
 */

export type Direction = "ID_TO_TL" | "TL_TO_ID";

/** Bus-level progress stages, in order, for each direction of travel. */
export const PROGRESS_STAGES = {
  ID_TO_TL: ["LEFT_ID_TERMINAL", "CLEARED_ID_BORDER", "ENTERED_TL_BORDER", "ARRIVED_TL_TERMINAL"],
  TL_TO_ID: ["LEFT_TL_TERMINAL", "CLEARED_TL_BORDER", "ENTERED_ID_BORDER", "ARRIVED_ID_TERMINAL"],
} as const;

export type ProgressStage = (typeof PROGRESS_STAGES)[Direction][number];
export type JourneyStage = "BOARDED" | ProgressStage | "NO_SHOW" | "HELD_AT_CUSTOMS";

export const ALL_STAGES: readonly JourneyStage[] = ["BOARDED", ...PROGRESS_STAGES.ID_TO_TL, ...PROGRESS_STAGES.TL_TO_ID, "NO_SHOW", "HELD_AT_CUSTOMS"];

export const isProgressStage = (direction: Direction, s: string): s is ProgressStage => (PROGRESS_STAGES[direction] as readonly string[]).includes(s);
export const progressIndex = (direction: Direction, s: string): number => (PROGRESS_STAGES[direction] as readonly string[]).indexOf(s);

export interface JourneyEvent {
  stage: JourneyStage;
  at: string; // ISO
}

export interface PassengerJourney {
  boarded: boolean;
  boardedAt?: string;
  /** Index into PROGRESS_STAGES[direction] of the furthest stage reached; -1 = none yet. */
  stageIndex: number;
  /** Stopped at a border post and not (yet) continued. Cleared again if the passenger later reaches a further stage. */
  held: boolean;
  noShow: boolean;
}

/**
 * Fold a passenger's recorded events (in ANY order — they are sorted by time here) into their current state.
 * Rules: BOARDED cancels an earlier NO_SHOW; a progress stage reached after HELD_AT_CUSTOMS means they caught up;
 * HELD_AT_CUSTOMS after the last progress stage means they were left behind at the border.
 */
export function foldJourney(direction: Direction, events: readonly JourneyEvent[]): PassengerJourney {
  const sorted = [...events].sort((a, b) => a.at.localeCompare(b.at));
  let j: PassengerJourney = { boarded: false, stageIndex: -1, held: false, noShow: false };
  for (const e of sorted) j = applyJourneyEvent(direction, j, e);
  return j;
}

/** One step of the fold, as a pure function — the phone uses it to layer not-yet-synced events on top of the server's snapshot. */
export function applyJourneyEvent(direction: Direction, prev: PassengerJourney, e: JourneyEvent): PassengerJourney {
  const j = { ...prev };
  if (e.stage === "BOARDED") {
    j.boarded = true;
    j.boardedAt ??= e.at;
    j.noShow = false;
  } else if (e.stage === "NO_SHOW") {
    if (!j.boarded) j.noShow = true;
  } else if (e.stage === "HELD_AT_CUSTOMS") {
    j.held = true;
  } else {
    const i = progressIndex(direction, e.stage);
    if (i >= 0) {
      if (i > j.stageIndex) j.stageIndex = i;
      j.held = false; // reached a further stage → not held any more
    }
  }
  return j;
}

export type PassengerStatus = "NOT_BOARDED" | "BOARDED" | "NO_SHOW" | "HELD_AT_CUSTOMS";

/** Single word for lists and exports. */
export function statusOf(j: PassengerJourney): PassengerStatus {
  if (j.held) return "HELD_AT_CUSTOMS";
  if (j.noShow) return "NO_SHOW";
  return j.boarded ? "BOARDED" : "NOT_BOARDED";
}

/**
 * "Zero lost travellers": who is NOT accounted for at a given bus stage?
 * Everyone who boarded must be at that stage (or beyond), or explicitly marked HELD_AT_CUSTOMS. Anyone else is unaccounted for.
 * Passengers who never boarded are listed separately — they are either no-shows still to be marked, or still to board.
 */
export function reconcile<T extends { id: string; journey: PassengerJourney }>(passengers: readonly T[], stageIndex: number) {
  const onBoard = passengers.filter((p) => p.journey.boarded && !p.journey.noShow);
  return {
    atStage: onBoard.filter((p) => !p.journey.held && p.journey.stageIndex >= stageIndex),
    held: onBoard.filter((p) => p.journey.held),
    unaccounted: onBoard.filter((p) => !p.journey.held && p.journey.stageIndex < stageIndex),
    notBoarded: passengers.filter((p) => !p.journey.boarded && !p.journey.noShow),
    noShow: passengers.filter((p) => p.journey.noShow),
  };
}

/** The furthest stage that EVERY on-board passenger (not held) has reached — i.e. where the bus can say it is. */
export function busStageIndex(passengers: readonly { journey: PassengerJourney }[]): number {
  const moving = passengers.filter((p) => p.journey.boarded && !p.journey.held && !p.journey.noShow);
  return moving.length === 0 ? -1 : Math.max(...moving.map((p) => p.journey.stageIndex));
}

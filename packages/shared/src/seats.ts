/**
 * Seat layouts and Redis key conventions shared by API, back-office POS and customer UI.
 */

/** The engine still knows two classes; Babadok runs one coach type, sold as EXECUTIVE ("Express coach"). */
export type BusClass = "ECONOMY" | "EXECUTIVE";
export const ACTIVE_CLASSES: readonly BusClass[] = ["EXECUTIVE"];
export type LayoutId = "2+2";

export interface SeatLayout {
  id: LayoutId;
  /** Column letters left→right; "_" is the aisle. */
  columns: readonly string[];
  /** Regular rows (numbered 1…rows). */
  rows: number;
  /** A rear bench seated across the full width, numbered `rows + 1` (no aisle). */
  bench?: readonly string[];
}

/** The Babadok coach: 7 rows of 2+2 plus a 5-seat rear bench = 33 seats. */
export const LAYOUTS: Record<LayoutId, SeatLayout> = {
  "2+2": { id: "2+2", columns: ["A", "B", "_", "C", "D"], rows: 7, bench: ["A", "B", "C", "D", "E"] },
};

export const layoutForClass = (_c: BusClass): SeatLayout => LAYOUTS["2+2"];

export function seatIds(layout: SeatLayout): string[] {
  const ids: string[] = [];
  for (let r = 1; r <= layout.rows; r++) for (const c of layout.columns) if (c !== "_") ids.push(`${r}${c}`);
  for (const c of layout.bench ?? []) ids.push(`${layout.rows + 1}${c}`);
  return ids;
}

export const seatCount = (layout: SeatLayout): number => seatIds(layout).length;

/** Seat ids look like 3B or 8E. */
export const SEAT_ID_PATTERN = /^\d{1,2}[A-E]$/;

export type SeatState = "AVAILABLE" | "HELD" | "SOLD";

/**
 * Redis key for a temporary seat hold. `{scheduleId}` is a Redis Cluster hash-tag, so every
 * seat of a departure lives in the same slot and the multi-key Lua scripts stay legal in cluster mode.
 *   SETEX seat_lock:{<schedule>}:<seat> 900 <holdToken>
 */
export const seatLockKey = (scheduleId: string, seat: string): string => `seat_lock:{${scheduleId}}:${seat}`;
export const seatLockPattern = (scheduleId: string): string => `seat_lock:{${scheduleId}}:*`;
export const seatEventsChannel = (scheduleId: string): string => `seat_events:{${scheduleId}}`;

export const SEAT_LOCK_TTL_SECONDS = 900; // 15 minutes

export interface SeatEvent {
  type: "held" | "released" | "sold";
  scheduleId: string;
  seats: string[];
  at: string;
}

export interface SeatMapSnapshot {
  scheduleId: string;
  layout: LayoutId;
  seats: Record<string, SeatState>;
  serverTime: string;
}

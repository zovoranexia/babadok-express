import { kv } from "./db";
import { Tracker, type TrackerState } from "./geo";

/**
 * One tracker for the whole app. The conductor spends most of the trip on the Scan tab, so tracking must not live in a
 * component that unmounts when they switch tabs: it runs until they press Stop (or sign out).
 */
let tracker: Tracker | null = null;
let tripId: string | null = null;
let state: TrackerState = { running: false, wakeLock: false };
const listeners = new Set<(s: TrackerState) => void>();

const emit = (s: TrackerState) => {
  state = s;
  listeners.forEach((l) => l(s));
};

export const trackingState = () => state;
export function subscribeTracking(l: (s: TrackerState) => void): () => void {
  listeners.add(l);
  return () => void listeners.delete(l);
}

export async function startTracking(trip: { id: string; busPlate: string }): Promise<void> {
  if (tracker && tripId !== trip.id) await tracker.stop();
  if (!tracker || tripId !== trip.id) {
    tracker = new Tracker(trip.id, trip.busPlate, emit);
    tripId = trip.id;
  }
  await tracker.start();
}

export async function stopTracking(): Promise<void> {
  await tracker?.stop();
  tracker = null;
  tripId = null;
}

/** After a page reload: carry on if this trip was being tracked. */
export async function resumeTracking(trip: { id: string; busPlate: string }): Promise<void> {
  if (tracker) return;
  const k = await kv.get<{ tripId: string }>("tracking");
  if (k?.tripId === trip.id) await startTracking(trip);
}

export const trackedTripId = () => tripId;

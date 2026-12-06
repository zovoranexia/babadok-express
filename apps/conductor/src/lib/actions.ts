import { kv, outbox, snapshots } from "./db";
import type { CheckinResult, Manifest, OutboxEvent, StoredEvent } from "./types";
import { buildView, type ViewPassenger } from "./view";

const uuid = () => crypto.randomUUID();
const now = () => new Date().toISOString();

export async function sha256Hex(text: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export interface ScanDecision {
  result: CheckinResult;
  passenger?: ViewPassenger;
}

/**
 * The phone's verdict on a scan, from the downloaded manifest and everything it has already recorded offline.
 * It is only a prediction — the server re-verifies the ticket's signature, passport and trip and has the final word.
 */
export function decideScan(view: readonly ViewPassenger[], codeHash: string): ScanDecision {
  const passenger = view.find((p) => p.codeHash === codeHash);
  if (!passenger) return { result: "INVALID" };
  if (passenger.passport !== "VERIFIED") return { result: "NON_VERIFIED", passenger };
  if (passenger.journey.boarded) return { result: "DUPLICATE", passenger };
  return { result: "CHECKED_IN", passenger };
}

/** Decide, remember, and queue. Returns instantly — no network involved. */
export async function recordScan(manifest: Manifest, rawCode: string): Promise<ScanDecision> {
  const code = rawCode.trim();
  const pending = await outbox.forTrip(manifest.trip.id);
  const view = buildView(manifest, pending);
  const decision = code.startsWith("BB1.") ? decideScan(view, await sha256Hex(code)) : ({ result: "INVALID" } as ScanDecision);
  const ev: OutboxEvent = { type: "CHECKIN", id: uuid(), tripId: manifest.trip.id, queuedAt: now(), code, scannedAt: now(), clientResult: decision.result, passengerId: decision.passenger?.id };
  await outbox.add(ev);
  void requestBackgroundSync();
  return decision;
}

export async function recordCheckpoint(tripId: string, stage: string, passengerIds: string[], extra: { note?: string; lat?: number; lng?: number } = {}) {
  if (passengerIds.length === 0) return;
  await outbox.add({ type: "CHECKPOINT", id: uuid(), tripId, queuedAt: now(), stage, passengerIds, recordedAt: now(), ...extra });
  void requestBackgroundSync();
}

export async function recordPosition(tripId: string, plate: string, c: { lat: number; lng: number; speedKmh?: number; headingDeg?: number; accuracyM?: number }, at = now()) {
  await outbox.add({ type: "POSITION", id: uuid(), tripId, queuedAt: now(), plate, recordedAt: at, ...c });
  void requestBackgroundSync();
}

/** Ask the browser to flush the queue when connectivity returns, even if the app is closed (Chromium). Elsewhere: window events do it. */
export async function requestBackgroundSync() {
  try {
    if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
    // NOT `serviceWorker.ready`: that never settles when no worker is registered (first visit offline, blocked, private
    // mode…), and a scan must never wait on it.
    const reg = await navigator.serviceWorker.getRegistration();
    if (!reg) return;
    const sync = (reg as ServiceWorkerRegistration & { sync?: { register(tag: string): Promise<void> } }).sync;
    await sync?.register("bb-flush");
  } catch {
    /* not supported / not allowed — the page also flushes on 'online', on focus, and on a timer */
  }
}

export const loadSnapshot = (tripId: string) => snapshots.get(tripId);
export const lastSync = () => kv.get<string>("lastSync");
export type { StoredEvent };

import type { Direction, PassengerJourney } from "@babadok/shared";

export type CheckinResult = "CHECKED_IN" | "INVALID" | "NON_VERIFIED" | "DUPLICATE";

export interface StopRef {
  code: string;
  name: string;
  city: string;
  zone: "WITA" | "TLT";
}

export interface TripSummary {
  id: string;
  direction: Direction;
  from: StopRef;
  to: StopRef;
  departsAt: string;
  arrivesAt: string;
  busPlate: string;
  busClass: "ECONOMY" | "EXECUTIVE";
  capacity: number;
  borderStops: Array<{ code: string; name: string; bufferMinutes: number }>;
  stages: string[];
}

export interface ManifestPassenger {
  id: string;
  seat: string;
  name: string;
  nationality: string;
  reference: string;
  from: string;
  to: string;
  passport: "VERIFIED" | "PENDING_REVIEW" | "REJECTED";
  /** SHA-256 of the ticket code: the phone matches scans by hash and never stores a usable ticket. */
  codeHash: string;
  journey: PassengerJourney;
}

/** What the server says right now (the "snapshot"). Pending local events are layered on top for display. */
export interface Manifest {
  trip: TripSummary;
  serverTime: string;
  passengers: ManifestPassenger[];
}

export interface Staff {
  id: string;
  email: string;
  name: string;
  role: string;
}

export interface Session {
  token: string;
  staff: Staff;
  expiresAt: string;
}

// ── offline outbox ──

interface EventBase {
  /** Client-generated id: the server applies each id at most once, so retries are always safe. */
  id: string;
  tripId: string;
  queuedAt: string;
}
export type OutboxEvent = EventBase &
  (
    | { type: "CHECKIN"; code: string; scannedAt: string; /** the phone's own verdict, for instant feedback; the server's decides */ clientResult: CheckinResult; passengerId?: string }
    | { type: "CHECKPOINT"; stage: string; passengerIds: string[]; recordedAt: string; note?: string; lat?: number; lng?: number }
    | { type: "POSITION"; plate: string; lat: number; lng: number; speedKmh?: number; headingDeg?: number; accuracyM?: number; recordedAt: string }
  );
export type StoredEvent = OutboxEvent & { seq: number; attempts: number; lastError?: string };

export interface EventResult {
  id: string;
  status: "APPLIED" | "ALREADY_APPLIED" | "REJECTED";
  result?: CheckinResult;
  passengerId?: string;
  reason?: string;
  rejected?: Array<{ passengerId: string; reason: string }>;
}

export interface Eta {
  available: boolean;
  etaAt?: string;
  remainingMinutes?: number;
  progressPct?: number;
  nextStop?: string;
  delayMinutes?: number | null;
  positionAt?: string;
  positionAgeSeconds?: number | null;
}

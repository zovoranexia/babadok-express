import type { BusClass } from "@babadok/shared";

export type Role = "SUPER_ADMIN" | "OPERATOR_ADMIN" | "MANIFEST_ADMIN" | "AGENT" | "CONDUCTOR";
export interface Staff {
  id: string;
  email: string;
  name: string;
  role: Role;
}

export interface StopRef {
  code: string;
  name: string;
  city: string;
  zone: "WITA" | "TLT";
}
export interface Trip {
  id: string;
  direction: "ID_TO_TL" | "TL_TO_ID";
  operator: { id: string; name: string };
  busPlate: string;
  busClass: BusClass;
  layout: "2+2";
  capacity: number;
  seatsLeft: number;
  from: StopRef;
  to: StopRef;
  departsAt: string;
  arrivesAt: string;
  durationMinutes: number;
  crossesBorder: boolean;
  borderStops: Array<{ code: string; name: string; bufferMinutes: number }>;
  fareUsdCents: number;
  price: { usdCents: number; idr: number; usdLabel: string; idrLabel: string };
}

export interface Bus {
  id: string;
  plate: string;
  operatorId: string;
  class: BusClass;
  layout: string;
  capacity: number;
  facilities: string[];
  gpsDeviceId: string;
  active: boolean;
}
export interface Crew {
  id: string;
  name: string;
  role: "DRIVER" | "CONDUCTOR";
  operatorId: string;
  active: boolean;
}

export interface TripRow {
  trip: Trip;
  assignment: { bus: Bus | null; busIsDefault: boolean; driver: Crew | null; conductor: Crew | null };
  occupancy: { capacity: number; sold: number; held: number };
  bookings: { count: number; passengers: number };
}

export interface TimetableDeparture {
  id: string;
  direction: "ID_TO_TL" | "TL_TO_ID";
  time: string; // HH:MM, local at the first stop
  weekdays: number; // bit 0 = Sunday … bit 6 = Saturday
  busId: string | null;
  plate: string;
  validFrom: string | null;
  validTo: string | null;
  state: "RUNNING" | "UPCOMING" | "ENDED";
  skips: Array<{ date: string; reason: string | null }>;
}
export interface Timetable {
  today: string;
  templates: TimetableDeparture[];
  upcoming: Array<{ id: string; direction: "ID_TO_TL" | "TL_TO_ID"; date: string; departsAt: string; plate: string }>;
  buses: Array<{ id: string; plate: string }>;
}

export interface RosterBus {
  id: string;
  plate: string;
  active: boolean;
  gpsDeviceId: string | null;
  capacity: number;
  tripsAhead: number;
  defaultFor: number;
}
export interface RosterCrew {
  id: string;
  name: string;
  role: "DRIVER" | "CONDUCTOR";
  licenceNo: string | null;
  active: boolean;
  tripsAhead: number;
  userId: string | null;
  loginEmail: string | null;
}
export interface Roster {
  buses: RosterBus[];
  crew: RosterCrew[];
  logins: Array<{ id: string; email: string; name: string }>;
}

export interface BusStatus {
  bus: Bus;
  position: { lat: number; lng: number; speedKmh?: number; recordedAt: string } | null;
  ageSeconds: number | null;
  state: "LIVE" | "STALE" | "NO_SIGNAL";
}

export interface Dashboard {
  generatedAt: string;
  sales: { tickets24h: number; revenue24h: { USD: number; IDR: number }; perDay: Array<{ date: string; tickets: number }> };
  trips: { activeCount: number; active: Array<{ id: string; from: string; to: string; departsAt: string; arrivesAt: string }>; departingNext24h: number; crossingNext24h: number };
  passports: { pendingReview: number; awaitingUpload: number; rejected: number; verified: number };
  border: Array<{ gate: string; name: string; next24h: number; next72h: number }>;
  fleet: { total: number; live: number; stale: number; noSignal: number; buses: BusStatus[] };
}

export interface Network {
  stops: Array<{ code: string; name: string; city: string; country: "ID" | "TL"; kind: "terminal" | "border" | "waypoint"; zone: "WITA" | "TLT"; lat: number; lng: number; seq: number; borderBufferMinutes: number }>;
  legs: Array<{ index: number; from: string; to: string; minutes: number; km: number }>;
  fares: Record<BusClass, number>;
  totalRunningMinutes: number;
  totalBorderMinutes: number;
}

export type PassportStatus = "VERIFIED" | "PENDING_REVIEW" | "REJECTED";
export interface ManifestPassenger {
  passengerId: string;
  seat: string;
  fullName: string;
  nationality: string;
  reference: string;
  channel: "WEB" | "POS";
  fromCode: string;
  toCode: string;
  status: PassportStatus;
  hasDocument: boolean;
  reviewNote: string | null;
  reviewedBy: string | null;
  /** What the conductor actually recorded at the bus. */
  boarding: "NOT_BOARDED" | "BOARDED" | "NO_SHOW" | "HELD_AT_CUSTOMS";
}
export interface Manifest {
  trip: Trip;
  assignment: TripRow["assignment"];
  passengers: ManifestPassenger[];
  summary: { total: number; verified: number; pending: number; rejected: number; missingDocuments: number };
}

export interface PassengerDetail {
  passengerId: string;
  seat: string;
  fullName: string;
  nationality: string;
  passportNumber: string;
  passportExpiry: string;
  status: PassportStatus;
  review: { status: PassportStatus; note?: string; by: string; at: string } | null;
  booking: { reference: string; tripId: string; from: string; to: string; channel: string };
  trip: Trip;
  document: { contentType: string; sizeBytes: number; uploadedAt: string; fileName: string | null; sha256: string; url: string; urlExpiresAt: string } | null;
}

export interface AuditEntry {
  id: number;
  at: string;
  actor: { email: string; role: string } | null;
  action: string;
  entity: string;
  entityId?: string;
  ip?: string;
  detail: Record<string, unknown>;
}

// ───────────────────────── background workers ─────────────────────────
export type MessageStatus = "QUEUED" | "SENT" | "FAILED";
export type Channel = "EMAIL" | "WHATSAPP" | "SMS" | "PUSH";
export interface MessageRow {
  id: string;
  reference: string | null;
  channel: Channel;
  template: string;
  locale: string;
  /** Masked by the API (a***@example.com / +670•••••456). */
  recipient: string;
  status: MessageStatus;
  attempts: number;
  lastError: string | null;
  sendAfter: string;
  sentAt: string | null;
  providerRef: string | null;
  createdAt: string;
  sending: boolean;
  canRetry: boolean;
  canCancel: boolean;
}
export interface MessagesResponse {
  summary: { queued: number; due: number; sent24h: number; failed7d: number; oldestWaitSeconds: number | null };
  providers: Array<{ channel: "EMAIL" | "WHATSAPP" | "SMS"; kind: "smtp" | "twilio" | "console" | "unknown" | null }>;
  items: MessageRow[];
}

export type JobName = "comms" | "fx" | "pii-retention";
export type Health = "healthy" | "late" | "failing" | "never";
export interface JobInfo {
  name: JobName;
  everyMs: number;
  health: Health;
  lastRunAt: string | null;
  lastOkAt: string | null;
  lastError: string | null;
  lastDetail: Record<string, unknown> | null;
}
export interface JobsResponse {
  workersInThisProcess: boolean;
  jobs: JobInfo[];
  retention: { days: number; dueNow: number };
  outbox: { dueNow: number };
  runs: Array<{ id: number; job: JobName; startedAt: string; finishedAt: string | null; ok: boolean | null; detail: Record<string, unknown> }>;
}

export interface FxRateInfo {
  idrPerUsd: number;
  source: "mid-market" | "admin-override" | "fallback";
  asOf: string;
}
export interface FxState {
  current: FxRateInfo;
  market: FxRateInfo | null;
  overrideActive: boolean;
  limits: { min: number; max: number; confirmAbovePct: number };
  history: Array<{ id: number; idrPerUsd: number; source: FxRateInfo["source"]; effectiveFrom: string; setBy: string | null }>;
}
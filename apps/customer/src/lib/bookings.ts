import type { DualPrice, FxRate } from "@babadok/shared";
import { API_URL, type Departure } from "@/lib/api";

export type BookingStatus = "PENDING_PAYMENT" | "CONFIRMED" | "CANCELLED" | "EXPIRED";
export type PassportStatus = "PENDING_REVIEW" | "VERIFIED" | "REJECTED";
export type PaymentMethod = "QRIS" | "BANK_VA" | "EWALLET" | "CARD" | "TL_BANK";

export interface PublicPassenger {
  id: string;
  seat: string;
  fullName: string;
  nationality: string;
  passportMasked: string;
  passportStatus: PassportStatus;
  reviewNote: string | null;
  hasDocument: boolean;
  ticketCode: string | null;
}

export interface PublicPayment {
  id: string;
  method: PaymentMethod;
  provider?: string;
  currency: "USD" | "IDR";
  amountMinor: number;
  status: "PENDING" | "CAPTURED" | "FAILED";
  refundedMinor: number;
}

export interface PublicBooking {
  reference: string;
  status: BookingStatus;
  createdAt: string;
  confirmedAt?: string;
  locale: string;
  contact: { email?: string; phone?: string };
  trip: Departure;
  seats: string[];
  fx: FxRate;
  total: DualPrice;
  paidUsdCents: number;
  due: { usdCents: number; idr: number };
  holdExpiresAt: string | null;
  passengers: PublicPassenger[];
  payments: PublicPayment[];
  cancellation: { percent: number; refunds: Array<{ currency: "USD" | "IDR"; amountMinor: number }>; cancelledAt?: string } | null;
  policy: { hoursUntilDeparture: number; refundPercentNow: number; canReschedule: boolean } | null;
}

export interface Instructions {
  kind: "QR" | "VA" | "EWALLET" | "REDIRECT";
  qrPayload?: string;
  vaNumber?: string;
  provider?: string;
  redirectUrl?: string;
  expiresAt: string;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string | undefined,
    readonly body: unknown,
  ) {
    super(code ?? `HTTP ${status}`);
  }
}

export async function api<T>(path: string, opts: { token?: string; method?: "GET" | "POST"; body?: unknown } = {}): Promise<T> {
  const res = await fetch(`${API_URL}${path}`, {
    method: opts.method ?? "GET",
    headers: { ...(opts.body ? { "content-type": "application/json" } : {}), ...(opts.token ? { "x-booking-token": opts.token } : {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
    cache: "no-store",
  });
  if (!res.ok) {
    let body: unknown = null;
    try {
      body = await res.json();
    } catch {
      /* not json */
    }
    const code = (body as { code?: string; message?: { code?: string } } | null)?.code ?? (body as { message?: { code?: string } } | null)?.message?.code;
    throw new ApiError(res.status, code, body);
  }
  return (await res.json()) as T;
}

// ── "My trips" without accounts: the purchaser's secret token lives in this browser only ──

const KEY = "bb_bookings";
export interface StoredBooking {
  ref: string;
  token: string;
  at: string;
}

export function loadStored(): StoredBooking[] {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "[]") as StoredBooking[];
  } catch {
    return [];
  }
}

export function saveBooking(ref: string, token: string) {
  try {
    const rest = loadStored().filter((b) => b.ref !== ref);
    localStorage.setItem(KEY, JSON.stringify([{ ref, token, at: new Date().toISOString() }, ...rest].slice(0, 30)));
  } catch {
    /* storage blocked: the user can still use the link in this tab via sessionStorage */
  }
  try {
    sessionStorage.setItem(`${KEY}:${ref}`, token);
  } catch {
    /* ignore */
  }
}

export function tokenFor(ref: string): string | undefined {
  return loadStored().find((b) => b.ref === ref)?.token ?? (() => {
    try {
      return sessionStorage.getItem(`${KEY}:${ref}`) ?? undefined;
    } catch {
      return undefined;
    }
  })();
}

export function holdTokenFor(tripId: string): string | undefined {
  try {
    const raw = sessionStorage.getItem(`bb_hold_${tripId}`);
    return raw ? (JSON.parse(raw) as { token: string }).token : undefined;
  } catch {
    return undefined;
  }
}

export function moneyLabel(a: { currency: "USD" | "IDR"; amountMinor: number }): string {
  return a.currency === "USD"
    ? new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(a.amountMinor / 100)
    : new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(a.amountMinor);
}

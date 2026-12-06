import type { FxRate, Locale, PassportReviewStatus } from "@babadok/shared";
import type { Currency } from "../finance/ledger";
import type { Intent, PaymentMethod } from "../payments/gateway.sim";

export type BookingStatus = "PENDING_PAYMENT" | "CONFIRMED" | "CANCELLED" | "EXPIRED";

export interface PassengerRecord {
  id: string;
  seat: string;
  fullName: string;
  nationality: string;
  /** Ciphertext. `null` once the retention worker has scrubbed the traveller (see `piiScrubbedAt`). */
  passportNumberEnc: Buffer | null;
  passportNumberBidx: Buffer | null;
  passportExpiryEnc: Buffer | null;
  /** Set when the retention worker erased this traveller's personal data. */
  piiScrubbedAt?: string;
  passportStatus: PassportReviewStatus;
  ticketCode: string;
  /** Uploaded passport image (private S3). `key` is opaque; the original file name is stored encrypted. */
  doc?: { key: string; contentType: string; sizeBytes: number; sha256: string; nameEnc: Buffer; uploadedAt: string };
  review?: { status: PassportReviewStatus; note?: string; by: string; at: string };
}

export interface PaymentRecord {
  id: string; // = gateway intent id (also the idempotency key)
  method: PaymentMethod;
  provider?: string;
  currency: Currency;
  amountMinor: number;
  usdEquivalentCents: number;
  status: "PENDING" | "CAPTURED" | "FAILED";
  gatewayRef?: string;
  createdAt: string;
  capturedAt?: string;
  refundedMinor: number;
  intent: Intent;
}

export interface BookingRecord {
  id: string;
  reference: string;
  channel: "WEB" | "POS";
  agentId?: string;
  tokenHash: Buffer;
  tripId: string;
  fromCode: string;
  toCode: string;
  status: BookingStatus;
  seats: string[];
  holdToken: string;
  locale: Locale;
  contact: { email?: string; phone?: string };
  fx: FxRate; // frozen at booking time
  totalUsdCents: number;
  passengers: PassengerRecord[];
  payments: PaymentRecord[];
  createdAt: string;
  confirmedAt?: string;
  cancelledAt?: string;
  cancellation?: { percent: number; refunds: Array<{ currency: Currency; amountMinor: number }> };
  rescheduledCount: number;
}

/** A booking holds its seats while it is live; cancelled / expired bookings release them for resale. */
export const isLive = (s: BookingStatus) => s === "PENDING_PAYMENT" || s === "CONFIRMED";
